//! Phone remote: a small page on your home network where your phone can see what Sway is doing, send a task,
//! answer a sign-off or stop a run. Off until you turn it on; every request needs the random key in the link.
//! The app publishes a snapshot of its state here; commands from the phone reach the app as `remote-command`.

use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream, UdpSocket};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Emitter};

use crate::platform;

const PAGE: &str = include_str!("../../ui/remote.html");
const MCP_JS: &str = include_str!("../../scripts/sway-mcp.mjs");

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteInfo {
    pub urls: Vec<String>,
    pub token: String,
    pub port: u16,
}

struct State {
    stop: Arc<AtomicBool>,
    port: u16,
    info: RemoteInfo,
}

static RUNNING: Mutex<Option<State>> = Mutex::new(None);
static SNAPSHOT: Mutex<String> = Mutex::new(String::new());

fn token() -> String {
    let mut b = [0u8; 18];
    if getrandom::fill(&mut b).is_err() {
        // Practically never happens; still unguessable enough for a LAN link that's off by default.
        let mut v = crate::crypto::random_bytes16().to_vec();
        v.extend_from_slice(&crate::crypto::random_bytes16()[..2]);
        b.copy_from_slice(&v[..18]);
    }
    b.iter().map(|x| format!("{x:02x}")).collect()
}

/// This PC's address on the local network (no packets are sent).
pub fn lan_ip() -> Option<String> {
    let s = UdpSocket::bind("0.0.0.0:0").ok()?;
    s.connect("192.168.0.1:80").or_else(|_| s.connect("10.0.0.1:80")).ok()?;
    let ip = s.local_addr().ok()?.ip();
    if ip.is_loopback() || ip.is_unspecified() {
        None
    } else {
        Some(ip.to_string())
    }
}

/// Writes the MCP server script to Sway's folder and returns its path (for other AI tools' MCP settings).
pub fn mcp_script() -> Result<String, String> {
    let p = platform::app_config_dir().join("sway-mcp.mjs");
    if let Some(d) = p.parent() {
        std::fs::create_dir_all(d).map_err(|e| e.to_string())?;
    }
    std::fs::write(&p, MCP_JS).map_err(|e| e.to_string())?;
    Ok(p.to_string_lossy().into_owned())
}

pub fn status() -> Option<RemoteInfo> {
    RUNNING.lock().ok().and_then(|g| g.as_ref().map(|s| s.info.clone()))
}

pub fn publish(json: String) {
    if let Ok(mut s) = SNAPSHOT.lock() {
        *s = json;
    }
}

pub fn stop() {
    if let Ok(mut g) = RUNNING.lock() {
        if let Some(s) = g.take() {
            s.stop.store(true, Ordering::SeqCst);
            let _ = TcpStream::connect(("127.0.0.1", s.port));
        }
    }
}

pub fn start(app: &AppHandle) -> Result<RemoteInfo, String> {
    if let Some(i) = status() {
        return Ok(i);
    }
    // A fixed port is easier to bookmark; fall back to any free one.
    let listener = TcpListener::bind(("0.0.0.0", 7861)).or_else(|_| TcpListener::bind(("0.0.0.0", 0))).map_err(|e| e.to_string())?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let tok = token();
    let mut urls = Vec::new();
    if let Some(ip) = lan_ip() {
        urls.push(format!("http://{ip}:{port}/?k={tok}"));
    }
    urls.push(format!("http://127.0.0.1:{port}/?k={tok}"));
    let info = RemoteInfo { urls, token: tok.clone(), port };
    let stop_flag = Arc::new(AtomicBool::new(false));
    {
        let stop_flag = stop_flag.clone();
        let app = app.clone();
        thread::spawn(move || {
            for conn in listener.incoming() {
                if stop_flag.load(Ordering::SeqCst) {
                    break;
                }
                let Ok(s) = conn else { continue };
                let app = app.clone();
                let tok = tok.clone();
                thread::spawn(move || {
                    let _ = s.set_read_timeout(Some(Duration::from_secs(15)));
                    let _ = handle(s, &app, &tok);
                });
            }
        });
    }
    if let Ok(mut g) = RUNNING.lock() {
        *g = Some(State { stop: stop_flag, port, info: info.clone() });
    }
    Ok(info)
}

fn reply(s: &mut TcpStream, status: &str, ctype: &str, body: &[u8]) {
    let head = format!("HTTP/1.1 {status}\r\nContent-Type: {ctype}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nReferrer-Policy: no-referrer\r\nConnection: close\r\n\r\n", body.len());
    let _ = s.write_all(head.as_bytes());
    let _ = s.write_all(body);
}

/// The key from "?k=..." (or "&k=...").
pub fn key_of(path: &str) -> Option<&str> {
    let q = path.split_once('?')?.1;
    q.split('&').find_map(|kv| kv.strip_prefix("k="))
}

/// Constant-time comparison, so the key can't be guessed byte by byte from response times.
pub fn same(a: &str, b: &str) -> bool {
    a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

fn handle(mut s: TcpStream, app: &AppHandle, tok: &str) -> std::io::Result<()> {
    let mut buf = Vec::new();
    let mut tmp = [0u8; 8192];
    let head_end = loop {
        let n = s.read(&mut tmp)?;
        if n == 0 {
            return Ok(());
        }
        buf.extend_from_slice(&tmp[..n]);
        if let Some(i) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
            break i;
        }
        if buf.len() > 32 * 1024 {
            return Ok(());
        }
    };
    let head = String::from_utf8_lossy(&buf[..head_end]).to_string();
    let mut first = head.lines().next().unwrap_or("").split_whitespace();
    let method = first.next().unwrap_or("");
    let path = first.next().unwrap_or("/").to_string();
    let ok = key_of(&path).map(|k| same(k, tok)).unwrap_or(false);
    if !ok {
        reply(&mut s, "403 Forbidden", "text/plain", b"Open the link Sway showed you (it includes a key).");
        return Ok(());
    }
    let route = path.split('?').next().unwrap_or("/");
    match (method, route) {
        ("GET", "/") => reply(&mut s, "200 OK", "text/html; charset=utf-8", PAGE.as_bytes()),
        ("GET", "/api/state") => {
            let snap = SNAPSHOT.lock().map(|g| g.clone()).unwrap_or_default();
            reply(&mut s, "200 OK", "application/json", if snap.is_empty() { b"{}" } else { snap.as_bytes() });
        }
        ("POST", "/api/cmd") => {
            let len = head.lines().find_map(|l| l.split_once(':').filter(|(k, _)| k.trim().eq_ignore_ascii_case("content-length")).map(|(_, v)| v.trim().parse::<usize>().unwrap_or(0))).unwrap_or(0).min(64 * 1024);
            let mut body = buf[head_end + 4..].to_vec();
            while body.len() < len {
                let n = s.read(&mut tmp)?;
                if n == 0 {
                    break;
                }
                body.extend_from_slice(&tmp[..n]);
            }
            let text = String::from_utf8_lossy(&body[..body.len().min(len)]).to_string();
            match serde_json::from_str::<serde_json::Value>(&text) {
                Ok(v) if v.get("type").and_then(|t| t.as_str()).is_some() => {
                    let _ = app.emit("remote-command", v);
                    reply(&mut s, "200 OK", "application/json", b"{\"ok\":true}");
                }
                _ => reply(&mut s, "400 Bad Request", "application/json", b"{\"ok\":false}"),
            }
        }
        _ => reply(&mut s, "404 Not Found", "text/plain", b"Not found"),
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keys() {
        assert_eq!(key_of("/api/state?k=abc"), Some("abc"));
        assert_eq!(key_of("/?x=1&k=zz"), Some("zz"));
        assert_eq!(key_of("/"), None);
        assert!(same("abc", "abc") && !same("abc", "abd") && !same("abc", "ab"));
        let a = token();
        let b = token();
        assert_eq!(a.len(), 36);
        assert_ne!(a, b);
    }
}
