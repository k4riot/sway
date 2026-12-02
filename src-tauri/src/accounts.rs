//! Several accounts per provider (two Claude subscriptions, three OpenRouter keys, ...).
//!
//! pi keeps one credential per provider in auth.json and re-reads the file whenever it changes,
//! so switching account = writing another saved credential into auth.json[provider]. The next
//! request uses it, with no restart. Sway switches automatically when an account hits a limit.
//!
//! Saved accounts live in `<normal agent dir>/sway-accounts.json` (shared by both modes):
//!   { "anthropic": { "active": "k3f9", "accounts": [ { "id", "label", "addedMs", "cred": {...} } ] } }
//! Secrets never go back to the UI: only labels, kinds and the last 4 characters of keys.

use std::fs;
use std::path::PathBuf;

use serde::Serialize;
use serde_json::{json, Map, Value};

use crate::{platform, providers};

fn store_path() -> PathBuf {
    platform::normal_agent_dir().join("sway-accounts.json")
}

fn read_store() -> Map<String, Value> {
    fs::read_to_string(store_path())
        .ok()
        .and_then(|t| serde_json::from_str::<Value>(&t).ok())
        .and_then(|v| v.as_object().cloned())
        .unwrap_or_default()
}

fn write_store(map: &Map<String, Value>) -> Result<(), String> {
    let p = store_path();
    if let Some(dir) = p.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let tmp = p.with_extension("json.tmp");
    fs::write(&tmp, serde_json::to_string_pretty(&Value::Object(map.clone())).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    fs::rename(&tmp, &p).map_err(|e| e.to_string())
}

fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

fn new_id() -> String {
    let b = crate::crypto::random_bytes16();
    crate::crypto::to_hex(&b[..3])
}

/// The identity of a credential, to spot duplicates: the key, or the OAuth account / refresh token.
fn fingerprint(cred: &Value) -> String {
    let s = |k: &str| cred.get(k).and_then(Value::as_str).unwrap_or("").to_string();
    match s("type").as_str() {
        "api_key" => format!("key:{}", s("key")),
        _ => {
            for k in ["accountId", "account_id", "email", "userId"] {
                if !s(k).is_empty() {
                    return format!("acct:{}", s(k));
                }
            }
            format!("refresh:{}", s("refresh"))
        }
    }
}

fn hint(cred: &Value) -> String {
    let s = |k: &str| cred.get(k).and_then(Value::as_str).unwrap_or("").to_string();
    if s("type") == "api_key" {
        let k = s("key");
        let tail: String = k.chars().rev().take(4).collect::<Vec<_>>().into_iter().rev().collect();
        return if k.len() > 4 { format!("…{tail}") } else { String::new() };
    }
    for k in ["email", "accountId", "account_id"] {
        let v = s(k);
        if !v.is_empty() {
            return if v.contains('@') || v.len() <= 14 { v } else { format!("…{}", &v[v.len() - 6..]) };
        }
    }
    "signed in".into()
}

fn accounts_mut<'a>(store: &'a mut Map<String, Value>, provider: &str) -> &'a mut Vec<Value> {
    let entry = store.entry(provider.to_string()).or_insert_with(|| json!({ "active": "", "accounts": [] }));
    if !entry.get("accounts").map_or(false, Value::is_array) {
        *entry = json!({ "active": entry.get("active").cloned().unwrap_or(json!("")), "accounts": [] });
    }
    entry.get_mut("accounts").and_then(Value::as_array_mut).unwrap()
}

fn active_id(store: &Map<String, Value>, provider: &str) -> String {
    store.get(provider).and_then(|e| e.get("active")).and_then(Value::as_str).unwrap_or("").to_string()
}

fn set_active(store: &mut Map<String, Value>, provider: &str, id: &str) {
    if let Some(e) = store.get_mut(provider).and_then(Value::as_object_mut) {
        e.insert("active".into(), json!(id));
    }
}

/// Saves what pi currently has for the provider into the active account (pi refreshes OAuth tokens
/// in auth.json, so the saved copy must follow), or adds it as a new account if it isn't saved yet.
fn sync_provider(store: &mut Map<String, Value>, auth: &Map<String, Value>, provider: &str) -> bool {
    let Some(cur) = auth.get(provider).cloned() else { return false };
    let fp = fingerprint(&cur);
    let active = active_id(store, provider);
    let list = accounts_mut(store, provider);
    if let Some(a) = list.iter_mut().find(|a| a.get("cred").map(fingerprint).as_deref() == Some(fp.as_str())) {
        let changed = a.get("cred") != Some(&cur);
        a["cred"] = cur;
        let id = a.get("id").and_then(Value::as_str).unwrap_or("").to_string();
        if id != active {
            set_active(store, provider, &id);
            return true;
        }
        return changed;
    }
    // A credential we haven't saved. It's a new account only while the user is signing in with
    // another one (pending); otherwise it is the active account after a token refresh or a new key.
    let pending = store.get(provider).and_then(|e| e.get("pending")).and_then(Value::as_bool).unwrap_or(false);
    let list = accounts_mut(store, provider);
    if !pending && !list.is_empty() {
        let idx = list.iter().position(|a| a.get("id").and_then(Value::as_str) == Some(active.as_str())).unwrap_or(0);
        list[idx]["cred"] = cur;
        let id = list[idx].get("id").and_then(Value::as_str).unwrap_or("").to_string();
        set_active(store, provider, &id);
        return true;
    }
    let n = list.len() + 1;
    let id = new_id();
    list.push(json!({ "id": id, "label": format!("Account {n}"), "addedMs": now_ms(), "cred": cur }));
    set_active(store, provider, &id);
    if let Some(e) = store.get_mut(provider).and_then(Value::as_object_mut) {
        e.remove("pending");
    }
    true
}

/// Before signing in with another account: save the current one and expect a new credential.
pub fn begin_add(provider: &str) -> Result<(), String> {
    if !providers::valid_provider(provider) {
        return Err("Invalid provider id".into());
    }
    let mut store = read_store();
    let auth = providers::read_auth();
    sync_provider(&mut store, &auth, provider);
    accounts_mut(&mut store, provider);
    if let Some(e) = store.get_mut(provider).and_then(Value::as_object_mut) {
        e.insert("pending".into(), json!(true));
    }
    write_store(&store)
}

/// Stops waiting for a new sign-in (cancelled, or it was the same account).
pub fn end_add(provider: &str) -> Result<bool, String> {
    let mut store = read_store();
    let auth = providers::read_auth();
    let before = store.get(provider).and_then(|e| e.get("accounts")).and_then(Value::as_array).map(Vec::len).unwrap_or(0);
    sync_provider(&mut store, &auth, provider);
    let after = store.get(provider).and_then(|e| e.get("accounts")).and_then(Value::as_array).map(Vec::len).unwrap_or(0);
    if let Some(e) = store.get_mut(provider).and_then(Value::as_object_mut) {
        e.remove("pending");
    }
    write_store(&store)?;
    Ok(after > before)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    pub id: String,
    pub label: String,
    pub kind: String,
    pub hint: String,
    pub active: bool,
    pub added_ms: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderAccounts {
    pub provider: String,
    pub accounts: Vec<Account>,
}

/// Every provider with saved accounts (only providers that have at least one).
pub fn list() -> Vec<ProviderAccounts> {
    let mut store = read_store();
    let auth = providers::read_auth();
    let mut dirty = false;
    let names: Vec<String> = store.keys().cloned().collect();
    for p in &names {
        dirty |= sync_provider(&mut store, &auth, p);
    }
    if dirty {
        let _ = write_store(&store);
    }
    store
        .iter()
        .filter_map(|(p, e)| {
            let active = e.get("active").and_then(Value::as_str).unwrap_or("");
            let accounts: Vec<Account> = e
                .get("accounts")?
                .as_array()?
                .iter()
                .map(|a| {
                    let cred = a.get("cred").cloned().unwrap_or(Value::Null);
                    let id = a.get("id").and_then(Value::as_str).unwrap_or("").to_string();
                    Account {
                        active: id == active,
                        id,
                        label: a.get("label").and_then(Value::as_str).unwrap_or("Account").to_string(),
                        kind: cred.get("type").and_then(Value::as_str).unwrap_or("api_key").to_string(),
                        hint: hint(&cred),
                        added_ms: a.get("addedMs").and_then(Value::as_u64).unwrap_or(0),
                    }
                })
                .collect();
            (!accounts.is_empty()).then(|| ProviderAccounts { provider: p.clone(), accounts })
        })
        .collect()
}

/// Remembers the provider's current sign-in / key as an account (before adding another one).
pub fn capture(provider: &str) -> Result<(), String> {
    if !providers::valid_provider(provider) {
        return Err("Invalid provider id".into());
    }
    let auth = providers::read_auth();
    if !auth.contains_key(provider) {
        return Err("Sign in or add a key for this provider first".into());
    }
    let mut store = read_store();
    sync_provider(&mut store, &auth, provider);
    write_store(&store)
}

/// Adds another API key as an account. It becomes active only if the provider had none.
pub fn add_key(provider: &str, label: &str, key: &str) -> Result<(), String> {
    let key = key.trim();
    if !providers::valid_provider(provider) {
        return Err("Invalid provider id".into());
    }
    if key.is_empty() || key.chars().any(char::is_whitespace) {
        return Err("Paste the API key (no spaces)".into());
    }
    let mut store = read_store();
    let mut auth = providers::read_auth();
    sync_provider(&mut store, &auth, provider);
    let cred = json!({ "type": "api_key", "key": key });
    let fp = fingerprint(&cred);
    let list = accounts_mut(&mut store, provider);
    if list.iter().any(|a| a.get("cred").map(fingerprint).as_deref() == Some(fp.as_str())) {
        return Err("That key is already saved".into());
    }
    let id = new_id();
    let label = if label.trim().is_empty() { format!("Account {}", list.len() + 1) } else { label.trim().chars().take(40).collect() };
    list.push(json!({ "id": id, "label": label, "addedMs": now_ms(), "cred": cred.clone() }));
    if !auth.contains_key(provider) {
        auth.insert(provider.to_string(), cred);
        providers::write_auth(&auth)?;
        set_active(&mut store, provider, &id);
    }
    write_store(&store)
}

/// Makes an account the one pi uses for the provider.
pub fn activate(provider: &str, id: &str) -> Result<String, String> {
    let mut store = read_store();
    let mut auth = providers::read_auth();
    sync_provider(&mut store, &auth, provider);
    let acct = store
        .get(provider)
        .and_then(|e| e.get("accounts"))
        .and_then(Value::as_array)
        .and_then(|l| l.iter().find(|a| a.get("id").and_then(Value::as_str) == Some(id)))
        .cloned()
        .ok_or("That account no longer exists")?;
    let cred = acct.get("cred").cloned().ok_or("That account has no saved sign-in")?;
    auth.insert(provider.to_string(), cred);
    providers::write_auth(&auth)?;
    set_active(&mut store, provider, id);
    write_store(&store)?;
    Ok(acct.get("label").and_then(Value::as_str).unwrap_or("Account").to_string())
}

pub fn rename(provider: &str, id: &str, label: &str) -> Result<(), String> {
    let mut store = read_store();
    let list = accounts_mut(&mut store, provider);
    let a = list.iter_mut().find(|a| a.get("id").and_then(Value::as_str) == Some(id)).ok_or("That account no longer exists")?;
    a["label"] = json!(label.trim().chars().take(40).collect::<String>());
    write_store(&store)
}

/// Forgets an account. Removing the active one switches pi to another saved account, if any.
pub fn remove(provider: &str, id: &str) -> Result<(), String> {
    let mut store = read_store();
    let was_active = active_id(&store, provider) == id;
    let list = accounts_mut(&mut store, provider);
    list.retain(|a| a.get("id").and_then(Value::as_str) != Some(id));
    let next = list.first().and_then(|a| a.get("id").and_then(Value::as_str)).map(str::to_owned);
    let empty = list.is_empty();
    if empty {
        store.remove(provider);
    }
    write_store(&store)?;
    if was_active {
        match next {
            Some(n) => {
                activate(provider, &n)?;
            }
            None => providers::remove(provider)?,
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fingerprints_and_hints() {
        let k = json!({ "type": "api_key", "key": "sk-abcdef1234" });
        assert_eq!(fingerprint(&k), "key:sk-abcdef1234");
        assert_eq!(hint(&k), "…1234");
        let o = json!({ "type": "oauth", "refresh": "r1", "access": "a", "accountId": "acc_9" });
        assert_eq!(fingerprint(&o), "acct:acc_9");
    }

    #[test]
    fn sync_adds_then_tracks_refresh() {
        let mut store = Map::new();
        let mut auth = Map::new();
        auth.insert("p".into(), json!({ "type": "oauth", "refresh": "r1", "accountId": "a1" }));
        assert!(sync_provider(&mut store, &auth, "p"));
        // Token refresh for the same account updates in place, no new account.
        auth.insert("p".into(), json!({ "type": "oauth", "refresh": "r2", "accountId": "a1" }));
        sync_provider(&mut store, &auth, "p");
        assert_eq!(store["p"]["accounts"].as_array().unwrap().len(), 1);
        assert_eq!(store["p"]["accounts"][0]["cred"]["refresh"], "r2");
        // A rotated token with no account id updates the active account.
        auth.insert("p".into(), json!({ "type": "oauth", "refresh": "r3" }));
        sync_provider(&mut store, &auth, "p");
        assert_eq!(store["p"]["accounts"].as_array().unwrap().len(), 1);
        // While adding another account, a new credential is a new account and becomes active.
        store.get_mut("p").unwrap()["pending"] = json!(true);
        auth.insert("p".into(), json!({ "type": "oauth", "refresh": "x", "accountId": "a2" }));
        sync_provider(&mut store, &auth, "p");
        assert!(store["p"].get("pending").is_none());
        assert_eq!(store["p"]["accounts"].as_array().unwrap().len(), 2);
        let active = active_id(&store, "p");
        assert_eq!(store["p"]["accounts"][1]["id"].as_str().unwrap(), active);
    }
}
