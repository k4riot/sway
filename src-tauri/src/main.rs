// No console window for the GUI in release builds (so `pi app` returns immediately).
#![cfg_attr(
    all(not(debug_assertions), target_os = "windows"),
    windows_subsystem = "windows"
)]

mod brain;
mod config;
mod crypto;
mod media;
mod models_cfg;
mod platform;
mod plugins;
mod graphify;
mod handoff;
mod tray;
mod policy;
mod preview;
mod review;
mod remote;
mod telegram;
mod gitops;
mod swarm;
mod workflows;
mod doctor;
mod memory;
mod accounts;
mod private;
mod providers;
mod pty;
mod rpc;
mod sessions;
mod setup;
mod terminal;
mod tools;

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Manager, State};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

use config::Settings;
use rpc::PiManager;

struct AppState {
    pi: PiManager,
    swarm: swarm::Swarm,
    pty: pty::PtyManager,
    launch: LaunchArgs,
    settings: Mutex<Settings>,
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
struct LaunchArgs {
    cwd: String,
    session: Option<String>,
    resume_latest: bool,
    /// `--task "…"` / `run "…"`: a task to start as soon as Sway is ready.
    task: Option<String>,
    /// `--queue`: put the task in the queue instead of starting it right away.
    queue: bool,
}

/// `pi-app [app] [DIR] [--cwd DIR] [--session FILE] [-c|--continue] [--task "…" | run "…"] [--queue]`
/// The leading `app` is accepted because the `pi` shim forwards `pi app ...` verbatim.
fn parse_args(settings: &Settings) -> LaunchArgs {
    let mut args = std::env::args().skip(1).peekable();
    let mut out = LaunchArgs::default();
    let mut cwd: Option<PathBuf> = None;
    if args.peek().map(|a| a == "app").unwrap_or(false) {
        args.next();
    }
    while let Some(a) = args.next() {
        match a.as_str() {
            "--session" | "-s" => out.session = args.next(),
            "--cwd" | "-C" => cwd = args.next().map(PathBuf::from),
            "-c" | "--continue" => out.resume_latest = true,
            "--task" | "-t" | "run" => out.task = args.next().filter(|t| !t.trim().is_empty()),
            "--queue" | "-q" => out.queue = true,
            other if !other.starts_with('-') && Path::new(other).is_dir() => {
                cwd = Some(PathBuf::from(other))
            }
            _ => {}
        }
    }
    let cwd = cwd
        .or_else(|| std::env::current_dir().ok().filter(|d| !is_launcher_dir(d)))
        .or_else(|| {
            let d = settings.default_cwd.trim();
            (!d.is_empty() && Path::new(d).is_dir()).then(|| PathBuf::from(d))
        })
        .unwrap_or_else(platform::home_dir);
    let cwd = cwd.canonicalize().unwrap_or(cwd);
    out.cwd = clean_path(&cwd);
    out
}

/// Folders a shortcut or Explorer may start us in that are never a real project.
fn is_launcher_dir(d: &Path) -> bool {
    let s = d.to_string_lossy().to_ascii_lowercase();
    let exe_dir = std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|p| p.to_string_lossy().to_ascii_lowercase()));
    s.ends_with("\\system32") || s == "/" || exe_dir.as_deref() == Some(s.as_str())
}

/// Strips the `\\?\` prefix canonicalize() adds on Windows (pi and users expect normal paths).
fn clean_path(p: &Path) -> String {
    let s = p.to_string_lossy().into_owned();
    s.strip_prefix(r"\\?\").map(str::to_owned).unwrap_or(s)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct LaunchInfo {
    launch: LaunchArgs,
    settings: Settings,
    pi_path: Option<String>,
    home: String,
    platform: &'static str,
    version: &'static str,
    sessions_dir: String,
    agent_dir: String,
    private: private::Status,
}

#[tauri::command]
fn get_launch(state: State<'_, AppState>) -> LaunchInfo {
    let settings = state.settings.lock().map(|s| s.clone()).unwrap_or_default();
    let mut launch = state.launch.clone();
    if private::is_private() {
        // A session named on the command line belongs to normal mode.
        launch.session = None;
        launch.resume_latest = false;
    }
    LaunchInfo {
        launch,
        private: private::status(),
        pi_path: config::find_pi(&settings).map(|p| clean_path(&p)),
        settings,
        home: clean_path(&platform::home_dir()),
        platform: std::env::consts::OS,
        version: env!("CARGO_PKG_VERSION"),
        sessions_dir: clean_path(&sessions::sessions_dir()),
        agent_dir: clean_path(&platform::pi_agent_dir()),
    }
}

#[tauri::command]
fn save_settings(state: State<'_, AppState>, settings: Settings) -> Result<Option<String>, String> {
    config::save(&settings)?;
    config::write_model_instructions(&settings);
    if private::is_private() {
        private::write_pi_model_scope(&settings.private_models);
    }
    let pi = config::find_pi(&settings).map(|p| clean_path(&p));
    *state.settings.lock().map_err(|_| "state poisoned")? = settings;
    Ok(pi)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct StartOpts {
    cwd: String,
    session: Option<String>,
    #[serde(default)]
    resume_latest: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct StartInfo {
    gen: u64,
    pi_path: String,
    cwd: String,
    session: Option<String>,
    note: Option<String>,
}

#[tauri::command]
async fn pi_start(
    app: AppHandle,
    state: State<'_, AppState>,
    opts: StartOpts,
) -> Result<StartInfo, String> {
    let settings = state.settings.lock().map(|s| s.clone()).unwrap_or_default();
    let pi = config::find_pi(&settings).ok_or_else(|| {
        "Couldn't find pi. Install it (npm i -g @earendil-works/pi-coding-agent) or set its path in Settings.".to_string()
    })?;
    let mut cwd = PathBuf::from(&opts.cwd);
    let mut note = None;
    let mut session = opts.session.filter(|s| !s.trim().is_empty());
    if let Some(s) = &session {
        if Path::new(s).is_file() {
            // pi resumes a session in its own working directory; match it so tools agree.
            if let Some(scwd) = sessions::session_cwd(Path::new(s)) {
                if Path::new(&scwd).is_dir() {
                    cwd = PathBuf::from(scwd);
                }
            }
        } else {
            note = Some("That session hasn't been saved yet, so a new one was started.".into());
            session = None;
        }
    }
    if !cwd.is_dir() {
        cwd = platform::home_dir();
        note = Some(format!(
            "Folder {} not found; using your home folder.",
            opts.cwd
        ));
    }

    private::sync_auth();
    config::write_model_instructions(&settings);
    let mut args: Vec<String> = vec!["--mode".into(), "rpc".into()];
    if let Some(s) = &session {
        args.push("--session".into());
        args.push(s.clone());
    } else if opts.resume_latest {
        args.push("--continue".into());
    }
    args.extend(
        settings
            .pi_args
            .iter()
            .filter(|a| !a.trim().is_empty())
            .cloned(),
    );

    let gen = state.pi.start(&app, &pi, &args, &cwd)?;
    Ok(StartInfo {
        gen,
        pi_path: clean_path(&pi),
        cwd: clean_path(&cwd),
        session,
        note,
    })
}

#[tauri::command]
fn pi_send(state: State<'_, AppState>, line: String) -> Result<(), String> {
    state.pi.send(&line)
}

#[tauri::command]
async fn pi_stop(state: State<'_, AppState>) -> Result<(), String> {
    state.pi.stop();
    Ok(())
}

#[tauri::command]
fn pi_gen(state: State<'_, AppState>) -> Option<u64> {
    state.pi.current_gen()
}

#[tauri::command]
async fn list_sessions() -> Result<Vec<sessions::SessionInfo>, String> {
    Ok(sessions::list())
}

#[tauri::command]
fn trash_session(path: String) -> Result<String, String> {
    sessions::trash(Path::new(&path))
}

/// Skills, prompt templates and plugins: what pi has, and what Claude has on this PC.
#[tauri::command]
async fn plugins_inventory() -> Result<Value, String> {
    Ok(serde_json::json!({
        "piSkills": plugins::pi_skills(),
        "piPrompts": plugins::pi_prompts(),
        "claudeSkills": plugins::claude_skills(),
        "claudePlugins": plugins::claude_plugins(),
    }))
}

#[tauri::command]
fn import_claude_skill(path: String) -> Result<String, String> {
    plugins::import_skill(&path)
}

#[tauri::command]
fn import_claude_plugin(path: String) -> Result<plugins::ImportResult, String> {
    plugins::import_plugin(&path)
}

#[tauri::command]
fn remove_pi_skill(name: String) -> Result<(), String> {
    plugins::remove_skill(&name)
}

/// MCP connections: pi's own, plus the ones Claude Desktop / Claude Code have configured.
#[tauri::command]
async fn mcp_inventory() -> Result<Value, String> {
    Ok(serde_json::json!({ "servers": plugins::mcp_list(), "claude": plugins::claude_mcp() }))
}

// ------------------------------------------------------------------ rewind (checkpoints)

fn blocking<T: Send + 'static>(f: impl FnOnce() -> Result<T, String> + Send + 'static) -> impl std::future::Future<Output = Result<T, String>> {
    async move { tauri::async_runtime::spawn_blocking(f).await.map_err(|e| e.to_string())? }
}

#[tauri::command]
async fn checkpoint_create(cwd: String, label: String) -> Result<Option<gitops::Checkpoint>, String> {
    blocking(move || gitops::checkpoint_create(Path::new(&cwd), &label)).await
}

#[tauri::command]
async fn checkpoint_list(cwd: String) -> Result<Vec<gitops::Checkpoint>, String> {
    blocking(move || gitops::checkpoint_list(Path::new(&cwd))).await
}

#[tauri::command]
async fn checkpoint_restore(cwd: String, id: String) -> Result<usize, String> {
    blocking(move || gitops::checkpoint_restore(Path::new(&cwd), &id)).await
}

#[tauri::command]
async fn checkpoint_diff(cwd: String, id: String) -> Result<Vec<String>, String> {
    blocking(move || gitops::checkpoint_diff(Path::new(&cwd), &id)).await
}

// ------------------------------------------------------------------ parallel agents (swarm)

#[tauri::command]
async fn repo_info(cwd: String) -> Result<gitops::RepoInfo, String> {
    blocking(move || gitops::repo_info(Path::new(&cwd))).await
}

#[tauri::command]
async fn repo_init(cwd: String) -> Result<(), String> {
    blocking(move || gitops::repo_init(Path::new(&cwd))).await
}

#[tauri::command]
async fn swarm_base(cwd: String) -> Result<String, String> {
    blocking(move || gitops::swarm_base(Path::new(&cwd))).await
}

#[tauri::command]
async fn swarm_worktree_add(cwd: String, id: String, base: String) -> Result<String, String> {
    blocking(move || gitops::worktree_add(Path::new(&cwd), &id, &base)).await
}

#[tauri::command]
async fn swarm_merge(cwd: String, id: String, base: String) -> Result<gitops::MergeResult, String> {
    blocking(move || gitops::worktree_merge(Path::new(&cwd), &id, &base)).await
}

/// Project instructions: the AGENTS.md in the project folder, which pi reads at the start of every chat there.
#[tauri::command]
fn project_note_read(cwd: String) -> Result<String, String> {
    let p = Path::new(&cwd).join("AGENTS.md");
    if !p.exists() {
        return Ok(String::new());
    }
    std::fs::read_to_string(&p).map_err(|e| e.to_string())
}

#[tauri::command]
fn project_note_write(cwd: String, text: String) -> Result<(), String> {
    let dir = Path::new(&cwd);
    if !dir.is_dir() {
        return Err("That folder doesn't exist".into());
    }
    let p = dir.join("AGENTS.md");
    if text.trim().is_empty() {
        if p.exists() {
            std::fs::remove_file(&p).map_err(|e| e.to_string())?;
        }
        return Ok(());
    }
    std::fs::write(&p, text).map_err(|e| e.to_string())
}

/// Linked folders: other projects a task in `cwd` may change too (the safety guard treats them as inside).
#[tauri::command]
fn guard_link(cwd: String, folders: Vec<String>) -> Result<(), String> {
    let p = platform::pi_agent_dir().join("sway-guard.json");
    let mut v: serde_json::Value = std::fs::read_to_string(&p).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_else(|| serde_json::json!({}));
    let key = format!("linked:{cwd}");
    let list: Vec<String> = folders.into_iter().filter(|f| Path::new(f).is_dir()).take(10).collect();
    if let Some(o) = v.as_object_mut() {
        if list.is_empty() {
            o.remove(&key);
        } else {
            o.insert(key, serde_json::json!(list));
        }
    }
    if let Some(d) = p.parent() {
        std::fs::create_dir_all(d).map_err(|e| e.to_string())?;
    }
    std::fs::write(&p, serde_json::to_string_pretty(&v).unwrap_or_default()).map_err(|e| e.to_string())
}

/// The guard's mode: "careful" (asks before anything risky) or "bypass" (asks only when truly needed).
/// `scope` is a project folder for a per-project setting, or None for the default. `mode` None just reads.
/// Returns the mode now in force for `scope` ("careful" when nothing is set).
#[tauri::command]
fn guard_mode(scope: Option<String>, mode: Option<String>) -> Result<String, String> {
    guard_mode_at(&platform::pi_agent_dir().join("sway-guard.json"), scope, mode)
}

fn guard_mode_at(p: &Path, scope: Option<String>, mode: Option<String>) -> Result<String, String> {
    let mut v: serde_json::Value = std::fs::read_to_string(p).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_else(|| serde_json::json!({}));
    let key = scope.as_ref().map(|c| format!("mode:{c}")).unwrap_or_else(|| "mode".into());
    if let Some(m) = mode {
        let o = v.as_object_mut().ok_or("sway-guard.json isn't an object")?;
        match m.as_str() {
            "bypass" | "careful" => { o.insert(key.clone(), serde_json::json!(m)); }
            "default" | "" => { o.remove(&key); }
            other => return Err(format!("Unknown guard mode: {other}")),
        }
        if let Some(d) = p.parent() {
            std::fs::create_dir_all(d).map_err(|e| e.to_string())?;
        }
        std::fs::write(p, serde_json::to_string_pretty(&v).unwrap_or_default()).map_err(|e| e.to_string())?;
    }
    let get = |k: &str| v.get(k).and_then(|x| x.as_str()).map(String::from);
    let now = scope.as_ref().and_then(|c| get(&format!("mode:{c}"))).or_else(|| get("mode")).unwrap_or_else(|| "careful".into());
    Ok(if now == "bypass" { now } else { "careful".into() })
}

#[cfg(test)]
mod guard_mode_tests {
    use super::*;
    #[test]
    fn project_setting_beats_default() {
        let dir = std::env::temp_dir().join(format!("sway-gm-{}", std::process::id()));
        let p = dir.join("sway-guard.json");
        assert_eq!(guard_mode_at(&p, None, None).unwrap(), "careful");
        assert_eq!(guard_mode_at(&p, None, Some("bypass".into())).unwrap(), "bypass");
        assert_eq!(guard_mode_at(&p, Some("C:/proj".into()), None).unwrap(), "bypass");
        assert_eq!(guard_mode_at(&p, Some("C:/proj".into()), Some("careful".into())).unwrap(), "careful");
        assert_eq!(guard_mode_at(&p, Some("C:/other".into()), None).unwrap(), "bypass");
        assert_eq!(guard_mode_at(&p, Some("C:/proj".into()), Some("default".into())).unwrap(), "bypass");
        assert!(guard_mode_at(&p, None, Some("yolo".into())).is_err());
        let _ = std::fs::remove_dir_all(dir);
    }
}

/// Settings export/import: only .json files, picked by you in a file dialog.
#[tauri::command]
fn settings_file_write(path: String, text: String) -> Result<(), String> {
    let lower = path.to_lowercase();
    if !(lower.ends_with(".json") || lower.ends_with(".html")) {
        return Err("Exports are saved as .json or .html files".into());
    }
    std::fs::write(&path, text).map_err(|e| e.to_string())
}

#[tauri::command]
fn settings_file_read(path: String) -> Result<String, String> {
    if !path.to_lowercase().ends_with(".json") {
        return Err("Pick a .json settings file".into());
    }
    let meta = std::fs::metadata(&path).map_err(|e| e.to_string())?;
    if meta.len() > 2_000_000 {
        return Err("That file is too big to be a Sway settings file".into());
    }
    std::fs::read_to_string(&path).map_err(|e| e.to_string())
}

/// Files changed (with the diff) since a rewind checkpoint.
#[tauri::command]
async fn checkpoint_patch(cwd: String, id: String) -> Result<gitops::WorktreeDiff, String> {
    blocking(move || gitops::checkpoint_patch(Path::new(&cwd), &id)).await
}

/// @-mentions: the project's files (relative paths).
#[tauri::command]
async fn project_files(cwd: String) -> Result<Vec<String>, String> {
    blocking(move || Ok(gitops::project_files(Path::new(&cwd), 20_000))).await
}

/// Compare models: what one contender changed in its own working copy.
#[tauri::command]
async fn swarm_diff(cwd: String, id: String, base: String) -> Result<gitops::WorktreeDiff, String> {
    blocking(move || gitops::worktree_diff(Path::new(&cwd), &id, &base)).await
}

#[tauri::command]
async fn swarm_worktree_remove(cwd: String, id: String) -> Result<(), String> {
    blocking(move || gitops::worktree_remove(Path::new(&cwd), &id)).await
}

/// Starts one agent (a separate pi) in `cwd`, which must be one of Sway's swarm worktrees.
#[tauri::command]
fn swarm_start(app: AppHandle, state: State<'_, AppState>, id: String, cwd: String, project: String) -> Result<(), String> {
    let root = gitops::swarm_root(Path::new(&project));
    let dir = PathBuf::from(&cwd);
    if !dir.starts_with(&root) || !dir.is_dir() {
        return Err("Agents only run inside Sway's own working copies".into());
    }
    let settings = state.settings.lock().map(|s| s.clone()).unwrap_or_default();
    let pi = config::find_pi(&settings).ok_or("Couldn't find pi")?;
    private::sync_auth();
    let mut args: Vec<String> = vec!["--mode".into(), "rpc".into(), "--no-session".into()];
    args.extend(settings.pi_args.iter().filter(|a| !a.trim().is_empty()).cloned());
    state.swarm.start(&app, &id, &pi, &args, &dir)
}

#[tauri::command]
fn swarm_send(state: State<'_, AppState>, id: String, line: String) -> Result<(), String> {
    state.swarm.send(&id, &line)
}

#[tauri::command]
async fn swarm_stop(state: State<'_, AppState>, id: Option<String>) -> Result<(), String> {
    match id {
        Some(id) => state.swarm.stop(&id),
        None => state.swarm.stop_all(),
    }
    Ok(())
}

// ------------------------------------------------------------------ updates and voice

/// Latest published release on GitHub: { tag, url, notes } (None when it can't be checked).

/// Sway's own browser profile (shared with the agent's browser tool), opened visibly so you can sign in
/// or import from your other browsers. Closes the agent's hidden copy first: a profile runs in one browser.
#[tauri::command]
async fn browser_open(url: Option<String>) -> Result<String, String> {
    // The active mode's profile, the same one the agent's browser tool uses: private mode has its own
    // sign-ins, cookies and history.
    let agent = platform::pi_agent_dir();
    let profile = agent.join("sway-browser");
    let exe = find_browser().ok_or("No Edge or Chrome found. Install Microsoft Edge or Google Chrome.")?;
    if let Ok(t) = std::fs::read_to_string(agent.join("sway-browser-agent.json")) {
        if let Some(pid) = serde_json::from_str::<Value>(&t).ok().and_then(|v| v["pid"].as_u64()) {
            platform::kill_tree(pid as u32);
            std::thread::sleep(std::time::Duration::from_millis(700));
        }
        let _ = std::fs::remove_file(agent.join("sway-browser-agent.json"));
    }
    let _ = std::fs::create_dir_all(&profile);
    let name = exe.file_name().map(|n| n.to_string_lossy().to_lowercase()).unwrap_or_default();
    let target = match url.as_deref() {
        Some("import") if name.contains("edge") => "edge://settings/profiles/importBrowsingData".to_string(),
        Some("import") => "chrome://settings/importData".to_string(),
        Some(u) if !u.is_empty() => u.to_string(),
        _ => "https://accounts.google.com".to_string(),
    };
    std::process::Command::new(&exe)
        .arg("--remote-debugging-port=0")
        .arg(format!("--user-data-dir={}", profile.display()))
        .args(["--no-first-run", "--no-default-browser-check", "--window-size=1280,900"])
        .arg(&target)
        .spawn()
        .map_err(|e| format!("Couldn't start {}: {e}", exe.display()))?;
    Ok(if name.contains("edge") { "Edge".into() } else { "Chrome".into() })
}

fn find_browser() -> Option<PathBuf> {
    if let Ok(p) = std::env::var("SWAY_BROWSER") {
        if Path::new(&p).exists() { return Some(PathBuf::from(p)); }
    }
    let mut c: Vec<PathBuf> = Vec::new();
    if cfg!(windows) {
        for var in ["ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA"] {
            if let Ok(base) = std::env::var(var) {
                let b = PathBuf::from(base);
                c.push(b.join(r"Microsoft\Edge\Application\msedge.exe"));
                c.push(b.join(r"Google\Chrome\Application\chrome.exe"));
                c.push(b.join(r"BraveSoftware\Brave-Browser\Application\brave.exe"));
            }
        }
    } else if cfg!(target_os = "macos") {
        for p in ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge", "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser"] {
            c.push(PathBuf::from(p));
        }
    } else {
        for n in ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "microsoft-edge", "brave-browser"] {
            if let Some(p) = platform::which(n, &|_: &Path| false) { c.push(p); }
        }
    }
    c.into_iter().find(|p| p.exists())
}


#[tauri::command]
async fn workflow_status() -> workflows::Status {
    tauri::async_runtime::spawn_blocking(workflows::status).await.unwrap_or_default()
}

/// Installs or updates Superpowers, CLI-Anything or CLI-Hub ("all" for every one).
#[tauri::command]
async fn workflow_install(state: State<'_, AppState>, which: String) -> Result<String, String> {
    let settings = state.settings.lock().map_err(|e| e.to_string())?.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let out = workflows::install(&which, &settings)?;
        // Workflows install into normal mode's pi folder; private mode mirrors them in (files plus the
        // package list), so a workflow installed while you're in private mode works there right away.
        if private::is_private() {
            private::prepare();
        }
        Ok(out)
    })
    .await
    .map_err(|e| e.to_string())?
}


/// Self-test: every part of Sway on this PC, with what to do about anything broken.
#[tauri::command]
async fn doctor_run(state: State<'_, AppState>) -> Result<Vec<doctor::Check>, String> {
    let settings = state.settings.lock().map_err(|e| e.to_string())?.clone();
    tauri::async_runtime::spawn_blocking(move || doctor::run(&settings)).await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn doctor_fix(state: State<'_, AppState>, id: String) -> Result<String, String> {
    let settings = state.settings.lock().map_err(|e| e.to_string())?.clone();
    tauri::async_runtime::spawn_blocking(move || doctor::fix(&id, &settings)).await.map_err(|e| e.to_string())?
}


#[tauri::command]
fn memory_get(cwd: String) -> String {
    memory::get(&cwd)
}

#[tauri::command]
fn memory_set(cwd: String, text: String) -> Result<(), String> {
    memory::set(&cwd, &text)
}

#[tauri::command]
fn memory_add(cwd: String, section: String, line: String) -> Result<(), String> {
    memory::add(&cwd, &section, &line)
}


/// One-click update (Windows): downloads the release installer, then after Sway quits installs it silently
/// and starts the new version. Elsewhere it opens the download.
#[tauri::command]
async fn update_install(app: AppHandle, url: String) -> Result<(), String> {
    if !url.starts_with("https://github.com/k4riot/sway/releases/download/") {
        return Err("That isn't a Sway release download.".into());
    }
    if !cfg!(windows) {
        return open_url(app, url);
    }
    let dest = std::env::temp_dir().join("Sway-update-setup.exe");
    let d2 = dest.clone();
    tauri::async_runtime::spawn_blocking(move || plugins::download(&url, &d2)).await.map_err(|e| e.to_string())??;
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let script = format!(
        "$p={pid}; while (Get-Process -Id $p -ErrorAction SilentlyContinue) {{ Start-Sleep -Milliseconds 300 }}; Start-Process -FilePath '{setup}' -ArgumentList '/S' -Wait; Start-Process -FilePath '{exe}'",
        pid = std::process::id(),
        setup = dest.display().to_string().replace('\'', "''"),
        exe = exe.display().to_string().replace('\'', "''"),
    );
    let mut c = std::process::Command::new("powershell.exe");
    c.args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden", "-Command", &script]);
    platform::hide_console(&mut c);
    c.spawn().map_err(|e| format!("Couldn't start the installer: {e}"))?;
    app.exit(0);
    Ok(())
}


/// The PC scan the pi-tools extension saves on first run (OS, hardware, toolchains), if it exists yet.
#[tauri::command]
fn pc_profile() -> Option<Value> {
    let t = std::fs::read_to_string(platform::normal_agent_dir().join("sway-pc.json")).ok()?;
    serde_json::from_str(&t).ok()
}


/// Makes sure Ollama is running (starts it if installed). "running", "started" or "not-installed".
#[tauri::command]
async fn ollama_ensure() -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(|| providers::ollama_ensure(std::time::Duration::from_secs(20)).map(String::from)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn update_check() -> Option<Value> {
    tauri::async_runtime::spawn_blocking(|| {
        let fetch = |url: &str| -> Option<String> {
            if cfg!(windows) {
                plugins::run_powershell_capture(&format!(
                    "$ProgressPreference='SilentlyContinue'; (Invoke-WebRequest -UseBasicParsing -TimeoutSec 8 -Headers @{{'User-Agent'='Sway'}} '{url}').Content"
                ))
            } else {
                rpc::run_capture("curl", &["-fsSL".into(), "-m".into(), "8".into(), "-H".into(), "User-Agent: Sway".into(), url.into()], std::time::Duration::from_secs(10))
                    .map(|b| String::from_utf8_lossy(&b).into_owned())
            }
        };
        let current = env!("CARGO_PKG_VERSION");
        let Some(body) = fetch("https://api.github.com/repos/k4riot/sway/releases/latest") else {
            // No release yet (GitHub answers 404) versus offline: the repo itself answers if we're online.
            return fetch("https://api.github.com/repos/k4riot/sway").map(|_| json!({ "current": current, "tag": null, "url": "https://github.com/k4riot/sway" }));
        };
        let v: Value = serde_json::from_str(&body).ok()?;
        let tag = v.get("tag_name")?.as_str()?.to_string();
        // The installer for this OS, for one-click updates.
        let want = if cfg!(windows) { "-setup.exe" } else if cfg!(target_os = "macos") { ".dmg" } else { ".AppImage" };
        let asset = v.get("assets").and_then(Value::as_array).and_then(|a| {
            a.iter().find(|x| x.get("name").and_then(Value::as_str).is_some_and(|n| n.ends_with(want)))
        });
        Some(json!({
            "asset": asset.and_then(|x| x.get("browser_download_url")).and_then(Value::as_str).unwrap_or(""),
            "assetSize": asset.and_then(|x| x.get("size")).and_then(Value::as_u64).unwrap_or(0),
            "tag": tag,
            "url": v.get("html_url").and_then(Value::as_str).unwrap_or("https://github.com/k4riot/sway/releases"),
            "notes": v.get("body").and_then(Value::as_str).unwrap_or("").chars().take(1200).collect::<String>(),
            "current": env!("CARGO_PKG_VERSION"),
        }))
    })
    .await
    .ok()
    .flatten()
}

/// Starts Windows voice typing (Win+H) into whatever has focus (the message box).
#[tauri::command]
async fn voice_type() -> Result<(), String> {
    if !cfg!(windows) {
        return Err("Voice typing uses Windows' built-in dictation. On this system, use your OS dictation shortcut.".into());
    }
    tauri::async_runtime::spawn_blocking(|| {
        plugins::run_powershell(
            r#"Add-Type -Namespace SwayVoice -Name K -MemberDefinition '[DllImport("user32.dll")] public static extern void keybd_event(byte v, byte s, uint f, System.UIntPtr e);'
[SwayVoice.K]::keybd_event(0x5B,0,0,[UIntPtr]::Zero); [SwayVoice.K]::keybd_event(0x48,0,0,[UIntPtr]::Zero)
[SwayVoice.K]::keybd_event(0x48,0,2,[UIntPtr]::Zero); [SwayVoice.K]::keybd_event(0x5B,0,2,[UIntPtr]::Zero)"#,
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

// ------------------------------------------------------------------ graphify (knowledge graphs)

#[tauri::command]
async fn graphify_status(cwd: String) -> graphify::Status {
    graphify::status(&cwd)
}

#[tauri::command]
fn graphify_install() -> Result<(), String> {
    graphify::install()
}

#[tauri::command]
async fn graphify_build(cwd: String, force: Option<bool>) -> Result<String, String> {
    graphify::build(&cwd, force.unwrap_or(false))
}

#[tauri::command]
async fn graphify_graph(cwd: String) -> Result<Value, String> {
    graphify::graph(&cwd)
}

#[tauri::command]
async fn graphify_report(cwd: String) -> Result<String, String> {
    graphify::report(&cwd)
}

#[tauri::command]
async fn graphify_ask(cwd: String, kind: String, args: Vec<String>) -> Result<String, String> {
    graphify::ask(&cwd, &kind, &args)
}

#[tauri::command]
async fn graphify_hook(cwd: String, on: bool) -> Result<(), String> {
    graphify::hook(&cwd, on)
}

/// Free disk space in bytes (before downloading big local models).
#[tauri::command]
async fn disk_free(path: Option<String>) -> Option<u64> {
    tauri::async_runtime::spawn_blocking(move || platform::disk_free(Path::new(&path.unwrap_or_default())))
        .await
        .ok()
        .flatten()
}

/// Review: every change since the last commit (new files included), without touching the staging area.
#[tauri::command]
async fn review_diff(cwd: String) -> Result<gitops::WorktreeDiff, String> {
    blocking(move || review::working_diff(Path::new(&cwd))).await
}

#[tauri::command]
async fn review_status(cwd: String) -> Result<review::GhStatus, String> {
    blocking(move || Ok(review::gh_status(Path::new(&cwd)))).await
}

#[tauri::command]
async fn review_commit(cwd: String, message: String) -> Result<String, String> {
    blocking(move || review::commit_all(Path::new(&cwd), &message)).await
}

#[tauri::command]
async fn review_open_pr(cwd: String, title: String, body: String, message: String) -> Result<String, String> {
    blocking(move || review::open_pr(Path::new(&cwd), &title, &body, &message)).await
}

#[tauri::command]
fn gh_login() -> Result<(), String> {
    review::gh_login()
}

#[tauri::command]
async fn gh_issue(cwd: String, reference: String) -> Result<serde_json::Value, String> {
    blocking(move || review::issue(Path::new(&cwd), &reference)).await
}

/// Live preview: start the project's dev server (or serve the static site) behind the pick/err proxy.
#[tauri::command]
async fn preview_start(app: AppHandle, cwd: String, command: Option<String>) -> Result<preview::PreviewInfo, String> {
    tauri::async_runtime::spawn_blocking(move || preview::start(&app, Path::new(&cwd), command)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
fn preview_stop() {
    preview::stop();
}

#[tauri::command]
fn preview_detect(cwd: String) -> Option<(String, String)> {
    preview::detect(Path::new(&cwd))
}

/// Which of these command-line tools are installed (for one-click deploys and similar).
#[tauri::command]
async fn which_tools(names: Vec<String>) -> std::collections::HashMap<String, bool> {
    tauri::async_runtime::spawn_blocking(move || {
        names
            .into_iter()
            .take(30)
            .filter(|n| !n.is_empty() && n.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_'))
            .map(|n| {
                let found = platform::which(&n, &|_| false).is_some();
                (n, found)
            })
            .collect()
    })
    .await
    .unwrap_or_default()
}

/// Phone remote: start/stop the LAN page, and publish the app's state to it.
#[tauri::command]
fn remote_start(app: AppHandle) -> Result<remote::RemoteInfo, String> {
    remote::start(&app)
}

#[tauri::command]
fn remote_stop() {
    remote::stop();
}

#[tauri::command]
fn remote_status() -> Option<remote::RemoteInfo> {
    remote::status()
}

#[tauri::command]
fn mcp_script() -> Result<String, String> {
    remote::mcp_script()
}

#[tauri::command]
fn remote_publish(json: String) {
    remote::publish(json);
}

/// Telegram bot: control Sway from anywhere, and get a message when tasks finish.
#[tauri::command]
async fn telegram_start(app: AppHandle, token: String, chat: Option<i64>, code: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || telegram::start(&app, token, chat, code)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
fn telegram_stop() {
    telegram::stop();
}

#[tauri::command]
async fn telegram_send(text: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || telegram::send(&text)).await.map_err(|e| e.to_string())?
}

/// Organisation policy (policy.json), if an admin set one.
#[tauri::command]
fn policy_get() -> Option<serde_json::Value> {
    policy::read_policy()
}

/// Audit log: one line per tool call, kept per month.
#[tauri::command]
fn audit_append(month: String, line: String) -> Result<(), String> {
    policy::audit_append(&month, &line)
}

#[tauri::command]
fn audit_folder() -> String {
    let d = policy::audit_dir();
    let _ = std::fs::create_dir_all(&d);
    d.to_string_lossy().into_owned()
}

/// Tray icon tooltip: what Sway is doing right now.
#[tauri::command]
fn set_tray_state(app: AppHandle, text: String) {
    tray::set_state(&app, &text);
}

/// Scheduled tasks: open Sway when you sign in to Windows.
#[tauri::command]
fn autostart_get() -> bool {
    platform::autostart_get()
}

#[tauri::command]
fn autostart_set(on: bool) -> Result<(), String> {
    platform::autostart_set(on)
}

/// Highlight reels: writes a recorded video to Videos/Sway (a new name if one is taken) and returns its path.
#[tauri::command]
async fn save_reel(name: String, ext: String, data: String) -> Result<String, String> {
    use base64::Engine;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(data.as_bytes())
        .map_err(|e| format!("bad video data: {e}"))?;
    let ext = if ext == "webm" { "webm" } else { "mp4" };
    let dir = platform::home_dir().join("Videos").join("Sway");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = reel_path(&dir, &name, ext);
    std::fs::write(&path, bytes).map_err(|e| e.to_string())?;
    Ok(clean_path(&path))
}

/// A free file name for a reel: the task's words (letters, digits, '-', '_', spaces), then -2, -3... if taken.
fn reel_path(dir: &std::path::Path, name: &str, ext: &str) -> std::path::PathBuf {
    let mut stem: String = name
        .chars()
        .filter(|c| c.is_alphanumeric() || matches!(c, '-' | '_' | ' '))
        .take(64)
        .collect();
    stem = stem.trim().to_string();
    if stem.is_empty() {
        stem = "sway-reel".into();
    }
    let mut path = dir.join(format!("{stem}.{ext}"));
    let mut n = 2;
    while path.exists() {
        path = dir.join(format!("{stem}-{n}.{ext}"));
        n += 1;
    }
    path
}

/// Hand-off: the latest conversation a terminal-mode agent (Claude Code, Codex) had in this folder, as text.
#[tauri::command]
async fn agent_transcript(tool: String, cwd: String) -> String {
    tauri::async_runtime::spawn_blocking(move || handoff::transcript(&tool, &cwd)).await.unwrap_or_default()
}

/// Night shift: keeps the PC awake while queued work is waiting for a quota reset. Returns whether it's held.
#[tauri::command]
fn keep_awake(on: bool) -> Result<bool, String> {
    platform::keep_awake(on)
}

/// Creates an empty ~/Projects folder for the first-run starter task and returns it.
#[tauri::command]
fn quickstart_folder(name: String) -> Result<String, String> {
    plugins::quickstart_folder(&name)
}

/// Anthropic's official Claude plugin marketplace, read live from GitHub (cached).
/// Clones one of Anthropic's starter repos into ~/Projects and returns its folder.
#[tauri::command]
async fn clone_starter(repo: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || plugins::clone_starter(&repo)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn plugin_catalog(force: Option<bool>) -> Result<Value, String> {
    plugins::marketplace(force.unwrap_or(false))
}

/// Downloads a plugin, skill or skill collection from GitHub and adds it to pi.
#[tauri::command]
async fn install_github_plugin(repo: String, path: Option<String>) -> Result<plugins::ImportResult, String> {
    plugins::install_github(&repo, path.as_deref().unwrap_or(""))
}

#[tauri::command]
fn mcp_add(name: String, config: Value) -> Result<(), String> {
    plugins::mcp_add(&name, config)
}

#[tauri::command]
fn mcp_remove(name: String) -> Result<(), String> {
    plugins::mcp_remove(&name)
}

/// Installs a pi package (extensions, skills, prompts) with `pi install <spec>` in a console window.
#[tauri::command]
fn pi_install_package(state: State<'_, AppState>, spec: String) -> Result<(), String> {
    let spec = spec.trim().to_string();
    if spec.is_empty() || spec.len() > 200 || !spec.chars().all(|c| c.is_ascii_alphanumeric() || "@/._-:#+~".contains(c)) {
        return Err("Enter a package like npm:pi-mcp-adapter".into());
    }
    let settings = state.settings.lock().map(|s| s.clone()).unwrap_or_default();
    let pi = config::find_pi(&settings).ok_or("Couldn't find pi")?;
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let line = format!(
            "echo Installing {spec} into pi... && \"{}\" install {spec} && echo. && echo Done. Close this window; Sway reloads pi when you return.",
            clean_path(&pi)
        );
        let mut cmd = std::process::Command::new("cmd.exe");
        cmd.args(["/d", "/k"]).raw_arg(&line).creation_flags(platform::CREATE_NEW_CONSOLE);
        platform::apply_mode_env(&mut cmd);
        cmd.spawn().map(|_| ()).map_err(|e| format!("Couldn't open a console: {e}"))
    }
    #[cfg(not(windows))]
    {
        let _ = pi;
        Err(format!("Run: pi install {spec}"))
    }
}

/// First-run setup, embedded so the release installer needs nothing else: installs Node.js (a portable copy,
/// only if it's missing) and the pi coding agent, then records where pi is so Sway finds it without a restart.
#[cfg(windows)]
const SETUP_PI_PS1: &str = include_str!("../../scripts/setup-pi.ps1");

/// Opens a console that runs the one-time setup (Node.js if needed, then pi). No admin rights needed.
#[tauri::command]
fn install_pi() -> Result<(), String> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let script = std::env::temp_dir().join("sway-setup-pi.ps1");
        // A BOM makes Windows PowerShell read the script as UTF-8.
        let mut bytes = vec![0xEF, 0xBB, 0xBF];
        bytes.extend_from_slice(SETUP_PI_PS1.as_bytes());
        std::fs::write(&script, bytes).map_err(|e| format!("Couldn't write the setup script: {e}"))?;
        let app_dir = std::env::current_exe()
            .ok()
            .and_then(|p| p.parent().map(Path::to_path_buf))
            .map(|p| clean_path(&p))
            .unwrap_or_default();
        std::process::Command::new("powershell.exe")
            .args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-File"])
            .arg(&script)
            .args(["-AppDir", app_dir.as_str()])
            .creation_flags(platform::CREATE_NEW_CONSOLE)
            .spawn()
            .map(|_| ())
            .map_err(|e| format!("Couldn't start the setup: {e}"))
    }
    #[cfg(not(windows))]
    {
        Err("Install Node.js, then run: npm install -g @earendil-works/pi-coding-agent".into())
    }
}

/// Renames a session that isn't the open one (the open one is renamed through pi).
#[tauri::command]
fn rename_session(path: String, name: String) -> Result<(), String> {
    sessions::rename(Path::new(&path), &name)
}

// ------------------------------------------------------------------ private mode

#[tauri::command]
fn private_status() -> private::Status {
    private::status()
}

/// First run: set the PIN and the model list (does not enter private mode).
#[tauri::command]
async fn private_setup(pin: String, models: Vec<String>) -> Result<(), String> {
    private::setup(&pin, &models, &config::load_normal_value())
}

/// Checks the PIN, then switches the whole backend to private storage. The UI reloads afterwards.
#[tauri::command]
async fn private_enter(state: State<'_, AppState>, pin: String) -> Result<(), String> {
    if private::is_private() {
        return Ok(());
    }
    private::enter(&pin)?;
    state.pty.kill_all();
    state.pi.stop();
    *state.settings.lock().map_err(|_| "state poisoned")? = config::load();
    Ok(())
}

/// Re-checks the PIN for the auto-lock screen while already in private mode.
#[tauri::command]
async fn private_unlock(pin: String) -> Result<(), String> {
    private::verify(&pin)
}

#[tauri::command]
async fn private_leave(state: State<'_, AppState>) -> Result<(), String> {
    state.pty.kill_all();
    state.pi.stop();
    private::leave();
    *state.settings.lock().map_err(|_| "state poisoned")? = config::load();
    Ok(())
}

#[tauri::command]
async fn private_change_pin(old_pin: String, new_pin: String) -> Result<(), String> {
    private::change_pin(&old_pin, &new_pin)
}

#[tauri::command]
fn private_reset() -> Result<(), String> {
    private::reset()
}

#[tauri::command]
async fn list_normal_sessions() -> Result<Vec<sessions::SessionInfo>, String> {
    if !private::is_private() {
        return Err("Only available in private mode".into());
    }
    Ok(sessions::list_normal())
}

#[tauri::command]
fn import_session(path: String) -> Result<String, String> {
    if !private::is_private() {
        return Err("Only available in private mode".into());
    }
    sessions::import_to_private(Path::new(&path))
}

#[tauri::command]
async fn prepare_attachments(paths: Vec<String>, video_frames: u32) -> Result<Vec<Value>, String> {
    Ok(paths
        .iter()
        .map(|p| match media::prepare(p, video_frames) {
            Ok(a) => serde_json::to_value(a)
                .unwrap_or_else(|e| json!({"kind":"error","path":p,"message":e.to_string()})),
            Err(e) => json!({"kind": "error", "path": p, "message": e}),
        })
        .collect())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PathInfo {
    path: String,
    exists: bool,
    is_dir: bool,
    size: u64,
}

#[tauri::command]
fn path_info(paths: Vec<String>) -> Vec<PathInfo> {
    paths
        .into_iter()
        .map(|p| {
            let meta = std::fs::metadata(&p).ok();
            PathInfo {
                exists: meta.is_some(),
                is_dir: meta.as_ref().map(|m| m.is_dir()).unwrap_or(false),
                size: meta.map(|m| m.len()).unwrap_or(0),
                path: p,
            }
        })
        .collect()
}

#[tauri::command]
async fn pick_files(app: AppHandle) -> Result<Vec<String>, String> {
    let picked = app
        .dialog()
        .file()
        .set_title("Attach files")
        .blocking_pick_files();
    Ok(picked
        .unwrap_or_default()
        .into_iter()
        .filter_map(|f| f.into_path().ok())
        .map(|p| clean_path(&p))
        .collect())
}

#[tauri::command]
async fn pick_folder(app: AppHandle, start: Option<String>) -> Result<Option<String>, String> {
    let mut dialog = app.dialog().file().set_title("Open project folder");
    if let Some(s) = start.filter(|s| Path::new(s).is_dir()) {
        dialog = dialog.set_directory(s);
    }
    Ok(dialog
        .blocking_pick_folder()
        .and_then(|f| f.into_path().ok())
        .map(|p| clean_path(&p)))
}

#[tauri::command]
async fn pick_session_file(
    app: AppHandle,
    start: Option<String>,
) -> Result<Option<String>, String> {
    let mut dialog = app
        .dialog()
        .file()
        .set_title("Open session file")
        .add_filter("pi session", &["jsonl"]);
    if let Some(s) = start.filter(|s| Path::new(s).is_dir()) {
        dialog = dialog.set_directory(s);
    }
    Ok(dialog
        .blocking_pick_file()
        .and_then(|f| f.into_path().ok())
        .map(|p| clean_path(&p)))
}

#[tauri::command]
async fn save_file_dialog(
    app: AppHandle,
    default_name: String,
    extension: String,
) -> Result<Option<String>, String> {
    let ext = extension.trim_start_matches('.').to_string();
    Ok(app
        .dialog()
        .file()
        .set_title("Save as")
        .set_file_name(&default_name)
        .add_filter(ext.to_uppercase(), &[ext.as_str()])
        .blocking_save_file()
        .and_then(|f| f.into_path().ok())
        .map(|p| clean_path(&p)))
}

#[tauri::command]
fn copy_file(from: String, to: String) -> Result<(), String> {
    std::fs::copy(&from, &to)
        .map(|_| ())
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn open_path(app: AppHandle, path: String) -> Result<(), String> {
    app.opener()
        .open_path(path, None::<&str>)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn reveal_path(app: AppHandle, path: String) -> Result<(), String> {
    app.opener()
        .reveal_item_in_dir(path)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn open_url(app: AppHandle, url: String) -> Result<(), String> {
    if !(url.starts_with("http://") || url.starts_with("https://") || url.starts_with("mailto:")) {
        return Err("Only web links can be opened".into());
    }
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn open_terminal(state: State<'_, AppState>, cwd: String, args: Vec<String>) -> Result<(), String> {
    let settings = state.settings.lock().map(|s| s.clone()).unwrap_or_default();
    let pi = config::find_pi(&settings).ok_or("Couldn't find pi")?;
    let dir = if Path::new(&cwd).is_dir() {
        PathBuf::from(cwd)
    } else {
        platform::home_dir()
    };
    terminal::open(&pi, &dir, &args, settings.prefer_windows_terminal)
}

#[tauri::command]
fn set_window_title(app: AppHandle, title: String) -> Result<(), String> {
    if let Some(w) = app.get_webview_window("main") {
        w.set_title(&title).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// `shared`: private mode's read-only view of normal mode's vault.
#[tauri::command]
async fn brain_graph(shared: Option<bool>) -> Result<brain::Graph, String> {
    Ok(brain::graph(shared.unwrap_or(false) && private::is_private()))
}

#[tauri::command]
fn brain_read(id: String, shared: Option<bool>) -> Result<String, String> {
    brain::read(&id, shared.unwrap_or(false) && private::is_private())
}

#[tauri::command]
fn brain_write(id: String, text: String) -> Result<(), String> {
    brain::write(&id, &text)
}

#[tauri::command]
fn brain_trash(id: String) -> Result<String, String> {
    brain::trash(&id)
}

/// Opens the vault (or one note) in Obsidian via its URL scheme.
#[tauri::command]
fn open_in_obsidian(app: AppHandle, id: Option<String>) -> Result<(), String> {
    let root = brain::vault_dir();
    let target = match id {
        Some(n) if !n.is_empty() => root.join(format!("{n}.md")),
        _ => root.join("VAULT-INDEX.md"),
    };
    let path = clean_path(&target);
    let encoded: String = path
        .bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                (b as char).to_string()
            }
            _ => format!("%{b:02X}"),
        })
        .collect();
    app.opener()
        .open_url(format!("obsidian://open?path={encoded}"), None::<&str>)
        .map_err(|e| format!("Couldn't open Obsidian ({e}). Is it installed?"))
}

#[tauri::command]
fn models_config_add(provider: Value, model: Value) -> Result<(), String> {
    models_cfg::add_model(provider, model)
}

#[tauri::command]
fn models_config_read() -> Value {
    models_cfg::read()
}

/// Providers with credentials in pi's auth.json (no secrets).
#[tauri::command]
fn auth_status() -> Vec<providers::AuthEntry> {
    providers::status()
}

#[tauri::command]
fn auth_set_key(provider: String, key: String) -> Result<(), String> {
    providers::set_key(&provider, &key)
}

#[tauri::command]
fn auth_remove(provider: String) -> Result<(), String> {
    providers::remove(&provider)
}

// ------------------------------------------------------------------ accounts (several per provider)

#[tauri::command]
fn accounts_list() -> Vec<accounts::ProviderAccounts> {
    accounts::list()
}

#[tauri::command]
fn accounts_begin_add(provider: String) -> Result<(), String> {
    accounts::begin_add(&provider)
}

#[tauri::command]
fn accounts_end_add(provider: String) -> Result<bool, String> {
    accounts::end_add(&provider)
}

#[tauri::command]
fn accounts_add_key(provider: String, label: String, key: String) -> Result<(), String> {
    accounts::add_key(&provider, &label, &key)
}

#[tauri::command]
fn accounts_activate(provider: String, id: String) -> Result<String, String> {
    accounts::activate(&provider, &id)
}

#[tauri::command]
fn accounts_rename(provider: String, id: String, label: String) -> Result<(), String> {
    accounts::rename(&provider, &id, &label)
}

#[tauri::command]
fn accounts_remove(provider: String, id: String) -> Result<(), String> {
    accounts::remove(&provider, &id)
}

/// Connects an OpenAI-compatible gateway (MagmaRouter, Outrun...) with its live model list.
#[tauri::command]
async fn gateway_connect(id: String, name: String, base_url: String, key: String) -> Result<providers::GatewayResult, String> {
    providers::gateway_connect(&id, &name, &base_url, &key)
}

#[tauri::command]
async fn gateway_refresh(id: String, name: String, base_url: String) -> Result<providers::GatewayResult, String> {
    providers::gateway_refresh(&id, &name, &base_url)
}

/// GPU, video memory and RAM, to recommend the best local model for this PC.
#[tauri::command]
async fn hardware_info() -> providers::Hardware {
    providers::hardware()
}

/// Installs Ollama if needed and downloads a model, in a console window.
#[tauri::command]
fn local_model_setup(model: String, ctx: u32) -> Result<(), String> {
    providers::local_setup(&model, ctx)
}

/// Asks the local "brain" model (Ollama) a short JSON question: which model gets the work, or
/// whether a result is good enough.
#[tauri::command]
async fn brain_chat(model: String, system: String, user: String, max_tokens: Option<u32>, port: Option<u16>, json: Option<bool>) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || providers::brain_chat(port.unwrap_or(11434), &model, &system, &user, max_tokens.unwrap_or(256), json.unwrap_or(true)))
        .await
        .map_err(|e| e.to_string())?
}

/// Re-creates sway-local with a bigger context window (no download).
#[tauri::command]
async fn local_model_tune(model: String, ctx: u32) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || providers::local_tune(&model, ctx)).await.map_err(|e| e.to_string())?
}

/// Local model servers (Ollama, LM Studio, ...) running on this machine.
#[tauri::command]
async fn probe_local_models() -> Result<Vec<providers::LocalServer>, String> {
    Ok(providers::probe_local())
}

/// Coding CLIs installed on this PC, for the terminal-mode launcher.
#[tauri::command]
async fn list_tools(state: State<'_, AppState>) -> Result<Vec<tools::Tool>, String> {
    let settings = state.settings.lock().map(|s| s.clone()).unwrap_or_default();
    Ok(tools::detect(&settings))
}

/// Starts a tool in an embedded terminal: classic pi (TUI) on the given session by default, or any
/// detected coding CLI (`tool` = its id) in the working folder.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn pty_start(
    app: AppHandle,
    state: State<'_, AppState>,
    cwd: String,
    session: Option<String>,
    cols: u16,
    rows: u16,
    tool: Option<String>,
) -> Result<u32, String> {
    let settings = state.settings.lock().map(|s| s.clone()).unwrap_or_default();
    let dir = if Path::new(&cwd).is_dir() {
        PathBuf::from(cwd)
    } else {
        platform::home_dir()
    };
    if let Some(id) = tool.filter(|t| !t.is_empty() && t != "pi") {
        let exe = tools::resolve(&id, &settings).ok_or_else(|| format!("Couldn't find {id} on this PC"))?;
        let env = tools::private_env(&id);
        return state.pty.start(&app, &exe, &[], &dir, cols, rows, &env);
    }
    let pi = config::find_pi(&settings).ok_or("Couldn't find pi")?;
    let mut args: Vec<String> = Vec::new();
    if let Some(s) = session.filter(|s| Path::new(s).is_file()) {
        args.push("--session".into());
        args.push(s);
    }
    args.extend(
        settings
            .pi_args
            .iter()
            .filter(|a| !a.trim().is_empty())
            .cloned(),
    );
    state.pty.start(&app, &pi, &args, &dir, cols, rows, &[])
}

#[tauri::command]
fn pty_write(state: State<'_, AppState>, id: u32, data: String) -> Result<(), String> {
    state.pty.write(id, &data)
}

#[tauri::command]
fn pty_resize(state: State<'_, AppState>, id: u32, cols: u16, rows: u16) -> Result<(), String> {
    state.pty.resize(id, cols, rows)
}

#[tauri::command]
fn pty_kill(state: State<'_, AppState>, id: u32) {
    state.pty.kill(id);
}

#[tauri::command]
fn quit_app(app: AppHandle, state: State<'_, AppState>) {
    state.pty.kill_all();
    state.swarm.stop_all();
    state.pi.stop();
    app.exit(0);
}

fn main() {
    platform::init_portable();
    graphify::ensure_on_path();
    std::thread::spawn(setup::run);
    let settings = config::load();
    let launch = parse_args(&settings);
    let state = AppState {
        pi: PiManager::new(),
        swarm: swarm::Swarm::default(),
        pty: pty::PtyManager::new(),
        launch,
        settings: Mutex::new(settings),
    };

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        // Remembers the window's size, position and maximized state between launches.
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .manage(state)
        .setup(|app| {
            // Tray icon: shows what Sway is doing (working / done / needs you) and brings the window back.
            if let Err(e) = tray::build(app.handle()) {
                eprintln!("tray: {e}");
            }
            // Ollama runs the local brain and the unlimited local model: start it with Sway.
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                let r = providers::ollama_ensure(std::time::Duration::from_secs(25));
                let _ = tauri::Emitter::emit(&handle, "ollama-status", match &r { Ok(s) => s.to_string(), Err(e) => format!("error: {e}") });
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_launch,
            save_settings,
            pi_start,
            pi_send,
            pi_stop,
            pi_gen,
            list_sessions,
            trash_session,
            rename_session,
            install_pi,
            plugins_inventory,
            import_claude_skill,
            import_claude_plugin,
            remove_pi_skill,
            mcp_inventory,
            plugin_catalog,
            graphify_status,
            accounts_list,
            accounts_begin_add,
            accounts_end_add,
            accounts_add_key,
            accounts_activate,
            accounts_rename,
            accounts_remove,
            gateway_connect,
            hardware_info,
            local_model_setup,
            local_model_tune,
            brain_chat,
            gateway_refresh,
            graphify_install,
            graphify_build,
            graphify_graph,
            graphify_report,
            graphify_ask,
            graphify_hook,
            install_github_plugin,
            mcp_add,
            mcp_remove,
            pi_install_package,
            private_status,
            private_setup,
            private_enter,
            private_unlock,
            private_leave,
            private_change_pin,
            private_reset,
            list_normal_sessions,
            import_session,
            prepare_attachments,
            path_info,
            pick_files,
            pick_folder,
            pick_session_file,
            save_file_dialog,
            copy_file,
            open_path,
            reveal_path,
            open_url,
            open_terminal,
            set_window_title,
            brain_graph,
            brain_read,
            brain_write,
            brain_trash,
            open_in_obsidian,
            models_config_add,
            models_config_read,
            pty_start,
            list_tools,
            auth_status,
            auth_set_key,
            auth_remove,
            probe_local_models,
            pty_write,
            pty_resize,
            pty_kill,
            quit_app,
            checkpoint_create,
            checkpoint_list,
            checkpoint_restore,
            checkpoint_diff,
            repo_info,
            repo_init,
            swarm_base,
            swarm_worktree_add,
            swarm_merge,
            swarm_worktree_remove,
            swarm_start,
            swarm_send,
            swarm_stop,
            update_check,
            browser_open,
            workflow_status,
            workflow_install,
            doctor_run,
            doctor_fix,
            memory_get,
            memory_set,
            memory_add,
            update_install,
            pc_profile,
            ollama_ensure,
            clone_starter,
            quickstart_folder,
            keep_awake,
            agent_transcript,
            save_reel,
            swarm_diff,
            project_files,
            checkpoint_patch,
            project_note_read,
            project_note_write,
            settings_file_write,
            guard_link,
            guard_mode,
            settings_file_read,
            autostart_get,
            set_tray_state,
            policy_get,
            telegram_start,
            telegram_stop,
            telegram_send,
            remote_start,
            remote_stop,
            remote_status,
            remote_publish,
            mcp_script,
            which_tools,
            preview_start,
            review_diff,
            review_status,
            review_commit,
            review_open_pr,
            gh_issue,
            gh_login,
            preview_stop,
            preview_detect,
            audit_append,
            audit_folder,
            disk_free,
            autostart_set,
            voice_type,
        ])
        .build(tauri::generate_context!())
        .expect("failed to start Pi")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                preview::stop();
                remote::stop();
                telegram::stop();
                app.state::<AppState>().pty.kill_all();
                app.state::<AppState>().swarm.stop_all();
                app.state::<AppState>().pi.stop();
                let _ = platform::keep_awake(false);
            }
        });
}

#[cfg(test)]
mod reel_tests {
    #[test]
    fn reel_names_are_safe_and_never_overwrite() {
        let dir = std::env::temp_dir().join(format!("sway-reel-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let p = super::reel_path(&dir, "Make a snake game: now!/../x", "mp4");
        assert_eq!(p.file_name().unwrap().to_str().unwrap(), "Make a snake game nowx.mp4");
        std::fs::write(&p, b"x").unwrap();
        let p2 = super::reel_path(&dir, "Make a snake game: now!/../x", "mp4");
        assert!(p2.to_str().unwrap().ends_with("nowx-2.mp4"));
        assert!(super::reel_path(&dir, "///", "webm").to_str().unwrap().ends_with("sway-reel.webm"));
        std::fs::remove_dir_all(&dir).ok();
    }
}
