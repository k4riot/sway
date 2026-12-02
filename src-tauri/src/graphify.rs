//! Graphify (github.com/Graphify-Labs/graphify): turns a project into a knowledge graph
//! (`graphify-out/graph.json`, `GRAPH_REPORT.md`, `graph.html`) that the agent can query
//! instead of grepping. Code is parsed locally with tree-sitter, so building needs no LLM.
//!
//! Sway installs it with uv (`graphifyy` on PyPI), registers its pi skill and native guard,
//! builds/updates graphs per project folder, and shows them in its own graph explorer.

use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

use serde::Serialize;
use serde_json::{json, Value};

use crate::platform;

const OUT_DIR: &str = "graphify-out";

/// The graphify executable: PATH first, then where uv/pipx and pip --user put it.
pub fn exe() -> Option<PathBuf> {
    let name = if cfg!(windows) { "graphify.exe" } else { "graphify" };
    let mut dirs: Vec<PathBuf> = std::env::var_os("PATH").map(|p| std::env::split_paths(&p).collect()).unwrap_or_default();
    let home = platform::home_dir();
    dirs.push(home.join(".local").join("bin"));
    if let Some(appdata) = std::env::var_os("APPDATA") {
        // pip install --user: %APPDATA%\Python\Python3xx\Scripts
        if let Ok(rd) = fs::read_dir(PathBuf::from(appdata).join("Python")) {
            dirs.extend(rd.flatten().map(|e| e.path().join("Scripts")));
        }
    }
    if let Some(local) = std::env::var_os("LOCALAPPDATA") {
        if let Ok(rd) = fs::read_dir(PathBuf::from(local).join("Programs").join("Python")) {
            dirs.extend(rd.flatten().map(|e| e.path().join("Scripts")));
        }
    }
    dirs.into_iter().map(|d| d.join(name)).find(|p| p.is_file())
}

/// Puts graphify's folder on this process's PATH (inherited by pi and terminals) so the agent
/// can run `graphify query` even when it was installed after Sway started.
pub fn ensure_on_path() {
    let Some(dir) = exe().and_then(|e| e.parent().map(Path::to_path_buf)) else { return };
    let current = std::env::var_os("PATH").unwrap_or_default();
    if std::env::split_paths(&current).any(|p| p == dir) {
        return;
    }
    let mut parts = vec![dir];
    parts.extend(std::env::split_paths(&current));
    if let Ok(joined) = std::env::join_paths(parts) {
        std::env::set_var("PATH", joined);
    }
}

fn command(exe: &Path, cwd: &Path) -> Command {
    let mut cmd = Command::new(exe);
    cmd.current_dir(cwd)
        .env("PYTHONIOENCODING", "utf-8")
        .env("PYTHONUTF8", "1")
        .env("NO_COLOR", "1")
        .env("GRAPHIFY_NO_TIPS", "1");
    platform::hide_console(&mut cmd);
    cmd
}

fn project(cwd: &str) -> Result<PathBuf, String> {
    let p = PathBuf::from(cwd);
    if cwd.trim().is_empty() || !p.is_dir() {
        return Err("Open a project folder first".into());
    }
    Ok(p)
}

/// Strips ANSI colour codes and trims the output of a graphify run.
fn clean_output(bytes: &[u8]) -> String {
    let s = String::from_utf8_lossy(bytes);
    let mut out = String::with_capacity(s.len());
    let mut chars = s.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\u{1b}' {
            if chars.peek() == Some(&'[') {
                chars.next();
                for d in chars.by_ref() {
                    if d.is_ascii_alphabetic() {
                        break;
                    }
                }
            }
            continue;
        }
        if c != '\r' {
            out.push(c);
        }
    }
    out.trim().to_string()
}

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct GraphInfo {
    pub exists: bool,
    pub nodes: usize,
    pub links: usize,
    pub communities: usize,
    pub built_ms: u64,
    pub report: bool,
    pub html: bool,
    pub dir: String,
}

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub installed: bool,
    pub exe: String,
    pub version: String,
    /// pi skill (`/skill:graphify`) present in pi's agent folder.
    pub skill: bool,
    /// Native pi guard package registered in pi's settings.
    pub guard: bool,
    /// Git hook that rebuilds the graph on commit / checkout.
    pub hook: bool,
    pub graph: GraphInfo,
}

fn graph_info(dir: &Path) -> GraphInfo {
    let out = dir.join(OUT_DIR);
    let file = out.join("graph.json");
    let mut info = GraphInfo { dir: out.to_string_lossy().into_owned(), ..Default::default() };
    let Ok(meta) = fs::metadata(&file) else { return info };
    info.exists = true;
    info.built_ms = meta.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_millis() as u64).unwrap_or(0);
    info.report = out.join("GRAPH_REPORT.md").is_file();
    info.html = out.join("graph.html").is_file();
    if let Some(v) = fs::read(&file).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok()) {
        let nodes = v.get("nodes").and_then(Value::as_array);
        info.nodes = nodes.map(Vec::len).unwrap_or(0);
        info.links = v.get("links").or_else(|| v.get("edges")).and_then(Value::as_array).map(Vec::len).unwrap_or(0);
        let mut comms = std::collections::HashSet::new();
        for n in nodes.into_iter().flatten() {
            if let Some(c) = n.get("community") {
                comms.insert(c.to_string());
            }
        }
        info.communities = comms.len();
    }
    info
}

fn hook_installed(dir: &Path) -> bool {
    let hooks = dir.join(".git").join("hooks");
    ["post-commit", "post-checkout"].iter().any(|h| fs::read_to_string(hooks.join(h)).map(|s| s.contains("graphify")).unwrap_or(false))
}

pub fn status(cwd: &str) -> Status {
    let mut st = Status::default();
    let agent = platform::normal_agent_dir();
    st.skill = agent.join("skills").join("graphify").join("SKILL.md").is_file();
    st.guard = fs::read_to_string(agent.join("settings.json")).map(|s| s.to_lowercase().contains("graphify")).unwrap_or(false);
    if let Some(exe) = exe() {
        ensure_on_path();
        st.installed = true;
        st.exe = exe.to_string_lossy().into_owned();
        if let Ok(out) = command(&exe, &platform::home_dir()).arg("--version").output() {
            let text = clean_output(&out.stdout);
            st.version = text.split_whitespace().find(|w| w.chars().next().map_or(false, |c| c.is_ascii_digit())).unwrap_or("").to_string();
        }
    }
    if let Ok(dir) = project(cwd) {
        st.graph = graph_info(&dir);
        st.hook = hook_installed(&dir);
    }
    st
}

/// Opens a console that installs (or upgrades) graphify with uv and wires it into pi.
pub fn install() -> Result<(), String> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let script = r#"
$ErrorActionPreference = 'Continue'
$Host.UI.RawUI.WindowTitle = 'Sway - install Graphify'
Write-Host ''
Write-Host '  Installing Graphify: knowledge graphs of your code for the agent' -ForegroundColor Cyan
Write-Host ''
$bin = Join-Path $env:USERPROFILE '.local\bin'
$env:Path = "$bin;$env:Path"
$uv = (Get-Command uv -ErrorAction SilentlyContinue).Source
if (-not $uv -and (Test-Path "$bin\uv.exe")) { $uv = "$bin\uv.exe" }
if (-not $uv) {
  Write-Host 'uv (the Python tool installer) is not on this PC. Installing it with winget...' -ForegroundColor Yellow
  winget install --id astral-sh.uv -e
  $env:Path = [Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User') + ";$bin"
  $uv = (Get-Command uv -ErrorAction SilentlyContinue).Source
}
if ($uv) {
  Write-Host '> uv tool install graphifyy' -ForegroundColor DarkGray
  & $uv tool install --upgrade --python 3.12 'graphifyy[mcp,watch,pdf]'
  & $uv tool update-shell | Out-Null
} else {
  $py = (Get-Command python -ErrorAction SilentlyContinue).Source
  if (-not $py) { Write-Host 'Could not find uv or Python. Install uv from https://docs.astral.sh/uv/ and try again.' -ForegroundColor Red; return }
  Write-Host '> pip install --user graphifyy' -ForegroundColor DarkGray
  & $py -m pip install --user --upgrade 'graphifyy[mcp,watch,pdf]'
}
$g = (Get-Command graphify -ErrorAction SilentlyContinue).Source
if (-not $g -and (Test-Path "$bin\graphify.exe")) { $g = "$bin\graphify.exe" }
if (-not $g) { Write-Host 'Graphify did not install. Scroll up for the error.' -ForegroundColor Red; return }
Write-Host ''
Write-Host '> graphify install --platform pi   (the /skill:graphify skill)' -ForegroundColor DarkGray
& $g install --platform pi
Write-Host '> graphify pi guard install   (nudges pi to use the graph instead of grepping)' -ForegroundColor DarkGray
& $g pi guard install
Write-Host ''
Write-Host '  Done. Close this window and press "Check again" in Sway.' -ForegroundColor Green
"#;
        Command::new("powershell.exe")
            .args(["-NoProfile", "-NoExit", "-ExecutionPolicy", "Bypass", "-Command", script])
            .creation_flags(platform::CREATE_NEW_CONSOLE)
            .spawn()
            .map(|_| ())
            .map_err(|e| format!("Couldn't open a console: {e}"))
    }
    #[cfg(not(windows))]
    {
        Err("Run: uv tool install graphifyy && graphify install --platform pi && graphify pi guard install".into())
    }
}

/// Builds or updates the code graph for a folder (`graphify update`, no LLM needed).
pub fn build(cwd: &str, force: bool) -> Result<String, String> {
    let dir = project(cwd)?;
    let exe = exe().ok_or("Graphify isn't installed")?;
    let mut cmd = command(&exe, &dir);
    cmd.arg("update").arg(&dir);
    if force {
        cmd.arg("--force");
    }
    let out = cmd.output().map_err(|e| e.to_string())?;
    let mut text = clean_output(&out.stdout);
    let err = clean_output(&out.stderr);
    if !err.is_empty() {
        if !text.is_empty() {
            text.push('\n');
        }
        text.push_str(&err);
    }
    if out.status.success() && dir.join(OUT_DIR).join("graph.json").is_file() {
        Ok(text)
    } else {
        Err(if text.is_empty() { "Graphify couldn't build the graph".into() } else { text })
    }
}

/// The graph for the explorer: only the fields it draws, to keep the payload small.
pub fn graph(cwd: &str) -> Result<Value, String> {
    let dir = project(cwd)?;
    let bytes = fs::read(dir.join(OUT_DIR).join("graph.json")).map_err(|_| "No graph yet".to_string())?;
    let v: Value = serde_json::from_slice(&bytes).map_err(|e| format!("graph.json is damaged: {e}"))?;
    let s = |n: &Value, k: &str| n.get(k).and_then(Value::as_str).unwrap_or("").to_string();
    let nodes: Vec<Value> = v
        .get("nodes")
        .and_then(Value::as_array)
        .map(|a| {
            a.iter()
                .map(|n| {
                    json!({
                        "id": n.get("id").map(|x| x.as_str().map(str::to_owned).unwrap_or_else(|| x.to_string())).unwrap_or_default(),
                        "label": s(n, "label"),
                        "type": s(n, "file_type"),
                        "file": s(n, "source_file"),
                        "loc": s(n, "source_location"),
                        "community": n.get("community").cloned().unwrap_or(Value::Null),
                    })
                })
                .collect()
        })
        .unwrap_or_default();
    let id = |x: Option<&Value>| x.map(|x| x.as_str().map(str::to_owned).unwrap_or_else(|| x.to_string())).unwrap_or_default();
    let links: Vec<Value> = v
        .get("links")
        .or_else(|| v.get("edges"))
        .and_then(Value::as_array)
        .map(|a| a.iter().map(|l| json!({ "s": id(l.get("source")), "t": id(l.get("target")), "r": s(l, "relation"), "c": s(l, "confidence") })).collect())
        .unwrap_or_default();
    Ok(json!({ "nodes": nodes, "links": links }))
}

pub fn report(cwd: &str) -> Result<String, String> {
    let dir = project(cwd)?;
    fs::read_to_string(dir.join(OUT_DIR).join("GRAPH_REPORT.md")).map_err(|_| "No report yet".into())
}

/// `graphify query "<q>"`, `graphify path "<a>" "<b>"` or `graphify explain "<name>"`.
pub fn ask(cwd: &str, kind: &str, args: &[String]) -> Result<String, String> {
    let dir = project(cwd)?;
    let exe = exe().ok_or("Graphify isn't installed")?;
    let need = match kind {
        "query" | "explain" => 1,
        "path" => 2,
        _ => return Err("Unknown question type".into()),
    };
    if args.len() != need || args.iter().any(|a| a.trim().is_empty() || a.starts_with('-')) {
        return Err("Type what to look for".into());
    }
    let mut cmd = command(&exe, &dir);
    cmd.arg(kind).args(args.iter().map(|a| a.trim()));
    if kind == "query" {
        cmd.args(["--budget", "1500"]);
    }
    let out = cmd.output().map_err(|e| e.to_string())?;
    let text = clean_output(&out.stdout);
    let err = clean_output(&out.stderr);
    Ok(match (text.is_empty(), err.is_empty()) {
        (false, _) => text,
        (true, false) => err,
        (true, true) => "No answer from the graph.".into(),
    })
}

/// Turns the git hook (rebuild on commit / branch switch) on or off for a folder.
pub fn hook(cwd: &str, on: bool) -> Result<(), String> {
    let dir = project(cwd)?;
    if !dir.join(".git").exists() {
        return Err("This folder isn't a git repository".into());
    }
    let exe = exe().ok_or("Graphify isn't installed")?;
    let out = command(&exe, &dir).args(["hook", if on { "install" } else { "uninstall" }]).output().map_err(|e| e.to_string())?;
    if out.status.success() {
        Ok(())
    } else {
        Err(clean_output(&out.stderr))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strips_ansi() {
        assert_eq!(clean_output(b"\x1b[32mok\x1b[0m\r\n"), "ok");
    }
}
