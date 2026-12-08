//! Local persistence: one JSON file per key under %APPDATA%/DailyDashboard/data/.
//! Keys look like `days/2026-12-07` or `deadlines/<id>`.

use serde_json::Value;
use std::path::PathBuf;

pub const DEFAULT_CONFIG: &str = include_str!("../default-config.json");

fn data_dir() -> PathBuf {
    crate::data_root().join("data")
}

fn valid_segment(s: &str) -> bool {
    !s.is_empty() && s.len() <= 80 && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

fn key_path(key: &str) -> Result<PathBuf, String> {
    let mut parts = key.splitn(2, '/');
    let (ns, id) = (parts.next().unwrap_or(""), parts.next().unwrap_or(""));
    if !matches!(ns, "days" | "deadlines" | "meta") || !valid_segment(id) {
        return Err(format!("BAD_KEY {key}"));
    }
    Ok(data_dir().join(ns).join(format!("{id}.json")))
}

#[tauri::command]
pub fn store_read(key: String) -> Result<Option<Value>, String> {
    let p = key_path(&key)?;
    match std::fs::read_to_string(&p) {
        Ok(t) => Ok(serde_json::from_str(&t).ok()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("READ {}", e.raw_os_error().unwrap_or(-1))),
    }
}

#[tauri::command]
pub fn store_write(key: String, value: Value) -> Result<(), String> {
    let p = key_path(&key)?;
    let dir = p.parent().unwrap();
    std::fs::create_dir_all(dir).map_err(|e| format!("MKDIR {}", e.raw_os_error().unwrap_or(-1)))?;
    let tmp = p.with_extension("json.tmp");
    let text = serde_json::to_string_pretty(&value).map_err(|e| e.to_string())?;
    std::fs::write(&tmp, text).map_err(|e| format!("WRITE {}", e.raw_os_error().unwrap_or(-1)))?;
    std::fs::rename(&tmp, &p).map_err(|e| format!("RENAME {}", e.raw_os_error().unwrap_or(-1)))
}

#[tauri::command]
pub fn store_delete(key: String) -> Result<(), String> {
    let p = key_path(&key)?;
    match std::fs::remove_file(p) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(format!("DELETE {}", e.raw_os_error().unwrap_or(-1))),
    }
}

/// Returns `[[key, value], ...]` for every file in a namespace.
#[tauri::command]
pub fn store_list(prefix: String) -> Result<Vec<(String, Value)>, String> {
    if !matches!(prefix.as_str(), "days" | "deadlines") {
        return Err("BAD_PREFIX".into());
    }
    let dir = data_dir().join(&prefix);
    let mut out = Vec::new();
    let Ok(rd) = std::fs::read_dir(&dir) else { return Ok(out) };
    for ent in rd.flatten() {
        let path = ent.path();
        if path.extension().and_then(|e| e.to_str()) != Some("json") {
            continue;
        }
        let id = path.file_stem().and_then(|s| s.to_str()).unwrap_or("").to_string();
        if let Ok(t) = std::fs::read_to_string(&path) {
            if let Ok(v) = serde_json::from_str(&t) {
                out.push((format!("{prefix}/{id}"), v));
            }
        }
    }
    out.sort_by(|a, b| a.0.cmp(&b.0));
    Ok(out)
}

/// config.json holds the category table and calendar ids; created on first run so the user can edit it.
pub fn read_config() -> Value {
    let p = crate::data_root().join("config.json");
    if !p.exists() {
        let _ = std::fs::write(&p, DEFAULT_CONFIG);
    }
    std::fs::read_to_string(&p)
        .ok()
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or_else(|| serde_json::from_str(DEFAULT_CONFIG).unwrap())
}

#[tauri::command]
pub fn load_config() -> Value {
    read_config()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rejects_traversal() {
        assert!(key_path("days/2026-12-07").is_ok());
        assert!(key_path("deadlines/abc_1").is_ok());
        assert!(key_path("days/../x").is_err());
        assert!(key_path("meta/tomb").is_ok());
        assert!(key_path("other/x").is_err());
        assert!(key_path("days/").is_err());
    }
    #[test]
    fn default_config_parses() {
        let v: Value = serde_json::from_str(DEFAULT_CONFIG).unwrap();
        assert!(v["categories"].as_array().unwrap().len() >= 11);
    }
}
