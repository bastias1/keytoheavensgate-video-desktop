//! Who is signed in: the session token, remembered in Windows Credential Manager or kept only until the app closes.
//! A session that ended on the site is forgotten here too.

use std::future::Future;
use std::sync::Mutex;

use crate::api::{ApiError, Site};

/// Where a remembered token is kept.
pub trait Store: Send + Sync {
    fn get(&self) -> Option<String>;
    fn set(&self, token: &str) -> Result<(), String>;
    /// Nothing stored is fine: there was nothing to delete.
    fn delete(&self);
}

/// Windows Credential Manager. Only the token is stored, never the password.
pub struct CredentialManager;

impl CredentialManager {
    fn entry() -> keyring::Entry {
        keyring::Entry::new("Heavensgate", "session").expect("a fixed service and user name are valid")
    }
}

impl Store for CredentialManager {
    fn get(&self) -> Option<String> {
        Self::entry().get_password().ok()
    }
    fn set(&self, token: &str) -> Result<(), String> {
        Self::entry().set_password(token).map_err(|e| format!("Couldn't save your sign-in to Windows Credential Manager: {e}"))
    }
    fn delete(&self) {
        let _ = Self::entry().delete_credential();
    }
}

pub struct Session {
    site: Site,
    remembered: Box<dyn Store>,
    /// The token when "Remember me" was left unchecked: it lives only until the app closes.
    unremembered: Mutex<Option<String>>,
}

impl Session {
    pub fn new(site: Site, remembered: Box<dyn Store>) -> Self {
        Self { site, remembered, unremembered: Mutex::default() }
    }

    fn token(&self) -> Option<String> {
        let in_memory = self.unremembered.lock().unwrap().clone();
        in_memory.or_else(|| self.remembered.get())
    }

    fn forget(&self) {
        self.remembered.delete();
        *self.unremembered.lock().unwrap() = None;
    }

    /// Signs in and returns the username; the token is remembered only if `remember`.
    pub async fn sign_in(&self, username: &str, password: &str, remember: bool) -> Result<String, String> {
        let (token, username) = self.site.sign_in(username, password, remember).await?;
        self.forget();
        if remember {
            self.remembered.set(&token)?;
        } else {
            *self.unremembered.lock().unwrap() = Some(token);
        }
        Ok(username)
    }

    /// Who is signed in, checked with the site.
    pub async fn user(&self) -> Result<Option<String>, String> {
        let Some(token) = self.token() else { return Ok(None) };
        let username = self.site.username(&token).await?;
        if username.is_none() {
            self.forget();
        }
        Ok(username)
    }

    /// Forgets the token first, so a site that can't be reached still leaves the app signed out.
    pub async fn sign_out(&self) {
        let token = self.token();
        self.forget();
        if let Some(token) = token {
            let _ = self.site.sign_out(&token).await;
        }
    }

    /// Runs `call` with the token. No token, or a call that fails with `ApiError::SignInAgain` (and forgets it),
    /// fails with `ApiError::SignInAgain`, so the window can ask to log in again.
    pub async fn with_token<T, F: Future<Output = Result<T, ApiError>>>(&self, call: impl FnOnce(String) -> F) -> Result<T, ApiError> {
        let token = self.token().ok_or(ApiError::SignInAgain)?;
        let result = call(token).await;
        if matches!(&result, Err(ApiError::SignInAgain)) {
            self.forget();
        }
        result
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::api::SIGN_IN_AGAIN;
    use std::sync::Arc;

    /// A remembered store the test can look into.
    #[derive(Clone, Default)]
    struct Memory(Arc<Mutex<Option<String>>>);

    impl Store for Memory {
        fn get(&self) -> Option<String> {
            self.0.lock().unwrap().clone()
        }
        fn set(&self, token: &str) -> Result<(), String> {
            *self.0.lock().unwrap() = Some(token.into());
            Ok(())
        }
        fn delete(&self) {
            *self.0.lock().unwrap() = None;
        }
    }

    async fn site_signing_in() -> mockito::ServerGuard {
        let mut site = mockito::Server::new_async().await;
        site.mock("POST", "/api/auth/sign-in/username")
            .with_header("set-auth-token", "tok.sig")
            .with_body(r#"{"user":{"username":"ayrton"}}"#)
            .create_async()
            .await;
        site
    }

    #[tokio::test]
    async fn remember_me_keeps_the_token_in_the_store() {
        let server = site_signing_in().await;
        let store = Memory::default();
        let session = Session::new(Site::new(server.url()), Box::new(store.clone()));

        assert_eq!(session.sign_in("ayrton", "pw", true).await, Ok("ayrton".into()));
        assert_eq!(store.get(), Some("tok.sig".into()));
    }

    #[tokio::test]
    async fn without_remember_me_the_token_is_kept_only_in_memory_and_a_stored_one_is_forgotten() {
        let server = site_signing_in().await;
        let store = Memory::default();
        store.set("old.sig").unwrap();
        let session = Session::new(Site::new(server.url()), Box::new(store.clone()));

        session.sign_in("ayrton", "pw", false).await.unwrap();

        assert_eq!(store.get(), None);
        assert_eq!(session.with_token(|token| async move { Ok(token) }).await, Ok("tok.sig".into()));
    }

    #[tokio::test]
    async fn a_session_that_ended_on_the_site_is_forgotten() {
        let mut server = mockito::Server::new_async().await;
        server.mock("GET", "/api/auth/get-session").with_body("null").create_async().await;
        let store = Memory::default();
        store.set("tok.sig").unwrap();
        let session = Session::new(Site::new(server.url()), Box::new(store.clone()));

        assert_eq!(session.user().await, Ok(None));
        assert_eq!(store.get(), None);
    }

    #[tokio::test]
    async fn no_token_asks_to_sign_in_without_calling() {
        let session = Session::new(Site::new("http://127.0.0.1:9"), Box::new(Memory::default()));

        let result: Result<(), ApiError> = session.with_token(|_| async { panic!("called without a token") }).await;

        assert_eq!(result, Err(ApiError::SignInAgain));
    }

    #[tokio::test]
    async fn a_call_the_site_refuses_as_signed_out_forgets_the_token() {
        let store = Memory::default();
        store.set("tok.sig").unwrap();
        let session = Session::new(Site::new("http://127.0.0.1:9"), Box::new(store.clone()));

        let result: Result<(), ApiError> = session.with_token(|_| async { Err(ApiError::SignInAgain) }).await;

        assert_eq!(result, Err(ApiError::SignInAgain));
        assert_eq!(store.get(), None);
    }

    #[tokio::test]
    async fn other_failures_keep_the_token_even_if_their_message_matches_sign_in_again() {
        let store = Memory::default();
        store.set("tok.sig").unwrap();
        let session = Session::new(Site::new("http://127.0.0.1:9"), Box::new(store.clone()));

        let result: Result<(), ApiError> = session.with_token(|_| async { Err(ApiError::Message(SIGN_IN_AGAIN.into())) }).await;

        assert_eq!(result, Err(ApiError::Message(SIGN_IN_AGAIN.into())));
        assert_eq!(store.get(), Some("tok.sig".into()));
    }

    #[tokio::test]
    async fn signing_out_with_the_site_unreachable_still_signs_out() {
        let store = Memory::default();
        store.set("tok.sig").unwrap();
        // Port 9 (discard) on localhost refuses connections.
        let session = Session::new(Site::new("http://127.0.0.1:9"), Box::new(store.clone()));

        session.sign_out().await;

        assert_eq!(store.get(), None);
    }
}
