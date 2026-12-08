//! Live preview: runs the project's dev server (`npm run dev`, …) or serves a static site, behind a tiny local
//! proxy on 127.0.0.1. The proxy adds one small script to HTML pages so you can click any element in the preview
//! and tell the agent what to change about it, and so page errors reach Sway. Hot reload websockets pass straight
//! through. Only one preview runs at a time; it stops when you close it or Sway exits.

use std::collections::HashMap;
use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{Shutdown, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Emitter};

const PICK_JS: &str = include_str!("../../ui/preview-pick.js");

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PreviewInfo {
    pub url: String,
    pub kind: String,
    pub command: String,
}

struct Running {
    child: Option<Child>,
    stop: Arc<AtomicBool>,
    port: u16,
}

static RUNNING: Mutex<Option<Running>> = Mutex::new(None);

/// How to run this project: (kind, command). kind = "dev" (a dev server we start) or "static".
pub fn detect(cwd: &Path) -> Option<(String, String)> {
    let pkg = cwd.join("package.json");
    if let Ok(text) = fs::read_to_string(&pkg) {
        if let Ok(v) = serde_json::from_str::<serde_json::Value>(&text) {
            let scripts = v.get("scripts").and_then(|s| s.as_object());
            let runner = if cwd.join("pnpm-lock.yaml").exists() {
                "pnpm"
            } else if cwd.join("yarn.lock").exists() {
                "yarn"
            } else if cwd.join("bun.lockb").exists() || cwd.join("bun.lock").exists() {
                "bun"
            } else {
                "npm"
            };
            for name in ["dev", "start", "serve", "preview"] {
                if scripts.map(|s| s.contains_key(name)).unwrap_or(false) {
                    let cmd = if runner == "npm" { format!("npm run {name}") } else { format!("{runner} {name}") };
                    return Some(("dev".into(), cmd));
                }
            }
        }
    }
    for f in ["index.html", "public/index.html", "dist/index.html", "docs/index.html"] {
        if cwd.join(f).is_file() {
            return Some(("static".into(), f.trim_end_matches("index.html").trim_end_matches('/').to_string()));
        }
    }
    None
}

/// Finds "http://localhost:5173" (or 127.0.0.1 / 0.0.0.0) in a dev server's output.
pub fn find_url(line: &str) -> Option<(String, u16)> {
    let clean: String = strip_ansi(line);
    for host in ["localhost", "127.0.0.1", "0.0.0.0", "[::1]"] {
        let pat = format!("://{host}:");
        if let Some(i) = clean.find(&pat) {
            let rest = &clean[i + pat.len()..];
            let digits: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
            if let Ok(port) = digits.parse::<u16>() {
                let h = if host == "0.0.0.0" || host == "[::1]" { "127.0.0.1" } else { host };
                return Some((h.to_string(), port));
            }
        }
    }
    None
}

fn strip_ansi(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut it = s.chars().peekable();
    while let Some(c) = it.next() {
        if c == '\u{1b}' {
            if it.peek() == Some(&'[') {
                it.next();
                for d in it.by_ref() {
                    if d.is_ascii_alphabetic() {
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

pub fn stop() {
    if let Ok(mut g) = RUNNING.lock() {
        if let Some(mut r) = g.take() {
            r.stop.store(true, Ordering::SeqCst);
            // Wake the accept loop so it notices.
            let _ = TcpStream::connect(("127.0.0.1", r.port));
            if let Some(mut c) = r.child.take() {
                crate::platform::kill_tree(c.id());
                let _ = c.kill();
                let _ = c.wait();
            }
        }
    }
}

pub fn start(app: &AppHandle, cwd: &Path, command: Option<String>) -> Result<PreviewInfo, String> {
    stop();
    let (kind, detected) = match command.filter(|c| !c.trim().is_empty()) {
        Some(c) => ("dev".to_string(), c),
        None => detect(cwd).ok_or("No dev server or index.html found in this folder")?,
    };
    let listener = TcpListener::bind(("127.0.0.1", 0)).map_err(|e| e.to_string())?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let stop_flag = Arc::new(AtomicBool::new(false));
    let upstream: Arc<Mutex<Option<(String, u16)>>> = Arc::new(Mutex::new(None));
    let mut child = None;
    if kind == "dev" {
        let mut cmd = if cfg!(windows) {
            let mut c = Command::new("cmd");
            c.args(["/C", &detected]);
            c
        } else {
            let mut c = Command::new("sh");
            c.args(["-c", &detected]);
            c
        };
        cmd.current_dir(cwd).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped()).env("BROWSER", "none").env("FORCE_COLOR", "0");
        crate::platform::hide_console(&mut cmd);
        let mut ch = cmd.spawn().map_err(|e| format!("Couldn't start `{detected}`: {e}"))?;
        for out in [ch.stdout.take().map(|o| Box::new(o) as Box<dyn Read + Send>), ch.stderr.take().map(|o| Box::new(o) as Box<dyn Read + Send>)].into_iter().flatten() {
            let app = app.clone();
            let up = upstream.clone();
            thread::spawn(move || {
                for line in BufReader::new(out).lines().map_while(Result::ok) {
                    let first = {
                        let mut g = up.lock().unwrap();
                        if g.is_none() {
                            if let Some(u) = find_url(&line) {
                                *g = Some(u);
                                true
                            } else {
                                false
                            }
                        } else {
                            false
                        }
                    };
                    let _ = app.emit("preview-log", strip_ansi(&line));
                    if first {
                        let _ = app.emit("preview-ready", format!("http://127.0.0.1:{port}/"));
                    }
                }
            });
        }
        child = Some(ch);
    }
    let root: PathBuf = if kind == "static" { cwd.join(&detected) } else { cwd.to_path_buf() };
    {
        let stop_flag = stop_flag.clone();
        let upstream = upstream.clone();
        let static_mode = kind == "static";
        thread::spawn(move || {
            for conn in listener.incoming() {
                if stop_flag.load(Ordering::SeqCst) {
                    break;
                }
                let Ok(s) = conn else { continue };
                let up = upstream.clone();
                let root = root.clone();
                thread::spawn(move || {
                    let _ = s.set_read_timeout(Some(Duration::from_secs(30)));
                    let target = if static_mode { None } else { up.lock().ok().and_then(|g| g.clone()) };
                    let _ = handle(s, target, &root, static_mode);
                });
            }
        });
    }
    if let Ok(mut g) = RUNNING.lock() {
        *g = Some(Running { child, stop: stop_flag, port });
    }
    let url = format!("http://127.0.0.1:{port}/");
    if kind == "static" {
        let _ = app.emit("preview-ready", url.clone());
    }
    Ok(PreviewInfo { url, kind, command: detected })
}

struct Req {
    method: String,
    path: String,
    headers: Vec<(String, String)>,
    head_len: usize,
}

fn read_head(s: &mut TcpStream, buf: &mut Vec<u8>) -> Option<Req> {
    let mut tmp = [0u8; 8192];
    loop {
        if let Some(i) = find(buf, b"\r\n\r\n") {
            let head = String::from_utf8_lossy(&buf[..i]).to_string();
            let mut lines = head.split("\r\n");
            let mut first = lines.next()?.split_whitespace();
            let method = first.next()?.to_string();
            let path = first.next()?.to_string();
            let headers = lines.filter_map(|l| l.split_once(':').map(|(k, v)| (k.trim().to_string(), v.trim().to_string()))).collect();
            return Some(Req { method, path, headers, head_len: i + 4 });
        }
        if buf.len() > 64 * 1024 {
            return None;
        }
        let n = s.read(&mut tmp).ok()?;
        if n == 0 {
            return None;
        }
        buf.extend_from_slice(&tmp[..n]);
    }
}

fn find(h: &[u8], n: &[u8]) -> Option<usize> {
    h.windows(n.len()).position(|w| w == n)
}

fn header<'a>(hs: &'a [(String, String)], name: &str) -> Option<&'a str> {
    hs.iter().find(|(k, _)| k.eq_ignore_ascii_case(name)).map(|(_, v)| v.as_str())
}

fn respond(s: &mut TcpStream, status: &str, ctype: &str, body: &[u8]) {
    let head = format!("HTTP/1.1 {status}\r\nContent-Type: {ctype}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n", body.len());
    let _ = s.write_all(head.as_bytes());
    let _ = s.write_all(body);
}

const INJECT: &str = "<script src=\"/__sway/pick.js\"></script>";

/// Adds the pick script to an HTML page (before </body>, or at the end).
pub fn inject(html: &str) -> String {
    if html.contains("/__sway/pick.js") {
        return html.to_string();
    }
    match html.to_lowercase().rfind("</body>") {
        Some(i) => format!("{}{}{}", &html[..i], INJECT, &html[i..]),
        None => format!("{html}{INJECT}"),
    }
}

fn mime(p: &Path) -> &'static str {
    match p.extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase().as_str() {
        "html" | "htm" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" => "application/json",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "ico" => "image/x-icon",
        "woff2" => "font/woff2",
        "woff" => "font/woff",
        "wasm" => "application/wasm",
        "mp4" => "video/mp4",
        "mp3" => "audio/mpeg",
        "txt" | "md" => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

/// A file under `root` for a URL path, refusing anything that climbs out of it.
pub fn safe_path(root: &Path, url_path: &str) -> Option<PathBuf> {
    let p = url_path.split(['?', '#']).next().unwrap_or("/");
    let decoded = percent_decode(p);
    let mut out = root.to_path_buf();
    for part in decoded.split('/') {
        match part {
            "" | "." => {}
            ".." => return None,
            x if x.contains('\\') || x.contains(':') => return None,
            x => out.push(x),
        }
    }
    if out.is_dir() {
        out.push("index.html");
    }
    Some(out)
}

fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn handle(mut s: TcpStream, target: Option<(String, u16)>, root: &Path, static_mode: bool) -> std::io::Result<()> {
    let mut buf = Vec::new();
    let Some(req) = read_head(&mut s, &mut buf) else { return Ok(()) };
    if req.path.starts_with("/__sway/pick.js") {
        respond(&mut s, "200 OK", "text/javascript; charset=utf-8", PICK_JS.as_bytes());
        return Ok(());
    }
    if static_mode {
        match safe_path(root, &req.path) {
            Some(p) if p.is_file() => {
                let bytes = fs::read(&p)?;
                if mime(&p).starts_with("text/html") {
                    respond(&mut s, "200 OK", mime(&p), inject(&String::from_utf8_lossy(&bytes)).as_bytes());
                } else {
                    respond(&mut s, "200 OK", mime(&p), &bytes);
                }
            }
            _ => respond(&mut s, "404 Not Found", "text/plain", b"Not found"),
        }
        return Ok(());
    }
    let Some((host, port)) = target else {
        respond(&mut s, "503 Service Unavailable", "text/html; charset=utf-8", b"<body style=\"font:15px system-ui;padding:40px;color:#888\">The dev server is still starting&hellip;<script>setTimeout(()=>location.reload(),1500)</script></body>");
        return Ok(());
    };
    let mut up = TcpStream::connect((host.as_str(), port))?;
    let upgrade = header(&req.headers, "upgrade").is_some();
    // Rewrite the request: right Host, no compression (so HTML can be edited), one request per connection.
    let mut head = format!("{} {} HTTP/1.1\r\n", req.method, req.path);
    for (k, v) in &req.headers {
        let lk = k.to_lowercase();
        if lk == "host" {
            head.push_str(&format!("Host: {host}:{port}\r\n"));
        } else if !upgrade && (lk == "accept-encoding" || lk == "connection" || lk == "keep-alive") {
            continue;
        } else if lk == "origin" || lk == "referer" {
            head.push_str(&format!("{k}: {}\r\n", v.replace(&s.local_addr()?.to_string(), &format!("{host}:{port}"))));
        } else {
            head.push_str(&format!("{k}: {v}\r\n"));
        }
    }
    if !upgrade {
        head.push_str("Accept-Encoding: identity\r\nConnection: close\r\n");
    }
    head.push_str("\r\n");
    up.write_all(head.as_bytes())?;
    up.write_all(&buf[req.head_len..])?;
    if upgrade {
        // Websocket (hot reload): copy bytes both ways until either side closes.
        let mut a = s.try_clone()?;
        let mut b = up.try_clone()?;
        let _ = s.set_read_timeout(None);
        let t = thread::spawn(move || {
            let _ = std::io::copy(&mut b, &mut a);
            let _ = a.shutdown(Shutdown::Both);
        });
        let _ = std::io::copy(&mut s, &mut up);
        let _ = up.shutdown(Shutdown::Both);
        let _ = t.join();
        return Ok(());
    }
    // Request body beyond what was already read.
    if let Some(len) = header(&req.headers, "content-length").and_then(|v| v.parse::<usize>().ok()) {
        let have = buf.len() - req.head_len;
        if len > have {
            let mut rest = vec![0u8; len - have];
            s.read_exact(&mut rest)?;
            up.write_all(&rest)?;
        }
    }
    let _ = up.set_read_timeout(Some(Duration::from_secs(60)));
    let mut resp = Vec::new();
    up.read_to_end(&mut resp)?;
    let Some(hi) = find(&resp, b"\r\n\r\n") else {
        s.write_all(&resp)?;
        return Ok(());
    };
    let rhead = String::from_utf8_lossy(&resp[..hi]).to_string();
    let mut body = resp[hi + 4..].to_vec();
    let mut lines = rhead.split("\r\n");
    let status_line = lines.next().unwrap_or("HTTP/1.1 200 OK").to_string();
    let hs: Vec<(String, String)> = lines.filter_map(|l| l.split_once(':').map(|(k, v)| (k.trim().to_string(), v.trim().to_string()))).collect();
    if header(&hs, "transfer-encoding").map(|v| v.to_lowercase().contains("chunked")).unwrap_or(false) {
        body = dechunk(&body);
    }
    if header(&hs, "content-type").map(|v| v.to_lowercase().contains("text/html")).unwrap_or(false) && header(&hs, "content-encoding").is_none() {
        body = inject(&String::from_utf8_lossy(&body)).into_bytes();
    }
    let mut out = format!("{status_line}\r\n");
    let skip: HashMap<&str, ()> = [("transfer-encoding", ()), ("content-length", ()), ("connection", ()), ("content-security-policy", ()), ("x-frame-options", ())].into_iter().collect();
    for (k, v) in &hs {
        if !skip.contains_key(k.to_lowercase().as_str()) {
            out.push_str(&format!("{k}: {v}\r\n"));
        }
    }
    out.push_str(&format!("Content-Length: {}\r\nConnection: close\r\n\r\n", body.len()));
    s.write_all(out.as_bytes())?;
    s.write_all(&body)?;
    Ok(())
}

/// Decodes an HTTP chunked body.
pub fn dechunk(b: &[u8]) -> Vec<u8> {
    let mut out = Vec::new();
    let mut i = 0;
    while i < b.len() {
        let Some(e) = find(&b[i..], b"\r\n") else { break };
        let size_s = String::from_utf8_lossy(&b[i..i + e]).to_string();
        let size = usize::from_str_radix(size_s.split(';').next().unwrap_or("0").trim(), 16).unwrap_or(0);
        i += e + 2;
        if size == 0 || i + size > b.len() {
            break;
        }
        out.extend_from_slice(&b[i..i + size]);
        i += size + 2;
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_dev_server_urls() {
        assert_eq!(find_url("  \u{1b}[32m➜\u{1b}[39m  Local:   \u{1b}[36mhttp://localhost:\u{1b}[1m5173\u{1b}[22m/\u{1b}[39m"), Some(("localhost".into(), 5173)));
        assert_eq!(find_url("ready - started server on 0.0.0.0:3000, url: http://localhost:3000"), Some(("localhost".into(), 3000)));
        assert_eq!(find_url("Serving at http://127.0.0.1:8080"), Some(("127.0.0.1".into(), 8080)));
        assert_eq!(find_url("compiling..."), None);
    }

    #[test]
    fn injects_the_pick_script_once() {
        let h = inject("<html><body><p>x</p></body></html>");
        assert!(h.contains("/__sway/pick.js\"></script></body>"));
        assert_eq!(inject(&h), h);
        assert!(inject("<p>no body</p>").ends_with(INJECT));
    }

    #[test]
    fn static_paths_stay_inside_the_folder() {
        let root = std::env::temp_dir();
        assert!(safe_path(&root, "/../secret.txt").is_none());
        assert!(safe_path(&root, "/%2e%2e/secret.txt").is_none());
        assert!(safe_path(&root, "/C:/Windows/win.ini").is_none());
        assert!(safe_path(&root, "/css/site.css?v=2").unwrap().ends_with("css/site.css"));
    }

    #[test]
    fn decodes_chunked_bodies() {
        assert_eq!(dechunk(b"5\r\nhello\r\n6\r\n world\r\n0\r\n\r\n"), b"hello world");
    }

    #[test]
    fn proxies_and_injects_into_html() {
        // Fake dev server: one chunked HTML response.
        let up = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let up_port = up.local_addr().unwrap().port();
        thread::spawn(move || {
            let (mut c, _) = up.accept().unwrap();
            let mut b = [0u8; 4096];
            let n = c.read(&mut b).unwrap();
            let req = String::from_utf8_lossy(&b[..n]).to_string();
            assert!(req.contains(&format!("Host: 127.0.0.1:{up_port}")));
            assert!(req.contains("Accept-Encoding: identity"));
            c.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nTransfer-Encoding: chunked\r\nX-Frame-Options: DENY\r\n\r\n7\r\n<body>h\r\n8\r\ni</body>\r\n0\r\n\r\n").unwrap();
        });
        let px = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let px_port = px.local_addr().unwrap().port();
        thread::spawn(move || {
            let (s, _) = px.accept().unwrap();
            handle(s, Some(("127.0.0.1".into(), up_port)), Path::new("."), false).unwrap();
        });
        let mut c = TcpStream::connect(("127.0.0.1", px_port)).unwrap();
        c.write_all(b"GET / HTTP/1.1\r\nHost: x\r\nAccept-Encoding: gzip\r\n\r\n").unwrap();
        let mut out = String::new();
        c.read_to_string(&mut out).unwrap();
        assert!(out.starts_with("HTTP/1.1 200 OK"));
        assert!(out.contains("<body>hi<script src=\"/__sway/pick.js\"></script></body>"), "{out}");
        assert!(!out.to_lowercase().contains("x-frame-options"));
        assert!(!out.to_lowercase().contains("transfer-encoding"));
        let body_len = out.split("\r\n\r\n").nth(1).unwrap().len();
        assert!(out.contains(&format!("Content-Length: {body_len}")));
    }

    #[test]
    fn detects_projects() {
        let d = std::env::temp_dir().join(format!("sway-prev-{}", std::process::id()));
        fs::create_dir_all(&d).unwrap();
        fs::write(d.join("index.html"), "<p>hi</p>").unwrap();
        assert_eq!(detect(&d), Some(("static".into(), "".into())));
        fs::write(d.join("package.json"), r#"{"scripts":{"dev":"vite"}}"#).unwrap();
        assert_eq!(detect(&d), Some(("dev".into(), "npm run dev".into())));
        fs::write(d.join("pnpm-lock.yaml"), "").unwrap();
        assert_eq!(detect(&d), Some(("dev".into(), "pnpm dev".into())));
        let _ = fs::remove_dir_all(&d);
    }
}
