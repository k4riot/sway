//! Self-test (/doctor): checks every part of Sway on this PC and says how to fix what's broken.
//! The UI adds its own checks (models, the brain, extension load errors, pop-out windows, notifications).

use crate::{config, platform, workflows};
use serde::Serialize;
use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::mpsc;
use std::time::Duration;

#[derive(Serialize, Clone)]
pub struct Check {
    pub id: String,
    pub label: String,
    /// "ok", "warn" or "fail"
    pub state: String,
    pub detail: String,
    /// Set when doctor_fix can repair it automatically.
    pub fix: Option<String>,
}

fn check(id: &str, label: &str, state: &str, detail: impl Into<String>, fix: Option<&str>) -> Check {
    Check { id: id.into(), label: label.into(), state: state.into(), detail: detail.into(), fix: fix.map(String::from) }
}

fn version_of(cmd: &str, args: &[&str]) -> Option<String> {
    let mut c = Command::new(cmd);
    c.args(args);
    platform::hide_console(&mut c);
    let out = c.output().ok()?;
    let text = format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
    if !out.status.success() {
        return None;
    }
    text.lines().map(str::trim).find(|l| !l.is_empty()).map(String::from)
}

const PI_PC: &str = include_str!("../../extension/pi-pc.ts");

/// The C# and PowerShell host inside pi-pc.ts (between `String.raw\`` and the closing backtick).
fn embedded(name: &str) -> Option<String> {
    let start = PI_PC.find(&format!("export const {name} = String.raw`"))? + format!("export const {name} = String.raw`").len();
    let end = PI_PC[start..].find("\n`;")? + start;
    Some(PI_PC[start..end].to_string())
}

/// Compiles and pings the PC-control helper exactly as the agent's `computer` tool does.
fn pc_helper() -> Check {
    if !cfg!(windows) {
        return check("pc", "PC control", "warn", "Mouse, keyboard and screen control is Windows-only for now.", None);
    }
    let (Some(cs), Some(ps)) = (embedded("CSHARP"), embedded("PS_HOST")) else {
        return check("pc", "PC control", "fail", "The helper source is missing from this build.", None);
    };
    let dir: PathBuf = std::env::temp_dir().join("sway-doctor-pc");
    let _ = std::fs::create_dir_all(&dir);
    if std::fs::write(dir.join("SwayPc.cs"), cs).is_err() || std::fs::write(dir.join("host.ps1"), ps).is_err() {
        return check("pc", "PC control", "fail", "Couldn't write the helper to the temp folder.", None);
    }
    let mut c = Command::new("powershell.exe");
    c.args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-STA", "-File"]).arg(dir.join("host.ps1"));
    c.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null());
    platform::hide_console(&mut c);
    let Ok(mut child) = c.spawn() else {
        return check("pc", "PC control", "fail", "Couldn't start PowerShell.", None);
    };
    let stdout = child.stdout.take().unwrap();
    let (tx, rx) = mpsc::channel::<String>();
    std::thread::spawn(move || {
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            if tx.send(line).is_err() {
                break;
            }
        }
    });
    let first = rx.recv_timeout(Duration::from_secs(60));
    let result = match first {
        Ok(l) if l == "READY" => {
            // {"action":"ping"} in base64, as the extension sends it.
            let _ = child.stdin.as_mut().map(|s| s.write_all(b"eyJhY3Rpb24iOiJwaW5nIn0=\n"));
            match rx.recv_timeout(Duration::from_secs(10)) {
                Ok(_) => check("pc", "PC control", "ok", "Helper compiled and answered (screen, mouse, keyboard, windows, UI Automation).", None),
                Err(_) => check("pc", "PC control", "fail", "Helper started but didn't answer.", None),
            }
        }
        Ok(l) if l.starts_with("FATAL ") => check("pc", "PC control", "fail", format!("Helper didn't compile: {}", String::from_utf8_lossy(&decode_b64(&l[6..]))), None),
        Ok(l) => check("pc", "PC control", "fail", format!("Unexpected output: {l}"), None),
        Err(_) => check("pc", "PC control", "fail", "Helper didn't start within 60s.", None),
    };
    let _ = child.kill();
    result
}

fn decode_b64(s: &str) -> Vec<u8> {
    const T: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = Vec::new();
    let (mut buf, mut bits) = (0u32, 0u32);
    for c in s.bytes() {
        let Some(v) = T.iter().position(|&x| x == c) else { continue };
        buf = (buf << 6) | v as u32;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((buf >> bits) as u8);
        }
    }
    out
}

fn browser() -> Check {
    match crate::find_browser() {
        None => check("browser", "AI browser", "fail", "No Edge or Chrome found, so the AI can't browse or use your accounts.", None),
        Some(exe) => {
            let mut c = Command::new(&exe);
            c.args(["--headless=new", "--disable-gpu", "--dump-dom", "data:text/html,<p>sway-ok</p>"]);
            c.stdout(Stdio::piped()).stderr(Stdio::null());
            platform::hide_console(&mut c);
            let ok = c.spawn().ok().and_then(|child| {
                let (tx, rx) = mpsc::channel();
                std::thread::spawn(move || {
                    let _ = tx.send(child.wait_with_output());
                });
                rx.recv_timeout(Duration::from_secs(20)).ok()?.ok()
            });
            match ok {
                Some(o) if String::from_utf8_lossy(&o.stdout).contains("sway-ok") => check("browser", "AI browser", "ok", format!("{} works headless.", exe.file_name().unwrap_or_default().to_string_lossy()), None),
                _ => check("browser", "AI browser", "warn", format!("Found {} but it didn't open a page headless within 20s.", exe.display()), None),
            }
        }
    }
}

pub fn run(settings: &config::Settings) -> Vec<Check> {
    let mut out = Vec::new();
    // pi itself
    match config::find_pi(settings) {
        None => out.push(check("pi", "pi", "fail", "pi isn't installed or wasn't found. Settings → pi lets you point Sway at it.", Some("pi"))),
        Some(p) => {
            let v = version_of(&p.to_string_lossy(), &["--version"]).unwrap_or_else(|| "version unknown".into());
            out.push(check("pi", "pi", "ok", format!("{v} · {}", p.display()), None));
        }
    }
    // Node (the browser and PC tools need 22+ for WebSocket and type stripping)
    match version_of("node", &["--version"]) {
        None => out.push(check("node", "Node.js", "fail", "Node.js isn't installed.", Some("node"))),
        Some(v) => {
            let major: u32 = v.trim_start_matches('v').split('.').next().and_then(|m| m.parse().ok()).unwrap_or(0);
            if major >= 22 {
                out.push(check("node", "Node.js", "ok", v, None));
            } else {
                out.push(check("node", "Node.js", "warn", format!("{v}: the AI browser needs Node 22 or newer."), Some("node")));
            }
        }
    }
    // Sway's own extensions
    let ext = platform::normal_agent_dir().join("extensions");
    let missing: Vec<&str> = ["pi-app.ts", "pi-brain.ts", "pi-tools.ts", "pi-pc.ts"].into_iter().filter(|f| !ext.join(f).is_file()).collect();
    out.push(if missing.is_empty() {
        check("ext", "Sway extensions", "ok", "pi-app, pi-brain, pi-tools and pi-pc are installed.", None)
    } else {
        check("ext", "Sway extensions", "fail", format!("Missing {} in {}. Restarting Sway reinstalls them.", missing.join(", "), ext.display()), None)
    });
    // Tools Sway's workflows rely on
    let wf = workflows::status();
    out.push(if wf.git { check("git", "Git", "ok", version_of("git", &["--version"]).unwrap_or_default(), None) } else { check("git", "Git", "fail", "Git isn't installed (needed for Rewind, swarm agents and CLI-Anything).", Some("git")) });
    out.push(if !wf.python.is_empty() { check("python", "Python 3", "ok", format!("via {}", wf.python), None) } else { check("python", "Python 3", "warn", "Python 3 isn't installed (needed for CLI-Hub).", Some("python")) });
    out.push(check("superpowers", "Superpowers", if wf.superpowers { "ok" } else { "warn" }, if wf.superpowers { format!("installed{}", if wf.superpowers_version.is_empty() { String::new() } else { format!(" · v{}", wf.superpowers_version) }) } else { "not installed".into() }, if wf.superpowers { None } else { Some("superpowers") }));
    out.push(check("cli-anything", "CLI-Anything", if wf.cli_anything { "ok" } else { "warn" }, if wf.cli_anything { "installed" } else { "not installed" }, if wf.cli_anything { None } else { Some("cli-anything") }));
    out.push(check("cli-hub", "CLI-Hub", if wf.cli_hub { "ok" } else { "warn" }, if wf.cli_hub { format!("installed {}", wf.cli_hub_version) } else { "not installed".into() }, if wf.cli_hub { None } else { Some("cli-hub") }));
    out.push(browser());
    out.push(pc_helper());
    // PC profile the extension writes on first run
    let pc = platform::normal_agent_dir().join("sway-pc.json");
    out.push(if pc.is_file() { check("pcscan", "PC scan", "ok", "Every model knows this PC's OS, hardware and toolchains.", None) } else { check("pcscan", "PC scan", "warn", "Not done yet: it runs the first time pi starts a session.", None) });
    out
}

const PY: &str = "winget install --id Python.Python.3.13 -e --scope user --accept-source-agreements --accept-package-agreements --override \"/quiet InstallAllUsers=0 PrependPath=1 Include_pip=1 Include_launcher=1\"";
const HUB: &str = "py -3.13 -m pip install --user --upgrade cli-anything-hub";

/// Runs install steps in a visible PowerShell window (so you see progress and any prompt). PATH is reloaded
/// after each step, so a tool installed in step one is found in step two.
fn console(steps: &[&str], msg: &str) -> Result<String, String> {
    if !cfg!(windows) {
        return Err(format!("Run this yourself: {}", steps.join(" && ")));
    }
    let mut script = String::from("$Host.UI.RawUI.WindowTitle = 'Sway setup'\n");
    for st in steps {
        script.push_str(&format!(
            "Write-Host '> {s}' -ForegroundColor Cyan\n{s}\nif ($LASTEXITCODE -and $LASTEXITCODE -ne 0) {{ Write-Host 'That step failed (exit code' $LASTEXITCODE'). See the message above.' -ForegroundColor Red }}\n$env:Path = [Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')\n",
            s = st.replace('\'', "''")
        ));
    }
    script.push_str("Write-Host ''\nWrite-Host '  Done. You can close this window.' -ForegroundColor Green\n");
    let mut c = Command::new("powershell.exe");
    c.args(["-NoProfile", "-NoExit", "-ExecutionPolicy", "Bypass", "-Command", &script]);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        c.creation_flags(platform::CREATE_NEW_CONSOLE);
    }
    c.spawn().map_err(|e| format!("Couldn't open a window: {e}"))?;
    Ok(msg.to_string())
}

/// Repairs what it can: installs missing tools (winget on Windows) or a workflow.
pub fn fix(id: &str, settings: &config::Settings) -> Result<String, String> {
    match id {
        "cli-hub" if workflows::python().is_none() => console(&[PY, HUB], "Installing Python, then CLI-Hub, in a new window. Run the self-test again when it finishes."),
        "superpowers" | "cli-anything" | "cli-hub" => workflows::install(id, settings),
        "python" => console(&[PY, HUB], "Installing Python (and CLI-Hub) in a new window. Run the self-test again when it finishes."),
        "node" => console(&["winget install --id OpenJS.NodeJS.LTS -e --accept-source-agreements --accept-package-agreements"], "Installing Node.js in a new window. Restart Sway when it finishes."),
        "git" => console(&["winget install --id Git.Git -e --accept-source-agreements --accept-package-agreements"], "Installing Git in a new window. Restart Sway when it finishes."),
        "pi" => console(&["npm install -g @earendil-works/pi-coding-agent"], "Installing pi in a new window. Restart Sway when it finishes."),
        _ => Err(format!("Sway can't fix '{id}' automatically.")),
    }
}
