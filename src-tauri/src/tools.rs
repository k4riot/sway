//! Terminal mode tools: finds the coding CLIs installed on this PC (pi, Codex, Claude Code,
//! OpenCode, Gemini CLI, ...) so the launcher can run any of them in the embedded terminal.
//!
//! In private mode, tools whose config/history folder can be redirected by an environment variable
//! get a private folder under ~/.pi/private/tools/<id>, seeded once with the normal login files so
//! you don't have to sign in again. Other tools share their history with normal mode (the UI says so).

use std::env;
use std::fs;
use std::path::{Path, PathBuf};

use serde::Serialize;
use serde_json::Value;

use crate::config::{self, Settings};
use crate::platform;

/// (id, display name, maker, commands to look for)
const CATALOG: &[(&str, &str, &str, &[&str])] = &[
    ("codex", "Codex CLI", "OpenAI", &["codex"]),
    ("claude", "Claude Code", "Anthropic", &["claude"]),
    ("opencode", "OpenCode", "SST", &["opencode"]),
    ("gemini", "Gemini CLI", "Google", &["gemini"]),
    ("copilot", "Copilot CLI", "GitHub", &["copilot"]),
    ("qwen", "Qwen Code", "Alibaba", &["qwen"]),
    ("cursor", "Cursor Agent", "Cursor", &["cursor-agent"]),
    ("crush", "Crush", "Charm", &["crush"]),
    ("amp", "Amp", "Sourcegraph", &["amp"]),
    ("droid", "Droid", "Factory", &["droid"]),
    ("kimi", "Kimi CLI", "Moonshot AI", &["kimi"]),
    ("kilo", "Kilo Code", "Kilo", &["kilocode", "kilo"]),
    ("cline", "Cline", "Cline", &["cline"]),
    ("auggie", "Auggie", "Augment", &["auggie"]),
    ("goose", "Goose", "Block", &["goose"]),
    ("aider", "Aider", "Aider", &["aider"]),
];

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Tool {
    pub id: String,
    pub name: String,
    pub maker: String,
    pub path: String,
    /// In private mode this tool keeps its own config/history (false = shared with normal mode).
    pub private_isolated: bool,
    pub custom: bool,
}

/// Folders where CLIs usually live, besides PATH (an app started from Explorer may have a stale PATH).
fn extra_dirs() -> Vec<PathBuf> {
    let home = platform::home_dir();
    let mut v = vec![
        home.join(".bun").join("bin"),
        home.join(".local").join("bin"),
        home.join(".cargo").join("bin"),
        home.join(".opencode").join("bin"),
        home.join(".deno").join("bin"),
        home.join("go").join("bin"),
        home.join("scoop").join("shims"),
    ];
    if let Some(a) = env::var_os("APPDATA") {
        v.push(PathBuf::from(a).join("npm"));
    }
    if let Some(l) = env::var_os("LOCALAPPDATA") {
        let l = PathBuf::from(l);
        v.push(l.join("Microsoft").join("WinGet").join("Links"));
        v.push(l.join("pnpm"));
        v.push(l.join("Volta").join("bin"));
    }
    if !cfg!(windows) {
        v.push(PathBuf::from("/usr/local/bin"));
        v.push(PathBuf::from("/opt/homebrew/bin"));
    }
    v
}

fn exts() -> &'static [&'static str] {
    if cfg!(windows) {
        &[".exe", ".cmd", ".bat"]
    } else {
        &[""]
    }
}

/// PATH (skipping our own `pi` shim folder) then the usual install folders.
fn find_command(name: &str) -> Option<PathBuf> {
    let skip = |dir: &Path| dir.join(config::SHIM_MARKER).exists();
    if let Some(p) = platform::which(name, &skip) {
        return Some(p);
    }
    for dir in extra_dirs() {
        for ext in exts() {
            let p = dir.join(format!("{name}{ext}"));
            if p.is_file() {
                return Some(p);
            }
        }
    }
    None
}

fn clean(p: &Path) -> String {
    let s = p.to_string_lossy().into_owned();
    s.strip_prefix(r"\\?\").map(str::to_owned).unwrap_or(s)
}

/// Custom tools the user added: settings.customTools = [{ "name": "...", "command": "..." }].
fn custom_tools(settings: &Settings) -> Vec<(usize, String, PathBuf)> {
    settings
        .custom_tools
        .iter()
        .enumerate()
        .filter_map(|(i, v)| {
            let name = v.get("name").and_then(Value::as_str)?.trim().to_string();
            let cmd = v.get("command").and_then(Value::as_str)?.trim().to_string();
            let p = PathBuf::from(&cmd);
            let path = if p.is_file() { Some(p) } else { find_command(&cmd) }?;
            Some((i, if name.is_empty() { cmd } else { name }, path))
        })
        .collect()
}

/// Everything installed, pi first.
pub fn detect(settings: &Settings) -> Vec<Tool> {
    let mut out = Vec::new();
    if let Some(p) = config::find_pi(settings) {
        out.push(Tool {
            id: "pi".into(),
            name: "pi".into(),
            maker: "Earendil".into(),
            path: clean(&p),
            private_isolated: true,
            custom: false,
        });
    }
    for (id, name, maker, cmds) in CATALOG {
        if let Some(p) = cmds.iter().find_map(|c| find_command(c)) {
            out.push(Tool {
                id: (*id).into(),
                name: (*name).into(),
                maker: (*maker).into(),
                path: clean(&p),
                private_isolated: private_home(id).is_some(),
                custom: false,
            });
        }
    }
    for (i, name, p) in custom_tools(settings) {
        out.push(Tool {
            id: format!("custom:{i}"),
            name,
            maker: "Custom".into(),
            path: clean(&p),
            private_isolated: false,
            custom: true,
        });
    }
    out
}

/// Executable for a tool id (not pi, which pty_start resolves itself).
pub fn resolve(id: &str, settings: &Settings) -> Option<PathBuf> {
    if let Some(n) = id.strip_prefix("custom:") {
        let n: usize = n.parse().ok()?;
        return custom_tools(settings)
            .into_iter()
            .find(|(i, _, _)| *i == n)
            .map(|(_, _, p)| p);
    }
    let (_, _, _, cmds) = CATALOG.iter().find(|(i, ..)| *i == id)?;
    cmds.iter().find_map(|c| find_command(c))
}

// ---------------------------------------------------------------------------------- private mode

/// How a tool's home can be redirected: (env var, normal folder, files seeded into the private one,
/// subfolder of the private folder that the seeded files go into).
struct Home {
    vars: &'static [&'static str],
    normal: PathBuf,
    seed: &'static [&'static str],
    seed_sub: &'static str,
}

fn private_home(id: &str) -> Option<Home> {
    let home = platform::home_dir();
    match id {
        "codex" => Some(Home {
            vars: &["CODEX_HOME"],
            normal: env::var_os("CODEX_HOME")
                .map(PathBuf::from)
                .unwrap_or_else(|| home.join(".codex")),
            seed: &["auth.json", "config.toml"],
            seed_sub: "",
        }),
        "claude" => Some(Home {
            vars: &["CLAUDE_CONFIG_DIR"],
            normal: env::var_os("CLAUDE_CONFIG_DIR")
                .map(PathBuf::from)
                .unwrap_or_else(|| home.join(".claude")),
            seed: &[".credentials.json", "settings.json"],
            seed_sub: "",
        }),
        // OpenCode keeps sessions and logins under the XDG data folder.
        "opencode" => Some(Home {
            vars: &["XDG_DATA_HOME", "XDG_STATE_HOME"],
            normal: home.join(".local").join("share").join("opencode"),
            seed: &["auth.json"],
            seed_sub: "opencode",
        }),
        _ => None,
    }
}

/// Environment for a tool run from private mode (empty in normal mode or for shared tools).
pub fn private_env(id: &str) -> Vec<(&'static str, String)> {
    if !crate::private::is_private() {
        return Vec::new();
    }
    let Some(h) = private_home(id) else {
        return Vec::new();
    };
    let root = crate::private::root().join("tools").join(id);
    let seed_dir = if h.seed_sub.is_empty() {
        root.clone()
    } else {
        root.join("data").join(h.seed_sub)
    };
    let _ = fs::create_dir_all(&seed_dir);
    for f in h.seed {
        let src = h.normal.join(f);
        let dst = seed_dir.join(f);
        if src.is_file() && !dst.exists() {
            let _ = fs::copy(&src, &dst);
        }
    }
    match id {
        "opencode" => vec![
            ("XDG_DATA_HOME", clean(&root.join("data"))),
            ("XDG_STATE_HOME", clean(&root.join("state"))),
        ],
        _ => h.vars.iter().map(|v| (*v, clean(&root))).collect(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn catalog_ids_unique() {
        let mut ids: Vec<&str> = CATALOG.iter().map(|c| c.0).collect();
        ids.sort();
        ids.dedup();
        assert_eq!(ids.len(), CATALOG.len());
        assert!(!ids.contains(&"pi"));
    }

    #[test]
    fn isolated_tools() {
        assert!(private_home("codex").is_some());
        assert!(private_home("claude").is_some());
        assert!(private_home("gemini").is_none());
    }
}
