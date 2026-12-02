//! Runs `pi --mode rpc` as a child process and bridges its JSONL protocol to the UI.
//!
//! stdout records are forwarded verbatim to the webview as `pi-line` events (the UI parses
//! and correlates them). stderr lines go out as `pi-stderr`, and process exit as `pi-exit`.
//! Every start bumps a generation counter so the UI can ignore records from an old process.

use std::collections::VecDeque;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::Path;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Emitter};

const STDERR_TAIL: usize = 120;

#[derive(Clone, Serialize)]
struct LinePayload {
    gen: u64,
    line: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ExitPayload {
    gen: u64,
    code: Option<i32>,
    stderr_tail: Vec<String>,
}

struct Running {
    gen: u64,
    pid: u32,
    child: Arc<Mutex<Child>>,
    stdin: Option<ChildStdin>,
}

#[derive(Default)]
pub struct PiManager {
    inner: Mutex<Option<Running>>,
    gen: AtomicU64,
}

impl PiManager {
    pub fn new() -> Self {
        Self::default()
    }

    /// Stops any running pi, then starts a new one. Returns the new generation number.
    pub fn start(
        &self,
        app: &AppHandle,
        program: &Path,
        args: &[String],
        cwd: &Path,
    ) -> Result<u64, String> {
        self.stop();

        let gen = self.gen.fetch_add(1, Ordering::SeqCst) + 1;
        let mut cmd = Command::new(program);
        cmd.args(args)
            .current_dir(cwd)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            // Lets the companion extension know it runs inside the desktop app.
            .env("PI_APP", "1")
            .env("PI_APP_VERSION", env!("CARGO_PKG_VERSION"));
        crate::platform::apply_mode_env(&mut cmd);
        crate::platform::hide_console(&mut cmd);

        let mut child = cmd
            .spawn()
            .map_err(|e| format!("Could not start pi at {}: {e}", program.display()))?;

        let stdout = child.stdout.take().ok_or("pi stdout unavailable")?;
        let stderr = child.stderr.take().ok_or("pi stderr unavailable")?;
        let stdin = child.stdin.take();
        let pid = child.id();
        let child = Arc::new(Mutex::new(child));
        let tail: Arc<Mutex<VecDeque<String>>> = Arc::new(Mutex::new(VecDeque::new()));

        // stdout: strict LF framing (never split on U+2028/U+2029), strip optional CR.
        {
            let app = app.clone();
            thread::spawn(move || {
                let mut reader = BufReader::with_capacity(1 << 16, stdout);
                let mut buf: Vec<u8> = Vec::with_capacity(1 << 14);
                loop {
                    buf.clear();
                    match reader.read_until(b'\n', &mut buf) {
                        Ok(0) => break,
                        Ok(_) => {
                            while matches!(buf.last(), Some(b'\n') | Some(b'\r')) {
                                buf.pop();
                            }
                            if buf.is_empty() {
                                continue;
                            }
                            let line = String::from_utf8_lossy(&buf).into_owned();
                            let _ = app.emit("pi-line", LinePayload { gen, line });
                        }
                        Err(_) => break,
                    }
                }
            });
        }

        // stderr: diagnostics only, never protocol data.
        {
            let app = app.clone();
            let tail = tail.clone();
            thread::spawn(move || {
                let mut reader = BufReader::new(stderr);
                let mut raw = Vec::new();
                loop {
                    raw.clear();
                    match reader.read_until(b'\n', &mut raw) {
                        Ok(0) | Err(_) => break,
                        Ok(_) => {
                            let line = strip_ansi(String::from_utf8_lossy(&raw).trim_end());
                            if line.is_empty() {
                                continue;
                            }
                            if let Ok(mut t) = tail.lock() {
                                if t.len() >= STDERR_TAIL {
                                    t.pop_front();
                                }
                                t.push_back(line.clone());
                            }
                            let _ = app.emit("pi-stderr", LinePayload { gen, line });
                        }
                    }
                }
            });
        }

        // exit watcher
        {
            let app = app.clone();
            let child = child.clone();
            let tail = tail.clone();
            thread::spawn(move || loop {
                thread::sleep(Duration::from_millis(200));
                let status = match child.lock() {
                    Ok(mut c) => c.try_wait(),
                    Err(_) => break,
                };
                match status {
                    Ok(Some(st)) => {
                        // Give the stderr reader a moment to drain the last lines.
                        thread::sleep(Duration::from_millis(150));
                        let stderr_tail = tail
                            .lock()
                            .map(|t| t.iter().cloned().collect())
                            .unwrap_or_default();
                        let _ = app.emit(
                            "pi-exit",
                            ExitPayload {
                                gen,
                                code: st.code(),
                                stderr_tail,
                            },
                        );
                        break;
                    }
                    Ok(None) => continue,
                    Err(_) => break,
                }
            });
        }

        *self.inner.lock().map_err(|_| "state poisoned")? = Some(Running {
            gen,
            pid,
            child,
            stdin,
        });
        Ok(gen)
    }

    /// Writes one JSON record (already serialized, no raw newlines) to pi's stdin.
    pub fn send(&self, line: &str) -> Result<(), String> {
        if line.contains('\n') {
            return Err("RPC records must be a single line".into());
        }
        let mut guard = self.inner.lock().map_err(|_| "state poisoned")?;
        let running = guard.as_mut().ok_or("pi is not running")?;
        let stdin = running.stdin.as_mut().ok_or("pi stdin is closed")?;
        stdin
            .write_all(line.as_bytes())
            .and_then(|_| stdin.write_all(b"\n"))
            .and_then(|_| stdin.flush())
            .map_err(|e| format!("Could not write to pi: {e}"))
    }

    pub fn current_gen(&self) -> Option<u64> {
        self.inner.lock().ok()?.as_ref().map(|r| r.gen)
    }

    /// Orderly shutdown: close stdin (pi finishes pending work and exits), then force-kill
    /// the process tree if it is still alive after a grace period.
    pub fn stop(&self) {
        let running = match self.inner.lock() {
            Ok(mut g) => g.take(),
            Err(_) => None,
        };
        let Some(mut running) = running else { return };
        drop(running.stdin.take());

        let deadline = Instant::now() + Duration::from_millis(3500);
        loop {
            let done = match running.child.lock() {
                Ok(mut c) => !matches!(c.try_wait(), Ok(None)),
                Err(_) => true,
            };
            if done {
                return;
            }
            if Instant::now() >= deadline {
                break;
            }
            thread::sleep(Duration::from_millis(100));
        }
        crate::platform::kill_tree(running.pid);
        if let Ok(mut c) = running.child.lock() {
            let _ = c.kill();
            let _ = c.wait();
        };
    }
}

/// Runs a short-lived helper command and captures stdout (used for ffmpeg/ffprobe).
pub fn run_capture(program: &str, args: &[String], timeout: Duration) -> Option<Vec<u8>> {
    let mut cmd = Command::new(program);
    cmd.args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    crate::platform::hide_console(&mut cmd);
    let mut child = cmd.spawn().ok()?;
    let mut out = child.stdout.take()?;
    let reader = thread::spawn(move || {
        let mut buf = Vec::new();
        let _ = out.read_to_end(&mut buf);
        buf
    });
    let deadline = Instant::now() + timeout;
    loop {
        match child.try_wait() {
            Ok(Some(st)) => {
                let buf = reader.join().ok()?;
                return if st.success() { Some(buf) } else { None };
            }
            Ok(None) if Instant::now() < deadline => thread::sleep(Duration::from_millis(50)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    }
}

fn strip_ansi(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut chars = s.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\u{1b}' {
            if chars.peek() == Some(&'[') {
                chars.next();
                for n in chars.by_ref() {
                    if ('@'..='~').contains(&n) {
                        break;
                    }
                }
            }
            continue;
        }
        out.push(c);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::strip_ansi;

    #[test]
    fn strips_color_codes() {
        assert_eq!(strip_ansi("\u{1b}[31merror\u{1b}[0m: x"), "error: x");
        assert_eq!(strip_ansi("plain"), "plain");
    }
}
