mod api;

use std::sync::Mutex;

use keyring::Entry;
use tauri::State;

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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(UnrememberedToken::default())
        .invoke_handler(tauri::generate_handler![sign_in, current_user, sign_out])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
