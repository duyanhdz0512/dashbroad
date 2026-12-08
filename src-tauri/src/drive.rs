//! Sync file in the user's Google Drive appDataFolder (hidden, private to this app).
//! The merge itself happens in the frontend (src/core.js mergeSync); this module only moves bytes.

use crate::auth::{access_token, AuthState};
use serde_json::{json, Value};
use std::time::Duration;

const FILE_NAME: &str = "daily-dashboard-sync.json";
pub const E_NEED_SCOPE: &str = "NEED_SCOPE";

fn http() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|e| e.to_string())
}

/// Sends a request built by `make`, refreshing the token once on 401.
async fn send<F>(state: &AuthState, make: F) -> Result<reqwest::Response, String>
where
    F: Fn(&reqwest::Client, &str) -> reqwest::RequestBuilder,
{
    let client = http()?;
    let mut force = false;
    for _ in 0..2 {
        let token = access_token(state, force).await?;
        let resp = make(&client, &token).send().await.map_err(|e| format!("NETWORK: {e}"))?;
        match resp.status().as_u16() {
            401 => force = true,
            403 => {
                let body = resp.text().await.unwrap_or_default();
                // Token granted before Drive sync existed: user must sign in again to add drive.appdata.
                if body.contains("insufficient") || body.contains("ACCESS_TOKEN_SCOPE_INSUFFICIENT") {
                    return Err(E_NEED_SCOPE.into());
                }
                return Err("HTTP 403".into());
            }
            s if (200..300).contains(&s) => return Ok(resp),
            s => return Err(format!("HTTP {s}")),
        }
    }
    Err(crate::auth::E_NEED_AUTH.into())
}

#[derive(serde::Serialize)]
pub struct Remote {
    id: String,
    data: Value,
}

/// Returns every sync file found (normally one; two if two devices created it at the same time).
#[tauri::command]
pub async fn drive_pull(state: tauri::State<'_, AuthState>) -> Result<Vec<Remote>, String> {
    let q = format!("name = '{FILE_NAME}' and trashed = false");
    let resp = send(&state, |c, t| {
        c.get("https://www.googleapis.com/drive/v3/files")
            .bearer_auth(t)
            .query(&[
                ("spaces", "appDataFolder"),
                ("q", q.as_str()),
                ("fields", "files(id,createdTime)"),
                ("orderBy", "createdTime"),
                ("pageSize", "10"),
            ])
    })
    .await?;
    let list: Value = resp.json().await.map_err(|e| e.to_string())?;
    let mut out = Vec::new();
    for f in list["files"].as_array().cloned().unwrap_or_default() {
        let Some(id) = f["id"].as_str().map(String::from) else { continue };
        let url = format!("https://www.googleapis.com/drive/v3/files/{id}");
        let r = send(&state, |c, t| c.get(&url).bearer_auth(t).query(&[("alt", "media")])).await?;
        let text = r.text().await.map_err(|e| e.to_string())?;
        let data = serde_json::from_str(&text).unwrap_or(Value::Null);
        out.push(Remote { id, data });
    }
    Ok(out)
}

/// Overwrites the sync file (`file_id`) or creates it. Returns the file id.
#[tauri::command]
pub async fn drive_push(
    state: tauri::State<'_, AuthState>,
    file_id: Option<String>,
    data: Value,
) -> Result<String, String> {
    let body = serde_json::to_vec(&data).map_err(|e| e.to_string())?;
    if let Some(id) = file_id {
        let url = format!("https://www.googleapis.com/upload/drive/v3/files/{id}");
        send(&state, |c, t| {
            c.patch(&url)
                .bearer_auth(t)
                .query(&[("uploadType", "media")])
                .header("Content-Type", "application/json")
                .body(body.clone())
        })
        .await?;
        return Ok(id);
    }
    let boundary = "dd-sync-boundary-7f3a";
    let meta = json!({ "name": FILE_NAME, "parents": ["appDataFolder"], "mimeType": "application/json" });
    let mut multipart = Vec::new();
    multipart.extend_from_slice(format!("--{boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n{meta}\r\n--{boundary}\r\nContent-Type: application/json\r\n\r\n").as_bytes());
    multipart.extend_from_slice(&body);
    multipart.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());
    let resp = send(&state, |c, t| {
        c.post("https://www.googleapis.com/upload/drive/v3/files")
            .bearer_auth(t)
            .query(&[("uploadType", "multipart"), ("fields", "id")])
            .header("Content-Type", format!("multipart/related; boundary={boundary}"))
            .body(multipart.clone())
    })
    .await?;
    let v: Value = resp.json().await.map_err(|e| e.to_string())?;
    v["id"].as_str().map(String::from).ok_or_else(|| "Drive returned no id".into())
}
