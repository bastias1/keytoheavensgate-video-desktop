//! Calls to the Heavensgate site. Each takes the site's base URL, so tests can point it at a mock server.

use reqwest::{header, Client, Response, StatusCode};
use serde::Deserialize;
use serde_json::json;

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

/// Ends the session on the site.
pub async fn sign_out(site: &str, token: &str) -> Result<(), String> {
    send(site, client().post(format!("{site}/api/auth/sign-out")).bearer_auth(token).json(&json!({}))).await?;
    Ok(())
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

    #[tokio::test]
    async fn an_unreachable_site_says_so() {
        // Port 9 (discard) on localhost refuses connections.
        assert_eq!(
            username("http://127.0.0.1:9", "tok").await,
            Err("Couldn't reach Heavensgate at http://127.0.0.1:9. Check your connection and try again.".into())
        );
    }
}
