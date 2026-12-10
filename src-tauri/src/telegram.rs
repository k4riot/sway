//! Telegram bot: control Sway from anywhere through your own Telegram bot (make one with @BotFather, paste its
//! token). Pairing: Sway shows a one-time code; you send `/start CODE` to the bot, and from then on only that chat
//! is listened to. Messages become tasks; /status, /stop and /queue <task> work too. Sway can message you when a
//! task finishes. Uses curl (built into Windows 10+, macOS and Linux) so there's no extra HTTP library.

use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

use serde_json::Value;
use tauri::{AppHandle, Emitter};

use crate::platform;

struct Bot {
    stop: Arc<AtomicBool>,
    token: String,
    chat: Arc<Mutex<Option<i64>>>,
}

static BOT: Mutex<Option<Bot>> = Mutex::new(None);

fn valid_token(t: &str) -> bool {
    let mut parts = t.splitn(2, ':');
    let (a, b) = (parts.next().unwrap_or(""), parts.next().unwrap_or(""));
    !a.is_empty() && a.chars().all(|c| c.is_ascii_digit()) && b.len() >= 20 && b.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
}

/// curl reads its URL and form fields from stdin (`-K -`), so the bot token never shows up in the process list.
fn curl_config(url: &str, form: &[(&str, String)]) -> String {
    let q = |v: &str| v.replace('\\', "\\\\").replace('"', "\\\"").replace('\n', "\\n").replace('\r', "\\r").replace('\t', "\\t");
    let mut c = format!("url = \"{}\"\n", q(url));
    for (k, v) in form {
        c.push_str(&format!("data-urlencode = \"{}={}\"\n", q(k), q(v)));
    }
    c
}

fn api(token: &str, method: &str, form: &[(&str, String)]) -> Result<Value, String> {
    use std::io::Write;
    let url = format!("https://api.telegram.org/bot{token}/{method}");
    let mut cmd = Command::new(if cfg!(windows) { "curl.exe" } else { "curl" });
    cmd.args(["-sS", "--max-time", "40", "-K", "-"]).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    platform::hide_console(&mut cmd);
    let mut child = cmd.spawn().map_err(|e| format!("curl isn't available: {e}"))?;
    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.write_all(curl_config(&url, form).as_bytes());
    }
    let out = child.wait_with_output().map_err(|e| e.to_string())?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().replace(token, "•••").to_string());
    }
    let v: Value = serde_json::from_slice(&out.stdout).map_err(|e| e.to_string())?;
    if v.get("ok").and_then(Value::as_bool) != Some(true) {
        return Err(v.get("description").and_then(Value::as_str).unwrap_or("Telegram said no").to_string());
    }
    Ok(v.get("result").cloned().unwrap_or(Value::Null))
}

/// Checks a token and returns the bot's @username.
pub fn check(token: &str) -> Result<String, String> {
    if !valid_token(token) {
        return Err("That doesn't look like a bot token (it looks like 123456789:ABC…)".into());
    }
    let me = api(token, "getMe", &[])?;
    Ok(me.get("username").and_then(Value::as_str).unwrap_or("your bot").to_string())
}

pub fn send(text: &str) -> Result<(), String> {
    let (token, chat) = {
        let g = BOT.lock().map_err(|_| "lock")?;
        let b = g.as_ref().ok_or("The Telegram bot isn't on")?;
        let chat = *b.chat.lock().map_err(|_| "lock")?;
        (b.token.clone(), chat.ok_or("Not paired yet: send /start CODE to your bot")?)
    };
    let t: String = text.chars().take(3900).collect();
    api(&token, "sendMessage", &[("chat_id", chat.to_string()), ("text", t), ("disable_web_page_preview", "true".into())]).map(|_| ())
}

pub fn stop() {
    if let Ok(mut g) = BOT.lock() {
        if let Some(b) = g.take() {
            b.stop.store(true, Ordering::SeqCst);
        }
    }
}

/// Starts listening. `chat` = the paired chat (None until paired with `code`). Pairing emits `telegram-paired`.
pub fn start(app: &AppHandle, token: String, chat: Option<i64>, code: String) -> Result<String, String> {
    let name = check(&token)?;
    stop();
    let stop_flag = Arc::new(AtomicBool::new(false));
    let chat = Arc::new(Mutex::new(chat));
    if let Ok(mut g) = BOT.lock() {
        *g = Some(Bot { stop: stop_flag.clone(), token: token.clone(), chat: chat.clone() });
    }
    let app = app.clone();
    thread::spawn(move || {
        let mut offset: i64 = 0;
        while !stop_flag.load(Ordering::SeqCst) {
            let res = api(&token, "getUpdates", &[("timeout", "25".into()), ("offset", offset.to_string()), ("allowed_updates", "[\"message\"]".into())]);
            let updates = match res {
                Ok(Value::Array(a)) => a,
                _ => {
                    thread::sleep(Duration::from_secs(8));
                    continue;
                }
            };
            for u in updates {
                offset = offset.max(u.get("update_id").and_then(Value::as_i64).unwrap_or(0) + 1);
                let Some(msg) = u.get("message") else { continue };
                let from_chat = msg.pointer("/chat/id").and_then(Value::as_i64).unwrap_or(0);
                let text = msg.get("text").and_then(Value::as_str).unwrap_or("").trim().to_string();
                let paired = *chat.lock().unwrap();
                match paired {
                    None => {
                        // Only "/start CODE" with the code Sway is showing pairs a chat.
                        if text == format!("/start {code}") {
                            *chat.lock().unwrap() = Some(from_chat);
                            let _ = app.emit("telegram-paired", from_chat);
                            let _ = api(&token, "sendMessage", &[("chat_id", from_chat.to_string()), ("text", "Connected to Sway. Send me a task, or /status, /stop, /queue <task>.".into())]);
                        }
                    }
                    Some(id) if id == from_chat => {
                        let lower = text.to_lowercase();
                        let cmd = if lower == "/stop" {
                            serde_json::json!({ "type": "stop", "via": "telegram" })
                        } else if lower == "/status" || lower == "/start" {
                            serde_json::json!({ "type": "status", "via": "telegram" })
                        } else if let Some(t) = text.strip_prefix("/queue ") {
                            serde_json::json!({ "type": "queue", "text": t, "via": "telegram" })
                        } else if !text.is_empty() && !text.starts_with('/') {
                            serde_json::json!({ "type": "prompt", "text": text, "via": "telegram" })
                        } else {
                            continue;
                        };
                        let _ = app.emit("remote-command", cmd);
                    }
                    _ => {} // other chats are ignored
                }
            }
        }
    });
    Ok(name)
}

#[cfg(test)]
mod tests {
    #[test]
    fn curl_config_escapes() {
        let c = super::curl_config("https://x/y", &[("text", "say \"hi\"\nnow".into())]);
        assert_eq!(c, "url = \"https://x/y\"\ndata-urlencode = \"text=say \\\"hi\\\"\\nnow\"\n");
    }

    #[test]
    fn token_shape() {
        assert!(super::valid_token("123456789:AAH4kxQ2-abcdefghijklmnopqrstuv"));
        assert!(!super::valid_token("hello"));
        assert!(!super::valid_token("123:short"));
        assert!(!super::valid_token("12a:AAH4kxQ2abcdefghijklmnopqrstuv"));
    }
}
