//! Built-in workflows Sway installs and keeps up to date:
//! - Superpowers (obra/superpowers): brainstorm → plan → TDD → review → verify, as pi skills.
//! - CLI-Anything (HKUDS/CLI-Anything): the /cli-anything pi extension that turns any software into an
//!   agent-native CLI, plus CLI-Hub (`cli-hub`) and its catalog skill for ready-made CLIs.

use crate::{config, platform};
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

const SUPERPOWERS: &str = "git:github.com/obra/superpowers";
const CLI_ANYTHING_REPO: &str = "https://github.com/HKUDS/CLI-Anything.git";

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub superpowers: bool,
    pub superpowers_version: String,
    pub cli_anything: bool,
    pub cli_hub: bool,
    pub cli_hub_version: String,
    pub hub_skill: bool,
    pub git: bool,
    pub python: String,
}

fn agent() -> PathBuf {
    platform::normal_agent_dir()
}

fn run(cmd: &mut Command) -> Result<String, String> {
    platform::hide_console(cmd);
    let out = cmd.output().map_err(|e| e.to_string())?;
    let text = format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
    if out.status.success() {
        Ok(text)
    } else {
        let tail: String = text.lines().rev().take(12).collect::<Vec<_>>().into_iter().rev().collect::<Vec<_>>().join("\n");
        Err(if tail.trim().is_empty() { format!("exited with {}", out.status) } else { tail })
    }
}

/// The Python launcher that works on this PC (py on Windows, python3 elsewhere).
pub(crate) fn python() -> Option<(String, Vec<String>)> {
    let tries: Vec<(&str, Vec<&str>)> = if cfg!(windows) { vec![("py", vec!["-3"]), ("python", vec![]), ("python3", vec![])] } else { vec![("python3", vec![]), ("python", vec![])] };
    for (exe, pre) in tries {
        let mut c = Command::new(exe);
        c.args(&pre).arg("--version");
        if let Ok(v) = run(&mut c) {
            if v.to_lowercase().contains("python 3") {
                return Some((exe.to_string(), pre.iter().map(|s| s.to_string()).collect()));
            }
        }
    }
    None
}

/// cli-hub's version if it's installed (on PATH or as a Python module).
fn cli_hub_version() -> Option<String> {
    let mut c = Command::new(cli_hub_path().unwrap_or_else(|| PathBuf::from(if cfg!(windows) { "cli-hub.exe" } else { "cli-hub" })));
    c.arg("--version");
    if let Ok(v) = run(&mut c) {
        return Some(v.trim().to_string());
    }
    let (exe, pre) = python()?;
    let mut c = Command::new(exe);
    c.args(&pre).args(["-m", "pip", "show", "cli-anything-hub"]);
    let out = run(&mut c).ok()?;
    out.lines().find_map(|l| l.strip_prefix("Version:")).map(|v| v.trim().to_string())
}

fn superpowers_dir() -> Option<PathBuf> {
    // pi keeps git packages under <agent>/git/<host>/<owner>/<repo>.
    let candidates = [
        agent().join("git").join("github.com").join("obra").join("superpowers"),
        agent().join("packages").join("superpowers"),
    ];
    candidates.into_iter().find(|p| p.join("skills").join("using-superpowers").join("SKILL.md").is_file())
}

pub fn status() -> Status {
    let sp = superpowers_dir();
    let sp_version = sp
        .as_ref()
        .and_then(|d| fs::read_to_string(d.join("package.json")).ok())
        .and_then(|t| serde_json::from_str::<serde_json::Value>(&t).ok())
        .and_then(|v| v["version"].as_str().map(String::from))
        .unwrap_or_default();
    let listed = fs::read_to_string(agent().join("settings.json")).map(|t| t.contains("obra/superpowers")).unwrap_or(false);
    let hub = cli_hub_version();
    Status {
        superpowers: sp.is_some() || listed,
        superpowers_version: sp_version,
        cli_anything: agent().join("extensions").join("cli-anything").join("index.ts").is_file(),
        cli_hub: hub.is_some(),
        cli_hub_version: hub.unwrap_or_default(),
        hub_skill: agent().join("skills").join("cli-hub-meta-skill").join("SKILL.md").is_file(),
        git: run(Command::new("git").arg("--version")).is_ok(),
        python: python().map(|(e, _)| e).unwrap_or_default(),
    }
}

/// Superpowers through pi's own package manager (`pi install` / `pi update`).
fn install_superpowers(settings: &config::Settings) -> Result<String, String> {
    let pi = config::find_pi(settings).ok_or("Couldn't find pi. Install pi first (Settings → pi).")?;
    let mut c = Command::new(&pi);
    c.args(["install", SUPERPOWERS]);
    match run(&mut c) {
        Ok(out) => Ok(format!("Superpowers installed.\n{}", out.trim())),
        Err(e) if e.to_lowercase().contains("already") => {
            let mut u = Command::new(&pi);
            u.args(["update", SUPERPOWERS]);
            run(&mut u).map(|o| format!("Superpowers updated.\n{}", o.trim())).map_err(|e| format!("Couldn't update Superpowers: {e}"))
        }
        Err(e) => Err(format!("`pi install {SUPERPOWERS}` failed: {e}")),
    }
}

/// A sparse checkout of just the parts CLI-Anything's pi extension needs (the full repo is ~100 MB).
fn cli_anything_checkout() -> Result<PathBuf, String> {
    if run(Command::new("git").arg("--version")).is_err() {
        return Err("Git isn't installed. Install it (winget install --id Git.Git -e), then try again.".into());
    }
    let dir = platform::app_config_dir().join("cache").join("vendor").join("CLI-Anything");
    let parts = [".pi-extension", "cli-anything-plugin", "cli-hub-meta-skill"];
    if dir.join(".git").is_dir() {
        run(Command::new("git").arg("-C").arg(&dir).args(["pull", "--ff-only", "--depth", "1"])).map_err(|e| format!("Couldn't update CLI-Anything: {e}"))?;
    } else {
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.parent().unwrap()).map_err(|e| e.to_string())?;
        run(Command::new("git").args(["clone", "--depth", "1", "--filter=blob:none", "--sparse", CLI_ANYTHING_REPO]).arg(&dir))
            .map_err(|e| format!("Couldn't download CLI-Anything: {e}"))?;
    }
    run(Command::new("git").arg("-C").arg(&dir).args(["sparse-checkout", "set"]).args(parts)).map_err(|e| format!("Couldn't fetch CLI-Anything files: {e}"))?;
    Ok(dir)
}

fn copy_files(src: &Path, dst: &Path, ext: Option<&[&str]>) -> Result<usize, String> {
    if !src.is_dir() {
        return Ok(0);
    }
    fs::create_dir_all(dst).map_err(|e| e.to_string())?;
    let mut n = 0;
    for e in fs::read_dir(src).map_err(|e| e.to_string())?.flatten() {
        let p = e.path();
        if !p.is_file() {
            continue;
        }
        let keep = ext.map_or(true, |list| p.extension().map_or(false, |x| list.iter().any(|w| x.eq_ignore_ascii_case(w))));
        if keep {
            fs::copy(&p, dst.join(e.file_name())).map_err(|e| e.to_string())?;
            n += 1;
        }
    }
    Ok(n)
}

/// Does what CLI-Anything's install.sh does, without needing bash.
fn install_cli_anything() -> Result<String, String> {
    let repo = cli_anything_checkout()?;
    let plugin = repo.join("cli-anything-plugin");
    let ext_src = repo.join(".pi-extension").join("cli-anything");
    if !ext_src.join("index.ts").is_file() {
        return Err("CLI-Anything's pi extension wasn't found in the download (the repo layout may have changed).".into());
    }
    let target = agent().join("extensions").join("cli-anything");
    let _ = fs::remove_dir_all(&target);
    fs::create_dir_all(&target).map_err(|e| e.to_string())?;
    fs::copy(ext_src.join("index.ts"), target.join("index.ts")).map_err(|e| e.to_string())?;
    copy_files(&plugin.join("commands"), &target.join("commands"), Some(&["md"]))?;
    copy_files(&plugin.join("guides"), &target.join("guides"), Some(&["md"]))?;
    copy_files(&plugin.join("templates"), &target.join("templates"), None)?;
    copy_files(&plugin.join("tests"), &target.join("tests"), Some(&["py"]))?;
    fs::create_dir_all(target.join("scripts")).map_err(|e| e.to_string())?;
    for (f, to) in [("HARNESS.md", target.join("HARNESS.md")), ("repl_skin.py", target.join("scripts").join("repl_skin.py")), ("skill_generator.py", target.join("scripts").join("skill_generator.py"))] {
        if plugin.join(f).is_file() {
            fs::copy(plugin.join(f), to).map_err(|e| e.to_string())?;
        }
    }
    // The CLI-Hub catalog skill, so the agent knows to look for ready-made CLIs.
    let skill_src = repo.join("cli-hub-meta-skill").join("SKILL.md");
    if skill_src.is_file() {
        let dst = agent().join("skills").join("cli-hub-meta-skill");
        fs::create_dir_all(&dst).map_err(|e| e.to_string())?;
        fs::copy(&skill_src, dst.join("SKILL.md")).map_err(|e| e.to_string())?;
    }
    Ok(format!("CLI-Anything extension installed to {}", target.display()))
}

/// CLI-Hub (the `cli-hub` package manager for ready-made agent CLIs), through pip.
fn install_cli_hub() -> Result<String, String> {
    let (exe, pre) = python().ok_or("Python 3 isn't installed, and CLI-Hub needs it. Install it (winget install --id Python.Python.3.13 -e --scope user), then try again.")?;
    let mut c = Command::new(&exe);
    c.args(&pre).args(["-m", "pip", "install", "--user", "--upgrade", "cli-anything-hub"]);
    run(&mut c).map_err(|e| format!("`pip install cli-anything-hub` failed: {e}"))?;
    // pip --user puts cli-hub in a Scripts folder that often isn't on PATH: record the exact path for the agent.
    let mut q = Command::new(&exe);
    q.args(&pre).args(["-c", "import os,sysconfig;print(sysconfig.get_path('scripts', os.name + '_user'));print(sysconfig.get_path('scripts'))"]);
    let dirs = run(&mut q).unwrap_or_default();
    let name = if cfg!(windows) { "cli-hub.exe" } else { "cli-hub" };
    let found = dirs.lines().map(|d| PathBuf::from(d.trim()).join(name)).find(|p| p.is_file());
    match found {
        Some(p) => {
            let _ = fs::write(agent().join("sway-cli-hub.txt"), p.display().to_string());
            Ok(format!("CLI-Hub installed at {}", p.display()))
        }
        None => Err(format!("cli-anything-hub installed, but the cli-hub program wasn't found in {}", dirs.trim().replace('\n', " or "))),
    }
}

/// Where cli-hub lives (recorded at install), else whatever is on PATH.
fn cli_hub_path() -> Option<PathBuf> {
    fs::read_to_string(agent().join("sway-cli-hub.txt")).ok().map(|s| PathBuf::from(s.trim())).filter(|p| p.is_file())
}

/// Installs or updates one workflow: "superpowers", "cli-anything", "cli-hub" or "all".
pub fn install(which: &str, settings: &config::Settings) -> Result<String, String> {
    match which {
        "superpowers" => install_superpowers(settings),
        "cli-anything" => install_cli_anything(),
        "cli-hub" => install_cli_hub(),
        "all" => {
            let mut done = Vec::new();
            let mut errs = Vec::new();
            for (name, r) in [("Superpowers", install_superpowers(settings)), ("CLI-Anything", install_cli_anything()), ("CLI-Hub", install_cli_hub())] {
                match r {
                    Ok(_) => done.push(name),
                    Err(e) => errs.push(format!("{name}: {e}")),
                }
            }
            if errs.is_empty() { Ok(format!("Installed {}", done.join(", "))) } else { Err(errs.join("\n\n")) }
        }
        _ => Err(format!("Unknown workflow {which}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Real installs (network + git + Python). CI runs these on Windows with `cargo test -- --ignored`.
    #[test]
    #[ignore]
    fn installs_cli_anything_and_hub() {
        let r = install_cli_anything();
        assert!(r.is_ok(), "{r:?}");
        let ext = agent().join("extensions").join("cli-anything");
        for f in ["index.ts", "HARNESS.md", "commands/cli-anything.md", "scripts/repl_skin.py"] {
            assert!(ext.join(f).is_file(), "missing {f}");
        }
        assert!(agent().join("skills").join("cli-hub-meta-skill").join("SKILL.md").is_file());
        // Second run updates in place.
        assert!(install_cli_anything().is_ok());
        let h = install_cli_hub();
        assert!(h.is_ok(), "{h:?}");
        let st = status();
        assert!(st.cli_anything && st.hub_skill && st.cli_hub, "status: cli_anything={} hub_skill={} cli_hub={}", st.cli_anything, st.hub_skill, st.cli_hub);
    }
}
