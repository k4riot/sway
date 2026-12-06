//! Private mode: a separate, PIN-locked workspace inside the same app.
//!
//! Everything private lives under `~/.pi/private/` (outside Documents, so it is not swept up by
//! OneDrive): its own pi agent folder (sessions, pi settings, models), its own Pi Brain vault, its
//! own app settings and the PIN lock file. While private mode is on, every pi process the app starts
//! is pointed there with `PI_CODING_AGENT_DIR` / `PI_BRAIN_DIR`, so nothing private is ever written
//! into normal mode's folders.
//!
//! Data only flows one way, normal → private ("private can see normal"):
//!   * extensions, prompts, skills, themes and tools are mirrored in (newer files win);
//!   * custom models from normal's models.json are merged in;
//!   * normal sessions can be opened in private as a private copy;
//!   * the pi-brain extension may *read* normal lessons (PI_BRAIN_SHARED_DIR), never write them.
//! The one exception is `auth.json` (provider logins), kept in sync both ways so an OAuth token
//! refreshed in one mode doesn't sign the other one out. It holds credentials, not memory.
//!
//! The PIN is stored as a salted PBKDF2-HMAC-SHA256 hash. It gates entering private mode; it does
//! not encrypt the files on disk.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::{crypto, platform};

const ITERATIONS: u32 = 210_000;
const MIN_PIN: usize = 4;
const MAX_PIN: usize = 12;
/// Wrong PINs allowed before a timed lockout starts.
const FREE_TRIES: u32 = 5;
const MAX_MIRROR_FILE: u64 = 64 * 1024 * 1024;

static ACTIVE: AtomicBool = AtomicBool::new(false);

/// True while the app is in private mode.
pub fn is_private() -> bool {
    ACTIVE.load(Ordering::SeqCst)
}

pub fn root() -> PathBuf {
    platform::home_dir().join(".pi").join("private")
}
pub fn agent_dir() -> PathBuf {
    root().join("agent")
}
pub fn vault_dir() -> PathBuf {
    root().join("Pi Brain")
}
pub fn settings_path() -> PathBuf {
    root().join("settings.json")
}
fn lock_path() -> PathBuf {
    root().join("lock.json")
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

// ---------------------------------------------------------------------------------- lock file

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct LockFile {
    version: u32,
    salt: String,
    hash: String,
    iterations: u32,
    failed: u32,
    locked_until_ms: u64,
}

fn read_lock() -> Option<LockFile> {
    let text = fs::read_to_string(lock_path()).ok()?;
    let lock: LockFile = serde_json::from_str(&text).ok()?;
    (!lock.hash.is_empty() && !lock.salt.is_empty()).then_some(lock)
}

fn write_atomic(path: &Path, text: &str) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let tmp = path.with_extension("tmp-pi-app");
    fs::write(&tmp, text).map_err(|e| e.to_string())?;
    fs::rename(&tmp, path).map_err(|e| e.to_string())
}

fn write_lock(lock: &LockFile) -> Result<(), String> {
    let json = serde_json::to_string_pretty(lock).map_err(|e| e.to_string())?;
    write_atomic(&lock_path(), &json)
}

fn check_pin_format(pin: &str) -> Result<(), String> {
    if pin.len() < MIN_PIN || pin.len() > MAX_PIN || !pin.bytes().all(|b| b.is_ascii_digit()) {
        return Err(format!("The PIN must be {MIN_PIN} to {MAX_PIN} digits."));
    }
    Ok(())
}

fn derive(pin: &str, salt: &[u8], iterations: u32) -> [u8; 32] {
    let mut out = [0u8; 32];
    crypto::pbkdf2_sha256(pin.as_bytes(), salt, iterations, &mut out);
    out
}

fn new_lock(pin: &str) -> LockFile {
    let salt = crypto::random_bytes16();
    LockFile {
        version: 1,
        salt: crypto::to_hex(&salt),
        hash: crypto::to_hex(&derive(pin, &salt, ITERATIONS)),
        iterations: ITERATIONS,
        failed: 0,
        locked_until_ms: 0,
    }
}

/// Lockout after repeated misses: 30 s, then doubling per extra miss, capped at 15 minutes.
fn lockout_ms(failed: u32) -> u64 {
    if failed < FREE_TRIES {
        return 0;
    }
    let steps = (failed - FREE_TRIES).min(5);
    (30_000u64 << steps).min(15 * 60_000)
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    /// A PIN has been set (first-run setup done).
    pub configured: bool,
    /// The app is in private mode right now.
    pub active: bool,
    /// > 0 while wrong PINs have locked the keypad.
    pub locked_for_ms: u64,
    pub failed: u32,
    pub tries_left: u32,
    pub root: String,
}

pub fn status() -> Status {
    let lock = read_lock();
    let now = now_ms();
    let failed = lock.as_ref().map(|l| l.failed).unwrap_or(0);
    Status {
        configured: lock.is_some(),
        active: is_private(),
        locked_for_ms: lock
            .as_ref()
            .map(|l| l.locked_until_ms.saturating_sub(now))
            .unwrap_or(0),
        failed,
        tries_left: FREE_TRIES.saturating_sub(failed),
        root: root().to_string_lossy().into_owned(),
    }
}

/// Checks a PIN, counting misses and applying the lockout.
pub fn verify(pin: &str) -> Result<(), String> {
    let mut lock = read_lock().ok_or("Private mode hasn't been set up yet.")?;
    let now = now_ms();
    if lock.locked_until_ms > now {
        let secs = (lock.locked_until_ms - now).div_ceil(1000);
        return Err(format!("Too many wrong PINs. Try again in {secs}s."));
    }
    let salt = crypto::from_hex(&lock.salt).ok_or("The private lock file is damaged.")?;
    let want = crypto::from_hex(&lock.hash).ok_or("The private lock file is damaged.")?;
    let got = derive(pin, &salt, lock.iterations.max(1));
    if crypto::ct_eq(&got, &want) {
        if lock.failed != 0 || lock.locked_until_ms != 0 {
            lock.failed = 0;
            lock.locked_until_ms = 0;
            let _ = write_lock(&lock);
        }
        return Ok(());
    }
    lock.failed += 1;
    let wait = lockout_ms(lock.failed);
    lock.locked_until_ms = if wait > 0 { now + wait } else { 0 };
    write_lock(&lock)?;
    if wait > 0 {
        Err(format!("Wrong PIN. Locked for {}s.", wait / 1000))
    } else {
        let left = FREE_TRIES - lock.failed;
        Err(format!(
            "Wrong PIN. {left} {} left before a lockout.",
            if left == 1 { "try" } else { "tries" }
        ))
    }
}

/// First-run setup: stores the PIN and seeds the private app settings (copied from normal mode's
/// look and behaviour, without its pins/routes/failover) with the chosen models.
pub fn setup(pin: &str, models: &[String], normal_settings: &Value) -> Result<(), String> {
    if read_lock().is_some() {
        return Err("Private mode already has a PIN.".into());
    }
    check_pin_format(pin)?;
    if models.is_empty() {
        return Err("Pick at least one model for private mode.".into());
    }
    fs::create_dir_all(agent_dir()).map_err(|e| e.to_string())?;
    fs::create_dir_all(vault_dir()).map_err(|e| e.to_string())?;

    let mut s = normal_settings.as_object().cloned().unwrap_or_default();
    for k in ["routes", "activeRoute", "failover", "pinnedModels", "showAllModels"] {
        s.remove(k);
    }
    s.insert("privateModels".into(), Value::from(models.to_vec()));
    let json = serde_json::to_string_pretty(&Value::Object(s)).map_err(|e| e.to_string())?;
    write_atomic(&settings_path(), &json)?;
    write_lock(&new_lock(pin))
}

pub fn change_pin(old: &str, new: &str) -> Result<(), String> {
    check_pin_format(new)?;
    verify(old)?;
    write_lock(&new_lock(new))
}

/// Switches the app into private mode after checking the PIN and refreshing the shared files.
pub fn enter(pin: &str) -> Result<(), String> {
    verify(pin)?;
    prepare();
    ACTIVE.store(true, Ordering::SeqCst);
    Ok(())
}

pub fn leave() {
    ACTIVE.store(false, Ordering::SeqCst);
    sync_auth();
}

/// Erases private mode completely (forgotten PIN). Only allowed from normal mode.
pub fn reset() -> Result<(), String> {
    if is_private() {
        return Err("Leave private mode before resetting it.".into());
    }
    let r = root();
    if r.exists() {
        fs::remove_dir_all(&r).map_err(|e| format!("Couldn't erase {}: {e}", r.display()))?;
    }
    Ok(())
}

/// Extra environment for pi processes: `Some(v)` sets, `None` removes.
pub fn child_env(normal_vault: &Path) -> Vec<(&'static str, Option<String>)> {
    if !is_private() {
        return vec![("PI_APP_PRIVATE", None)];
    }
    vec![
        ("PI_CODING_AGENT_DIR", Some(agent_dir().to_string_lossy().into_owned())),
        ("PI_BRAIN_DIR", Some(vault_dir().to_string_lossy().into_owned())),
        ("PI_BRAIN_SHARED_DIR", Some(normal_vault.to_string_lossy().into_owned())),
        ("PI_APP_PRIVATE", Some("1".into())),
        // A global session-dir override would put private chats in the shared folder.
        ("PI_CODING_AGENT_SESSION_DIR", None),
    ]
}

/// Keeps pi's model scope (Ctrl+P cycling) and default model on the private model list.
pub fn write_pi_model_scope(models: &[String]) {
    if models.is_empty() {
        return;
    }
    let path = agent_dir().join("settings.json");
    let mut v = fs::read_to_string(&path)
        .ok()
        .and_then(|t| serde_json::from_str::<Value>(&t).ok())
        .filter(Value::is_object)
        .unwrap_or_else(|| Value::Object(Map::new()));
    let o = v.as_object_mut().expect("object");
    o.insert("enabledModels".into(), Value::from(models.to_vec()));
    if let Some((provider, id)) = models[0].split_once('/') {
        o.insert("defaultProvider".into(), Value::from(provider));
        o.insert("defaultModel".into(), Value::from(id));
    }
    if let Ok(json) = serde_json::to_string_pretty(&v) {
        let _ = write_atomic(&path, &json);
    }
}

/// The model list chosen for private mode (from the private app settings).
fn private_models() -> Vec<String> {
    fs::read_to_string(settings_path())
        .ok()
        .and_then(|t| serde_json::from_str::<Value>(&t).ok())
        .and_then(|v| v.get("privateModels").cloned())
        .and_then(|v| serde_json::from_value::<Vec<String>>(v).ok())
        .unwrap_or_default()
}

// ---------------------------------------------------------------------------------- sync

/// Refreshes what private mode inherits from normal mode. Best effort: a failed copy never blocks.
pub fn prepare() {
    let normal = platform::normal_agent_dir();
    let private = agent_dir();
    let _ = fs::create_dir_all(private.join("sessions"));
    let _ = fs::create_dir_all(vault_dir());
    seed_pi_settings(&normal, &private);
    write_pi_model_scope(&private_models());
    merge_models(&normal.join("models.json"), &private.join("models.json"));
    let normal_sessions = crate::sessions::normal_sessions_dir();
    mirror(&normal, &private, 0, &normal_sessions);
    sync_auth();
}

/// Newest-wins sync of provider logins between the two agent folders.
pub fn sync_auth() {
    if read_lock().is_none() {
        return;
    }
    let a = platform::normal_agent_dir().join("auth.json");
    let b = agent_dir().join("auth.json");
    let ma = mtime(&a);
    let mb = mtime(&b);
    let (src, dst) = match (ma, mb) {
        (Some(x), Some(y)) if x > y => (&a, &b),
        (Some(x), Some(y)) if y > x => (&b, &a),
        (Some(_), None) => (&a, &b),
        _ => return,
    };
    if same_contents(src, dst) {
        return;
    }
    if let Some(dir) = dst.parent() {
        let _ = fs::create_dir_all(dir);
    }
    let _ = fs::copy(src, dst);
}

fn mtime(p: &Path) -> Option<SystemTime> {
    fs::metadata(p).ok()?.modified().ok()
}

fn same_contents(a: &Path, b: &Path) -> bool {
    match (fs::metadata(a), fs::metadata(b)) {
        (Ok(x), Ok(y)) if x.len() == y.len() => fs::read(a).ok() == fs::read(b).ok(),
        _ => false,
    }
}

/// pi's own settings: copied once, without the session folder override.
fn seed_pi_settings(normal: &Path, private: &Path) {
    let dst = private.join("settings.json");
    let mut v = fs::read_to_string(normal.join("settings.json"))
        .ok()
        .and_then(|t| serde_json::from_str::<Value>(&t).ok())
        .filter(Value::is_object)
        .unwrap_or_else(|| Value::Object(Map::new()));
    if let Some(o) = v.as_object_mut() {
        o.remove("sessionDir");
    }
    match fs::read_to_string(&dst)
        .ok()
        .and_then(|t| serde_json::from_str::<Value>(&t).ok())
    {
        // Already seeded: pick up packages installed in normal mode since (e.g. Superpowers), and make
        // sure a sessionDir never sneaks in. Private's own settings otherwise stay its own.
        Some(mut existing) => {
            let mut changed = merge_packages(&v, &mut existing);
            if let Some(o) = existing.as_object_mut() {
                changed |= o.remove("sessionDir").is_some();
            }
            if changed {
                if let Ok(json) = serde_json::to_string_pretty(&existing) {
                    let _ = write_atomic(&dst, &json);
                }
            }
        }
        None => {
            if let Ok(json) = serde_json::to_string_pretty(&v) {
                let _ = write_atomic(&dst, &json);
            }
        }
    }
}

/// Adds normal mode's pi packages that private mode's pi settings don't list yet (never removes any).
/// Returns whether anything was added.
fn merge_packages(normal: &Value, private: &mut Value) -> bool {
    let Some(src) = normal.get("packages").and_then(Value::as_array) else {
        return false;
    };
    let Some(obj) = private.as_object_mut() else {
        return false;
    };
    let dst = obj.entry("packages").or_insert_with(|| Value::Array(Vec::new()));
    let Some(list) = dst.as_array_mut() else {
        return false;
    };
    // A package entry is either "source" or { "source": ... }: compare by source.
    let source = |p: &Value| p.as_str().map(str::to_owned).or_else(|| p.get("source").and_then(Value::as_str).map(str::to_owned));
    let mut added = false;
    for p in src {
        let Some(s) = source(p) else { continue };
        if !list.iter().any(|q| source(q).as_deref() == Some(s.as_str())) {
            list.push(p.clone());
            added = true;
        }
    }
    added
}

/// Adds normal mode's custom providers/models that private mode doesn't have yet.
fn merge_models(normal: &Path, private: &Path) {
    let Some(src) = fs::read_to_string(normal)
        .ok()
        .and_then(|t| serde_json::from_str::<Value>(&t).ok())
    else {
        return;
    };
    let mut dst = fs::read_to_string(private)
        .ok()
        .and_then(|t| serde_json::from_str::<Value>(&t).ok())
        .filter(Value::is_object)
        .unwrap_or_else(|| Value::Object(Map::new()));
    if merge_models_value(&src, &mut dst) {
        if let Ok(json) = serde_json::to_string_pretty(&dst) {
            let _ = write_atomic(private, &json);
        }
    }
}

/// Returns true if `dst` changed. Private entries always win over normal ones.
fn merge_models_value(src: &Value, dst: &mut Value) -> bool {
    let Some(src_p) = src.get("providers").and_then(Value::as_object) else {
        return false;
    };
    let Some(d) = dst.as_object_mut() else {
        return false;
    };
    let mut changed = false;
    if !d.get("providers").map(Value::is_object).unwrap_or(false) {
        d.insert("providers".into(), Value::Object(Map::new()));
        changed = true;
    }
    let dst_p = d
        .get_mut("providers")
        .and_then(Value::as_object_mut)
        .expect("providers object");
    for (pid, prov) in src_p {
        match dst_p.get_mut(pid) {
            None => {
                dst_p.insert(pid.clone(), prov.clone());
                changed = true;
            }
            Some(existing) => {
                let Some(src_models) = prov.get("models").and_then(Value::as_array) else {
                    continue;
                };
                let Some(eo) = existing.as_object_mut() else {
                    continue;
                };
                if !eo.get("models").map(Value::is_array).unwrap_or(false) {
                    eo.insert("models".into(), Value::Array(Vec::new()));
                }
                let list = eo
                    .get_mut("models")
                    .and_then(Value::as_array_mut)
                    .expect("models array");
                for m in src_models {
                    let id = m.get("id").and_then(Value::as_str);
                    if id.is_some() && !list.iter().any(|x| x.get("id").and_then(Value::as_str) == id)
                    {
                        list.push(m.clone());
                        changed = true;
                    }
                }
            }
        }
    }
    changed
}

/// Top-level entries of the normal agent folder that are never mirrored (data, not code).
fn skip_top(name: &str) -> bool {
    matches!(
        name.to_ascii_lowercase().as_str(),
        "sessions"
            | "sessions-trash"
            | "settings.json"
            | "auth.json"
            | "models.json"
            | "pi-brain.json"
            | "private"
            // Each mode has its own browser profile (sign-ins, cookies, history).
            | "sway-browser"
            | "sway-browser-agent.json"
    ) || name.ends_with(".log")
        || name.ends_with(".lock")
}

/// Copies files that are missing or newer in `src` into `dst` (never deletes, never overwrites a
/// newer private file).
fn mirror(src: &Path, dst: &Path, depth: u32, skip_dir: &Path) {
    if depth > 8 {
        return;
    }
    let Ok(entries) = fs::read_dir(src) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        if depth == 0 && skip_top(&name) {
            continue;
        }
        let from = entry.path();
        if from == skip_dir {
            continue;
        }
        let Ok(ft) = entry.file_type() else { continue };
        if ft.is_symlink() {
            continue;
        }
        let to = dst.join(&name);
        if ft.is_dir() {
            if fs::create_dir_all(&to).is_ok() {
                mirror(&from, &to, depth + 1, skip_dir);
            }
        } else if ft.is_file() {
            let Ok(meta) = entry.metadata() else { continue };
            if meta.len() > MAX_MIRROR_FILE {
                continue;
            }
            let newer = match (meta.modified().ok(), mtime(&to)) {
                (_, None) => true,
                (Some(a), Some(b)) => a > b && !same_contents(&from, &to),
                _ => false,
            };
            if newer {
                let _ = fs::copy(&from, &to);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn pin_rules() {
        assert!(check_pin_format("1234").is_ok());
        assert!(check_pin_format("123456789012").is_ok());
        assert!(check_pin_format("123").is_err());
        assert!(check_pin_format("1234567890123").is_err());
        assert!(check_pin_format("12a4").is_err());
    }

    #[test]
    fn hash_roundtrip() {
        let lock = new_lock("2468");
        let salt = crypto::from_hex(&lock.salt).unwrap();
        let want = crypto::from_hex(&lock.hash).unwrap();
        assert!(crypto::ct_eq(&derive("2468", &salt, lock.iterations), &want));
        assert!(!crypto::ct_eq(&derive("2469", &salt, lock.iterations), &want));
        assert_ne!(new_lock("2468").salt, lock.salt);
    }

    #[test]
    fn lockout_curve() {
        assert_eq!(lockout_ms(4), 0);
        assert_eq!(lockout_ms(5), 30_000);
        assert_eq!(lockout_ms(6), 60_000);
        assert_eq!(lockout_ms(50), 15 * 60_000);
    }

    #[test]
    fn models_merge_keeps_private_entries() {
        let src = json!({"providers": {
            "a": {"baseUrl": "x", "models": [{"id": "m1"}, {"id": "m2"}]},
            "b": {"models": [{"id": "z"}]}
        }});
        let mut dst = json!({"providers": {"a": {"baseUrl": "mine", "models": [{"id": "m1", "name": "private"}]}}});
        assert!(merge_models_value(&src, &mut dst));
        assert_eq!(dst["providers"]["a"]["baseUrl"], "mine");
        assert_eq!(dst["providers"]["a"]["models"][0]["name"], "private");
        assert_eq!(dst["providers"]["a"]["models"][1]["id"], "m2");
        assert_eq!(dst["providers"]["b"]["models"][0]["id"], "z");
        assert!(!merge_models_value(&src, &mut dst));
    }

    #[test]
    fn mirror_skips_data() {
        assert!(skip_top("sessions"));
        assert!(skip_top("auth.json"));
        assert!(skip_top("pi-brain.json"));
        assert!(!skip_top("extensions"));
        assert!(!skip_top("AGENTS.md"));
    }
}

#[cfg(test)]
mod package_merge_tests {
    use super::merge_packages;
    use serde_json::json;

    #[test]
    fn adds_new_normal_packages_and_keeps_private_ones() {
        let normal = json!({ "packages": ["git:github.com/obra/superpowers", { "source": "npm:pi-extra" }] });
        let mut private = json!({ "theme": "dark", "packages": ["npm:private-only"] });
        assert!(merge_packages(&normal, &mut private));
        let list = private["packages"].as_array().unwrap();
        assert_eq!(list.len(), 3);
        assert_eq!(private["theme"], "dark");
        // Running again adds nothing.
        assert!(!merge_packages(&normal, &mut private));
    }

    #[test]
    fn nothing_to_merge() {
        let mut private = json!({});
        assert!(!merge_packages(&json!({}), &mut private));
    }
}
