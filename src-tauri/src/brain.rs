//! Pi Brain vault access for the in-app graph: reads every note and its [[wikilinks]],
//! reads/writes single notes (inside the vault only) and moves notes to the vault's .trash.

use std::collections::HashMap;
use std::fs;
use std::path::{Component, Path, PathBuf};

use serde::Serialize;
use serde_json::Value;

use crate::platform;

const MAX_NOTES: usize = 5000;

/// The vault for the current mode. Private mode has its own (see private.rs).
pub fn vault_dir() -> PathBuf {
    if crate::private::is_private() {
        crate::private::vault_dir()
    } else {
        normal_vault_dir()
    }
}

/// Normal mode's vault, same resolution as the pi-brain extension:
/// PI_BRAIN_DIR → pi-brain.json → ~/Documents/Pi Brain.
pub fn normal_vault_dir() -> PathBuf {
    if let Some(d) = std::env::var_os("PI_BRAIN_DIR") {
        return PathBuf::from(d);
    }
    if let Ok(text) = fs::read_to_string(platform::normal_agent_dir().join("pi-brain.json")) {
        if let Ok(v) = serde_json::from_str::<Value>(&text) {
            if let Some(p) = v.get("vault").and_then(Value::as_str) {
                if !p.trim().is_empty() {
                    return PathBuf::from(p.trim());
                }
            }
        }
    }
    platform::home_dir().join("Documents").join("Pi Brain")
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Node {
    id: String,
    title: String,
    folder: String,
    kind: String,
    status: String,
    scope: String,
    score: f64,
    uses: f64,
    size: u64,
    modified_ms: u64,
}

#[derive(Serialize)]
pub struct Link {
    s: String,
    t: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Graph {
    vault: String,
    exists: bool,
    nodes: Vec<Node>,
    links: Vec<Link>,
}

fn front_matter(text: &str) -> HashMap<String, String> {
    let mut out = HashMap::new();
    let Some(rest) = text.strip_prefix("---") else {
        return out;
    };
    let Some(end) = rest.find("\n---") else {
        return out;
    };
    for line in rest[..end].lines() {
        if let Some((k, v)) = line.split_once(':') {
            out.insert(k.trim().to_string(), v.trim().trim_matches('"').to_string());
        }
    }
    out
}

fn wikilinks(text: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut rest = text;
    while let Some(i) = rest.find("[[") {
        rest = &rest[i + 2..];
        let Some(j) = rest.find("]]") else { break };
        let inner = &rest[..j];
        rest = &rest[j + 2..];
        if inner.contains('\n') || inner.is_empty() {
            continue;
        }
        let target = inner
            .split('|')
            .next()
            .unwrap_or("")
            .split('#')
            .next()
            .unwrap_or("")
            .trim();
        if !target.is_empty() {
            out.push(target.replace('\\', "/"));
        }
    }
    out
}

fn collect(dir: &Path, root: &Path, out: &mut Vec<PathBuf>) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for e in entries.flatten() {
        let p = e.path();
        let name = e.file_name().to_string_lossy().to_string();
        if name.starts_with('.') || name == "Events" {
            continue;
        }
        if p.is_dir() {
            collect(&p, root, out);
        } else if name.ends_with(".md") && out.len() < MAX_NOTES {
            out.push(p);
        }
    }
}

fn rel_id(root: &Path, p: &Path) -> String {
    let rel = p
        .strip_prefix(root)
        .unwrap_or(p)
        .to_string_lossy()
        .replace('\\', "/");
    rel.trim_end_matches(".md").to_string()
}

/// `shared`: in private mode, read normal mode's vault instead (read-only view).
fn root_for(shared: bool) -> PathBuf {
    if shared {
        normal_vault_dir()
    } else {
        vault_dir()
    }
}

pub fn graph(shared: bool) -> Graph {
    let root = root_for(shared);
    let mut files = Vec::new();
    collect(&root, &root, &mut files);
    let mut nodes = Vec::new();
    let mut raw_links: Vec<(String, String)> = Vec::new();
    for p in &files {
        let Ok(text) = fs::read_to_string(p) else {
            continue;
        };
        let id = rel_id(&root, p);
        let fm = front_matter(&text);
        let folder = id
            .rsplit_once('/')
            .map(|(f, _)| f.to_string())
            .unwrap_or_default();
        let title = text
            .lines()
            .find_map(|l| l.strip_prefix("# "))
            .map(str::to_string)
            .unwrap_or_else(|| id.rsplit('/').next().unwrap_or(&id).to_string());
        let meta = fs::metadata(p).ok();
        nodes.push(Node {
            title,
            kind: fm.get("type").cloned().unwrap_or_else(|| {
                if folder.is_empty() {
                    "index".into()
                } else {
                    folder.to_lowercase()
                }
            }),
            status: fm.get("status").cloned().unwrap_or_default(),
            scope: fm.get("scope").cloned().unwrap_or_default(),
            score: fm.get("score").and_then(|s| s.parse().ok()).unwrap_or(0.0),
            uses: fm.get("uses").and_then(|s| s.parse().ok()).unwrap_or(0.0),
            size: meta.as_ref().map(|m| m.len()).unwrap_or(0),
            modified_ms: meta
                .and_then(|m| m.modified().ok())
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as u64)
                .unwrap_or(0),
            folder,
            id: id.clone(),
        });
        for t in wikilinks(&text) {
            raw_links.push((id.clone(), t));
        }
    }
    // Resolve links like Obsidian: exact path first, then unique basename.
    let by_path: HashMap<String, String> = nodes
        .iter()
        .map(|n| (n.id.to_lowercase(), n.id.clone()))
        .collect();
    let mut by_base: HashMap<String, Vec<String>> = HashMap::new();
    for n in &nodes {
        let base = n.id.rsplit('/').next().unwrap_or(&n.id).to_lowercase();
        by_base.entry(base).or_default().push(n.id.clone());
    }
    let mut seen = std::collections::HashSet::new();
    let mut links = Vec::new();
    for (s, t) in raw_links {
        let key = t.trim_end_matches(".md").to_lowercase();
        let target = by_path.get(&key).cloned().or_else(|| {
            let base = key.rsplit('/').next().unwrap_or(&key).to_string();
            by_base.get(&base).and_then(|v| v.first().cloned())
        });
        if let Some(t) = target {
            if t != s && seen.insert((s.clone(), t.clone())) {
                links.push(Link { s: s.clone(), t });
            }
        }
    }
    Graph {
        exists: root.is_dir(),
        vault: root.to_string_lossy().into_owned(),
        nodes,
        links,
    }
}

/// Resolves a note id ("Lessons/L-123") to a path, refusing anything outside the vault.
fn note_path(id: &str) -> Result<PathBuf, String> {
    note_path_in(&vault_dir(), id)
}

fn note_path_in(root: &Path, id: &str) -> Result<PathBuf, String> {
    let rel = Path::new(id.trim_start_matches(['/', '\\']));
    if rel.components().any(|c| !matches!(c, Component::Normal(_))) {
        return Err("Invalid note path".into());
    }
    let mut p = root.join(rel);
    if p.extension().and_then(|e| e.to_str()) != Some("md") {
        p.set_extension("md");
    }
    Ok(p)
}

pub fn read(id: &str, shared: bool) -> Result<String, String> {
    fs::read_to_string(note_path_in(&root_for(shared), id)?).map_err(|e| e.to_string())
}

pub fn write(id: &str, text: &str) -> Result<(), String> {
    let p = note_path(id)?;
    if let Some(dir) = p.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let tmp = p.with_extension("md.tmp-app");
    fs::write(&tmp, text).map_err(|e| e.to_string())?;
    fs::rename(&tmp, &p).map_err(|e| e.to_string())
}

/// Moves a note into the vault's .trash folder (Obsidian's own convention), never deletes.
pub fn trash(id: &str) -> Result<String, String> {
    let p = note_path(id)?;
    let trash = vault_dir().join(".trash");
    fs::create_dir_all(&trash).map_err(|e| e.to_string())?;
    let name = p.file_name().ok_or("bad name")?;
    let dest = trash.join(name);
    fs::rename(&p, &dest).map_err(|e| e.to_string())?;
    Ok(dest.to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_links_and_front_matter() {
        let t = "---\ntype: lesson\nscore: 2\n---\n# Title\nSee [[Projects/runtime]] and [[Brain|the brain]] and [[Lessons/L-1#Rule]].";
        assert_eq!(
            wikilinks(t),
            vec!["Projects/runtime", "Brain", "Lessons/L-1"]
        );
        let fm = front_matter(t);
        assert_eq!(fm.get("type").map(String::as_str), Some("lesson"));
        assert_eq!(fm.get("score").map(String::as_str), Some("2"));
    }

    #[test]
    fn rejects_escaping_paths() {
        assert!(note_path("../secret").is_err());
        assert!(note_path("Lessons/ok").is_ok());
    }
}
