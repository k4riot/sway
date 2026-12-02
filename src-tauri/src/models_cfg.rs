//! Adds user-defined providers/models to pi's ~/.pi/agent/models.json (merging, never clobbering).

use std::fs;

use serde_json::{json, Map, Value};

use crate::platform;

fn path() -> std::path::PathBuf {
    platform::pi_agent_dir().join("models.json")
}

pub fn read() -> Value {
    fs::read_to_string(path())
        .ok()
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or_else(|| json!({ "providers": {} }))
}

/// `provider`: { id, baseUrl?, api?, apiKey?, name? } — fields given are set on the provider.
/// `model`: a pi model object ({ id, name?, contextWindow?, maxTokens?, input?, reasoning?, cost? }).
/// A model with the same id on that provider is replaced.
pub fn add_model(provider: Value, model: Value) -> Result<(), String> {
    let pid = provider
        .get("id")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or("Provider id is required")?
        .to_string();
    let mid = model
        .get("id")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or("Model id is required")?
        .to_string();

    let mut root = read();
    if !root.is_object() {
        root = json!({});
    }
    let obj = root.as_object_mut().unwrap();
    obj.entry("$schema")
        .or_insert(json!("https://pi.dev/schemas/models.schema.json"));
    let providers = obj.entry("providers").or_insert(json!({}));
    if !providers.is_object() {
        *providers = json!({});
    }
    let prov = providers
        .as_object_mut()
        .unwrap()
        .entry(pid)
        .or_insert_with(|| Value::Object(Map::new()));
    let prov = prov
        .as_object_mut()
        .ok_or("Provider entry is not an object")?;
    for key in ["baseUrl", "api", "apiKey", "name"] {
        if let Some(v) = provider.get(key).and_then(Value::as_str) {
            if !v.trim().is_empty() {
                prov.insert(key.into(), json!(v.trim()));
            }
        }
    }
    let models = prov.entry("models").or_insert(json!([]));
    let list = models.as_array_mut().ok_or("models is not a list")?;
    list.retain(|m| m.get("id").and_then(Value::as_str) != Some(mid.as_str()));
    let mut clean = model.as_object().cloned().unwrap_or_default();
    clean.retain(|_, v| !v.is_null() && v != &json!(""));
    clean.insert("id".into(), json!(mid));
    list.push(Value::Object(clean));

    let p = path();
    if let Some(dir) = p.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    // Keep a backup of the user's file before the first change in this run.
    if p.exists() {
        let _ = fs::copy(&p, p.with_extension("json.bak"));
    }
    let tmp = p.with_extension("json.tmp");
    fs::write(
        &tmp,
        serde_json::to_string_pretty(&root).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    fs::rename(&tmp, &p).map_err(|e| e.to_string())
}

/// Replaces a provider's whole entry (base URL, API and model list) in one write.
pub fn set_provider(id: &str, entry: Value) -> Result<(), String> {
    let mut root = read();
    if !root.is_object() {
        root = json!({});
    }
    let obj = root.as_object_mut().unwrap();
    obj.entry("$schema").or_insert(json!("https://pi.dev/schemas/models.schema.json"));
    let providers = obj.entry("providers").or_insert(json!({}));
    if !providers.is_object() {
        *providers = json!({});
    }
    providers.as_object_mut().unwrap().insert(id.to_string(), entry);
    let p = path();
    if let Some(dir) = p.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    if p.exists() {
        let _ = fs::copy(&p, p.with_extension("json.bak"));
    }
    let tmp = p.with_extension("json.tmp");
    fs::write(&tmp, serde_json::to_string_pretty(&root).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    fs::rename(&tmp, &p).map_err(|e| e.to_string())
}
