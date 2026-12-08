//! Organisation policy and the audit log.
//!
//! Policy: an admin can drop a `policy.json` in `%ProgramData%\Sway` (Windows), `/etc/sway` (Linux/macOS) or
//! Sway's own settings folder. Example:
//! `{"allowedProviders":["github-copilot","anthropic"],"blockedModels":["openai/gpt-4o"],
//!   "blockCommands":["git push"],"disablePlugins":true,"requireSignoff":true,"message":"Managed by IT"}`
//!
//! Audit log: every tool call (time, tool, a short summary, folder) is appended to `audit/YYYY-MM.jsonl` in
//! Sway's settings folder, so you can always see what an agent touched.

use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::PathBuf;

use crate::platform;

pub fn policy_paths() -> Vec<PathBuf> {
    let mut v = Vec::new();
    if cfg!(windows) {
        if let Some(pd) = std::env::var_os("PROGRAMDATA") {
            v.push(PathBuf::from(pd).join("Sway").join("policy.json"));
        }
    } else {
        v.push(PathBuf::from("/etc/sway/policy.json"));
    }
    v.push(platform::app_config_dir().join("policy.json"));
    v
}

/// The first policy file found (system-wide first), parsed. None when there isn't one.
pub fn read_policy() -> Option<serde_json::Value> {
    for p in policy_paths() {
        if let Ok(text) = fs::read_to_string(&p) {
            if let Ok(mut v) = serde_json::from_str::<serde_json::Value>(&text) {
                if let Some(o) = v.as_object_mut() {
                    o.insert("_path".into(), serde_json::Value::String(p.to_string_lossy().into_owned()));
                }
                return Some(v);
            }
        }
    }
    None
}

pub fn audit_dir() -> PathBuf {
    platform::app_config_dir().join("audit")
}

/// Appends one JSON line to this month's audit file. `month` is "YYYY-MM".
pub fn audit_append(month: &str, line: &str) -> Result<(), String> {
    let ok = month.len() == 7 && month.chars().enumerate().all(|(i, c)| if i == 4 { c == '-' } else { c.is_ascii_digit() });
    if !ok {
        return Err("bad month".into());
    }
    if line.contains('\n') || line.len() > 4000 {
        return Err("bad line".into());
    }
    let dir = audit_dir();
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let mut f = OpenOptions::new().create(true).append(true).open(dir.join(format!("{month}.jsonl"))).map_err(|e| e.to_string())?;
    writeln!(f, "{line}").map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    #[test]
    fn audit_rejects_bad_input() {
        assert!(super::audit_append("2026-1", "{}").is_err());
        assert!(super::audit_append("2026-12", "a\nb").is_err());
        assert!(super::audit_append("../../x", "{}").is_err());
    }
}
