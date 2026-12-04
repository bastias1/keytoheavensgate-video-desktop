//! Calls to the Heavensgate site. Each takes the site's base URL, so tests can point it at a mock server.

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

const UNEXPECTED: &str = "Heavensgate sent an unexpected reply.";

#[derive(Deserialize)]
struct User {
    username: String,
}

#[derive(Deserialize)]
struct SessionBody {
    user: User,
}

/// A client that sends `X-Desktop-App-Version` with every request, so the site can refuse outdated apps.
fn client() -> Client {
    let mut headers = header::HeaderMap::new();
    headers.insert("x-desktop-app-version", header::HeaderValue::from_static(env!("CARGO_PKG_VERSION")));
    Client::builder().default_headers(headers).build().expect("static client config is valid")
}

/// Sends the request; a connection failure names the site it tried, and the cause goes to the dev console.
async fn send(site: &str, request: reqwest::RequestBuilder) -> Result<Response, String> {
    request.send().await.map_err(|e| {
        eprintln!("request to {site} failed: {e:?}");
        format!("Couldn't reach Heavensgate at {site}. Check your connection and try again.")
    })
}

/// Signs in like the website's form does; returns the session token and the username.
pub async fn sign_in(site: &str, username: &str, password: &str, remember: bool) -> Result<(String, String), String> {
    let body = json!({ "username": username, "password": password, "rememberMe": remember });
    let res = send(site, client().post(format!("{site}/api/auth/sign-in/username")).json(&body)).await?;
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
pub async fn username(site: &str, token: &str) -> Result<Option<String>, String> {
    let res = send(site, client().get(format!("{site}/api/auth/get-session")).bearer_auth(token)).await?;
    if !res.status().is_success() {
        return Err(format!("Heavensgate couldn't check your session ({}).", res.status()));
    }
    let session: Option<SessionBody> = res.json().await.map_err(|_| UNEXPECTED)?;
    Ok(session.map(|s| s.user.username))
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
pub struct Started {
    pub id: String,
    pub file_url: String,
    pub thumbnail_url: String,
}

/// The error for a 401 (no session, or it ended): the front end compares against it to show the log-in form.
pub const SIGN_IN_AGAIN: &str = "Sign in again.";

#[derive(Deserialize)]
struct Refusal {
    error: String,
}

/// Posts to the upload API and reads its JSON reply.
async fn upload_api<T: for<'de> Deserialize<'de>>(site: &str, path: &str, token: &str, body: &impl Serialize) -> Result<T, String> {
    let res = send(site, client().post(format!("{site}/api/desktop/{path}")).bearer_auth(token).json(body)).await?;
    reply(res, "Heavensgate couldn't take the Video").await
}

/// Reads an upload API reply; a refusal becomes the site's `{ error }` message, any other failure `failed (status).`
async fn reply<T: for<'de> Deserialize<'de>>(res: Response, failed: &str) -> Result<T, String> {
    let status = res.status();
    if status == StatusCode::UNAUTHORIZED {
        return Err(SIGN_IN_AGAIN.into());
    }
    if !status.is_success() {
        return Err(match res.json::<Refusal>().await {
            Ok(refusal) => refusal.error,
            Err(_) => format!("{failed} ({status})."),
        });
    }
    res.json().await.map_err(|_| UNEXPECTED.into())
}

/// The site's Upload Limits (its ADR 0006); `max_seconds` is None while there is no length limit.
#[derive(Serialize, Deserialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Limits {
    pub max_bytes: u64,
    pub max_seconds: Option<f64>,
}

/// Asks the site for the Upload Limits; needs no session.
pub async fn limits(site: &str) -> Result<Limits, String> {
    let res = send(site, client().get(format!("{site}/api/desktop/limits"))).await?;
    reply(res, "Heavensgate couldn't say how large or long a Video may be").await
}

/// Declares the Video; the site checks it and signs the upload URLs.
pub async fn start(site: &str, token: &str, upload: &Upload) -> Result<Started, String> {
    upload_api(site, "start", token, upload).await
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Confirmed {
    share_link: String,
}

/// Tells the site the upload finished; returns the new Video's Share Link.
pub async fn confirm(site: &str, token: &str, id: &str, upload: &Upload) -> Result<String, String> {
    let confirmed: Confirmed = upload_api(site, "confirm", token, &json!({ "id": id, "upload": upload })).await?;
    Ok(confirmed.share_link)
}

/// PUTs to a signed R2 URL. It's signed with the exact length, so Content-Length is set even for a streamed body.
/// A 5xx is tried once more, with a fresh body from `body`: R2 has passing outages where Cloudflare says a retry
/// is likely to work.
async fn put<F: Future<Output = Result<Body, String>>>(
    url: &str,
    content_type: &str,
    length: u64,
    body: impl Fn() -> F,
) -> Result<(), String> {
    let mut retried = false;
    loop {
        let res = Client::new()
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
pub async fn put_file(url: &str, path: &Path, on_progress: impl Fn(u64) + Send + Sync + 'static) -> Result<(), String> {
    let length = tokio::fs::metadata(path).await.map_err(|e| format!("Couldn't read the Video: {e}"))?.len();
    let on_progress = Arc::new(on_progress);
    put(url, "video/mp4", length, || async {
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
pub async fn put_bytes(url: &str, bytes: Vec<u8>, content_type: &str) -> Result<(), String> {
    put(url, content_type, bytes.len() as u64, || async { Ok(bytes.clone().into()) }).await
}

/// Ends the session on the site.
pub async fn sign_out(site: &str, token: &str) -> Result<(), String> {
    send(site, client().post(format!("{site}/api/auth/sign-out")).bearer_auth(token).json(&json!({}))).await?;
    Ok(())
}

#[derive(Deserialize)]
struct HandOff {
    token: String,
}

/// The link that signs a browser in as this session's User: its token works once, within a minute (the site's ADR 0005).
pub async fn hand_off(site: &str, token: &str) -> Result<String, String> {
    let res = send(site, client().post(format!("{site}/api/auth/desktop/hand-off")).bearer_auth(token)).await?;
    match res.status() {
        StatusCode::UNAUTHORIZED => return Err(SIGN_IN_AGAIN.into()),
        status if !status.is_success() => return Err(format!("Heavensgate couldn't open Your Videos ({status}).")),
        _ => {}
    }
    let handed: HandOff = res.json().await.map_err(|_| UNEXPECTED)?;
    // It goes into a URL handed to Windows to open, so only the URL-safe characters the site makes tokens from.
    if handed.token.is_empty() || !handed.token.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return Err(UNEXPECTED.into());
    }
    Ok(format!("{site}/api/auth/desktop/open?token={}", handed.token))
}

#[cfg(test)]
mod tests {
    use super::*;
    use mockito::Matcher;

    #[tokio::test]
    async fn sign_in_sends_the_app_version_and_returns_the_token_and_username() {
        let mut site = mockito::Server::new_async().await;
        let mock = site
            .mock("POST", "/api/auth/sign-in/username")
            .match_header("x-desktop-app-version", env!("CARGO_PKG_VERSION"))
            .match_body(Matcher::Json(json!({ "username": "ayrton", "password": "pw", "rememberMe": true })))
            .with_header("set-auth-token", "tok.sig")
            .with_body(r#"{"token":"tok","user":{"id":"u1","username":"ayrton"}}"#)
            .create_async()
            .await;

        let signed_in = sign_in(&site.url(), "ayrton", "pw", true).await;

        mock.assert_async().await;
        assert_eq!(signed_in, Ok(("tok.sig".into(), "ayrton".into())));
    }

    #[tokio::test]
    async fn a_wrong_password_gets_the_websites_message() {
        let mut site = mockito::Server::new_async().await;
        site.mock("POST", "/api/auth/sign-in/username").with_status(401).create_async().await;

        assert_eq!(sign_in(&site.url(), "ayrton", "nope", false).await, Err("Wrong username or password.".into()));
    }

    #[tokio::test]
    async fn an_invalid_username_also_gets_the_websites_message() {
        let mut site = mockito::Server::new_async().await;
        site.mock("POST", "/api/auth/sign-in/username").with_status(422).create_async().await;

        assert_eq!(sign_in(&site.url(), "a b", "pw", false).await, Err("Wrong username or password.".into()));
    }

    #[tokio::test]
    async fn sign_out_ends_the_session_on_the_site() {
        let mut site = mockito::Server::new_async().await;
        let mock = site
            .mock("POST", "/api/auth/sign-out")
            .match_header("authorization", "Bearer tok.sig")
            .create_async()
            .await;

        sign_out(&site.url(), "tok.sig").await.unwrap();

        mock.assert_async().await;
    }

    #[tokio::test]
    async fn an_ended_session_has_no_username() {
        let mut site = mockito::Server::new_async().await;
        site.mock("GET", "/api/auth/get-session")
            .match_header("authorization", "Bearer tok.sig")
            .with_body("null")
            .create_async()
            .await;

        assert_eq!(username(&site.url(), "tok.sig").await, Ok(None));
    }

    fn video() -> Upload {
        Upload { title: "Ace clutch".into(), size: 1234, width: 1920, height: 1080, duration: 20.5 }
    }

    #[tokio::test]
    async fn start_declares_the_video_with_the_token_and_returns_where_to_put_it() {
        let mut site = mockito::Server::new_async().await;
        let mock = site
            .mock("POST", "/api/desktop/start")
            .match_header("authorization", "Bearer tok.sig")
            .match_header("x-desktop-app-version", env!("CARGO_PKG_VERSION"))
            .match_body(Matcher::Json(
                json!({ "title": "Ace clutch", "size": 1234, "width": 1920, "height": 1080, "duration": 20.5 }),
            ))
            .with_body(r#"{"id":"v1","fileUrl":"https://r2/file","thumbnailUrl":"https://r2/thumb"}"#)
            .create_async()
            .await;

        let started = start(&site.url(), "tok.sig", &video()).await.unwrap();

        mock.assert_async().await;
        assert_eq!((started.id.as_str(), started.file_url.as_str(), started.thumbnail_url.as_str()), ("v1", "https://r2/file", "https://r2/thumb"));
    }

    #[tokio::test]
    async fn confirm_returns_the_share_link() {
        let mut site = mockito::Server::new_async().await;
        let mock = site
            .mock("POST", "/api/desktop/confirm")
            .match_header("authorization", "Bearer tok.sig")
            .match_body(Matcher::PartialJson(json!({ "id": "v1", "upload": { "title": "Ace clutch", "size": 1234 } })))
            .with_body(r#"{"id":"v1","shareLink":"https://site/v/v1"}"#)
            .create_async()
            .await;

        let link = confirm(&site.url(), "tok.sig", "v1", &video()).await;

        mock.assert_async().await;
        assert_eq!(link, Ok("https://site/v/v1".into()));
    }

    #[tokio::test]
    async fn put_file_streams_the_file_with_its_length_and_reports_progress() {
        let content = "video bytes ".repeat(250_000); // 3 MB, so several chunks
        let path = std::env::temp_dir().join("heavensgate-put-test.mp4");
        std::fs::write(&path, &content).unwrap();
        let mut r2 = mockito::Server::new_async().await;
        let mock = r2
            .mock("PUT", "/file")
            .match_header("content-type", "video/mp4")
            .match_header("content-length", content.len().to_string().as_str())
            .match_body(content.as_str())
            .create_async()
            .await;
        let sent = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
        let progress = sent.clone();

        put_file(&format!("{}/file", r2.url()), &path, move |bytes| progress.lock().unwrap().push(bytes)).await.unwrap();

        mock.assert_async().await;
        let sent = sent.lock().unwrap().clone();
        assert!(sent.len() > 1 && sent.is_sorted());
        assert_eq!(sent.last(), Some(&(content.len() as u64)));
        std::fs::remove_file(path).unwrap();
    }

    #[tokio::test]
    async fn a_failed_put_says_so_without_retrying() {
        let mut r2 = mockito::Server::new_async().await;
        let mock = r2.mock("PUT", "/thumb").with_status(403).expect(1).create_async().await;

        assert_eq!(
            put_bytes(&format!("{}/thumb", r2.url()), vec![1, 2, 3], "image/jpeg").await,
            Err("Upload failed (HTTP 403 Forbidden). Please try again.".into())
        );
        mock.assert_async().await;
    }

    #[tokio::test]
    async fn an_r2_server_error_is_retried_once_with_the_whole_file() {
        let content = "video bytes ".repeat(250_000);
        let path = std::env::temp_dir().join("heavensgate-retry-test.mp4");
        std::fs::write(&path, &content).unwrap();
        let mut r2 = mockito::Server::new_async().await;
        let failed = r2.mock("PUT", "/file").match_body(content.as_str()).with_status(503).expect(1).create_async().await;
        let succeeded = r2.mock("PUT", "/file").match_body(content.as_str()).with_status(200).expect(1).create_async().await;

        assert_eq!(put_file(&format!("{}/file", r2.url()), &path, |_| {}).await, Ok(()));
        failed.assert_async().await;
        succeeded.assert_async().await;
        std::fs::remove_file(path).unwrap();
    }

    #[tokio::test]
    async fn a_second_r2_server_error_is_shown() {
        let mut r2 = mockito::Server::new_async().await;
        let mock = r2.mock("PUT", "/thumb").with_status(503).expect(2).create_async().await;

        assert_eq!(
            put_bytes(&format!("{}/thumb", r2.url()), vec![1, 2, 3], "image/jpeg").await,
            Err("Upload failed (HTTP 503 Service Unavailable). Please try again.".into())
        );
        mock.assert_async().await;
    }

    #[tokio::test]
    async fn limits_are_read_from_the_site_with_the_app_version() {
        let mut site = mockito::Server::new_async().await;
        let mock = site
            .mock("GET", "/api/desktop/limits")
            .match_header("x-desktop-app-version", env!("CARGO_PKG_VERSION"))
            .with_body(r#"{"maxBytes":2000000000,"maxSeconds":null}"#)
            .create_async()
            .await;

        assert_eq!(limits(&site.url()).await, Ok(Limits { max_bytes: 2_000_000_000, max_seconds: None }));
        mock.assert_async().await;
    }

    #[tokio::test]
    async fn limits_the_site_lacks_say_so_without_blaming_the_video() {
        let mut site = mockito::Server::new_async().await;
        site.mock("GET", "/api/desktop/limits").with_status(404).create_async().await;

        assert_eq!(limits(&site.url()).await, Err("Heavensgate couldn't say how large or long a Video may be (404 Not Found).".into()));
    }

    #[tokio::test]
    async fn an_ended_session_asks_to_sign_in_again() {
        let mut site = mockito::Server::new_async().await;
        site.mock("POST", "/api/desktop/start").with_status(401).create_async().await;

        assert_eq!(start(&site.url(), "tok.sig", &video()).await.err(), Some(SIGN_IN_AGAIN.into()));
    }

    #[tokio::test]
    async fn a_refusal_shows_the_sites_reason() {
        let mut site = mockito::Server::new_async().await;
        site.mock("POST", "/api/desktop/start")
            .with_status(426)
            .with_body(r#"{"error":"Download the new version from Settings."}"#)
            .create_async()
            .await;

        assert_eq!(start(&site.url(), "tok.sig", &video()).await.err(), Some("Download the new version from Settings.".into()));
    }

    #[tokio::test]
    async fn an_unreachable_site_says_so() {
        // Port 9 (discard) on localhost refuses connections.
        assert_eq!(
            username("http://127.0.0.1:9", "tok").await,
            Err("Couldn't reach Heavensgate at http://127.0.0.1:9. Check your connection and try again.".into())
        );
    }

    #[tokio::test]
    async fn a_hand_off_returns_the_token_the_browser_opens() {
        let mut site = mockito::Server::new_async().await;
        let mock = site
            .mock("POST", "/api/auth/desktop/hand-off")
            .match_header("authorization", "Bearer tok.sig")
            .with_body(r#"{"token":"On-ce_9"}"#)
            .create_async()
            .await;

        let link = hand_off(&site.url(), "tok.sig").await;

        mock.assert_async().await;
        assert_eq!(link, Ok(format!("{}/api/auth/desktop/open?token=On-ce_9", site.url())));
    }

    #[tokio::test]
    async fn a_hand_off_on_an_ended_session_asks_to_sign_in_again() {
        let mut site = mockito::Server::new_async().await;
        site.mock("POST", "/api/auth/desktop/hand-off").with_status(401).create_async().await;

        assert_eq!(hand_off(&site.url(), "tok.sig").await, Err(SIGN_IN_AGAIN.into()));
    }

    #[tokio::test]
    async fn a_hand_off_token_with_characters_a_url_would_misread_is_refused() {
        let mut site = mockito::Server::new_async().await;
        site.mock("POST", "/api/auth/desktop/hand-off").with_body(r#"{"token":"a&calc"}"#).create_async().await;

        assert_eq!(hand_off(&site.url(), "tok.sig").await, Err(UNEXPECTED.into()));
    }

    #[tokio::test]
    async fn a_hand_off_the_site_refuses_says_so() {
        let mut site = mockito::Server::new_async().await;
        site.mock("POST", "/api/auth/desktop/hand-off").with_status(500).create_async().await;

        assert_eq!(
            hand_off(&site.url(), "tok.sig").await,
            Err("Heavensgate couldn't open Your Videos (500 Internal Server Error).".into())
        );
    }
}
