//! "Connect providers": API keys in pi's auth.json and discovery of local model servers.
//!
//! auth.json (in the current mode's agent folder) maps provider ids to credentials:
//!   { "anthropic": { "type": "api_key", "key": "sk-ant-..." }, "openai-codex": { "type": "oauth", ... } }
//! Keys are written here but never sent back to the UI: status only says which providers are set up.

use std::fs;
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::path::PathBuf;
use std::time::Duration;

use serde::Serialize;
use serde_json::{json, Map, Value};

use crate::platform;

fn auth_path() -> PathBuf {
    platform::pi_agent_dir().join("auth.json")
}

fn read_auth() -> Map<String, Value> {
    fs::read_to_string(auth_path())
        .ok()
        .and_then(|t| serde_json::from_str::<Value>(&t).ok())
        .and_then(|v| v.as_object().cloned())
        .unwrap_or_default()
}

fn write_auth(map: &Map<String, Value>) -> Result<(), String> {
    let p = auth_path();
    if let Some(dir) = p.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let tmp = p.with_extension("json.tmp");
    let text = serde_json::to_string_pretty(&Value::Object(map.clone())).map_err(|e| e.to_string())?;
    fs::write(&tmp, text).map_err(|e| e.to_string())?;
    fs::rename(&tmp, &p).map_err(|e| e.to_string())
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthEntry {
    pub provider: String,
    /// "api_key", "oauth", ...
    pub kind: String,
    /// Last 4 characters of a literal API key, for recognition ("…a1b2"); empty otherwise.
    pub hint: String,
}

/// Which providers have credentials (never the secrets themselves).
pub fn status() -> Vec<AuthEntry> {
    read_auth()
        .into_iter()
        .map(|(provider, v)| {
            let kind = v.get("type").and_then(Value::as_str).unwrap_or("unknown").to_string();
            let key = v.get("key").and_then(Value::as_str).unwrap_or("");
            let hint = if kind == "api_key" && key.len() > 8 && !key.starts_with('!') && !key.starts_with('$') {
                format!("…{}", &key[key.len() - 4..])
            } else {
                String::new()
            };
            AuthEntry { provider, kind, hint }
        })
        .collect()
}

fn valid_provider(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_' || b == b'.')
}

/// Stores an API key for a provider (replacing any API key; an OAuth sign-in is replaced too).
pub fn set_key(provider: &str, key: &str) -> Result<(), String> {
    let provider = provider.trim();
    let key = key.trim();
    if !valid_provider(provider) {
        return Err("Invalid provider id".into());
    }
    if key.is_empty() {
        return Err("Paste an API key first".into());
    }
    if key.chars().any(char::is_whitespace) {
        return Err("That key contains spaces or line breaks. Copy it again.".into());
    }
    let mut map = read_auth();
    map.insert(provider.to_string(), json!({ "type": "api_key", "key": key }));
    write_auth(&map)
}

pub fn remove(provider: &str) -> Result<(), String> {
    let mut map = read_auth();
    if map.remove(provider.trim()).is_some() {
        write_auth(&map)?;
    }
    Ok(())
}

// ---------------------------------------------------------------------------------- local servers

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalServer {
    pub id: String,
    pub name: String,
    pub base_url: String,
    pub running: bool,
    pub models: Vec<String>,
}

/// (provider id, display name, port, OpenAI-compatible base path)
const LOCAL: &[(&str, &str, u16, &str)] = &[
    ("ollama", "Ollama", 11434, "/v1"),
    ("lmstudio", "LM Studio", 1234, "/v1"),
    ("llamacpp", "llama.cpp server", 8080, "/v1"),
    ("vllm", "vLLM", 8000, "/v1"),
    ("jan", "Jan", 1337, "/v1"),
];

/// Minimal HTTP/1.0 GET to localhost (no TLS, no dependencies). Returns the body.
fn http_get_local(port: u16, path: &str) -> Option<String> {
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    let mut s = TcpStream::connect_timeout(&addr, Duration::from_millis(350)).ok()?;
    s.set_read_timeout(Some(Duration::from_millis(1500))).ok()?;
    s.set_write_timeout(Some(Duration::from_millis(500))).ok()?;
    write!(s, "GET {path} HTTP/1.0\r\nHost: localhost:{port}\r\nAccept: application/json\r\nConnection: close\r\n\r\n").ok()?;
    let mut buf = Vec::new();
    let _ = s.take(4 * 1024 * 1024).read_to_end(&mut buf);
    let text = String::from_utf8_lossy(&buf).into_owned();
    let (head, body) = text.split_once("\r\n\r\n")?;
    let ok = head.lines().next().map(|l| l.contains(" 200")).unwrap_or(false);
    ok.then(|| body.to_string())
}

fn model_ids(body: &str) -> Vec<String> {
    let v: Value = match serde_json::from_str(body) {
        Ok(v) => v,
        Err(_) => return Vec::new(),
    };
    // OpenAI style { data: [{ id }] }, Ollama native { models: [{ name }] }.
    let list = v.get("data").or_else(|| v.get("models")).and_then(Value::as_array);
    let mut ids: Vec<String> = list
        .map(|a| {
            a.iter()
                .filter_map(|m| m.get("id").or_else(|| m.get("name")).and_then(Value::as_str).map(str::to_owned))
                .collect()
        })
        .unwrap_or_default();
    ids.sort();
    ids.dedup();
    ids
}

/// Checks the usual local model servers on this machine.
pub fn probe_local() -> Vec<LocalServer> {
    let handles: Vec<_> = LOCAL
        .iter()
        .map(|&(id, name, port, base)| {
            std::thread::spawn(move || {
                let body = http_get_local(port, &format!("{base}/models"))
                    .or_else(|| if id == "ollama" { http_get_local(port, "/api/tags") } else { None });
                LocalServer {
                    id: id.into(),
                    name: name.into(),
                    base_url: format!("http://localhost:{port}{base}"),
                    running: body.is_some(),
                    models: body.as_deref().map(model_ids).unwrap_or_default(),
                }
            })
        })
        .collect();
    handles.into_iter().filter_map(|h| h.join().ok()).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_model_lists() {
        assert_eq!(model_ids(r#"{"object":"list","data":[{"id":"qwen2.5-coder:7b"},{"id":"llama3.1"}]}"#), vec!["llama3.1", "qwen2.5-coder:7b"]);
        assert_eq!(model_ids(r#"{"models":[{"name":"gemma3:4b"}]}"#), vec!["gemma3:4b"]);
        assert!(model_ids("not json").is_empty());
    }

    #[test]
    fn provider_ids() {
        assert!(valid_provider("openai-codex"));
        assert!(valid_provider("vercel-ai-gateway"));
        assert!(!valid_provider("../x"));
        assert!(!valid_provider(""));
    }
}
