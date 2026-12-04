mod api;
mod ffmpeg;
mod session;

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use session::Session;
use tauri::{ipc::Channel, AppHandle, Emitter, Manager, State};
use tauri_plugin_clipboard_manager::ClipboardExt;
use tauri_plugin_notification::NotificationExt;

#[tauri::command]
async fn sign_in(session: State<'_, Session>, username: String, password: String, remember: bool) -> Result<String, String> {
    session.sign_in(&username, &password, remember).await
}

#[tauri::command]
async fn current_user(session: State<'_, Session>) -> Result<Option<String>, String> {
    session.user().await
}

#[tauri::command]
async fn sign_out(session: State<'_, Session>) -> Result<(), String> {
    session.sign_out().await;
    Ok(())
}

/// Every file "Send to Heavensgate" passed, in order: the first launch's argument, then each later launch's.
/// Append-only, so the window keeps its order whenever it reads the list again.
#[derive(Default)]
struct Queue(Mutex<Vec<String>>);

/// Queues a file the right-click menu passed and tells the window.
fn queue_file(app: &AppHandle, path: String) -> tauri::Result<()> {
    // The asset protocol's scope is empty in tauri.conf.json: the webview may read only the queued files.
    app.asset_protocol_scope().allow_file(&path)?;
    app.state::<Queue>().0.lock().unwrap().push(path);
    app.emit("files-changed", ())
}

/// The files to send; empty when opened from the Start menu.
#[tauri::command]
fn files_to_send(queue: State<'_, Queue>) -> Vec<String> {
    queue.0.lock().unwrap().clone()
}

/// The temporary `.mp4` files remuxed from queued `.mkv` files, until they're discarded.
#[derive(Default)]
struct Remuxed(Mutex<Vec<String>>);

/// Remuxes a queued `.mkv` to a temporary `.mp4` and returns its path, downloading FFmpeg first if needed.
/// `progress` gets the fraction of FFmpeg downloaded, only when it's downloading.
#[tauri::command]
async fn remux(
    app: AppHandle,
    queue: State<'_, Queue>,
    remuxed: State<'_, Remuxed>,
    path: String,
    progress: Channel<f64>,
) -> Result<String, String> {
    if !queue.0.lock().unwrap().contains(&path) {
        return Err(format!("{path} wasn't sent from the right-click menu."));
    }
    let dir = app.path().local_data_dir().map_err(|e| format!("Couldn't find where to keep FFmpeg: {e}"))?;
    let ffmpeg = ffmpeg::ensure(&dir.join("Heavensgate").join("ffmpeg"), |done| {
        let _ = progress.send(done);
    })
    .await?;
    let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_nanos();
    let output = std::env::temp_dir().join(format!("heavensgate-{nanos}.mp4"));
    let result = async {
        ffmpeg::remux(&ffmpeg, Path::new(&path), &output).await?;
        app.asset_protocol_scope().allow_file(&output).map_err(|e| e.to_string())
    }
    .await;
    if result.is_err() {
        // FFmpeg may leave a partial file behind.
        let _ = std::fs::remove_file(&output);
    }
    result?;
    let output = output.to_string_lossy().into_owned();
    remuxed.0.lock().unwrap().push(output.clone());
    Ok(output)
}

/// Deletes a temporary `.mp4` from `remux`, whether it was sent or not; other paths are left alone.
#[tauri::command]
fn discard_remux(remuxed: State<'_, Remuxed>, path: String) {
    let mut remuxed = remuxed.0.lock().unwrap();
    if let Some(i) = remuxed.iter().position(|p| *p == path) {
        remuxed.remove(i);
        let _ = std::fs::remove_file(&path);
    }
}

/// A file's size, for the asset-protocol reads and the declared `size`.
#[tauri::command]
fn file_size(path: String) -> Result<u64, String> {
    Ok(std::fs::metadata(&path).map_err(|e| format!("Couldn't read {path}: {e}"))?.len())
}

/// Uploads a queued file (start, PUT with progress, thumbnail PUT, confirm) and returns its Share Link.
/// An ended session fails with `api::SIGN_IN_AGAIN`, so the window can ask to log in again.
#[tauri::command]
async fn send_video(
    session: State<'_, Session>,
    queue: State<'_, Queue>,
    remuxed: State<'_, Remuxed>,
    path: String,
    upload: api::Upload,
    thumbnail: Vec<u8>,
    progress: Channel<u64>,
) -> Result<String, String> {
    // Only files the right-click menu passed (or their remuxes), whatever the webview asks for.
    if !queue.0.lock().unwrap().contains(&path) && !remuxed.0.lock().unwrap().contains(&path) {
        return Err(format!("{path} wasn't sent from the right-click menu."));
    }
    let path = PathBuf::from(path);
    session
        .with_token(|token| async move {
            let started = api::start(api::SITE_URL, &token, &upload).await?;
            api::put_file(&started.file_url, &path, move |bytes| {
                let _ = progress.send(bytes);
            })
            .await?;
            api::put_bytes(&started.thumbnail_url, thumbnail, "image/jpeg").await?;
            api::confirm(api::SITE_URL, &token, &started.id, &upload).await
        })
        .await
}

/// Opens Your Videos in the default browser, signed in as this app's User.
/// An ended session fails with `api::SIGN_IN_AGAIN`, so the window can ask to log in again.
#[tauri::command]
async fn open_your_videos(session: State<'_, Session>) -> Result<(), String> {
    let link = session.with_token(|token| async move { api::hand_off(api::SITE_URL, &token).await }).await?;
    // Windows' URL handler opens it in the default browser (Explorer opens Documents for a URL with a query string).
    // hand_off allows only URL-safe characters in its token.
    std::process::Command::new("rundll32")
        .args(["url.dll,FileProtocolHandler", &link])
        .spawn()
        .map_err(|e| format!("Couldn't open your browser: {e}"))?;
    Ok(())
}

/// Puts the Share Links on the clipboard, one per line, and says so in a Windows notification.
#[tauri::command]
fn copy_share_links(app: AppHandle, links: Vec<String>) -> Result<(), String> {
    let text = links.join("\n");
    app.clipboard().write_text(text.as_str()).map_err(|e| format!("Couldn't copy the Share Links {text}: {e}"))?;
    let title = match links.len() {
        1 => "Share Link copied".to_string(),
        n => format!("{n} Share Links copied"),
    };
    // The links are on the clipboard either way, so a notification that fails to show is only logged.
    if let Err(e) = app.notification().builder().title(title).body(&text).show() {
        eprintln!("notification failed: {e:?}");
    }
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // Registered first: Windows starts one process per selected file, and each later one hands its file here and exits.
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            if let Some(path) = argv.into_iter().nth(1) {
                // Not brought to the front: the Send Window already stays on top, and the User keeps working.
                if let Err(e) = queue_file(app, path) {
                    eprintln!("couldn't queue a file: {e}");
                }
            } else if let Some(window) = app.get_webview_window("main") {
                // Opened again from the Start menu: bring the open window back.
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_notification::init())
        .manage(Session::new(api::SITE_URL, Box::new(session::CredentialManager)))
        .manage(Queue::default())
        .manage(Remuxed::default())
        .setup(|app| {
            // args_os: args() panics on a path that isn't valid Unicode.
            if let Some(path) = std::env::args_os().nth(1) {
                queue_file(app.handle(), path.to_string_lossy().into_owned())?;
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            sign_in,
            current_user,
            sign_out,
            files_to_send,
            file_size,
            remux,
            discard_remux,
            send_video,
            open_your_videos,
            copy_share_links
        ])
        .build(tauri::generate_context!())
        .expect("error while running tauri application")
        .run(|app, event| {
            // Closing the window mid-send skips the front end's discard_remux, so delete what's left here.
            if let tauri::RunEvent::Exit = event {
                for path in app.state::<Remuxed>().0.lock().unwrap().drain(..) {
                    let _ = std::fs::remove_file(path);
                }
            }
        });
}
