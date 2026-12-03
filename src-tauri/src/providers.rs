//! "Connect providers": API keys in pi's auth.json and discovery of local model servers.
//!
//! auth.json (in the current mode's agent folder) maps provider ids to credentials:
//!   { "anthropic": { "type": "api_key", "key": "sk-ant-..." }, "openai-codex": { "type": "oauth", ... } }
//! Keys are written here but never sent back to the UI: status only says which providers are set up.

use std::fs;
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::path::PathBuf;
use std::time::Duration;

use serde::Serialize;
use serde_json::{json, Map, Value};

use crate::platform;

fn auth_path() -> PathBuf {
    platform::pi_agent_dir().join("auth.json")
}

pub(crate) fn read_auth() -> Map<String, Value> {
    fs::read_to_string(auth_path())
        .ok()
        .and_then(|t| serde_json::from_str::<Value>(&t).ok())
        .and_then(|v| v.as_object().cloned())
        .unwrap_or_default()
}

pub(crate) fn write_auth(map: &Map<String, Value>) -> Result<(), String> {
    let p = auth_path();
    if let Some(dir) = p.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let tmp = p.with_extension("json.tmp");
    let text = serde_json::to_string_pretty(&Value::Object(map.clone())).map_err(|e| e.to_string())?;
    fs::write(&tmp, text).map_err(|e| e.to_string())?;
    fs::rename(&tmp, &p).map_err(|e| e.to_string())
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthEntry {
    pub provider: String,
    /// "api_key", "oauth", ...
    pub kind: String,
    /// Last 4 characters of a literal API key, for recognition ("…a1b2"); empty otherwise.
    pub hint: String,
}

/// Which providers have credentials (never the secrets themselves).
pub fn status() -> Vec<AuthEntry> {
    read_auth()
        .into_iter()
        .map(|(provider, v)| {
            let kind = v.get("type").and_then(Value::as_str).unwrap_or("unknown").to_string();
            let key = v.get("key").and_then(Value::as_str).unwrap_or("");
            let hint = if kind == "api_key" && key.len() > 8 && !key.starts_with('!') && !key.starts_with('$') {
                format!("…{}", &key[key.len() - 4..])
            } else {
                String::new()
            };
            AuthEntry { provider, kind, hint }
        })
        .collect()
}

pub(crate) fn valid_provider(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_' || b == b'.')
}

/// Stores an API key for a provider (replacing any API key; an OAuth sign-in is replaced too).
pub fn set_key(provider: &str, key: &str) -> Result<(), String> {
    let provider = provider.trim();
    let key = key.trim();
    if !valid_provider(provider) {
        return Err("Invalid provider id".into());
    }
    if key.is_empty() {
        return Err("Paste an API key first".into());
    }
    if key.chars().any(char::is_whitespace) {
        return Err("That key contains spaces or line breaks. Copy it again.".into());
    }
    let mut map = read_auth();
    map.insert(provider.to_string(), json!({ "type": "api_key", "key": key }));
    write_auth(&map)
}

pub fn remove(provider: &str) -> Result<(), String> {
    let mut map = read_auth();
    if map.remove(provider.trim()).is_some() {
        write_auth(&map)?;
    }
    Ok(())
}

// ---------------------------------------------------------------------------------- local servers

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalServer {
    pub id: String,
    pub name: String,
    pub base_url: String,
    pub running: bool,
    pub models: Vec<String>,
}

/// (provider id, display name, port, OpenAI-compatible base path)
const LOCAL: &[(&str, &str, u16, &str)] = &[
    ("ollama", "Ollama", 11434, "/v1"),
    ("lmstudio", "LM Studio", 1234, "/v1"),
    ("llamacpp", "llama.cpp server", 8080, "/v1"),
    ("vllm", "vLLM", 8000, "/v1"),
    ("jan", "Jan", 1337, "/v1"),
];

/// Minimal HTTP/1.0 GET to localhost (no TLS, no dependencies). Returns the body.
fn http_get_local(port: u16, path: &str) -> Option<String> {
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    let mut s = TcpStream::connect_timeout(&addr, Duration::from_millis(350)).ok()?;
    s.set_read_timeout(Some(Duration::from_millis(1500))).ok()?;
    s.set_write_timeout(Some(Duration::from_millis(500))).ok()?;
    write!(s, "GET {path} HTTP/1.0\r\nHost: localhost:{port}\r\nAccept: application/json\r\nConnection: close\r\n\r\n").ok()?;
    let mut buf = Vec::new();
    let _ = s.take(4 * 1024 * 1024).read_to_end(&mut buf);
    let text = String::from_utf8_lossy(&buf).into_owned();
    let (head, body) = text.split_once("\r\n\r\n")?;
    let ok = head.lines().next().map(|l| l.contains(" 200")).unwrap_or(false);
    ok.then(|| body.to_string())
}

/// Minimal HTTP/1.0 POST of JSON to localhost. Returns (status ok, body).
fn http_post_local(port: u16, path: &str, body: &str, timeout: Duration) -> Result<(bool, String), String> {
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    let mut s = TcpStream::connect_timeout(&addr, Duration::from_millis(800)).map_err(|_| "Ollama isn't running".to_string())?;
    s.set_read_timeout(Some(timeout)).map_err(|e| e.to_string())?;
    s.set_write_timeout(Some(Duration::from_secs(5))).map_err(|e| e.to_string())?;
    write!(
        s,
        "POST {path} HTTP/1.0\r\nHost: localhost:{port}\r\nContent-Type: application/json\r\nAccept: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    )
    .map_err(|e| e.to_string())?;
    let mut buf = Vec::new();
    s.take(8 * 1024 * 1024).read_to_end(&mut buf).map_err(|e| format!("No answer from the local model ({e})"))?;
    let text = String::from_utf8_lossy(&buf).into_owned();
    let (head, body) = text.split_once("\r\n\r\n").ok_or("Bad answer from Ollama")?;
    let ok = head.lines().next().map(|l| l.contains(" 200")).unwrap_or(false);
    Ok((ok, body.to_string()))
}

/// Strips a reasoning block (<think>…</think>) some local models put before the answer.
fn strip_think(text: &str) -> String {
    let mut t = text.to_string();
    while let (Some(a), Some(b)) = (t.find("<think>"), t.find("</think>")) {
        if b < a {
            break;
        }
        t.replace_range(a..b + "</think>".len(), "");
    }
    t.trim().to_string()
}

/// One short, JSON-only chat with a local Ollama model: the "brain" that routes work to the other
/// models. It gets a small prompt of its own (never pi's full agent context), so it stays fast.
pub fn brain_chat(port: u16, model: &str, system: &str, user: &str, max_tokens: u32, json_mode: bool) -> Result<String, String> {
    let make = |think: bool| {
        let mut v = serde_json::json!({
            "model": model,
            "stream": false,
            "format": "json",
            "keep_alive": "30m",
            "messages": [{ "role": "system", "content": system }, { "role": "user", "content": user }],
            "options": { "temperature": 0.1, "num_predict": max_tokens.clamp(32, 4096), "num_ctx": 8192 },
        });
        if !think {
            v["think"] = Value::Bool(false);
        }
        if !json_mode {
            if let Some(o) = v.as_object_mut() {
                o.remove("format");
            }
            v["options"]["temperature"] = serde_json::json!(0.6);
        }
        v.to_string()
    };
    let timeout = Duration::from_secs(60);
    let (mut ok, mut body) = http_post_local(port, "/api/chat", &make(false), timeout)?;
    // Models without a thinking switch reject "think": ask again without it.
    if !ok && body.to_lowercase().contains("think") {
        (ok, body) = http_post_local(port, "/api/chat", &make(true), timeout)?;
    }
    let v: Value = serde_json::from_str(&body).map_err(|_| "Bad answer from the local model".to_string())?;
    if !ok {
        return Err(v.get("error").and_then(Value::as_str).unwrap_or("The local model failed").to_string());
    }
    let content = v.pointer("/message/content").and_then(Value::as_str).unwrap_or("");
    Ok(strip_think(content))
}

/// Gives the local model a bigger context window (and Ollama a lighter memory cache) without a new
/// download: re-creates sway-local from the same model. Runs hidden.
pub fn local_tune(model: &str, ctx: u32) -> Result<(), String> {
    let ctx = ctx.clamp(4096, 131072);
    if !valid_model_tag(model) {
        return Err("Invalid model name".into());
    }
    let script = format!(
        r#"$ErrorActionPreference = 'Stop'
[Environment]::SetEnvironmentVariable('OLLAMA_FLASH_ATTENTION', '1', 'User')
[Environment]::SetEnvironmentVariable('OLLAMA_KV_CACHE_TYPE', 'q8_0', 'User')
$o = (Get-Command ollama -ErrorAction SilentlyContinue).Source
if (-not $o) {{ $o = "$env:LOCALAPPDATA\Programs\Ollama\ollama.exe" }}
if (-not (Test-Path $o)) {{ throw 'Ollama is not installed' }}
$mf = Join-Path $env:TEMP 'sway-local.Modelfile'
Set-Content -Path $mf -Value "FROM {model}`nPARAMETER num_ctx {ctx}" -Encoding ascii
# ollama prints progress on stderr, which PowerShell 5.1 would treat as an error under 'Stop'.
$ErrorActionPreference = 'Continue'
$out = & $o create sway-local -f $mf 2>&1
if ($LASTEXITCODE -ne 0) {{ throw ("ollama create failed: " + ($out | Select-Object -Last 1)) }}
exit 0
"#
    );
    crate::plugins::run_powershell(&script)
}

fn model_ids(body: &str) -> Vec<String> {
    let v: Value = match serde_json::from_str(body) {
        Ok(v) => v,
        Err(_) => return Vec::new(),
    };
    // OpenAI style { data: [{ id }] }, Ollama native { models: [{ name }] }.
    let list = v.get("data").or_else(|| v.get("models")).and_then(Value::as_array);
    let mut ids: Vec<String> = list
        .map(|a| {
            a.iter()
                .filter_map(|m| m.get("id").or_else(|| m.get("name")).and_then(Value::as_str).map(str::to_owned))
                .collect()
        })
        .unwrap_or_default();
    ids.sort();
    ids.dedup();
    ids
}

/// Checks the usual local model servers on this machine.
pub fn probe_local() -> Vec<LocalServer> {
    let handles: Vec<_> = LOCAL
        .iter()
        .map(|&(id, name, port, base)| {
            std::thread::spawn(move || {
                let body = http_get_local(port, &format!("{base}/models"))
                    .or_else(|| if id == "ollama" { http_get_local(port, "/api/tags") } else { None });
                LocalServer {
                    id: id.into(),
                    name: name.into(),
                    base_url: format!("http://localhost:{port}{base}"),
                    running: body.is_some(),
                    models: body.as_deref().map(model_ids).unwrap_or_default(),
                }
            })
        })
        .collect();
    handles.into_iter().filter_map(|h| h.join().ok()).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_model_lists() {
        assert_eq!(model_ids(r#"{"object":"list","data":[{"id":"qwen2.5-coder:7b"},{"id":"llama3.1"}]}"#), vec!["llama3.1", "qwen2.5-coder:7b"]);
        assert_eq!(model_ids(r#"{"models":[{"name":"gemma3:4b"}]}"#), vec!["gemma3:4b"]);
        assert!(model_ids("not json").is_empty());
    }

    #[test]
    fn provider_ids() {
        assert!(valid_provider("openai-codex"));
        assert!(valid_provider("vercel-ai-gateway"));
        assert!(!valid_provider("../x"));
        assert!(!valid_provider(""));
    }
}

// ---------------------------------------------------------------------------------- gateways

/// Calls a gateway's OpenAI-style `GET /models` with the key (sent in an environment variable,
/// never on the command line) through Windows PowerShell, which honours the system proxy.
fn fetch_models(base_url: &str, key: &str) -> Result<Value, String> {
    let url = format!("{}/models?limit=1000", base_url.trim_end_matches('/'));
    let script = "$ProgressPreference='SilentlyContinue'; [Console]::OutputEncoding=[Text.Encoding]::UTF8; \
        [Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12; \
        $h=@{}; if ($env:SWAY_KEY) { $h['Authorization']='Bearer '+$env:SWAY_KEY }; \
        try { (Invoke-WebRequest -UseBasicParsing -Uri $env:SWAY_URL -Headers $h -TimeoutSec 30).Content } \
        catch { $r=$_.Exception.Response; if ($r) { [Console]::Error.WriteLine('HTTP '+[int]$r.StatusCode) } else { [Console]::Error.WriteLine($_.Exception.Message) }; exit 1 }";
    let mut cmd = std::process::Command::new("powershell.exe");
    cmd.args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script]).env("SWAY_URL", &url).env("SWAY_KEY", key);
    platform::hide_console(&mut cmd);
    let out = cmd.output().map_err(|e| e.to_string())?;
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
        return Err(match err.as_str() {
            e if e.contains("401") || e.contains("403") => "The key was rejected. Check it and try again.".into(),
            "" => "Couldn't reach the provider".into(),
            e => format!("Couldn't load models: {e}"),
        });
    }
    serde_json::from_slice::<Value>(&out.stdout).map_err(|_| "The provider sent an unexpected model list".to_string())
}

/// Turns one entry of an OpenAI/OpenRouter-style model list into a pi model definition.
fn to_pi_model(m: &Value) -> Option<Value> {
    let id = m.get("id").and_then(Value::as_str)?.trim();
    if id.is_empty() {
        return None;
    }
    let num = |v: Option<&Value>| v.and_then(|x| x.as_f64().or_else(|| x.as_str().and_then(|s| s.parse().ok())));
    let ctx = num(m.get("context_length"))
        .or_else(|| num(m.get("context_window")))
        .or_else(|| num(m.get("contextWindow")))
        .or_else(|| num(m.pointer("/top_provider/context_length")))
        .unwrap_or(131072.0);
    let max_out = num(m.get("max_output_tokens"))
        .or_else(|| num(m.get("max_tokens")))
        .or_else(|| num(m.pointer("/top_provider/max_completion_tokens")))
        .unwrap_or((ctx / 4.0).min(32768.0));
    let text = m.to_string().to_lowercase();
    let vision = text.contains("\"image\"") || text.contains("vision");
    let reasoning = m.get("reasoning").and_then(Value::as_bool).unwrap_or(false)
        || m.get("supported_parameters").and_then(Value::as_array).map_or(false, |a| a.iter().any(|p| p.as_str() == Some("reasoning")));
    // Prices: per-token strings (OpenRouter style) -> per million.
    let per_m = |k: &str| num(m.pointer(&format!("/pricing/{k}"))).map(|p| if p < 0.01 { p * 1e6 } else { p });
    let mut model = json!({
        "id": id,
        "name": m.get("name").and_then(Value::as_str).unwrap_or(id),
        "contextWindow": ctx as u64,
        "maxTokens": max_out as u64,
        "input": if vision { json!(["text", "image"]) } else { json!(["text"]) },
        "reasoning": reasoning,
    });
    if let (Some(i), Some(o)) = (per_m("prompt").or_else(|| per_m("input")), per_m("completion").or_else(|| per_m("output"))) {
        model["cost"] = json!({ "input": i, "output": o, "cacheRead": 0, "cacheWrite": 0 });
    }
    Some(model)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GatewayResult {
    pub models: usize,
}

/// Connects an OpenAI-compatible gateway (MagmaRouter, Outrun, ...): loads its live model list with
/// the key, registers the provider with every model in pi's models.json, and saves the key as an
/// account (so several keys can be rotated on limits).
pub fn gateway_connect(id: &str, name: &str, base_url: &str, key: &str) -> Result<GatewayResult, String> {
    let key = key.trim();
    if !valid_provider(id) {
        return Err("Invalid provider id".into());
    }
    if key.is_empty() || key.chars().any(char::is_whitespace) {
        return Err("Paste the API key (no spaces)".into());
    }
    if !base_url.starts_with("https://") {
        return Err("The address must start with https://".into());
    }
    let list = fetch_models(base_url, key)?;
    let raw = list.get("data").or_else(|| list.get("models")).and_then(Value::as_array).cloned().or_else(|| list.as_array().cloned()).unwrap_or_default();
    let mut models: Vec<Value> = raw.iter().filter_map(to_pi_model).collect();
    models.sort_by(|a, b| a["id"].as_str().cmp(&b["id"].as_str()));
    models.dedup_by(|a, b| a["id"] == b["id"]);
    if models.is_empty() {
        return Err("The provider returned no models for this key".into());
    }
    let n = models.len();
    crate::models_cfg::set_provider(id, json!({ "name": name, "baseUrl": base_url.trim_end_matches('/'), "api": "openai-completions", "models": models }))?;
    // Saved as the active key; earlier keys stay as other accounts.
    let mut auth = read_auth();
    let had = auth.contains_key(id);
    if had {
        let _ = crate::accounts::capture(id);
    }
    auth.insert(id.to_string(), json!({ "type": "api_key", "key": key }));
    write_auth(&auth)?;
    if had {
        let _ = crate::accounts::begin_add(id).and_then(|_| crate::accounts::end_add(id));
    }
    Ok(GatewayResult { models: n })
}

/// Reloads a connected gateway's model list with its current key.
pub fn gateway_refresh(id: &str, name: &str, base_url: &str) -> Result<GatewayResult, String> {
    let key = read_auth().get(id).and_then(|c| c.get("key")).and_then(Value::as_str).map(str::to_owned).ok_or("Add a key first")?;
    let list = fetch_models(base_url, &key)?;
    let raw = list.get("data").or_else(|| list.get("models")).and_then(Value::as_array).cloned().unwrap_or_default();
    let models: Vec<Value> = raw.iter().filter_map(to_pi_model).collect();
    if models.is_empty() {
        return Err("The provider returned no models".into());
    }
    let n = models.len();
    crate::models_cfg::set_provider(id, json!({ "name": name, "baseUrl": base_url.trim_end_matches('/'), "api": "openai-completions", "models": models }))?;
    Ok(GatewayResult { models: n })
}

#[cfg(test)]
mod gateway_tests {
    use super::*;

    #[test]
    fn maps_openrouter_style_models() {
        let m = json!({ "id": "glm-5.3-xploded", "name": "GLM 5.3 Xploded", "context_length": 202752,
            "pricing": { "prompt": "0.0000006", "completion": "0.0000022" }, "supported_parameters": ["tools", "reasoning"] });
        let p = to_pi_model(&m).unwrap();
        assert_eq!(p["contextWindow"], 202752);
        assert_eq!(p["reasoning"], true);
        assert!((p["cost"]["input"].as_f64().unwrap() - 0.6).abs() < 1e-9);
        let bare = to_pi_model(&json!({ "id": "x" })).unwrap();
        assert_eq!(bare["contextWindow"], 131072);
    }
}

// ---------------------------------------------------------------------------------- local fallback

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Hardware {
    pub gpu: String,
    /// Dedicated video memory in GB (0 when unknown or integrated only).
    pub vram_gb: f64,
    pub ram_gb: f64,
    pub ollama: bool,
}

/// GPU, video memory and RAM, to pick the local model that runs best on this PC.
pub fn hardware() -> Hardware {
    let mut hw = Hardware::default();
    // NVIDIA: exact numbers from nvidia-smi.
    let mut cmd = std::process::Command::new("nvidia-smi");
    cmd.args(["--query-gpu=name,memory.total", "--format=csv,noheader,nounits"]);
    platform::hide_console(&mut cmd);
    if let Ok(out) = cmd.output() {
        if out.status.success() {
            for line in String::from_utf8_lossy(&out.stdout).lines() {
                let mut parts = line.split(',').map(str::trim);
                let name = parts.next().unwrap_or("").to_string();
                let mb: f64 = parts.next().and_then(|v| v.parse().ok()).unwrap_or(0.0);
                if mb / 1024.0 > hw.vram_gb {
                    hw.vram_gb = mb / 1024.0;
                    hw.gpu = name;
                }
            }
        }
    }
    // Any vendor (AMD, Intel Arc) and RAM, from Windows. The registry has the true 64-bit VRAM size.
    let script = "$ErrorActionPreference='SilentlyContinue'; \
        $g = Get-ItemProperty 'HKLM:\\SYSTEM\\ControlSet001\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}\\0*' | Where-Object { $_.'HardwareInformation.qwMemorySize' } | Sort-Object { [int64]$_.'HardwareInformation.qwMemorySize' } -Descending | Select-Object -First 1; \
        $ram = (Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory; \
        Write-Output ($g.DriverDesc + '|' + [int64]$g.'HardwareInformation.qwMemorySize' + '|' + $ram)";
    let mut ps = std::process::Command::new("powershell.exe");
    ps.args(["-NoProfile", "-NonInteractive", "-Command", script]);
    platform::hide_console(&mut ps);
    if let Ok(out) = ps.output() {
        let text = String::from_utf8_lossy(&out.stdout);
        let mut parts = text.trim().split('|');
        let name = parts.next().unwrap_or("").trim().to_string();
        let vram: f64 = parts.next().and_then(|v| v.trim().parse().ok()).unwrap_or(0.0) / 1073741824.0;
        let ram: f64 = parts.next().and_then(|v| v.trim().parse().ok()).unwrap_or(0.0) / 1073741824.0;
        if vram > hw.vram_gb + 0.5 {
            hw.vram_gb = vram;
            hw.gpu = name;
        } else if hw.gpu.is_empty() {
            hw.gpu = name;
        }
        hw.ram_gb = ram;
    }
    hw.vram_gb = (hw.vram_gb * 10.0).round() / 10.0;
    hw.ram_gb = hw.ram_gb.round();
    hw.ollama = platform::which("ollama", &|_| false).is_some()
        || std::env::var_os("LOCALAPPDATA").map(|l| PathBuf::from(l).join("Programs").join("Ollama").join("ollama.exe").is_file()).unwrap_or(false);
    hw
}

fn valid_model_tag(tag: &str) -> bool {
    !tag.is_empty() && tag.len() <= 120 && tag.chars().all(|c| c.is_ascii_alphanumeric() || "_./:-".contains(c))
}

/// Opens a console that installs Ollama if needed (winget asks you to accept its terms) and
/// downloads the chosen model. Ollama unloads models after a few idle minutes, so the fallback
/// costs nothing while it isn't being used.
pub fn local_setup(model: &str, ctx: u32) -> Result<(), String> {
    let ctx = ctx.clamp(4096, 131072);
    if !valid_model_tag(model) {
        return Err("Invalid model name".into());
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let script = format!(
            r#"$Host.UI.RawUI.WindowTitle = 'Sway - local model'
Write-Host ''
Write-Host '  Setting up your unlimited local model: {model}' -ForegroundColor Cyan
Write-Host ''
$o = (Get-Command ollama -ErrorAction SilentlyContinue).Source
if (-not $o -and (Test-Path "$env:LOCALAPPDATA\Programs\Ollama\ollama.exe")) {{ $o = "$env:LOCALAPPDATA\Programs\Ollama\ollama.exe" }}
if (-not $o) {{
  Write-Host 'Installing Ollama (runs models on your PC)...' -ForegroundColor Yellow
  winget install --id Ollama.Ollama -e
  $o = "$env:LOCALAPPDATA\Programs\Ollama\ollama.exe"
}}
if (-not (Test-Path $o) -and -not (Get-Command ollama -ErrorAction SilentlyContinue)) {{ Write-Host 'Ollama did not install. Get it from https://ollama.com/download and run this again.' -ForegroundColor Red; return }}
try {{ Invoke-WebRequest -UseBasicParsing http://127.0.0.1:11434/api/tags -TimeoutSec 2 | Out-Null }} catch {{ Start-Process $o -ArgumentList 'serve' -WindowStyle Hidden; Start-Sleep 3 }}
Write-Host '> ollama pull {model}' -ForegroundColor DarkGray
& $o pull {model}
if ($LASTEXITCODE -ne 0) {{ Write-Host 'The download failed. Check your connection and run it again.' -ForegroundColor Red; return }}
# A copy with a context window big enough for coding (Ollama's default is too small for pi).
$mf = Join-Path $env:TEMP 'sway-local.Modelfile'
Set-Content -Path $mf -Value "FROM {model}`nPARAMETER num_ctx {ctx}" -Encoding ascii
Write-Host '> ollama create sway-local' -ForegroundColor DarkGray
& $o create sway-local -f $mf
Write-Host ''
Write-Host '  Done. Close this window and press "Check again" in Sway.' -ForegroundColor Green
"#
        );
        std::process::Command::new("powershell.exe")
            .args(["-NoProfile", "-NoExit", "-ExecutionPolicy", "Bypass", "-Command", &script])
            .creation_flags(platform::CREATE_NEW_CONSOLE)
            .spawn()
            .map(|_| ())
            .map_err(|e| format!("Couldn't open a console: {e}"))
    }
    #[cfg(not(windows))]
    {
        Err(format!("Run: ollama pull {model}"))
    }
}

/// Is the Ollama server answering on its default port?
pub fn ollama_running() -> bool {
    use std::net::{SocketAddr, TcpStream};
    let addr: SocketAddr = "127.0.0.1:11434".parse().unwrap();
    TcpStream::connect_timeout(&addr, std::time::Duration::from_millis(400)).is_ok()
}

/// Where Ollama is installed, preferring the Windows tray app (it runs the server and restarts it).
pub fn ollama_paths() -> (Option<std::path::PathBuf>, Option<std::path::PathBuf>) {
    let mut app = None;
    let mut cli = None;
    if cfg!(windows) {
        if let Ok(la) = std::env::var("LOCALAPPDATA") {
            let dir = std::path::PathBuf::from(la).join("Programs").join("Ollama");
            if dir.join("ollama app.exe").is_file() { app = Some(dir.join("ollama app.exe")); }
            if dir.join("ollama.exe").is_file() { cli = Some(dir.join("ollama.exe")); }
        }
    } else if cfg!(target_os = "macos") && std::path::Path::new("/Applications/Ollama.app").exists() {
        app = Some(std::path::PathBuf::from("/Applications/Ollama.app"));
    }
    if cli.is_none() {
        cli = platform::which(if cfg!(windows) { "ollama.exe" } else { "ollama" }, &|_: &std::path::Path| false);
    }
    (app, cli)
}

/// Starts Ollama if it's installed and not running, then waits up to `wait` for it to answer.
/// Returns "running" (already up), "started", "not-installed", or an error.
pub fn ollama_ensure(wait: std::time::Duration) -> Result<&'static str, String> {
    if ollama_running() {
        return Ok("running");
    }
    let (app, cli) = ollama_paths();
    if app.is_none() && cli.is_none() {
        return Ok("not-installed");
    }
    let spawned = if let Some(a) = &app {
        if cfg!(target_os = "macos") {
            std::process::Command::new("open").args(["-g", "-a"]).arg(a).spawn().map(|_| ())
        } else {
            let mut c = std::process::Command::new(a);
            platform::hide_console(&mut c);
            c.spawn().map(|_| ())
        }
    } else {
        let mut c = std::process::Command::new(cli.as_ref().unwrap());
        c.arg("serve").stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null());
        platform::hide_console(&mut c);
        c.spawn().map(|_| ())
    };
    spawned.map_err(|e| format!("Couldn't start Ollama: {e}"))?;
    let until = std::time::Instant::now() + wait;
    while std::time::Instant::now() < until {
        if ollama_running() {
            return Ok("started");
        }
        std::thread::sleep(std::time::Duration::from_millis(400));
    }
    // The tray app sometimes only opens its window; fall back to the server itself.
    if app.is_some() {
        if let Some(c) = &cli {
            let mut cmd = std::process::Command::new(c);
            cmd.arg("serve").stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null());
            platform::hide_console(&mut cmd);
            let _ = cmd.spawn();
            let until = std::time::Instant::now() + std::time::Duration::from_secs(10);
            while std::time::Instant::now() < until {
                if ollama_running() { return Ok("started"); }
                std::thread::sleep(std::time::Duration::from_millis(400));
            }
        }
    }
    Err("Ollama started but isn't answering on port 11434 yet.".into())
}
