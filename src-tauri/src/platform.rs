//! Small OS helpers, kept dependency-free.

use std::env;
use std::path::{Path, PathBuf};
use std::process::Command;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;
#[cfg(windows)]
pub const CREATE_NEW_CONSOLE: u32 = 0x0000_0010;

/// Prevents a console window from flashing up for background child processes.
pub fn hide_console(cmd: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    #[cfg(not(windows))]
    let _ = cmd;
}

/// Kills a process and all of its children (pi.cmd -> node -> tools).
pub fn kill_tree(pid: u32) {
    #[cfg(windows)]
    {
        let mut cmd = Command::new("taskkill");
        cmd.args(["/PID", &pid.to_string(), "/T", "/F"]);
        hide_console(&mut cmd);
        let _ = cmd.status();
    }
    #[cfg(not(windows))]
    {
        let _ = Command::new("kill")
            .args(["-TERM", &pid.to_string()])
            .status();
    }
}

pub fn home_dir() -> PathBuf {
    let var = if cfg!(windows) { "USERPROFILE" } else { "HOME" };
    env::var_os(var)
        .map(PathBuf::from)
        .or_else(|| env::var_os("HOME").map(PathBuf::from))
        .unwrap_or_else(|| PathBuf::from("."))
}

/// Per-user config folder for the app's own settings.
/// Portable mode: a file named `portable` (or `portable.txt`) next to Sway keeps all of Sway's and pi's data in
/// a `data` folder beside it (for a USB stick), instead of the user profile.
pub fn portable_dir() -> Option<PathBuf> {
    let exe = env::current_exe().ok()?;
    let dir = exe.parent()?;
    (dir.join("portable").exists() || dir.join("portable.txt").exists()).then(|| dir.join("data"))
}

/// Called first thing at start-up: in portable mode, point pi at the portable data folder too.
pub fn init_portable() {
    if let Some(d) = portable_dir() {
        let _ = std::fs::create_dir_all(d.join("pi-agent"));
        if env::var_os("PI_CODING_AGENT_DIR").is_none() {
            env::set_var("PI_CODING_AGENT_DIR", d.join("pi-agent"));
        }
    }
}

pub fn app_config_dir() -> PathBuf {
    if let Some(d) = portable_dir() {
        return d.join("sway");
    }
    #[cfg(windows)]
    let base = env::var_os("APPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(|| home_dir().join("AppData").join("Roaming"));
    #[cfg(target_os = "macos")]
    let base = home_dir().join("Library").join("Application Support");
    #[cfg(all(unix, not(target_os = "macos")))]
    let base = env::var_os("XDG_CONFIG_HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| home_dir().join(".config"));
    base.join("pi-app")
}

/// pi's agent folder for the current mode: private mode has its own (see private.rs).
pub fn pi_agent_dir() -> PathBuf {
    if crate::private::is_private() {
        crate::private::agent_dir()
    } else {
        normal_agent_dir()
    }
}

/// Normal mode's agent folder (~/.pi/agent unless PI_CODING_AGENT_DIR overrides it).
pub fn normal_agent_dir() -> PathBuf {
    env::var_os("PI_CODING_AGENT_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|| home_dir().join(".pi").join("agent"))
}

/// Applies private.rs's environment overrides to a child process.
pub fn apply_mode_env(cmd: &mut Command) {
    for (k, v) in crate::private::child_env(&crate::brain::normal_vault_dir()) {
        match v {
            Some(v) => cmd.env(k, v),
            None => cmd.env_remove(k),
        };
    }
}

/// Finds an executable on PATH, honoring PATHEXT on Windows.
/// `skip` lets callers ignore folders (e.g. our own `pi` shim folder).
pub fn which(name: &str, skip: &dyn Fn(&Path) -> bool) -> Option<PathBuf> {
    let path = env::var_os("PATH")?;
    let exts: Vec<String> = if cfg!(windows) {
        if Path::new(name).extension().is_some() {
            vec![String::new()]
        } else {
            env::var("PATHEXT")
                .unwrap_or_else(|_| ".EXE;.CMD;.BAT".into())
                .split(';')
                .filter(|e| !e.is_empty())
                .map(|e| e.to_ascii_lowercase())
                .collect()
        }
    } else {
        vec![String::new()]
    };
    for dir in env::split_paths(&path) {
        if dir.as_os_str().is_empty() || skip(&dir) {
            continue;
        }
        for ext in &exts {
            let candidate = dir.join(format!("{name}{ext}"));
            if is_executable(&candidate) {
                return Some(candidate);
            }
        }
    }
    None
}

fn is_executable(p: &Path) -> bool {
    match p.metadata() {
        Ok(m) if m.is_file() => {
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                m.permissions().mode() & 0o111 != 0
            }
            #[cfg(not(unix))]
            {
                // .ps1 cannot be spawned directly; only accept real launchers.
                let ext = p
                    .extension()
                    .and_then(|e| e.to_str())
                    .unwrap_or("")
                    .to_ascii_lowercase();
                matches!(ext.as_str(), "exe" | "cmd" | "bat" | "com")
            }
        }
        _ => false,
    }
}

/// Keeps the PC from going to sleep while Night shift has work queued (the screen may still turn off).
/// Windows: a hidden PowerShell holds SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED) until it
/// is stopped; the request ends with that process, so nothing is left behind if Sway closes or crashes.
static AWAKE: std::sync::Mutex<Option<std::process::Child>> = std::sync::Mutex::new(None);

pub fn keep_awake(on: bool) -> Result<bool, String> {
    let mut guard = AWAKE.lock().map_err(|_| "keep-awake lock poisoned".to_string())?;
    if let Some(child) = guard.as_mut() {
        if !on {
            let _ = child.kill();
            let _ = child.wait();
            *guard = None;
            return Ok(false);
        }
        if matches!(child.try_wait(), Ok(None)) {
            return Ok(true); // already holding
        }
        *guard = None;
    }
    if !on {
        return Ok(false);
    }
    #[cfg(windows)]
    {
        let script = "Add-Type -Name P -Namespace SwayAwake -MemberDefinition '[DllImport(\"kernel32.dll\")] public static extern uint SetThreadExecutionState(uint f);'; [void][SwayAwake.P]::SetThreadExecutionState([uint32]2147483649); while ($true) { Start-Sleep -Seconds 300 }";
        let mut cmd = Command::new("powershell.exe");
        cmd.args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script]);
        hide_console(&mut cmd);
        let child = cmd.spawn().map_err(|e| format!("Couldn't keep the PC awake: {e}"))?;
        *guard = Some(child);
        Ok(true)
    }
    #[cfg(not(windows))]
    {
        // macOS: caffeinate (built in). Linux: systemd-inhibit (most desktops). Both hold until the child is killed.
        let mut cmd = if cfg!(target_os = "macos") {
            let mut c = Command::new("caffeinate");
            c.args(["-dims"]);
            c
        } else {
            let mut c = Command::new("systemd-inhibit");
            c.args(["--what=idle:sleep", "--who=Sway", "--why=Night shift is waiting to continue queued tasks", "--mode=block", "sleep", "infinity"]);
            c
        };
        cmd.stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null());
        match cmd.spawn() {
            Ok(child) => {
                *guard = Some(child);
                Ok(true)
            }
            Err(_) => Ok(false),
        }
    }
}

/// "Open Sway when I sign in" (Windows): a per-user Run entry, no admin rights needed. Elsewhere: unsupported.
const RUN_KEY: &str = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run";

/// Where macOS / Linux keep the "open at sign-in" entry.
fn autostart_file() -> Option<PathBuf> {
    if cfg!(target_os = "macos") {
        Some(home_dir().join("Library").join("LaunchAgents").join("app.sway.autostart.plist"))
    } else if cfg!(unix) {
        Some(env::var_os("XDG_CONFIG_HOME").map(PathBuf::from).unwrap_or_else(|| home_dir().join(".config")).join("autostart").join("sway.desktop"))
    } else {
        None
    }
}

pub fn autostart_get() -> bool {
    if !cfg!(windows) {
        return autostart_file().map(|p| p.exists()).unwrap_or(false);
    }
    let mut cmd = std::process::Command::new("reg");
    cmd.args(["query", RUN_KEY, "/v", "Sway"]);
    hide_console(&mut cmd);
    cmd.output().map(|o| o.status.success()).unwrap_or(false)
}

pub fn autostart_set(on: bool) -> Result<(), String> {
    if !cfg!(windows) {
        let file = autostart_file().ok_or("Not supported on this system")?;
        return write_autostart(&file, on);
    }
    autostart_set_windows(on)
}

/// Creates or removes the macOS LaunchAgent / Linux .desktop entry at `file`.
fn write_autostart(file: &Path, on: bool) -> Result<(), String> {
    {
        if !on {
            if file.exists() {
                std::fs::remove_file(file).map_err(|e| e.to_string())?;
            }
            return Ok(());
        }
        let exe = env::current_exe().map_err(|e| e.to_string())?;
        let exe_s = exe.to_string_lossy().replace('&', "&amp;").replace('<', "&lt;");
        let body = if cfg!(target_os = "macos") {
            format!("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" \"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">\n<plist version=\"1.0\"><dict><key>Label</key><string>app.sway.autostart</string><key>ProgramArguments</key><array><string>{exe_s}</string></array><key>RunAtLoad</key><true/></dict></plist>\n")
        } else {
            format!("[Desktop Entry]\nType=Application\nName=Sway\nExec=\"{}\"\nX-GNOME-Autostart-enabled=true\n", exe.display())
        };
        if let Some(d) = file.parent() {
            std::fs::create_dir_all(d).map_err(|e| e.to_string())?;
        }
        std::fs::write(file, body).map_err(|e| e.to_string())
    }
}

fn autostart_set_windows(on: bool) -> Result<(), String> {
    let mut cmd = std::process::Command::new("reg");
    if on {
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        let value = format!("\"{}\"", exe.display());
        cmd.args(["add", RUN_KEY, "/v", "Sway", "/t", "REG_SZ", "/d", &value, "/f"]);
    } else {
        if !autostart_get() {
            return Ok(());
        }
        cmd.args(["delete", RUN_KEY, "/v", "Sway", "/f"]);
    }
    hide_console(&mut cmd);
    let out = cmd.output().map_err(|e| e.to_string())?;
    if out.status.success() {
        Ok(())
    } else {
        Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
    }
}

/// Free disk space (bytes) on the drive that holds `path` (or the home folder), if it can be read.
pub fn disk_free(path: &std::path::Path) -> Option<u64> {
    let p = if path.exists() { path.to_path_buf() } else { home_dir() };
    if cfg!(windows) {
        let s = p.to_string_lossy().to_string();
        let drive = s.chars().next().filter(|c| c.is_ascii_alphabetic())?;
        let mut cmd = Command::new("powershell.exe");
        cmd.args(["-NoProfile", "-NonInteractive", "-Command", &format!("(Get-PSDrive -Name {drive}).Free")]);
        hide_console(&mut cmd);
        let out = cmd.output().ok()?;
        String::from_utf8_lossy(&out.stdout).trim().parse().ok()
    } else {
        let out = Command::new("df").args(["-Pk", &p.to_string_lossy()]).output().ok()?;
        let text = String::from_utf8_lossy(&out.stdout).to_string();
        let line = text.lines().nth(1)?;
        let avail_kb: u64 = line.split_whitespace().nth(3)?.parse().ok()?;
        Some(avail_kb * 1024)
    }
}

#[cfg(all(test, unix))]
mod autostart_tests {
    #[test]
    fn autostart_entry_round_trip() {
        // A private folder, not $XDG_CONFIG_HOME: changing env vars would race with other tests (git reads them).
        let d = std::env::temp_dir().join(format!("sway-autostart-{}", std::process::id()));
        let file = d.join("autostart").join("sway.desktop");
        super::write_autostart(&file, true).unwrap();
        assert!(file.exists());
        let body = std::fs::read_to_string(&file).unwrap();
        assert!(body.contains("[Desktop Entry]") || body.contains("<plist"));
        super::write_autostart(&file, false).unwrap();
        assert!(!file.exists());
        let _ = std::fs::remove_dir_all(&d);
    }
}
