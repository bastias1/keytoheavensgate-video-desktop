//! Calls to the Heavensgate site, behind a pooled `Site` client so tests can point it at a mock server.

use std::future::Future;
use std::path::Path;
use std::sync::Arc;

use futures_util::TryStreamExt;
use reqwest::{header, Body, Client, Response, StatusCode};
use serde::{Deserialize, Serialize};
use serde_json::json;
use tokio_util::io::ReaderStream;

/// The site this build talks to; set `HEAVENSGATE_SITE_URL` when building to use another (e.g. `http://localhost:3000`).
pub const SITE_URL: &str = match option_env!("HEAVENSGATE_SITE_URL") {
    Some(url) => url,
    None => "https://videos.keytoheavensgate.me",
};

/// The error string sent across Tauri IPC for a 401 (no session, or it ended): `desktop.ts` turns it into `SignInAgain`.
pub const SIGN_IN_AGAIN: &str = "Sign in again.";

const UNEXPECTED: &str = "Heavensgate sent an unexpected reply.";

/// An error from an authenticated site call: `SignInAgain` is strictly HTTP 401 (or no token),
/// distinct from a refusal message that happens to carry the same text.
#[derive(Debug, PartialEq, Eq)]
pub enum ApiError {
    SignInAgain,
    Message(String),
}

impl ApiError {
    pub fn into_message(self) -> String {
        match self {
            Self::SignInAgain => SIGN_IN_AGAIN.into(),
            Self::Message(message) => message,
        }
    }
}

#[derive(Deserialize)]
struct User {
    username: String,
}

#[derive(Deserialize)]
struct SessionBody {
    user: User,
}

/// What the app declares about a Video: the site's `Upload`.
#[derive(Serialize, Deserialize, Clone)]
pub struct Upload {
    pub title: String,
    pub size: u64,
    pub width: u32,
    pub height: u32,
    pub duration: f64,
}

/// Where to PUT the Video and its thumbnail.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Started {
    id: String,
    file_url: String,
    thumbnail_url: String,
}

#[derive(Deserialize)]
struct Refusal {
    error: String,
}

/// The site's Upload Limits (its ADR 0006); `max_seconds` is None while there is no length limit.
#[derive(Serialize, Deserialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Limits {
    pub max_bytes: u64,
    pub max_seconds: Option<f64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Confirmed {
    share_link: String,
}

#[derive(Deserialize)]
struct HandOff {
    token: String,
}

/// Pooled HTTP client for the Heavensgate site (sending `X-Desktop-App-Version`) and signed R2 uploads.
#[derive(Clone)]
pub struct Site {
    base_url: String,
    client: Client,
    r2: Client,
}

impl Site {
    pub fn new(base_url: impl Into<String>) -> Self {
        let mut headers = header::HeaderMap::new();
        headers.insert("x-desktop-app-version", header::HeaderValue::from_static(env!("CARGO_PKG_VERSION")));
        let client = Client::builder().default_headers(headers).build().expect("static client config is valid");
        Self { base_url: base_url.into(), client, r2: Client::new() }
    }

    /// Sends a request to the site; a connection failure names the site it tried, and the cause goes to the dev console.
    async fn send(&self, request: reqwest::RequestBuilder) -> Result<Response, String> {
        request.send().await.map_err(|e| {
            eprintln!("request to {} failed: {e:?}", self.base_url);
            format!("Couldn't reach Heavensgate at {}. Check your connection and try again.", self.base_url)
        })
    }

    /// Signs in like the website's form does; returns the session token and the username.
    pub async fn sign_in(&self, username: &str, password: &str, remember: bool) -> Result<(String, String), String> {
        let body = json!({ "username": username, "password": password, "rememberMe": remember });
        let res = self.send(self.client.post(format!("{}/api/auth/sign-in/username", self.base_url)).json(&body)).await?;
        match res.status() {
            StatusCode::OK => {}
            StatusCode::TOO_MANY_REQUESTS => return Err("Too many attempts. Wait a minute and try again.".into()),
            // Same message for every other refusal (unknown username, wrong password, invalid input), as on the website.
            status if status.is_client_error() => return Err("Wrong username or password.".into()),
            status => return Err(format!("Heavensgate couldn't sign you in ({status}).")),
        }
        let token = res
            .headers()
            .get("set-auth-token")
            .and_then(|v| v.to_str().ok())
            .map(str::to_owned)
            .ok_or("Heavensgate didn't return a session.")?;
        let session: SessionBody = res.json().await.map_err(|_| UNEXPECTED)?;
        Ok((token, session.user.username))
    }

    /// The signed-in username for this token, or None if the session ended (expired, revoked, User removed).
    pub async fn username(&self, token: &str) -> Result<Option<String>, String> {
        let res = self.send(self.client.get(format!("{}/api/auth/get-session", self.base_url)).bearer_auth(token)).await?;
        if !res.status().is_success() {
            return Err(format!("Heavensgate couldn't check your session ({}).", res.status()));
        }
        let session: Option<SessionBody> = res.json().await.map_err(|_| UNEXPECTED)?;
        Ok(session.map(|s| s.user.username))
    }

    /// Ends the session on the site.
    pub async fn sign_out(&self, token: &str) -> Result<(), String> {
        self.send(self.client.post(format!("{}/api/auth/sign-out", self.base_url)).bearer_auth(token).json(&json!({}))).await?;
        Ok(())
    }

    /// Asks the site for the Upload Limits; needs no session.
    pub async fn limits(&self) -> Result<Limits, String> {
        let res = self.send(self.client.get(format!("{}/api/desktop/limits", self.base_url))).await?;
        reply(res, "Heavensgate couldn't say how large or long a Video may be").await.map_err(ApiError::into_message)
    }

    /// Runs the full four-step Video upload (start, streamed file PUT, thumbnail PUT, confirm) and returns its Share Link.
    pub async fn upload_video(
        &self,
        token: &str,
        path: &Path,
        upload: &Upload,
        thumbnail: Vec<u8>,
        on_progress: impl Fn(u64) + Send + Sync + 'static,
    ) -> Result<String, ApiError> {
        let started = self.start(token, upload).await?;
        self.put_file(&started.file_url, path, on_progress).await.map_err(ApiError::Message)?;
        self.put_bytes(&started.thumbnail_url, thumbnail, "image/jpeg").await.map_err(ApiError::Message)?;
        self.confirm(token, &started.id, upload).await
    }

    /// The link that signs a browser in as this session's User: its token works once, within a minute (the site's ADR 0005).
    pub async fn hand_off(&self, token: &str) -> Result<String, ApiError> {
        let res = self
            .send(self.client.post(format!("{}/api/auth/desktop/hand-off", self.base_url)).bearer_auth(token))
            .await
            .map_err(ApiError::Message)?;
        match res.status() {
            StatusCode::UNAUTHORIZED => return Err(ApiError::SignInAgain),
            status if !status.is_success() => return Err(ApiError::Message(format!("Heavensgate couldn't open Your Videos ({status})."))),
            _ => {}
        }
        let handed: HandOff = res.json().await.map_err(|_| ApiError::Message(UNEXPECTED.into()))?;
        // It goes into a URL handed to Windows to open, so only the URL-safe characters the site makes tokens from.
        if handed.token.is_empty() || !handed.token.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
            return Err(ApiError::Message(UNEXPECTED.into()));
        }
        Ok(format!("{}/api/auth/desktop/open?token={}", self.base_url, handed.token))
    }

    /// Posts to the upload endpoint and reads its JSON reply.
    async fn upload_api<T: for<'de> Deserialize<'de>>(&self, path: &str, token: &str, body: &impl Serialize) -> Result<T, ApiError> {
        let res = self
            .send(self.client.post(format!("{}/api/desktop/{path}", self.base_url)).bearer_auth(token).json(body))
            .await
            .map_err(ApiError::Message)?;
        reply(res, "Heavensgate couldn't take the Video").await
    }

    /// Declares the Video; the site checks it and signs the upload URLs.
    async fn start(&self, token: &str, upload: &Upload) -> Result<Started, ApiError> {
        self.upload_api("start", token, upload).await
    }

    /// Tells the site the upload finished; returns the new Video's Share Link.
    async fn confirm(&self, token: &str, id: &str, upload: &Upload) -> Result<String, ApiError> {
        let confirmed: Confirmed = self.upload_api("confirm", token, &json!({ "id": id, "upload": upload })).await?;
        Ok(confirmed.share_link)
    }

    /// PUTs to a signed R2 URL. It's signed with the exact length, so Content-Length is set even for a streamed body.
    /// A 5xx is tried once more, with a fresh body from `body`: R2 has passing outages where Cloudflare says a retry
    /// is likely to work.
    async fn put<F: Future<Output = Result<Body, String>>>(
        &self,
        url: &str,
        content_type: &str,
        length: u64,
        body: impl Fn() -> F,
    ) -> Result<(), String> {
        let mut retried = false;
        loop {
            let res = self
                .r2
                .put(url)
                .header(header::CONTENT_TYPE, content_type)
                .header(header::CONTENT_LENGTH, length)
                .body(body().await?)
                .send()
                .await
                .map_err(|e| {
                    eprintln!("upload failed: {e:?}");
                    "Upload failed. Check your connection and try again.".to_string()
                })?;
            let status = res.status();
            if status.is_success() {
                return Ok(());
            }
            // R2's XML error (e.g. <Code>ServiceUnavailable</Code>) says why; it has no credentials in it.
            eprintln!("upload got HTTP {status}: {}", res.text().await.unwrap_or_default());
            if !status.is_server_error() || retried {
                return Err(format!("Upload failed (HTTP {status}). Please try again."));
            }
            retried = true;
            tokio::time::sleep(std::time::Duration::from_secs(1)).await;
        }
    }

    /// Streams the Video from disk in 1 MB chunks, calling `on_progress` with the bytes read so far (from 0 again on a retry).
    async fn put_file(&self, url: &str, path: &Path, on_progress: impl Fn(u64) + Send + Sync + 'static) -> Result<(), String> {
        let length = tokio::fs::metadata(path).await.map_err(|e| format!("Couldn't read the Video: {e}"))?.len();
        let on_progress = Arc::new(on_progress);
        self.put(url, "video/mp4", length, || async {
            let file = tokio::fs::File::open(path).await.map_err(|e| format!("Couldn't read the Video: {e}"))?;
            let on_progress = on_progress.clone();
            let mut sent = 0;
            let stream = ReaderStream::with_capacity(file, 1024 * 1024).inspect_ok(move |chunk| {
                sent += chunk.len() as u64;
                on_progress(sent);
            });
            Ok(Body::wrap_stream(stream))
        })
        .await
    }

    /// PUTs a small body held in memory, like the thumbnail.
    async fn put_bytes(&self, url: &str, bytes: Vec<u8>, content_type: &str) -> Result<(), String> {
        self.put(url, content_type, bytes.len() as u64, || async { Ok(bytes.clone().into()) }).await
    }
}

/// Reads a site JSON reply; a refusal becomes the site's `{ error }` message, any other failure `failed (status).`
async fn reply<T: for<'de> Deserialize<'de>>(res: Response, failed: &str) -> Result<T, ApiError> {
    let status = res.status();
    if status == StatusCode::UNAUTHORIZED {
        return Err(ApiError::SignInAgain);
    }
    if !status.is_success() {
        return Err(ApiError::Message(match res.json::<Refusal>().await {
            Ok(refusal) => refusal.error,
            Err(_) => format!("{failed} ({status})."),
        }));
    }
    res.json().await.map_err(|_| ApiError::Message(UNEXPECTED.into()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use mockito::Matcher;

    #[tokio::test]
    async fn sign_in_sends_the_app_version_and_returns_the_token_and_username() {
        let mut server = mockito::Server::new_async().await;
        let mock = server
            .mock("POST", "/api/auth/sign-in/username")
            .match_header("x-desktop-app-version", env!("CARGO_PKG_VERSION"))
            .match_body(Matcher::Json(json!({ "username": "ayrton", "password": "pw", "rememberMe": true })))
            .with_header("set-auth-token", "tok.sig")
            .with_body(r#"{"token":"tok","user":{"id":"u1","username":"ayrton"}}"#)
            .create_async()
            .await;

        let signed_in = Site::new(server.url()).sign_in("ayrton", "pw", true).await;

        mock.assert_async().await;
        assert_eq!(signed_in, Ok(("tok.sig".into(), "ayrton".into())));
    }

    #[tokio::test]
    async fn a_wrong_password_gets_the_websites_message() {
        let mut server = mockito::Server::new_async().await;
        server.mock("POST", "/api/auth/sign-in/username").with_status(401).create_async().await;

        assert_eq!(Site::new(server.url()).sign_in("ayrton", "nope", false).await, Err("Wrong username or password.".into()));
    }

    #[tokio::test]
    async fn an_invalid_username_also_gets_the_websites_message() {
        let mut server = mockito::Server::new_async().await;
        server.mock("POST", "/api/auth/sign-in/username").with_status(422).create_async().await;

        assert_eq!(Site::new(server.url()).sign_in("a b", "pw", false).await, Err("Wrong username or password.".into()));
    }

    #[tokio::test]
    async fn sign_out_ends_the_session_on_the_site() {
        let mut server = mockito::Server::new_async().await;
        let mock = server
            .mock("POST", "/api/auth/sign-out")
            .match_header("authorization", "Bearer tok.sig")
            .create_async()
            .await;

        Site::new(server.url()).sign_out("tok.sig").await.unwrap();

        mock.assert_async().await;
    }

    #[tokio::test]
    async fn an_ended_session_has_no_username() {
        let mut server = mockito::Server::new_async().await;
        server
            .mock("GET", "/api/auth/get-session")
            .match_header("authorization", "Bearer tok.sig")
            .with_body("null")
            .create_async()
            .await;

        assert_eq!(Site::new(server.url()).username("tok.sig").await, Ok(None));
    }

    fn video(size: u64) -> Upload {
        Upload { title: "Ace clutch".into(), size, width: 1920, height: 1080, duration: 20.5 }
    }

    fn temp_video(name: &str, content: &str) -> std::path::PathBuf {
        let path = std::env::temp_dir().join(name);
        std::fs::write(&path, content).unwrap();
        path
    }

    #[tokio::test]
    async fn upload_video_declares_streams_uploads_thumbnail_and_confirms_share_link() {
        let content = "video bytes ".repeat(250_000); // 3 MB, so several chunks
        let path = temp_video("heavensgate-upload-ok.mp4", &content);
        let mut server = mockito::Server::new_async().await;
        let url = server.url();
        let start_mock = server
            .mock("POST", "/api/desktop/start")
            .match_header("authorization", "Bearer tok.sig")
            .match_header("x-desktop-app-version", env!("CARGO_PKG_VERSION"))
            .match_body(Matcher::Json(json!({
                "title": "Ace clutch",
                "size": content.len(),
                "width": 1920,
                "height": 1080,
                "duration": 20.5
            })))
            .with_body(json!({ "id": "v1", "fileUrl": format!("{url}/r2/file"), "thumbnailUrl": format!("{url}/r2/thumb") }).to_string())
            .create_async()
            .await;
        let file_mock = server
            .mock("PUT", "/r2/file")
            .match_header("content-type", "video/mp4")
            .match_header("content-length", content.len().to_string().as_str())
            .match_body(content.as_str())
            .create_async()
            .await;
        let thumb_mock = server
            .mock("PUT", "/r2/thumb")
            .match_header("content-type", "image/jpeg")
            .match_header("content-length", "3")
            .match_body(vec![1, 2, 3])
            .create_async()
            .await;
        let confirm_mock = server
            .mock("POST", "/api/desktop/confirm")
            .match_header("authorization", "Bearer tok.sig")
            .match_body(Matcher::PartialJson(json!({ "id": "v1", "upload": { "title": "Ace clutch", "size": content.len() } })))
            .with_body(r#"{"id":"v1","shareLink":"https://site/v/v1"}"#)
            .create_async()
            .await;
        let sent = Arc::new(std::sync::Mutex::new(Vec::new()));
        let progress = sent.clone();

        let link = Site::new(&url)
            .upload_video("tok.sig", &path, &video(content.len() as u64), vec![1, 2, 3], move |bytes| {
                progress.lock().unwrap().push(bytes);
            })
            .await;

        assert_eq!(link, Ok("https://site/v/v1".into()));
        start_mock.assert_async().await;
        file_mock.assert_async().await;
        thumb_mock.assert_async().await;
        confirm_mock.assert_async().await;
        let sent = sent.lock().unwrap().clone();
        assert!(sent.len() > 1 && sent.is_sorted());
        assert_eq!(sent.last(), Some(&(content.len() as u64)));
        std::fs::remove_file(path).unwrap();
    }

    #[tokio::test]
    async fn an_r2_server_error_on_the_video_put_is_retried_once_with_the_whole_file() {
        let content = "video bytes ".repeat(250_000);
        let path = temp_video("heavensgate-upload-retry.mp4", &content);
        let mut server = mockito::Server::new_async().await;
        let url = server.url();
        server
            .mock("POST", "/api/desktop/start")
            .with_body(json!({ "id": "v1", "fileUrl": format!("{url}/r2/file"), "thumbnailUrl": format!("{url}/r2/thumb") }).to_string())
            .create_async()
            .await;
        let failed = server.mock("PUT", "/r2/file").match_body(content.as_str()).with_status(503).expect(1).create_async().await;
        let succeeded = server.mock("PUT", "/r2/file").match_body(content.as_str()).with_status(200).expect(1).create_async().await;
        server.mock("PUT", "/r2/thumb").with_status(200).create_async().await;
        server.mock("POST", "/api/desktop/confirm").with_body(r#"{"id":"v1","shareLink":"https://site/v/v1"}"#).create_async().await;

        let link = Site::new(&url).upload_video("tok.sig", &path, &video(content.len() as u64), vec![1, 2, 3], |_| {}).await;

        assert_eq!(link, Ok("https://site/v/v1".into()));
        failed.assert_async().await;
        succeeded.assert_async().await;
        std::fs::remove_file(path).unwrap();
    }

    #[tokio::test]
    async fn a_failed_thumbnail_put_says_so_without_retrying_or_confirming() {
        let path = temp_video("heavensgate-upload-403.mp4", "mp4");
        let mut server = mockito::Server::new_async().await;
        let url = server.url();
        server
            .mock("POST", "/api/desktop/start")
            .with_body(json!({ "id": "v1", "fileUrl": format!("{url}/r2/file"), "thumbnailUrl": format!("{url}/r2/thumb") }).to_string())
            .create_async()
            .await;
        server.mock("PUT", "/r2/file").with_status(200).create_async().await;
        let thumb_mock = server.mock("PUT", "/r2/thumb").with_status(403).expect(1).create_async().await;
        let confirm_mock = server.mock("POST", "/api/desktop/confirm").expect(0).create_async().await;

        let result = Site::new(&url).upload_video("tok.sig", &path, &video(3), vec![1, 2, 3], |_| {}).await;

        assert_eq!(result, Err(ApiError::Message("Upload failed (HTTP 403 Forbidden). Please try again.".into())));
        thumb_mock.assert_async().await;
        confirm_mock.assert_async().await;
        std::fs::remove_file(path).unwrap();
    }

    #[tokio::test]
    async fn a_second_r2_server_error_on_the_thumbnail_is_shown() {
        let path = temp_video("heavensgate-upload-503.mp4", "mp4");
        let mut server = mockito::Server::new_async().await;
        let url = server.url();
        server
            .mock("POST", "/api/desktop/start")
            .with_body(json!({ "id": "v1", "fileUrl": format!("{url}/r2/file"), "thumbnailUrl": format!("{url}/r2/thumb") }).to_string())
            .create_async()
            .await;
        server.mock("PUT", "/r2/file").with_status(200).create_async().await;
        let thumb_mock = server.mock("PUT", "/r2/thumb").with_status(503).expect(2).create_async().await;

        let result = Site::new(&url).upload_video("tok.sig", &path, &video(3), vec![1, 2, 3], |_| {}).await;

        assert_eq!(result, Err(ApiError::Message("Upload failed (HTTP 503 Service Unavailable). Please try again.".into())));
        thumb_mock.assert_async().await;
        std::fs::remove_file(path).unwrap();
    }

    #[tokio::test]
    async fn limits_are_read_from_the_site_with_the_app_version() {
        let mut server = mockito::Server::new_async().await;
        let mock = server
            .mock("GET", "/api/desktop/limits")
            .match_header("x-desktop-app-version", env!("CARGO_PKG_VERSION"))
            .with_body(r#"{"maxBytes":2000000000,"maxSeconds":null}"#)
            .create_async()
            .await;

        assert_eq!(Site::new(server.url()).limits().await, Ok(Limits { max_bytes: 2_000_000_000, max_seconds: None }));
        mock.assert_async().await;
    }

    #[tokio::test]
    async fn limits_the_site_lacks_say_so_without_blaming_the_video() {
        let mut server = mockito::Server::new_async().await;
        server.mock("GET", "/api/desktop/limits").with_status(404).create_async().await;

        assert_eq!(
            Site::new(server.url()).limits().await,
            Err("Heavensgate couldn't say how large or long a Video may be (404 Not Found).".into())
        );
    }

    #[tokio::test]
    async fn an_ended_session_asks_to_sign_in_again() {
        let path = temp_video("heavensgate-upload-401.mp4", "mp4");
        let mut server = mockito::Server::new_async().await;
        server.mock("POST", "/api/desktop/start").with_status(401).create_async().await;

        assert_eq!(
            Site::new(server.url()).upload_video("tok.sig", &path, &video(3), vec![1], |_| {}).await,
            Err(ApiError::SignInAgain)
        );
        std::fs::remove_file(path).unwrap();
    }

    #[tokio::test]
    async fn a_refusal_shows_the_sites_reason_without_being_mistaken_for_sign_in_again() {
        let path = temp_video("heavensgate-upload-refusal.mp4", "mp4");
        let mut server = mockito::Server::new_async().await;
        server
            .mock("POST", "/api/desktop/start")
            .with_status(426)
            .with_body(r#"{"error":"Download the new version from Settings."}"#)
            .create_async()
            .await;

        assert_eq!(
            Site::new(server.url()).upload_video("tok.sig", &path, &video(3), vec![1], |_| {}).await,
            Err(ApiError::Message("Download the new version from Settings.".into()))
        );

        let mut tricky = mockito::Server::new_async().await;
        tricky
            .mock("POST", "/api/desktop/start")
            .with_status(400)
            .with_body(r#"{"error":"Sign in again."}"#)
            .create_async()
            .await;

        assert_eq!(
            Site::new(tricky.url()).upload_video("tok.sig", &path, &video(3), vec![1], |_| {}).await,
            Err(ApiError::Message(SIGN_IN_AGAIN.into()))
        );
        std::fs::remove_file(path).unwrap();
    }

    #[tokio::test]
    async fn an_unreachable_site_says_so() {
        // Port 9 (discard) on localhost refuses connections.
        assert_eq!(
            Site::new("http://127.0.0.1:9").username("tok").await,
            Err("Couldn't reach Heavensgate at http://127.0.0.1:9. Check your connection and try again.".into())
        );
    }

    #[tokio::test]
    async fn a_hand_off_returns_the_token_the_browser_opens() {
        let mut server = mockito::Server::new_async().await;
        let mock = server
            .mock("POST", "/api/auth/desktop/hand-off")
            .match_header("authorization", "Bearer tok.sig")
            .with_body(r#"{"token":"On-ce_9"}"#)
            .create_async()
            .await;

        let link = Site::new(server.url()).hand_off("tok.sig").await;

        mock.assert_async().await;
        assert_eq!(link, Ok(format!("{}/api/auth/desktop/open?token=On-ce_9", server.url())));
    }

    #[tokio::test]
    async fn a_hand_off_on_an_ended_session_asks_to_sign_in_again() {
        let mut server = mockito::Server::new_async().await;
        server.mock("POST", "/api/auth/desktop/hand-off").with_status(401).create_async().await;

        assert_eq!(Site::new(server.url()).hand_off("tok.sig").await, Err(ApiError::SignInAgain));
    }

    #[tokio::test]
    async fn a_hand_off_token_with_characters_a_url_would_misread_is_refused() {
        let mut server = mockito::Server::new_async().await;
        server.mock("POST", "/api/auth/desktop/hand-off").with_body(r#"{"token":"a&calc"}"#).create_async().await;

        assert_eq!(Site::new(server.url()).hand_off("tok.sig").await, Err(ApiError::Message(UNEXPECTED.into())));
    }

    #[tokio::test]
    async fn a_hand_off_the_site_refuses_says_so() {
        let mut server = mockito::Server::new_async().await;
        server.mock("POST", "/api/auth/desktop/hand-off").with_status(500).create_async().await;

        assert_eq!(
            Site::new(server.url()).hand_off("tok.sig").await,
            Err(ApiError::Message("Heavensgate couldn't open Your Videos (500 Internal Server Error).".into()))
        );
    }
}
