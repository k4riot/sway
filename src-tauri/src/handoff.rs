//! Hand-off between coding agents: reads the conversation a terminal-mode agent (Claude Code, Codex) keeps
//! on disk for a folder, so another agent can pick the same task up when the first one hits its usage limit.
//!
//! Only reads files; never changes the other tool's sessions.

use std::fs;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};

use serde_json::Value;

use crate::platform;

/// Most text handed over (characters). The task itself and the latest turns matter most, so the middle is
/// what gets cut.
const MAX_CHARS: usize = 24_000;
const MAX_TURN: usize = 2_400;

/// Where a tool keeps its data: its private copy in private mode, else the usual folder (or the env override).
fn agent_home(id: &str) -> Option<PathBuf> {
    let (var, dir) = match id {
        "claude" => ("CLAUDE_CONFIG_DIR", ".claude"),
        "codex" => ("CODEX_HOME", ".codex"),
        _ => return None,
    };
    if crate::private::is_private() {
        return Some(crate::private::root().join("tools").join(id));
    }
    Some(std::env::var_os(var).map(PathBuf::from).unwrap_or_else(|| platform::home_dir().join(dir)))
}

/// Claude Code's folder name for a project: the path with every character that isn't a letter or digit
/// replaced by '-' (C:\Users\me\app -> C--Users-me-app).
pub fn claude_slug(cwd: &str) -> String {
    cwd.chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect()
}

fn newest(files: impl Iterator<Item = PathBuf>) -> Option<PathBuf> {
    files
        .filter_map(|p| fs::metadata(&p).and_then(|m| m.modified()).ok().map(|t| (t, p)))
        .max_by_key(|(t, _)| *t)
        .map(|(_, p)| p)
}

fn jsonl_files(dir: &Path) -> Vec<PathBuf> {
    fs::read_dir(dir)
        .map(|d| d.flatten().map(|e| e.path()).filter(|p| p.extension().is_some_and(|x| x == "jsonl")).collect())
        .unwrap_or_default()
}

/// Codex keeps sessions as ~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl; the first line names the folder.
fn codex_session(home: &Path, cwd: &str) -> Option<PathBuf> {
    let mut files = Vec::new();
    let root = home.join("sessions");
    let mut stack = vec![root];
    while let Some(d) = stack.pop() {
        for e in fs::read_dir(&d).into_iter().flatten().flatten() {
            let p = e.path();
            if p.is_dir() {
                stack.push(p);
            } else if p.file_name().and_then(|n| n.to_str()).is_some_and(|n| n.starts_with("rollout-") && n.ends_with(".jsonl")) {
                files.push(p);
            }
        }
    }
    files.sort_by_key(|p| std::cmp::Reverse(fs::metadata(p).and_then(|m| m.modified()).ok()));
    let want = norm(cwd);
    files.into_iter().take(40).find(|p| {
        let Ok(f) = fs::File::open(p) else { return false };
        let mut first = String::new();
        let _ = BufReader::new(f).read_line(&mut first);
        let v: Value = serde_json::from_str(&first).unwrap_or(Value::Null);
        let c = v.pointer("/payload/cwd").or_else(|| v.get("cwd")).and_then(Value::as_str).unwrap_or("");
        norm(c) == want
    })
}

fn norm(p: &str) -> String {
    p.trim_end_matches(['\\', '/']).replace('\\', "/").to_lowercase()
}

/// One turn of the conversation: who said it and what.
#[derive(Debug, PartialEq)]
pub struct Turn {
    pub role: String,
    pub text: String,
}

fn clip(s: &str, max: usize) -> String {
    let s = s.trim();
    if s.chars().count() <= max {
        return s.to_string();
    }
    let head: String = s.chars().take(max * 2 / 3).collect();
    let tail: String = s.chars().rev().take(max / 3).collect::<Vec<_>>().into_iter().rev().collect();
    format!("{head}\n[…]\n{tail}")
}

/// Text of a message's content: plain strings, text blocks, and short notes for tool calls.
fn content_text(content: &Value) -> String {
    match content {
        Value::String(s) => s.clone(),
        Value::Array(items) => items
            .iter()
            .filter_map(|b| {
                let kind = b.get("type").and_then(Value::as_str).unwrap_or("");
                match kind {
                    "text" | "input_text" | "output_text" => b.get("text").and_then(Value::as_str).map(str::to_string),
                    "tool_use" => {
                        let name = b.get("name").and_then(Value::as_str).unwrap_or("tool");
                        let input = b.get("input").map(|i| clip(&i.to_string(), 300)).unwrap_or_default();
                        Some(format!("[used {name}: {input}]"))
                    }
                    _ => None,
                }
            })
            .collect::<Vec<_>>()
            .join("\n"),
        _ => String::new(),
    }
}

/// Claude Code: {"type":"user"|"assistant","message":{"role":..,"content":..}} per line.
pub fn parse_claude(lines: impl Iterator<Item = String>) -> Vec<Turn> {
    let mut out = Vec::new();
    for line in lines {
        let Ok(v) = serde_json::from_str::<Value>(&line) else { continue };
        let kind = v.get("type").and_then(Value::as_str).unwrap_or("");
        if kind != "user" && kind != "assistant" {
            continue;
        }
        if v.get("isMeta").and_then(Value::as_bool) == Some(true) {
            continue;
        }
        let text = v.get("message").and_then(|m| m.get("content")).map(content_text).unwrap_or_default();
        // Tool results come back as "user" turns with no text of their own: skip those.
        if text.trim().is_empty() || text.starts_with("<command-") || text.starts_with("<local-command") {
            continue;
        }
        out.push(Turn { role: kind.to_string(), text: clip(&text, MAX_TURN) });
    }
    out
}

/// Codex: {"type":"response_item","payload":{"type":"message","role":..,"content":[..]}} and function calls.
pub fn parse_codex(lines: impl Iterator<Item = String>) -> Vec<Turn> {
    let mut out = Vec::new();
    for line in lines {
        let Ok(v) = serde_json::from_str::<Value>(&line) else { continue };
        let p = v.get("payload").unwrap_or(&v);
        match p.get("type").and_then(Value::as_str) {
            Some("message") => {
                let role = p.get("role").and_then(Value::as_str).unwrap_or("");
                if role != "user" && role != "assistant" {
                    continue;
                }
                let text = p.get("content").map(content_text).unwrap_or_default();
                // Codex puts its environment and instructions in early "user" messages.
                if text.trim().is_empty() || text.trim_start().starts_with("<environment_context>") || text.trim_start().starts_with("<user_instructions>") {
                    continue;
                }
                out.push(Turn { role: role.to_string(), text: clip(&text, MAX_TURN) });
            }
            Some("function_call") => {
                let name = p.get("name").and_then(Value::as_str).unwrap_or("tool");
                let args = p.get("arguments").and_then(Value::as_str).unwrap_or("");
                out.push(Turn { role: "assistant".into(), text: format!("[used {name}: {}]", clip(args, 300)) });
            }
            _ => {}
        }
    }
    out
}

/// The conversation as text: the first request in full, then as many of the latest turns as fit.
pub fn render(turns: &[Turn]) -> String {
    if turns.is_empty() {
        return String::new();
    }
    let line = |t: &Turn| format!("{}: {}", if t.role == "user" { "User" } else { "Agent" }, t.text);
    let first_user = turns.iter().position(|t| t.role == "user");
    let mut head = first_user.map(|i| line(&turns[i])).unwrap_or_default();
    if head.len() > MAX_CHARS / 3 {
        head = clip(&head, MAX_CHARS / 3);
    }
    let mut tail: Vec<String> = Vec::new();
    let mut used = head.len();
    for (i, t) in turns.iter().enumerate().rev() {
        if Some(i) == first_user {
            break;
        }
        let l = line(t);
        if used + l.len() + 2 > MAX_CHARS {
            tail.push("[… earlier turns left out …]".into());
            break;
        }
        used += l.len() + 2;
        tail.push(l);
    }
    tail.reverse();
    let mut parts = Vec::new();
    if !head.is_empty() {
        parts.push(head);
    }
    parts.extend(tail);
    parts.join("\n\n")
}

/// The latest conversation `tool` had in `cwd`, as text ("" when there is none or the tool keeps no history).
pub fn transcript(tool: &str, cwd: &str) -> String {
    let Some(home) = agent_home(tool) else { return String::new() };
    let file = match tool {
        "claude" => newest(jsonl_files(&home.join("projects").join(claude_slug(cwd))).into_iter()),
        "codex" => codex_session(&home, cwd),
        _ => None,
    };
    let Some(file) = file else { return String::new() };
    let Ok(f) = fs::File::open(&file) else { return String::new() };
    let lines = BufReader::new(f).lines().map_while(Result::ok);
    let turns = if tool == "claude" { parse_claude(lines) } else { parse_codex(lines) };
    render(&turns)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn claude_folder_names_match_claude_code() {
        assert_eq!(claude_slug(r"C:\Users\me\my app"), "C--Users-me-my-app");
        assert_eq!(claude_slug("/home/me/app.v2"), "-home-me-app-v2");
    }

    #[test]
    fn reads_claude_code_sessions() {
        let lines = [
            r#"{"type":"summary","summary":"x"}"#,
            r#"{"type":"user","message":{"role":"user","content":"Add a dark mode toggle"}}"#,
            r#"{"type":"assistant","message":{"role":"assistant","content":[{"type":"text","text":"On it."},{"type":"tool_use","name":"Edit","input":{"file_path":"a.css"}}]}}"#,
            r#"{"type":"user","message":{"role":"user","content":[{"type":"tool_result","content":"ok"}]}}"#,
            r#"{"type":"user","isMeta":true,"message":{"role":"user","content":"meta"}}"#,
        ];
        let t = parse_claude(lines.iter().map(|s| s.to_string()));
        assert_eq!(t.len(), 2);
        assert_eq!(t[0], Turn { role: "user".into(), text: "Add a dark mode toggle".into() });
        assert!(t[1].text.contains("On it.") && t[1].text.contains("[used Edit"));
    }

    #[test]
    fn reads_codex_sessions() {
        let lines = [
            r#"{"type":"session_meta","payload":{"cwd":"C:\\p"}}"#,
            r#"{"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"<environment_context>x</environment_context>"}]}}"#,
            r#"{"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"Fix the failing test"}]}}"#,
            r#"{"type":"response_item","payload":{"type":"function_call","name":"shell","arguments":"{\"command\":[\"cargo\",\"test\"]}"}}"#,
            r#"{"type":"response_item","payload":{"type":"message","role":"assistant","content":[{"type":"output_text","text":"The test expects 3."}]}}"#,
        ];
        let t = parse_codex(lines.iter().map(|s| s.to_string()));
        assert_eq!(t.len(), 3);
        assert_eq!(t[0].text, "Fix the failing test");
        assert!(t[1].text.starts_with("[used shell"));
    }

    #[test]
    fn render_keeps_the_task_and_the_latest_turns() {
        let mut turns = vec![Turn { role: "user".into(), text: "THE TASK".into() }];
        for i in 0..400 {
            turns.push(Turn { role: "assistant".into(), text: format!("step {i} {}", "x".repeat(200)) });
        }
        let out = render(&turns);
        assert!(out.starts_with("User: THE TASK"));
        assert!(out.contains("step 399"));
        assert!(!out.contains("step 0 "));
        assert!(out.len() <= MAX_CHARS + 200);
    }
}
