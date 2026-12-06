//! Project memory: what Sway has learned about each project (your conventions and preferences, decisions,
//! what you approved, what you sent back and why, lessons). One markdown file per project in pi's agent
//! folder, injected into every session by the pi-tools extension. The slug matches pi-tools.ts.

use crate::platform;
use std::fs;
use std::path::PathBuf;

pub const SECTIONS: [&str; 5] = ["Conventions & preferences", "Decisions", "Lessons", "Approved", "Sent back (and why)"];

/// FNV-1a over the normalized path, as in pi-tools.ts `memorySlug`.
pub fn slug(cwd: &str) -> String {
    let norm = cwd.trim().replace('\\', "/").trim_end_matches('/').to_lowercase();
    let mut h: u32 = 0x811c9dc5;
    for b in norm.bytes() {
        h ^= b as u32;
        h = h.wrapping_mul(0x01000193);
    }
    let name: String = norm.rsplit('/').next().unwrap_or("project").chars().map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '-' }).take(40).collect();
    format!("{}-{:08x}", if name.is_empty() { "project".into() } else { name }, h)
}

pub fn path(cwd: &str) -> PathBuf {
    // The active mode's folder: private mode keeps its own project memory (as the pi-tools extension does).
    platform::pi_agent_dir().join("sway-memory").join(format!("{}.md", slug(cwd)))
}

pub fn get(cwd: &str) -> String {
    fs::read_to_string(path(cwd)).unwrap_or_default()
}

pub fn set(cwd: &str, text: &str) -> Result<(), String> {
    let p = path(cwd);
    if text.trim().is_empty() {
        let _ = fs::remove_file(&p);
        return Ok(());
    }
    fs::create_dir_all(p.parent().unwrap()).map_err(|e| e.to_string())?;
    fs::write(&p, text).map_err(|e| e.to_string())
}

/// Adds one line under a section, keeping each section to a sensible size (oldest entries drop off).
pub fn add(cwd: &str, section: &str, line: &str) -> Result<(), String> {
    let line = line.replace(['\r', '\n'], " ");
    let line = line.trim();
    if line.is_empty() {
        return Ok(());
    }
    let text = get(cwd);
    let mut secs: Vec<(String, Vec<String>)> = SECTIONS.iter().map(|s| (s.to_string(), Vec::new())).collect();
    let mut cur: Option<usize> = None;
    for l in text.lines() {
        if let Some(h) = l.strip_prefix("## ") {
            let h = h.trim();
            cur = Some(secs.iter().position(|(n, _)| n == h).unwrap_or_else(|| {
                secs.push((h.to_string(), Vec::new()));
                secs.len() - 1
            }));
        } else if let (Some(i), Some(item)) = (cur, l.strip_prefix("- ")) {
            secs[i].1.push(item.trim().to_string());
        }
    }
    let i = secs.iter().position(|(n, _)| n == section).unwrap_or_else(|| {
        secs.push((section.to_string(), Vec::new()));
        secs.len() - 1
    });
    if !secs[i].1.iter().any(|x| x == line) {
        secs[i].1.push(line.to_string());
    }
    let cap = if section == "Approved" || section.starts_with("Sent back") { 25 } else { 60 };
    let n = secs[i].1.len();
    if n > cap {
        secs[i].1.drain(0..n - cap);
    }
    let name = cwd.replace('\\', "/").trim_end_matches('/').rsplit('/').next().unwrap_or("project").to_string();
    let mut out = format!("# Project memory: {name}\n\n");
    for (n, items) in secs.iter().filter(|(_, v)| !v.is_empty()) {
        out.push_str(&format!("## {n}\n"));
        for it in items {
            out.push_str(&format!("- {it}\n"));
        }
        out.push('\n');
    }
    set(cwd, &out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn slug_is_stable_and_path_insensitive() {
        assert_eq!(slug(r"C:\Users\Me\Projects\Game"), slug("c:/users/me/projects/game/"));
        assert!(slug(r"C:\Users\Me\Projects\Game").starts_with("game-"));
        // Same value pi-tools.ts computes (FNV-1a of "c:/users/me/projects/game").
        assert_eq!(slug("c:/users/me/projects/game"), format!("game-{:08x}", {
            let mut h: u32 = 0x811c9dc5;
            for b in "c:/users/me/projects/game".bytes() { h ^= b as u32; h = h.wrapping_mul(0x01000193); }
            h
        }));
    }
}
