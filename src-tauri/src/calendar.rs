//! Google Calendar API v3 events.list (read-only).

use crate::auth::{access_token, AuthState};
use serde_json::Value;

const FIELDS: &str = "items(id,status,summary,location,description,start,end),nextPageToken";

/// Fetch events for [time_min, time_max) from every calendar listed in config.json.
/// Returns slimmed raw events; normalisation happens in the frontend.
#[tauri::command]
pub async fn fetch_events(
    state: tauri::State<'_, AuthState>,
    time_min: String,
    time_max: String,
) -> Result<Vec<Value>, String> {
    let cfg = crate::store::read_config();
    let calendars: Vec<String> = cfg
        .get("calendars")
        .and_then(|v| v.as_array())
        .map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect())
        .filter(|v: &Vec<String>| !v.is_empty())
        .unwrap_or_else(|| vec!["primary".into()]);

    let mut out = Vec::new();
    for cal in calendars {
        let mut items = fetch_one(&state, &cal, &time_min, &time_max).await?;
        out.append(&mut items);
    }
    Ok(out)
}

async fn fetch_one(state: &AuthState, cal: &str, tmin: &str, tmax: &str) -> Result<Vec<Value>, String> {
    let url = format!(
        "https://www.googleapis.com/calendar/v3/calendars/{}/events",
        url::form_urlencoded::byte_serialize(cal.as_bytes()).collect::<String>()
    );
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(20))
        .build()
        .map_err(|e| e.to_string())?;
    let mut force = false;
    for _attempt in 0..2 {
        let token = access_token(state, force).await?;
        let resp = client
            .get(&url)
            .bearer_auth(&token)
            .query(&[
                ("timeMin", tmin),
                ("timeMax", tmax),
                ("singleEvents", "true"),
                ("orderBy", "startTime"),
                ("maxResults", "250"),
                ("fields", FIELDS),
            ])
            .send()
            .await
            .map_err(|e| format!("NETWORK: {e}"))?;
        let status = resp.status().as_u16();
        if status == 401 {
            force = true;
            continue;
        }
        if status == 403 {
            let body = resp.text().await.unwrap_or_default();
            if body.contains("insufficient") {
                return Err(crate::auth::E_NEED_AUTH.into());
            }
            return Err(format!("HTTP 403"));
        }
        if !(200..300).contains(&status) {
            return Err(format!("HTTP {status}"));
        }
        let v: Value = resp.json().await.map_err(|e| e.to_string())?;
        let items = v.get("items").and_then(|x| x.as_array()).cloned().unwrap_or_default();
        return Ok(items
            .into_iter()
            .filter(|e| e.get("status").and_then(|s| s.as_str()) != Some("cancelled"))
            .filter(|e| e.pointer("/start/dateTime").is_some())
            .map(|e| {
                serde_json::json!({
                    "id": e.get("id"),
                    "summary": e.get("summary").cloned().unwrap_or(Value::from("")),
                    "location": e.get("location").cloned().unwrap_or(Value::from("")),
                    "description": e.get("description").cloned().unwrap_or(Value::from("")),
                    "start": e.pointer("/start/dateTime"),
                    "end": e.pointer("/end/dateTime"),
                })
            })
            .collect());
    }
    Err(crate::auth::E_NEED_AUTH.into())
}
