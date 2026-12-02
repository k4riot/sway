//! Opens pi in a real terminal window (the classic TUI), used by /terminal and by built-in
//! commands that only exist in the TUI (/login, /mcp, /share, ...).

use std::path::Path;
use std::process::Command;

pub fn open(
    pi: &Path,
    cwd: &Path,
    args: &[String],
    prefer_windows_terminal: bool,
) -> Result<(), String> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let skip_none = |_: &Path| false;
        // Windows Terminal may open the tab from an already-running instance that doesn't inherit
        // our environment, so private mode always uses a plain console (which does).
        if prefer_windows_terminal && !crate::private::is_private() {
            if let Some(wt) = crate::platform::which("wt", &skip_none) {
                let mut cmd = Command::new(wt);
                cmd.arg("-d")
                    .arg(cwd)
                    .arg("--title")
                    .arg("pi")
                    .arg(pi)
                    .args(args);
                if cmd.spawn().is_ok() {
                    return Ok(());
                }
            }
        }
        // New classic console running pi directly (Rust escapes args for .cmd launchers).
        let mut cmd = Command::new(pi);
        cmd.args(args)
            .current_dir(cwd)
            .creation_flags(crate::platform::CREATE_NEW_CONSOLE);
        crate::platform::apply_mode_env(&mut cmd);
        cmd.spawn()
            .map(|_| ())
            .map_err(|e| format!("Could not open a terminal: {e}"))
    }

    #[cfg(target_os = "macos")]
    {
        let _ = prefer_windows_terminal;
        let mut line = format!(
            "cd {} && {}",
            sh_quote(&cwd.to_string_lossy()),
            sh_quote(&pi.to_string_lossy())
        );
        for a in args {
            line.push(' ');
            line.push_str(&sh_quote(a));
        }
        let script = format!(
            "tell application \"Terminal\" to do script \"{}\"\ntell application \"Terminal\" to activate",
            line.replace('\\', "\\\\").replace('"', "\\\"")
        );
        Command::new("osascript")
            .arg("-e")
            .arg(script)
            .spawn()
            .map(|_| ())
            .map_err(|e| format!("Could not open Terminal: {e}"))
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let _ = prefer_windows_terminal;
        let skip_none = |_: &Path| false;
        let terminals: [(&str, &[&str]); 5] = [
            ("x-terminal-emulator", &["-e"]),
            ("gnome-terminal", &["--"]),
            ("konsole", &["-e"]),
            ("alacritty", &["-e"]),
            ("xterm", &["-e"]),
        ];
        for (term, prefix) in terminals {
            if let Some(bin) = crate::platform::which(term, &skip_none) {
                let mut cmd = Command::new(bin);
                cmd.current_dir(cwd).args(prefix).arg(pi).args(args);
                if cmd.spawn().is_ok() {
                    return Ok(());
                }
            }
        }
        Err("No terminal emulator found".into())
    }
}

#[cfg(target_os = "macos")]
fn sh_quote(s: &str) -> String {
    format!("'{}'", s.replace('\'', "'\\''"))
}
