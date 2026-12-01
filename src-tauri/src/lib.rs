mod api;

use std::path::PathBuf;
use std::sync::Mutex;

use keyring::Entry;
use serde::Serialize;
use tauri::{ipc::Channel, AppHandle, Manager, State};
use tauri_plugin_clipboard_manager::ClipboardExt;
use tauri_plugin_notification::NotificationExt;

/// The session token when "Remember me" was left unchecked: it lives only until the app closes.
#[derive(Default)]
struct UnrememberedToken(Mutex<Option<String>>);

/// The remembered session token in Windows Credential Manager. Only the token is stored, never the password.
fn stored_token() -> Entry {
    Entry::new("Heavensgate", "session").expect("a fixed service and user name are valid")
}

/// Forgets the session token, remembered or not.
fn forget_token(unremembered: &UnrememberedToken) {
    // No stored entry is fine: there was nothing to forget.
    let _ = stored_token().delete_credential();
    *unremembered.0.lock().unwrap() = None;
}

fn current_token(unremembered: &UnrememberedToken) -> Option<String> {
    let in_memory = unremembered.0.lock().unwrap().clone();
    in_memory.or_else(|| stored_token().get_password().ok())
}

#[tauri::command]
async fn sign_in(
    unremembered: State<'_, UnrememberedToken>,
    username: String,
    password: String,
    remember: bool,
) -> Result<String, String> {
    let (token, username) = api::sign_in(api::SITE_URL, &username, &password, remember).await?;
    if remember {
        stored_token()
            .set_password(&token)
            .map_err(|e| format!("Couldn't save your sign-in to Windows Credential Manager: {e}"))?;
    } else {
        forget_token(&unremembered);
        *unremembered.0.lock().unwrap() = Some(token);
    }
    Ok(username)
}

/// Who is signed in, checked with the site; a session that ended there is forgotten here too.
#[tauri::command]
async fn current_user(unremembered: State<'_, UnrememberedToken>) -> Result<Option<String>, String> {
    let Some(token) = current_token(&unremembered) else { return Ok(None) };
    let username = api::username(api::SITE_URL, &token).await?;
    if username.is_none() {
        forget_token(&unremembered);
    }
    Ok(username)
}

#[tauri::command]
async fn sign_out(unremembered: State<'_, UnrememberedToken>) -> Result<(), String> {
    let token = current_token(&unremembered);
    // Forget locally first, so a site that can't be reached still leaves the app signed out.
    forget_token(&unremembered);
    if let Some(token) = token {
        let _ = api::sign_out(api::SITE_URL, &token).await;
    }
    Ok(())
}

/// The file the right-click menu passed as the first argument; None when opened from the Start menu.
struct FileArgument(Option<PathBuf>);

#[derive(Serialize)]
struct FileToSend {
    path: String,
    size: u64,
}

/// The file argument and its size, for the asset-protocol reads and the declared `size`.
#[tauri::command]
fn file_to_send(file: State<'_, FileArgument>) -> Result<Option<FileToSend>, String> {
    let Some(path) = &file.0 else { return Ok(None) };
    let size = std::fs::metadata(path).map_err(|e| format!("Couldn't read {}: {e}", path.display()))?.len();
    Ok(Some(FileToSend { path: path.to_string_lossy().into_owned(), size }))
}

/// Uploads the file argument (start, PUT with progress, thumbnail PUT, confirm) and returns its Share Link.
/// An ended session forgets the token and fails with `api::SIGN_IN_AGAIN`, so the window can ask to log in again.
#[tauri::command]
async fn send_video(
    unremembered: State<'_, UnrememberedToken>,
    file: State<'_, FileArgument>,
    upload: api::Upload,
    thumbnail: Vec<u8>,
    progress: Channel<u64>,
) -> Result<String, String> {
    let path = file.0.clone().ok_or("No file to send.")?;
    let token = current_token(&unremembered).ok_or(api::SIGN_IN_AGAIN)?;
    let link = async {
        let started = api::start(api::SITE_URL, &token, &upload).await?;
        api::put_file(&started.file_url, &path, move |bytes| {
            let _ = progress.send(bytes);
        })
        .await?;
        api::put_bytes(&started.thumbnail_url, thumbnail, "image/jpeg").await?;
        api::confirm(api::SITE_URL, &token, &started.id, &upload).await
    }
    .await;
    if matches!(&link, Err(e) if e == api::SIGN_IN_AGAIN) {
        forget_token(&unremembered);
    }
    link
}

/// Puts the Share Link on the clipboard and says so in a Windows notification.
#[tauri::command]
fn copy_share_link(app: AppHandle, link: String) -> Result<(), String> {
    app.clipboard().write_text(link.as_str()).map_err(|e| format!("Couldn't copy the Share Link {link}: {e}"))?;
    // The link is on the clipboard either way, so a notification that fails to show is only logged.
    if let Err(e) = app.notification().builder().title("Share Link copied").body(&link).show() {
        eprintln!("notification failed: {e:?}");
    }
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_notification::init())
        .manage(UnrememberedToken::default())
        .setup(|app| {
            let file = std::env::args_os().nth(1).map(PathBuf::from);
            if let Some(path) = &file {
                // The asset protocol's scope is empty in tauri.conf.json: the webview may read only this file.
                app.asset_protocol_scope().allow_file(path)?;
            }
            app.manage(FileArgument(file));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![sign_in, current_user, sign_out, file_to_send, send_video, copy_share_link])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
