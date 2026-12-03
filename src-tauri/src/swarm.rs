//! Parallel agents: extra `pi --mode rpc` processes, each in its own git worktree.
//!
//! Every worker's stdout records go to the UI as `swarm-line` events tagged with the worker id;
//! exits go out as `swarm-exit`. The UI drives each worker with the same RPC commands as the main
//! session (set_model, prompt, abort).

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::path::Path;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Emitter};

#[derive(Clone, Serialize)]
struct WorkerLine {
    id: String,
    line: String,
}

#[derive(Clone, Serialize)]
struct WorkerExit {
    id: String,
    code: Option<i32>,
}

struct Worker {
    pid: u32,
    child: Arc<Mutex<Child>>,
    stdin: Option<ChildStdin>,
}

#[derive(Default)]
pub struct Swarm {
    workers: Mutex<HashMap<String, Worker>>,
}

/// At most this many agents run at once (each is a full pi + model connection).
pub const MAX_WORKERS: usize = 8;

impl Swarm {
    pub fn start(&self, app: &AppHandle, id: &str, program: &Path, args: &[String], cwd: &Path) -> Result<(), String> {
        if id.is_empty() || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
            return Err("Invalid worker id".into());
        }
        self.stop(id);
        if self.workers.lock().map(|w| w.len()).unwrap_or(0) >= MAX_WORKERS {
            return Err(format!("At most {MAX_WORKERS} agents can run at once"));
        }
        let mut cmd = Command::new(program);
        cmd.args(args)
            .current_dir(cwd)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .env("PI_APP", "1")
            .env("PI_APP_SWARM", "1")
            .env("PI_APP_VERSION", env!("CARGO_PKG_VERSION"));
        crate::platform::apply_mode_env(&mut cmd);
        crate::platform::hide_console(&mut cmd);
        let mut child = cmd.spawn().map_err(|e| format!("Could not start an agent: {e}"))?;
        let stdout = child.stdout.take().ok_or("agent stdout unavailable")?;
        let stdin = child.stdin.take();
        let pid = child.id();
        let child = Arc::new(Mutex::new(child));
        {
            let app = app.clone();
            let id = id.to_string();
            thread::spawn(move || {
                let mut reader = BufReader::with_capacity(1 << 16, stdout);
                let mut buf = Vec::with_capacity(1 << 14);
                loop {
                    buf.clear();
                    match reader.read_until(b'\n', &mut buf) {
                        Ok(0) | Err(_) => break,
                        Ok(_) => {
                            while matches!(buf.last(), Some(b'\n') | Some(b'\r')) {
                                buf.pop();
                            }
                            if !buf.is_empty() {
                                let _ = app.emit("swarm-line", WorkerLine { id: id.clone(), line: String::from_utf8_lossy(&buf).into_owned() });
                            }
                        }
                    }
                }
            });
        }
        {
            let app = app.clone();
            let id = id.to_string();
            let child = child.clone();
            thread::spawn(move || loop {
                thread::sleep(Duration::from_millis(300));
                let st = match child.lock() {
                    Ok(mut c) => c.try_wait(),
                    Err(_) => break,
                };
                match st {
                    Ok(Some(s)) => {
                        let _ = app.emit("swarm-exit", WorkerExit { id: id.clone(), code: s.code() });
                        break;
                    }
                    Ok(None) => continue,
                    Err(_) => break,
                }
            });
        }
        self.workers.lock().map_err(|_| "state poisoned")?.insert(id.to_string(), Worker { pid, child, stdin });
        Ok(())
    }

    pub fn send(&self, id: &str, line: &str) -> Result<(), String> {
        if line.contains('\n') {
            return Err("RPC records must be a single line".into());
        }
        let mut g = self.workers.lock().map_err(|_| "state poisoned")?;
        let w = g.get_mut(id).ok_or("That agent isn't running")?;
        let stdin = w.stdin.as_mut().ok_or("agent stdin closed")?;
        stdin
            .write_all(line.as_bytes())
            .and_then(|_| stdin.write_all(b"\n"))
            .and_then(|_| stdin.flush())
            .map_err(|e| format!("Could not write to the agent: {e}"))
    }

    pub fn stop(&self, id: &str) {
        let w = self.workers.lock().ok().and_then(|mut g| g.remove(id));
        if let Some(mut w) = w {
            drop(w.stdin.take());
            crate::platform::kill_tree(w.pid);
            if let Ok(mut c) = w.child.lock() {
                let _ = c.kill();
                let _ = c.wait();
            }
        }
    }

    pub fn stop_all(&self) {
        let ids: Vec<String> = self.workers.lock().map(|g| g.keys().cloned().collect()).unwrap_or_default();
        for id in ids {
            self.stop(&id);
        }
    }
}
