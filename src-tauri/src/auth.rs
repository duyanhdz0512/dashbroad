//! Google OAuth 2.0 for installed apps: loopback redirect + PKCE.
//! The refresh token lives in the OS credential store (Windows Credential Manager).

use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use rand::{distributions::Alphanumeric, Rng};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::io::{Read, Write};
use std::net::TcpListener;
use std::time::{Duration, Instant};
use tokio::sync::Mutex;

/// Calendar read-only + a private app folder in Drive for syncing ticks between devices.
const SCOPE: &str = "https://www.googleapis.com/auth/calendar.readonly https://www.googleapis.com/auth/drive.appdata";
const AUTH_URL: &str = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL: &str = "https://oauth2.googleapis.com/token";
#[cfg(desktop)]
const KR_SERVICE: &str = "DailyDashboard";
#[cfg(desktop)]
const KR_USER: &str = "google-refresh-token";

/// Error codes understood by the frontend.
pub const E_NO_CLIENT: &str = "NO_CLIENT";
pub const E_NEED_AUTH: &str = "NEED_AUTH";

#[derive(Default)]
pub struct AuthState {
    access: Mutex<Option<(String, Instant)>>,
}

#[derive(Deserialize, Clone)]
pub struct ClientCfg {
    pub client_id: String,
    pub client_secret: Option<String>,
}

fn client_path() -> std::path::PathBuf {
    crate::data_root().join("google_client.json")
}

/// Accepts the JSON downloaded from Google Cloud Console ({"installed": {...}})
/// or a bare {"client_id": "...", "client_secret": "..."}.
fn parse_client(text: &str) -> Result<ClientCfg, String> {
    let v: serde_json::Value = serde_json::from_str(text).map_err(|e| format!("Invalid JSON: {e}"))?;
    let inner = v.get("installed").or_else(|| v.get("web")).unwrap_or(&v);
    let cfg: ClientCfg = serde_json::from_value(inner.clone()).map_err(|_| "client_id missing".to_string())?;
    if cfg.client_id.trim().is_empty() {
        return Err("client_id missing".into());
    }
    Ok(cfg)
}

pub fn load_client() -> Result<ClientCfg, String> {
    let text = std::fs::read_to_string(client_path()).map_err(|_| E_NO_CLIENT.to_string())?;
    parse_client(&text)
}

// ---------- refresh-token storage ----------

fn token_fallback_path() -> std::path::PathBuf {
    crate::data_root().join(".token")
}

#[cfg(desktop)]
fn kr_set(token: &str) -> Result<(), String> {
    keyring::Entry::new(KR_SERVICE, KR_USER).and_then(|e| e.set_password(token)).map_err(|e| e.to_string())
}
#[cfg(desktop)]
fn kr_get() -> Option<String> {
    keyring::Entry::new(KR_SERVICE, KR_USER).and_then(|e| e.get_password()).ok()
}
#[cfg(desktop)]
fn kr_clear() {
    if let Ok(e) = keyring::Entry::new(KR_SERVICE, KR_USER) {
        let _ = e.delete_credential();
    }
}
// Android/iOS: the token file lives in the app's private storage (sandboxed per app).
#[cfg(mobile)]
fn kr_set(_: &str) -> Result<(), String> { Err("no keyring".into()) }
#[cfg(mobile)]
fn kr_get() -> Option<String> { None }
#[cfg(mobile)]
fn kr_clear() {}

fn save_refresh(token: &str) -> Result<(), String> {
    match kr_set(token) {
        Ok(()) => Ok(()),
        Err(e) => {
            // Only used when the OS has no usable credential store (e.g. headless Linux).
            if cfg!(windows) {
                return Err(format!("Credential Manager: {e}"));
            }
            std::fs::write(token_fallback_path(), token).map_err(|e| e.to_string())
        }
    }
}

fn load_refresh() -> Option<String> {
    if let Some(p) = kr_get() {
        return Some(p);
    }
    if cfg!(windows) {
        return None;
    }
    std::fs::read_to_string(token_fallback_path()).ok().filter(|s| !s.is_empty())
}

fn clear_refresh() {
    kr_clear();
    let _ = std::fs::remove_file(token_fallback_path());
}

// ---------- commands ----------

#[derive(serde::Serialize)]
pub struct Status {
    has_client: bool,
    signed_in: bool,
    client_path: String,
}

#[tauri::command]
pub fn auth_status() -> Status {
    Status {
        has_client: load_client().is_ok(),
        signed_in: load_refresh().is_some(),
        client_path: client_path().display().to_string(),
    }
}

#[tauri::command]
pub fn import_client_json(text: String) -> Result<(), String> {
    parse_client(&text)?;
    std::fs::write(client_path(), text).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn auth_logout(state: tauri::State<'_, AuthState>) -> Result<(), String> {
    clear_refresh();
    *state.access.lock().await = None;
    Ok(())
}

#[derive(Deserialize)]
struct TokenResp {
    access_token: String,
    expires_in: Option<u64>,
    refresh_token: Option<String>,
}

fn http() -> reqwest::Client {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .build()
        .expect("http client")
}

#[tauri::command]
pub async fn auth_login(app: tauri::AppHandle, state: tauri::State<'_, AuthState>) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let client = load_client()?;
    let verifier: String = rand::thread_rng().sample_iter(&Alphanumeric).take(64).map(char::from).collect();
    let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
    let csrf: String = rand::thread_rng().sample_iter(&Alphanumeric).take(24).map(char::from).collect();

    let listener = TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let redirect = format!("http://127.0.0.1:{port}");

    let mut url = url::Url::parse(AUTH_URL).unwrap();
    url.query_pairs_mut()
        .append_pair("client_id", &client.client_id)
        .append_pair("redirect_uri", &redirect)
        .append_pair("response_type", "code")
        .append_pair("scope", SCOPE)
        .append_pair("code_challenge", &challenge)
        .append_pair("code_challenge_method", "S256")
        .append_pair("state", &csrf)
        .append_pair("access_type", "offline")
        .append_pair("prompt", "consent");
    app.opener().open_url(url.as_str(), None::<&str>).map_err(|e| e.to_string())?;

    let csrf2 = csrf.clone();
    let code = tauri::async_runtime::spawn_blocking(move || wait_for_code(listener, &csrf2))
        .await
        .map_err(|e| e.to_string())??;

    let mut form = vec![
        ("code", code.as_str()),
        ("client_id", client.client_id.as_str()),
        ("redirect_uri", redirect.as_str()),
        ("grant_type", "authorization_code"),
        ("code_verifier", verifier.as_str()),
    ];
    if let Some(s) = client.client_secret.as_deref() {
        form.push(("client_secret", s));
    }
    let resp = http().post(TOKEN_URL).form(&form).send().await.map_err(|e| format!("NETWORK: {e}"))?;
    if !resp.status().is_success() {
        let body = resp.text().await.unwrap_or_default();
        return Err(format!("Token exchange failed: {body}"));
    }
    let tok: TokenResp = resp.json().await.map_err(|e| e.to_string())?;
    let refresh = tok.refresh_token.ok_or("Google returned no refresh token")?;
    save_refresh(&refresh)?;
    *state.access.lock().await = Some((tok.access_token, Instant::now() + Duration::from_secs(tok.expires_in.unwrap_or(3600).saturating_sub(60))));
    Ok(())
}

/// Blocks (max 5 minutes) until the browser hits the loopback redirect.
fn wait_for_code(listener: TcpListener, csrf: &str) -> Result<String, String> {
    listener.set_nonblocking(true).map_err(|e| e.to_string())?;
    let deadline = Instant::now() + Duration::from_secs(300);
    loop {
        if Instant::now() > deadline {
            return Err("Sign-in timed out".into());
        }
        let (mut stream, _) = match listener.accept() {
            Ok(s) => s,
            Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                std::thread::sleep(Duration::from_millis(150));
                continue;
            }
            Err(e) => return Err(e.to_string()),
        };
        let _ = stream.set_nonblocking(false);
        let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
        let mut buf = [0u8; 4096];
        let n = stream.read(&mut buf).unwrap_or(0);
        let req = String::from_utf8_lossy(&buf[..n]);
        let path = req.split_whitespace().nth(1).unwrap_or("/");
        let parsed = url::Url::parse(&format!("http://localhost{path}")).ok();
        let q = |k: &str| parsed.as_ref().and_then(|u| u.query_pairs().find(|(kk, _)| kk == k).map(|(_, v)| v.to_string()));
        let (code, err, state) = (q("code"), q("error"), q("state"));
        if code.is_none() && err.is_none() {
            let _ = stream.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n");
            continue; // favicon etc.
        }
        let ok = code.is_some() && state.as_deref() == Some(csrf);
        let msg = if ok { "Signed in. You can close this tab and return to Daily Dashboard." } else { "Sign-in failed. Return to Daily Dashboard and try again." };
        let body = format!("<!doctype html><meta charset=utf-8><body style=\"font:16px system-ui;padding:40px\">{msg}</body>");
        let _ = stream.write_all(format!("HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).as_bytes());
        if let Some(e) = err {
            return Err(format!("Google sign-in: {e}"));
        }
        if !ok {
            return Err("Sign-in state mismatch".into());
        }
        return Ok(code.unwrap());
    }
}

/// Returns a valid access token, refreshing it when needed.
pub async fn access_token(state: &AuthState, force: bool) -> Result<String, String> {
    let mut guard = state.access.lock().await;
    if !force {
        if let Some((tok, exp)) = guard.as_ref() {
            if Instant::now() < *exp {
                return Ok(tok.clone());
            }
        }
    }
    let client = load_client()?;
    let refresh = load_refresh().ok_or(E_NEED_AUTH)?;
    let mut form = vec![
        ("refresh_token", refresh.as_str()),
        ("client_id", client.client_id.as_str()),
        ("grant_type", "refresh_token"),
    ];
    if let Some(s) = client.client_secret.as_deref() {
        form.push(("client_secret", s));
    }
    let resp = http().post(TOKEN_URL).form(&form).send().await.map_err(|e| format!("NETWORK: {e}"))?;
    let status = resp.status();
    if status.as_u16() == 400 || status.as_u16() == 401 {
        // invalid_grant: revoked or expired (7-day limit for apps in "Testing").
        clear_refresh();
        *guard = None;
        return Err(E_NEED_AUTH.into());
    }
    if !status.is_success() {
        return Err(format!("HTTP {}", status.as_u16()));
    }
    let tok: TokenResp = resp.json().await.map_err(|e| e.to_string())?;
    let exp = Instant::now() + Duration::from_secs(tok.expires_in.unwrap_or(3600).saturating_sub(60));
    *guard = Some((tok.access_token.clone(), exp));
    Ok(tok.access_token)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn parses_installed_json() {
        let c = parse_client(r#"{"installed":{"client_id":"abc.apps.googleusercontent.com","client_secret":"s"}}"#).unwrap();
        assert_eq!(c.client_id, "abc.apps.googleusercontent.com");
        assert_eq!(c.client_secret.as_deref(), Some("s"));
        assert!(parse_client(r#"{"installed":{}}"#).is_err());
        assert!(parse_client("nope").is_err());
    }
}
