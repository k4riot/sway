//! Embedded terminal: runs classic pi (TUI) in a pseudo-terminal (ConPTY on Windows) and streams it
//! to the xterm.js view inside the app.

use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::Path;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;

use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use serde::Serialize;
use tauri::{AppHandle, Emitter};

#[derive(Clone, Serialize)]
struct DataPayload {
    id: u32,
    data: String,
}

#[derive(Clone, Serialize)]
struct ExitPayload {
    id: u32,
    code: Option<u32>,
}

struct Session {
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    child: Arc<Mutex<Box<dyn Child + Send + Sync>>>,
}

#[derive(Default)]
pub struct PtyManager {
    sessions: Arc<Mutex<HashMap<u32, Session>>>,
    next: AtomicU32,
}

impl PtyManager {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn start(
        &self,
        app: &AppHandle,
        program: &Path,
        args: &[String],
        cwd: &Path,
        cols: u16,
        rows: u16,
        extra_env: &[(&str, String)],
    ) -> Result<u32, String> {
        let pair = native_pty_system()
            .openpty(PtySize {
                rows: rows.max(5),
                cols: cols.max(20),
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|e| format!("Couldn't open a terminal: {e}"))?;

        // Batch launchers (pi.cmd) need cmd.exe; .exe files start directly.
        let ext = program
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        let mut cmd = if cfg!(windows) && (ext == "cmd" || ext == "bat") {
            let mut c = CommandBuilder::new("cmd.exe");
            c.args(["/d", "/c"]);
            c.arg(program.as_os_str());
            c
        } else {
            CommandBuilder::new(program.as_os_str())
        };
        cmd.args(args);
        cmd.cwd(cwd);
        cmd.env("PI_APP_TERMINAL", "1");
        cmd.env("TERM", "xterm-256color");
        cmd.env("COLORTERM", "truecolor");
        // Private mode: point pi at the private agent folder and vault.
        for (k, v) in crate::private::child_env(&crate::brain::normal_vault_dir()) {
            match v {
                Some(v) => cmd.env(k, v),
                None => cmd.env_remove(k),
            }
        }
        for (k, v) in extra_env {
            cmd.env(k, v);
        }

        let child = pair
            .slave
            .spawn_command(cmd)
            .map_err(|e| format!("Couldn't start {}: {e}", program.display()))?;
        drop(pair.slave);
        let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
        let writer = pair.master.take_writer().map_err(|e| e.to_string())?;
        let id = self.next.fetch_add(1, Ordering::SeqCst) + 1;
        let child = Arc::new(Mutex::new(child));

        {
            let app = app.clone();
            thread::spawn(move || {
                let mut buf = [0u8; 16 * 1024];
                let mut pending: Vec<u8> = Vec::new();
                loop {
                    match reader.read(&mut buf) {
                        Ok(0) | Err(_) => break,
                        Ok(n) => {
                            pending.extend_from_slice(&buf[..n]);
                            // Emit only complete UTF-8; keep a split multi-byte char for the next read.
                            let cut = match std::str::from_utf8(&pending) {
                                Ok(_) => pending.len(),
                                Err(e) if e.error_len().is_none() => e.valid_up_to(),
                                Err(_) => pending.len(),
                            };
                            let data = String::from_utf8_lossy(&pending[..cut]).into_owned();
                            pending.drain(..cut);
                            if !data.is_empty() {
                                let _ = app.emit("pty-data", DataPayload { id, data });
                            }
                        }
                    }
                }
            });
        }

        // Exit watcher: ConPTY can keep the output pipe open after the child exits, so poll the
        // process instead of waiting for EOF; dropping the session closes the pseudo-console.
        {
            let app = app.clone();
            let child = child.clone();
            let sessions = self.sessions.clone();
            thread::spawn(move || loop {
                thread::sleep(std::time::Duration::from_millis(250));
                let status = match child.lock() {
                    Ok(mut c) => c.try_wait(),
                    Err(_) => break,
                };
                match status {
                    Ok(Some(st)) => {
                        thread::sleep(std::time::Duration::from_millis(150));
                        if let Ok(mut m) = sessions.lock() {
                            m.remove(&id);
                        }
                        let _ = app.emit(
                            "pty-exit",
                            ExitPayload {
                                id,
                                code: Some(st.exit_code()),
                            },
                        );
                        break;
                    }
                    Ok(None) => continue,
                    Err(_) => {
                        let _ = app.emit("pty-exit", ExitPayload { id, code: None });
                        break;
                    }
                }
            });
        }

        self.sessions.lock().map_err(|_| "state poisoned")?.insert(
            id,
            Session {
                master: pair.master,
                writer,
                child,
            },
        );
        Ok(id)
    }

    pub fn write(&self, id: u32, data: &str) -> Result<(), String> {
        let mut map = self.sessions.lock().map_err(|_| "state poisoned")?;
        let s = map.get_mut(&id).ok_or("terminal closed")?;
        s.writer
            .write_all(data.as_bytes())
            .and_then(|_| s.writer.flush())
            .map_err(|e| e.to_string())
    }

    pub fn resize(&self, id: u32, cols: u16, rows: u16) -> Result<(), String> {
        let map = self.sessions.lock().map_err(|_| "state poisoned")?;
        let s = map.get(&id).ok_or("terminal closed")?;
        s.master
            .resize(PtySize {
                rows: rows.max(5),
                cols: cols.max(20),
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|e| e.to_string())
    }

    pub fn kill(&self, id: u32) {
        let session = self.sessions.lock().ok().and_then(|mut m| m.remove(&id));
        if let Some(s) = session {
            if let Ok(mut c) = s.child.lock() {
                let _ = c.kill();
            };
        }
    }

    pub fn kill_all(&self) {
        let ids: Vec<u32> = self
            .sessions
            .lock()
            .map(|m| m.keys().copied().collect())
            .unwrap_or_default();
        for id in ids {
            self.kill(id);
        }
    }
}
