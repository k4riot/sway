//! Lists pi session files (~/.pi/agent/sessions/--<path>--/<ts>_<id>.jsonl) for the sidebar
//! and the /resume picker. Reads only what is needed for titles.

use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use serde::Serialize;
use serde_json::Value;

use crate::platform;

const HEAD_BYTES: u64 = 1024 * 1024;
const TAIL_BYTES: u64 = 512 * 1024;
const MAX_SESSIONS: usize = 600;

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SessionInfo {
    pub path: String,
    pub id: String,
    pub cwd: String,
    pub name: Option<String>,
    pub title: Option<String>,
    pub created: Option<String>,
    pub modified_ms: u64,
    pub size: u64,
    pub message_count: usize,
}

/// Session folder for the current mode. Private mode always uses its own agent folder.
pub fn sessions_dir() -> PathBuf {
    if crate::private::is_private() {
        return crate::private::agent_dir().join("sessions");
    }
    normal_sessions_dir()
}

/// Normal mode's session folder: PI_CODING_AGENT_SESSION_DIR → settings.json `sessionDir` → default.
pub fn normal_sessions_dir() -> PathBuf {
    if let Some(dir) = std::env::var_os("PI_CODING_AGENT_SESSION_DIR") {
        return PathBuf::from(dir);
    }
    let agent = platform::normal_agent_dir();
    if let Ok(text) = fs::read_to_string(agent.join("settings.json")) {
        if let Ok(v) = serde_json::from_str::<Value>(&text) {
            if let Some(dir) = v.get("sessionDir").and_then(Value::as_str) {
                let dir = dir.trim();
                if !dir.is_empty() {
                    let expanded = if let Some(rest) = dir.strip_prefix("~/") {
                        platform::home_dir().join(rest)
                    } else {
                        PathBuf::from(dir)
                    };
                    return expanded;
                }
            }
        }
    }
    agent.join("sessions")
}

pub fn list() -> Vec<SessionInfo> {
    list_in(&sessions_dir())
}

/// Normal mode's sessions (private mode can see them; it opens a private copy).
pub fn list_normal() -> Vec<SessionInfo> {
    list_in(&normal_sessions_dir())
}

/// Copies a normal-mode session into private mode's folder (once) and returns the private copy.
pub fn import_to_private(path: &Path) -> Result<String, String> {
    let root = normal_sessions_dir()
        .canonicalize()
        .map_err(|e| e.to_string())?;
    let canon = path.canonicalize().map_err(|e| e.to_string())?;
    if !canon.starts_with(&root) || canon.extension().and_then(|e| e.to_str()) != Some("jsonl") {
        return Err("That isn't a normal-mode session file.".into());
    }
    let rel = canon.strip_prefix(&root).map_err(|e| e.to_string())?;
    let dest = crate::private::agent_dir().join("sessions").join(rel);
    if !dest.exists() {
        if let Some(dir) = dest.parent() {
            fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        }
        fs::copy(&canon, &dest).map_err(|e| e.to_string())?;
    }
    let s = dest.to_string_lossy().into_owned();
    Ok(s.strip_prefix(r"\\?\").map(str::to_owned).unwrap_or(s))
}

fn list_in(root: &Path) -> Vec<SessionInfo> {
    let root = root.to_path_buf();
    let mut files: Vec<(PathBuf, u64, u64)> = Vec::new();
    collect(&root, 0, &mut files);
    files.sort_by(|a, b| b.1.cmp(&a.1));
    files.truncate(MAX_SESSIONS);
    files
        .into_iter()
        .filter_map(|(path, modified, size)| read_info(&path, modified, size))
        .collect()
}

fn collect(dir: &Path, depth: u32, out: &mut Vec<(PathBuf, u64, u64)>) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let Ok(meta) = entry.metadata() else { continue };
        if meta.is_dir() {
            if depth < 2 {
                collect(&path, depth + 1, out);
            }
        } else if path.extension().and_then(|e| e.to_str()) == Some("jsonl") {
            let modified = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as u64)
                .unwrap_or(0);
            out.push((path, modified, meta.len()));
        }
    }
}

fn read_text(path: &Path, size: u64) -> Option<String> {
    let mut f = File::open(path).ok()?;
    if size <= HEAD_BYTES + TAIL_BYTES {
        let mut s = String::new();
        f.read_to_string(&mut s).ok()?;
        return Some(s);
    }
    let mut head = vec![0u8; HEAD_BYTES as usize];
    f.read_exact(&mut head).ok()?;
    f.seek(SeekFrom::End(-(TAIL_BYTES as i64))).ok()?;
    let mut tail = Vec::new();
    f.read_to_end(&mut tail).ok()?;
    // Cut both halves to whole lines so every remaining line is valid JSON.
    let head_end = head.iter().rposition(|b| *b == b'\n').unwrap_or(0);
    let tail_start = tail
        .iter()
        .position(|b| *b == b'\n')
        .map(|i| i + 1)
        .unwrap_or(0);
    let mut s = String::from_utf8_lossy(&head[..head_end]).into_owned();
    s.push('\n');
    s.push_str(&String::from_utf8_lossy(&tail[tail_start..]));
    Some(s)
}

fn read_info(path: &Path, modified_ms: u64, size: u64) -> Option<SessionInfo> {
    let text = read_text(path, size)?;
    let mut lines = text.lines();
    let header: Value = serde_json::from_str(lines.next()?).ok()?;
    if header.get("type").and_then(Value::as_str) != Some("session") {
        return None;
    }
    let mut info = SessionInfo {
        path: path.to_string_lossy().into_owned(),
        id: str_field(&header, "id").unwrap_or_default(),
        cwd: str_field(&header, "cwd").unwrap_or_default(),
        name: None,
        title: None,
        created: str_field(&header, "timestamp"),
        modified_ms,
        size,
        message_count: 0,
    };
    for line in lines {
        if line.contains("\"type\":\"session_info\"") {
            if let Ok(v) = serde_json::from_str::<Value>(line) {
                info.name = str_field(&v, "name").filter(|n| !n.trim().is_empty());
            }
        } else if line.contains("\"type\":\"message\"") {
            info.message_count += 1;
            if info.title.is_none() && line.contains("\"role\":\"user\"") {
                if let Ok(v) = serde_json::from_str::<Value>(line) {
                    info.title = v.get("message").and_then(first_text).map(|t| summarize(&t));
                }
            }
        }
    }
    Some(info)
}

fn str_field(v: &Value, key: &str) -> Option<String> {
    v.get(key).and_then(Value::as_str).map(str::to_owned)
}

fn first_text(msg: &Value) -> Option<String> {
    match msg.get("content")? {
        Value::String(s) => Some(s.clone()),
        Value::Array(blocks) => blocks.iter().find_map(|b| {
            (b.get("type").and_then(Value::as_str) == Some("text"))
                .then(|| b.get("text").and_then(Value::as_str).map(str::to_owned))
                .flatten()
        }),
        _ => None,
    }
}

fn summarize(text: &str) -> String {
    let collapsed: String = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if collapsed.chars().count() > 120 {
        let mut s: String = collapsed.chars().take(117).collect();
        s.push('…');
        s
    } else {
        collapsed
    }
}

/// Reads just the header cwd of one session file (used when resuming from another project).
pub fn session_cwd(path: &Path) -> Option<String> {
    let mut f = File::open(path).ok()?;
    let mut buf = vec![0u8; 64 * 1024];
    let n = f.read(&mut buf).ok()?;
    let first = String::from_utf8_lossy(&buf[..n]);
    let line = first.lines().next()?;
    let v: Value = serde_json::from_str(line).ok()?;
    str_field(&v, "cwd")
}

/// Moves a session file into ~/.pi/agent/sessions-trash instead of deleting it.
pub fn trash(path: &Path) -> Result<String, String> {
    let root = sessions_dir();
    let canon_root = root.canonicalize().map_err(|e| e.to_string())?;
    let canon = path.canonicalize().map_err(|e| e.to_string())?;
    if !canon.starts_with(&canon_root)
        || canon.extension().and_then(|e| e.to_str()) != Some("jsonl")
    {
        return Err("Only session files inside the pi sessions folder can be removed".into());
    }
    let trash_dir = platform::pi_agent_dir().join("sessions-trash");
    fs::create_dir_all(&trash_dir).map_err(|e| e.to_string())?;
    let name = canon.file_name().ok_or("bad file name")?;
    let dest = trash_dir.join(name);
    fs::rename(&canon, &dest)
        .or_else(|_| fs::copy(&canon, &dest).and_then(|_| fs::remove_file(&canon)))
        .map_err(|e| e.to_string())?;
    Ok(dest.to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_header_title_and_name() {
        let dir = std::env::temp_dir().join(format!("pi-app-test-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let file = dir.join("2026_abc.jsonl");
        let body = [
            r#"{"type":"session","version":3,"id":"abc","timestamp":"2026-12-01T00:00:00.000Z","cwd":"C:\\proj"}"#,
            r#"{"type":"message","id":"1","parentId":null,"timestamp":"t","message":{"role":"user","content":[{"type":"text","text":"Fix   the\nbuild please"}],"timestamp":1}}"#,
            r#"{"type":"message","id":"2","parentId":"1","timestamp":"t","message":{"role":"assistant","content":[]}}"#,
            r#"{"type":"session_info","id":"3","parentId":"2","timestamp":"t","name":"Build fix"}"#,
        ]
        .join("\n");
        fs::write(&file, &body).unwrap();
        let info = read_info(&file, 1, body.len() as u64).unwrap();
        assert_eq!(info.id, "abc");
        assert_eq!(info.cwd, "C:\\proj");
        assert_eq!(info.title.as_deref(), Some("Fix the build please"));
        assert_eq!(info.name.as_deref(), Some("Build fix"));
        assert_eq!(info.message_count, 2);
        assert_eq!(session_cwd(&file).as_deref(), Some("C:\\proj"));
        fs::remove_dir_all(&dir).ok();
    }
}
