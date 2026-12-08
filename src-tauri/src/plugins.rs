//! Plugins & Connections: brings Claude's local ecosystem into pi (and so into Sway).
//!
//! * Skills: Claude Code skills (~/.claude/skills/<name>/SKILL.md) and plugin skills are copied into
//!   pi's skills folder (<agent dir>/skills/<name>), the same Agent Skills format.
//! * Plugins: Claude Code plugins (found under ~/.claude/plugins by their .claude-plugin/plugin.json)
//!   are imported component by component: skills → pi skills, slash commands → pi prompt templates
//!   (<agent dir>/prompts/<name>.md), MCP servers → pi's mcp.json.
//! * Connections: MCP servers in pi's <agent dir>/mcp.json ("mcpServers", the same format as other
//!   clients), importable from Claude Desktop (claude_desktop_config.json) and Claude Code (~/.claude.json).
//!
//! Everything writes to the current mode's agent folder, so private mode keeps its own set.

use std::fs;
use std::path::{Path, PathBuf};

use serde::Serialize;
use serde_json::{Map, Value};

use crate::platform;

fn agent() -> PathBuf {
    platform::pi_agent_dir()
}
fn claude_dir() -> PathBuf {
    platform::home_dir().join(".claude")
}

fn read_json(p: &Path) -> Option<Value> {
    let text = fs::read_to_string(p).ok()?;
    serde_json::from_str(&strip_jsonc(&text)).ok()
}

/// Removes // and /* */ comments outside strings (pi's mcp.json may be JSONC).
fn strip_jsonc(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let b: Vec<char> = s.chars().collect();
    let (mut i, mut in_str, mut esc) = (0, false, false);
    while i < b.len() {
        let c = b[i];
        if in_str {
            out.push(c);
            if esc {
                esc = false;
            } else if c == '\\' {
                esc = true;
            } else if c == '"' {
                in_str = false;
            }
            i += 1;
        } else if c == '"' {
            in_str = true;
            out.push(c);
            i += 1;
        } else if c == '/' && b.get(i + 1) == Some(&'/') {
            while i < b.len() && b[i] != '\n' {
                i += 1;
            }
        } else if c == '/' && b.get(i + 1) == Some(&'*') {
            i += 2;
            while i + 1 < b.len() && !(b[i] == '*' && b[i + 1] == '/') {
                i += 1;
            }
            i += 2;
        } else {
            out.push(c);
            i += 1;
        }
    }
    out
}

fn write_json_atomic(p: &Path, v: &Value) -> Result<(), String> {
    if let Some(dir) = p.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    if p.exists() {
        let _ = fs::copy(p, p.with_extension("json.bak"));
    }
    let tmp = p.with_extension("json.tmp");
    fs::write(&tmp, serde_json::to_string_pretty(v).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    fs::rename(&tmp, p).map_err(|e| e.to_string())
}

fn clean(p: &Path) -> String {
    let s = p.to_string_lossy().into_owned();
    s.strip_prefix(r"\\?\").map(str::to_owned).unwrap_or(s)
}

/// name/description from a markdown file's YAML front matter (simple `key: value` lines).
fn front_matter(text: &str) -> (Option<String>, Option<String>) {
    let mut name = None;
    let mut desc = None;
    let mut lines = text.lines();
    if lines.next().map(str::trim) != Some("---") {
        return (None, None);
    }
    for l in lines {
        if l.trim() == "---" {
            break;
        }
        if let Some((k, v)) = l.split_once(':') {
            let v = v.trim().trim_matches(|c| c == '"' || c == '\'').to_string();
            match k.trim() {
                "name" if !v.is_empty() => name = Some(v),
                "description" if !v.is_empty() => desc = Some(v),
                _ => {}
            }
        }
    }
    (name, desc)
}

fn safe_name(s: &str) -> String {
    let n: String = s
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.' { c } else { '-' })
        .collect();
    n.trim_matches(|c| c == '-' || c == '.').chars().take(80).collect()
}

fn copy_dir(src: &Path, dst: &Path, depth: u32) -> Result<(), String> {
    if depth > 10 {
        return Ok(());
    }
    fs::create_dir_all(dst).map_err(|e| e.to_string())?;
    for e in fs::read_dir(src).map_err(|e| e.to_string())?.flatten() {
        let Ok(ft) = e.file_type() else { continue };
        if ft.is_symlink() {
            continue;
        }
        let to = dst.join(e.file_name());
        if ft.is_dir() {
            if e.file_name() == ".git" || e.file_name() == "node_modules" {
                continue;
            }
            copy_dir(&e.path(), &to, depth + 1)?;
        } else if ft.is_file() {
            fs::copy(e.path(), &to).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

// ---------------------------------------------------------------------------------- inventory

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Skill {
    pub name: String,
    pub description: String,
    pub path: String,
    /// Already present in pi's skills folder.
    pub installed: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Plugin {
    pub name: String,
    pub description: String,
    pub marketplace: String,
    pub path: String,
    pub skills: Vec<String>,
    pub commands: Vec<String>,
    pub agents: usize,
    pub mcp_servers: Vec<String>,
    /// Listed in Claude Code's installed_plugins.json.
    pub enabled_in_claude: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpServer {
    pub name: String,
    pub source: String,
    pub config: Value,
    /// "stdio" (command) or "http" (url)
    pub kind: String,
    pub summary: String,
    pub installed: bool,
}

fn skills_in(dir: &Path) -> Vec<(String, String, PathBuf)> {
    let mut out = Vec::new();
    let Ok(rd) = fs::read_dir(dir) else { return out };
    for e in rd.flatten() {
        let p = e.path();
        let md = p.join("SKILL.md");
        if p.is_dir() && md.is_file() {
            let text = fs::read_to_string(&md).unwrap_or_default();
            let (name, desc) = front_matter(&text);
            let folder = e.file_name().to_string_lossy().into_owned();
            out.push((name.unwrap_or(folder), desc.unwrap_or_default(), p));
        }
    }
    out.sort_by(|a, b| a.0.to_lowercase().cmp(&b.0.to_lowercase()));
    out
}

fn pi_skill_names() -> Vec<String> {
    skills_in(&agent().join("skills")).into_iter().map(|(n, ..)| n.to_lowercase()).collect()
}

/// Every plugin folder under ~/.claude/plugins (marketplaces and the install cache).
fn find_plugins(dir: &Path, depth: u32, out: &mut Vec<PathBuf>) {
    if depth > 6 {
        return;
    }
    if dir.join(".claude-plugin").join("plugin.json").is_file() {
        out.push(dir.to_path_buf());
        return;
    }
    let Ok(rd) = fs::read_dir(dir) else { return };
    for e in rd.flatten() {
        if e.file_type().map(|t| t.is_dir()).unwrap_or(false) {
            let n = e.file_name();
            if n == ".git" || n == "node_modules" {
                continue;
            }
            find_plugins(&e.path(), depth + 1, out);
        }
    }
}

fn md_names(dir: &Path) -> Vec<String> {
    let mut v: Vec<String> = fs::read_dir(dir)
        .map(|rd| {
            rd.flatten()
                .filter_map(|e| {
                    let p = e.path();
                    (p.extension().and_then(|x| x.to_str()) == Some("md"))
                        .then(|| p.file_stem().map(|s| s.to_string_lossy().into_owned()))
                        .flatten()
                })
                .collect()
        })
        .unwrap_or_default();
    v.sort();
    v
}

fn plugin_mcp(dir: &Path) -> Map<String, Value> {
    let v = read_json(&dir.join(".mcp.json")).unwrap_or(Value::Null);
    let servers = v.get("mcpServers").cloned().unwrap_or(v);
    servers.as_object().cloned().unwrap_or_default()
}

fn installed_plugin_names() -> Vec<String> {
    let v = read_json(&claude_dir().join("plugins").join("installed_plugins.json")).unwrap_or(Value::Null);
    let map = v.get("plugins").cloned().unwrap_or(v);
    map.as_object()
        .map(|m| m.keys().map(|k| k.split('@').next().unwrap_or(k).to_lowercase()).collect())
        .unwrap_or_default()
}

pub fn claude_plugins() -> Vec<Plugin> {
    let mut dirs = Vec::new();
    find_plugins(&claude_dir().join("plugins"), 0, &mut dirs);
    let installed = installed_plugin_names();
    let mut out: Vec<Plugin> = Vec::new();
    for d in dirs {
        let meta = read_json(&d.join(".claude-plugin").join("plugin.json")).unwrap_or(Value::Null);
        let name = meta
            .get("name")
            .and_then(Value::as_str)
            .map(str::to_owned)
            .unwrap_or_else(|| d.file_name().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default());
        // The same plugin can sit in a marketplace checkout and in the cache: keep one, preferring the cache.
        let in_cache = d.components().any(|c| c.as_os_str() == "cache");
        if let Some(i) = out.iter().position(|p| p.name.eq_ignore_ascii_case(&name)) {
            if !in_cache {
                continue;
            }
            out.remove(i);
        }
        let marketplace = d
            .ancestors()
            .find_map(|a| {
                let parent = a.parent()?;
                matches!(parent.file_name()?.to_str()?, "marketplaces" | "cache")
                    .then(|| a.file_name().map(|s| s.to_string_lossy().into_owned()))
                    .flatten()
            })
            .unwrap_or_default();
        out.push(Plugin {
            enabled_in_claude: installed.contains(&name.to_lowercase()),
            description: meta.get("description").and_then(Value::as_str).unwrap_or("").to_string(),
            skills: skills_in(&d.join("skills")).into_iter().map(|(n, ..)| n).collect(),
            commands: md_names(&d.join("commands")),
            agents: md_names(&d.join("agents")).len(),
            mcp_servers: plugin_mcp(&d).keys().cloned().collect(),
            marketplace,
            path: clean(&d),
            name,
        });
    }
    out.sort_by(|a, b| b.enabled_in_claude.cmp(&a.enabled_in_claude).then(a.name.to_lowercase().cmp(&b.name.to_lowercase())));
    out
}

pub fn claude_skills() -> Vec<Skill> {
    let have = pi_skill_names();
    skills_in(&claude_dir().join("skills"))
        .into_iter()
        .map(|(name, description, p)| Skill { installed: have.contains(&name.to_lowercase()), name, description, path: clean(&p) })
        .collect()
}

pub fn pi_skills() -> Vec<Skill> {
    skills_in(&agent().join("skills"))
        .into_iter()
        .map(|(name, description, p)| Skill { name, description, path: clean(&p), installed: true })
        .collect()
}

pub fn pi_prompts() -> Vec<String> {
    md_names(&agent().join("prompts"))
}

// ---------------------------------------------------------------------------------- imports

/// Only Claude's own folders and Sway's GitHub download cache can be imported (no arbitrary paths).
fn under_claude(p: &Path) -> Result<PathBuf, String> {
    let canon = p.canonicalize().map_err(|e| e.to_string())?;
    for root in [claude_dir(), cache_dir()] {
        if let Ok(r) = root.canonicalize() {
            if canon.starts_with(&r) {
                return Ok(canon);
            }
        }
    }
    Err("Only Claude's own folders can be imported".into())
}

/// Where downloaded catalogs and GitHub plugins are kept.
pub fn cache_dir() -> PathBuf {
    platform::app_config_dir().join("cache")
}

fn install_skill_dir(src: &Path) -> Result<String, String> {
    let text = fs::read_to_string(src.join("SKILL.md")).map_err(|_| "That folder has no SKILL.md")?;
    let folder = src.file_name().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
    let name = safe_name(&front_matter(&text).0.unwrap_or(folder));
    if name.is_empty() {
        return Err("Skill has no usable name".into());
    }
    let dst = agent().join("skills").join(&name);
    if dst.exists() {
        let _ = fs::remove_dir_all(&dst);
    }
    copy_dir(src, &dst, 0)?;
    Ok(name)
}

pub fn import_skill(path: &str) -> Result<String, String> {
    install_skill_dir(&under_claude(Path::new(path))?)
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportResult {
    pub skills: Vec<String>,
    pub prompts: Vec<String>,
    pub mcp_servers: Vec<String>,
}

pub fn import_plugin(path: &str) -> Result<ImportResult, String> {
    import_plugin_dir(&under_claude(Path::new(path))?)
}

fn import_plugin_dir(dir: &Path) -> Result<ImportResult, String> {
    let dir = dir.to_path_buf();
    let plugin = dir.file_name().map(|s| safe_name(&s.to_string_lossy())).unwrap_or_default();
    let mut res = ImportResult::default();
    for (_, _, p) in skills_in(&dir.join("skills")) {
        if let Ok(n) = install_skill_dir(&p) {
            res.skills.push(n);
        }
    }
    let prompts = agent().join("prompts");
    if let Ok(rd) = fs::read_dir(dir.join("commands")) {
        let _ = fs::create_dir_all(&prompts);
        for e in rd.flatten() {
            let p = e.path();
            if p.extension().and_then(|x| x.to_str()) != Some("md") {
                continue;
            }
            let stem = safe_name(&p.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default());
            let mut target = prompts.join(format!("{stem}.md"));
            // Don't clobber a prompt from somewhere else: namespace it like Claude does (plugin-command).
            if target.exists() && fs::read(&target).ok() != fs::read(&p).ok() {
                target = prompts.join(format!("{plugin}-{stem}.md"));
            }
            if fs::copy(&p, &target).is_ok() {
                res.prompts.push(target.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default());
            }
        }
    }
    for (name, cfg) in plugin_mcp(&dir) {
        // Plugins refer to their own folder with ${CLAUDE_PLUGIN_ROOT}.
        let text = cfg.to_string().replace("${CLAUDE_PLUGIN_ROOT}", &clean(&dir).replace('\\', "\\\\"));
        let cfg: Value = serde_json::from_str(&text).unwrap_or(cfg);
        if mcp_add(&name, cfg).is_ok() {
            res.mcp_servers.push(name);
        }
    }
    Ok(res)
}

/// Removes a skill from pi (moved to <agent dir>/skills-trash, not deleted).
pub fn remove_skill(name: &str) -> Result<(), String> {
    let n = safe_name(name);
    let src = agent().join("skills").join(&n);
    if !src.is_dir() {
        return Err("No such skill".into());
    }
    let trash = agent().join("skills-trash");
    fs::create_dir_all(&trash).map_err(|e| e.to_string())?;
    let dst = trash.join(format!("{n}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dst);
    fs::rename(&src, &dst).map_err(|e| e.to_string())
}

// ---------------------------------------------------------------------------------- MCP

fn mcp_path() -> PathBuf {
    agent().join("mcp.json")
}

fn describe(cfg: &Value) -> (String, String) {
    if let Some(url) = cfg.get("url").and_then(Value::as_str) {
        return ("http".into(), url.to_string());
    }
    let cmd = cfg.get("command").and_then(Value::as_str).unwrap_or("");
    let args: Vec<&str> = cfg
        .get("args")
        .and_then(Value::as_array)
        .map(|a| a.iter().filter_map(Value::as_str).collect())
        .unwrap_or_default();
    ("stdio".into(), format!("{cmd} {}", args.join(" ")).trim().to_string())
}

fn pi_servers() -> Map<String, Value> {
    read_json(&mcp_path())
        .and_then(|v| v.get("mcpServers").cloned())
        .and_then(|v| v.as_object().cloned())
        .unwrap_or_default()
}

pub fn mcp_list() -> Vec<McpServer> {
    pi_servers()
        .into_iter()
        .map(|(name, config)| {
            let (kind, summary) = describe(&config);
            McpServer { name, source: "pi".into(), kind, summary, config, installed: true }
        })
        .collect()
}

/// MCP servers configured in Claude Desktop and Claude Code on this PC.
pub fn claude_mcp() -> Vec<McpServer> {
    let have = pi_servers();
    let mut out = Vec::new();
    let mut push = |name: &str, cfg: &Value, source: &str| {
        if out.iter().any(|s: &McpServer| s.name == name) {
            return;
        }
        let (kind, summary) = describe(cfg);
        out.push(McpServer { name: name.into(), source: source.into(), kind, summary, config: cfg.clone(), installed: have.contains_key(name) });
    };
    if let Some(appdata) = std::env::var_os("APPDATA") {
        let p = PathBuf::from(appdata).join("Claude").join("claude_desktop_config.json");
        if let Some(m) = read_json(&p).and_then(|v| v.get("mcpServers").cloned()).and_then(|v| v.as_object().cloned()) {
            for (n, c) in &m {
                push(n, c, "Claude Desktop");
            }
        }
    }
    let home = platform::home_dir();
    if let Some(v) = read_json(&home.join(".claude.json")) {
        if let Some(m) = v.get("mcpServers").and_then(Value::as_object) {
            for (n, c) in m {
                push(n, c, "Claude Code");
            }
        }
        if let Some(projects) = v.get("projects").and_then(Value::as_object) {
            for (proj, pv) in projects {
                if let Some(m) = pv.get("mcpServers").and_then(Value::as_object) {
                    let label = format!("Claude Code · {}", Path::new(proj).file_name().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default());
                    for (n, c) in m {
                        push(n, c, &label);
                    }
                }
            }
        }
    }
    if let Some(m) = read_json(&claude_dir().join("mcp.json")).and_then(|v| v.get("mcpServers").cloned()).and_then(|v| v.as_object().cloned()) {
        for (n, c) in &m {
            push(n, c, "Claude Code");
        }
    }
    out
}

/// Adds or replaces an MCP server in pi's mcp.json (other entries and settings are kept).
pub fn mcp_add(name: &str, mut config: Value) -> Result<(), String> {
    let name = name.trim();
    if name.is_empty() || name.len() > 64 || !name.chars().all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c)) {
        return Err("Use letters, numbers, - or _ for the connection name".into());
    }
    let obj = config.as_object_mut().ok_or("Invalid server config")?;
    let has_cmd = obj.get("command").and_then(Value::as_str).map(|s| !s.trim().is_empty()).unwrap_or(false);
    let has_url = obj.get("url").and_then(Value::as_str).map(|s| !s.trim().is_empty()).unwrap_or(false);
    if !has_cmd && !has_url {
        return Err("A connection needs a command or a URL".into());
    }
    // pi speaks stdio and streamable HTTP; drop client-specific type tags it doesn't need.
    if matches!(obj.get("type").and_then(Value::as_str), Some("stdio") | Some("http") | Some("streamable-http")) {
        obj.remove("type");
    }
    let p = mcp_path();
    let mut root = read_json(&p).filter(Value::is_object).unwrap_or_else(|| Value::Object(Map::new()));
    let r = root.as_object_mut().expect("object");
    if !r.get("mcpServers").map(Value::is_object).unwrap_or(false) {
        r.insert("mcpServers".into(), Value::Object(Map::new()));
    }
    r.get_mut("mcpServers").and_then(Value::as_object_mut).expect("servers").insert(name.to_string(), config);
    write_json_atomic(&p, &root)
}

pub fn mcp_remove(name: &str) -> Result<(), String> {
    let p = mcp_path();
    let Some(mut root) = read_json(&p) else { return Ok(()) };
    let removed = root
        .get_mut("mcpServers")
        .and_then(Value::as_object_mut)
        .map(|m| m.remove(name).is_some())
        .unwrap_or(false);
    if removed {
        write_json_atomic(&p, &root)?;
    }
    Ok(())
}

// ---------------------------------------------------------------------------------- GitHub & catalog

const MARKETPLACE_REPO: &str = "anthropics/claude-plugins-official";
/// Anthropic's plugin marketplaces: the official directory, knowledge-work specialists
/// (sales, legal, finance…) and the Agent Skills behind Claude's documents, PDFs and slides.
const MARKETPLACES: &[(&str, &str)] = &[
    (MARKETPLACE_REPO, "Claude official"),
    ("anthropics/knowledge-work-plugins", "Knowledge work"),
    ("anthropics/skills", "Agent Skills"),
];

fn valid_repo(repo: &str) -> bool {
    let mut parts = repo.split('/');
    let ok = |s: Option<&str>| s.map(|s| !s.is_empty() && s.len() <= 100 && s.chars().all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c)) && s != "." && s != "..").unwrap_or(false);
    ok(parts.next()) && ok(parts.next()) && parts.next().is_none()
}

fn valid_subpath(sub: &str) -> bool {
    sub.is_empty() || sub.split('/').all(|s| !s.is_empty() && s != "." && s != ".." && s.chars().all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c)))
}

/// Downloads a URL to a file with Windows PowerShell (no extra dependencies, honours system proxies).
pub(crate) fn download(url: &str, dest: &Path) -> Result<(), String> {
    if let Some(dir) = dest.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let ps = format!(
        "$ProgressPreference='SilentlyContinue'; [Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12; Invoke-WebRequest -UseBasicParsing -Uri '{}' -OutFile '{}'",
        url.replace('\'', "''"),
        clean(dest).replace('\'', "''")
    );
    run_powershell(&ps).map_err(|e| format!("Download failed ({url}): {e}"))
}

pub(crate) fn run_powershell(script: &str) -> Result<(), String> {
    let mut cmd = std::process::Command::new("powershell.exe");
    cmd.args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script]);
    platform::hide_console(&mut cmd);
    let out = cmd.output().map_err(|e| e.to_string())?;
    if out.status.success() {
        Ok(())
    } else {
        let err = String::from_utf8_lossy(&out.stderr);
        Err(err.lines().find(|l| !l.trim().is_empty()).unwrap_or("PowerShell error").trim().to_string())
    }
}

/// Runs a hidden PowerShell script and returns its standard output (None on failure).
pub(crate) fn run_powershell_capture(script: &str) -> Option<String> {
    let mut cmd = std::process::Command::new("powershell.exe");
    cmd.args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script]);
    platform::hide_console(&mut cmd);
    let out = cmd.output().ok()?;
    out.status.success().then(|| String::from_utf8_lossy(&out.stdout).into_owned())
}

/// Anthropic's official Claude plugin marketplace (cached for 12 hours).
pub fn marketplace(force: bool) -> Result<Value, String> {
    let mut all = Vec::new();
    let mut first_err = None;
    for (repo, label) in MARKETPLACES {
        match marketplace_of(repo, label, force) {
            Ok(Value::Array(list)) => all.extend(list),
            Ok(_) => {}
            Err(e) => {
                first_err.get_or_insert(e);
            }
        }
    }
    if all.is_empty() {
        return Err(first_err.unwrap_or_else(|| "The plugin catalog is empty".into()));
    }
    Ok(Value::Array(all))
}

fn marketplace_of(market: &str, label: &str, force: bool) -> Result<Value, String> {
    let file = cache_dir().join(format!("{}.json", market.replace('/', "__")));
    let fresh = fs::metadata(&file)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.elapsed().ok())
        .map(|age| age.as_secs() < 12 * 3600)
        .unwrap_or(false);
    if force || !fresh {
        let url = format!("https://raw.githubusercontent.com/{market}/HEAD/.claude-plugin/marketplace.json");
        let tmp = file.with_extension("json.download");
        if download(&url, &tmp).is_ok() && read_json(&tmp).is_some() {
            let _ = fs::rename(&tmp, &file);
        } else if !file.exists() {
            return Err("Couldn't load the plugin catalog. Check your internet connection.".into());
        }
    }
    let v = read_json(&file).ok_or("The plugin catalog is damaged")?;
    let list: Vec<Value> = v
        .get("plugins")
        .and_then(Value::as_array)
        .map(|a| {
            a.iter()
                .filter_map(|p| {
                    let name = p.get("name")?.as_str()?.to_string();
                    // source: "./plugins/x" inside the marketplace repo, or { source: "github", repo, path? } / { url }.
                    let (repo, sub) = match p.get("source") {
                        Some(Value::String(s)) => (market.to_string(), s.trim_start_matches("./").trim_start_matches('.').trim_end_matches('/').to_string()),
                        Some(Value::Object(o)) => {
                            let repo = o.get("repo").and_then(Value::as_str).map(str::to_owned).or_else(|| {
                                o.get("url").and_then(Value::as_str).and_then(|u| u.strip_prefix("https://github.com/")).map(|r| r.trim_end_matches(".git").trim_end_matches('/').to_string())
                            })?;
                            (repo, o.get("path").and_then(Value::as_str).unwrap_or("").trim_matches('/').to_string())
                        }
                        _ => return None,
                    };
                    if !valid_repo(&repo) || !valid_subpath(&sub) {
                        return None;
                    }
                    let author = p.get("author").and_then(|a| a.get("name").and_then(Value::as_str).or(a.as_str())).unwrap_or("").to_string();
                    Some(serde_json::json!({
                        "name": name,
                        "description": p.get("description").and_then(Value::as_str).unwrap_or(""),
                        "category": p.get("category").and_then(Value::as_str).unwrap_or(""),
                        "author": author,
                        "homepage": p.get("homepage").and_then(Value::as_str).unwrap_or(""),
                        "repo": repo,
                        "path": sub,
                        "marketplace": label,
                    }))
                })
                .collect()
        })
        .unwrap_or_default();
    Ok(Value::Array(list))
}

/// Downloads a GitHub repo (default branch) and imports a plugin, a skill, or every skill in it.
pub fn install_github(repo: &str, sub: &str) -> Result<ImportResult, String> {
    let repo = repo.trim().trim_start_matches("https://github.com/").trim_end_matches(".git").trim_matches('/').to_string();
    let sub = sub.trim().trim_matches('/').to_string();
    if !valid_repo(&repo) || !valid_subpath(&sub) {
        return Err("Use a GitHub repository like owner/repo".into());
    }
    let key = repo.replace('/', "--");
    let root = cache_dir().join("github").join(&key);
    let zip = cache_dir().join("github").join(format!("{key}.zip"));
    if root.exists() {
        let _ = fs::remove_dir_all(&root);
    }
    download(&format!("https://github.com/{repo}/archive/HEAD.zip"), &zip)?;
    run_powershell(&format!(
        "Expand-Archive -LiteralPath '{}' -DestinationPath '{}' -Force",
        clean(&zip).replace('\'', "''"),
        clean(&root).replace('\'', "''")
    ))
    .map_err(|e| format!("Couldn't unpack {repo}: {e}"))?;
    let _ = fs::remove_file(&zip);
    // The archive holds one top folder (repo-<sha>).
    let top = fs::read_dir(&root)
        .map_err(|e| e.to_string())?
        .flatten()
        .map(|e| e.path())
        .find(|p| p.is_dir())
        .ok_or("The download was empty")?;
    let target = if sub.is_empty() { top.clone() } else { top.join(&sub) };
    if !target.is_dir() {
        return Err(format!("{repo} has no folder {sub}"));
    }
    if target.join(".claude-plugin").join("plugin.json").is_file() || target.join("skills").is_dir() || target.join("commands").is_dir() || target.join(".mcp.json").is_file() {
        let r = import_plugin_dir(&target)?;
        if r.skills.is_empty() && r.prompts.is_empty() && r.mcp_servers.is_empty() {
            return Err("Nothing in that plugin works outside Claude (it only has hooks or agents).".into());
        }
        return Ok(r);
    }
    if target.join("SKILL.md").is_file() {
        return Ok(ImportResult { skills: vec![install_skill_dir(&target)?], ..Default::default() });
    }
    // A collection: every folder with a SKILL.md, two levels deep.
    let mut res = ImportResult::default();
    for (_, _, p) in skills_in(&target) {
        if let Ok(n) = install_skill_dir(&p) {
            res.skills.push(n);
        }
    }
    if res.skills.is_empty() {
        return Err(format!("No skills or plugin found in {repo}{}", if sub.is_empty() { String::new() } else { format!("/{sub}") }));
    }
    Ok(res)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn jsonc_and_front_matter() {
        assert_eq!(strip_jsonc("{\"a\": \"x//y\", // c\n \"b\": 1 /* z */}").replace(char::is_whitespace, ""), "{\"a\":\"x//y\",\"b\":1}");
        let (n, d) = front_matter("---\nname: pdf-tools\ndescription: \"Work with PDFs\"\n---\n# Body");
        assert_eq!(n.as_deref(), Some("pdf-tools"));
        assert_eq!(d.as_deref(), Some("Work with PDFs"));
        assert_eq!(front_matter("# no front matter"), (None, None));
        assert_eq!(safe_name("My Skill!"), "My-Skill");
        assert!(valid_repo("anthropics/claude-plugins-official"));
        assert!(!valid_repo("a/b/c"));
        assert!(!valid_repo("../x"));
        assert!(valid_subpath("plugins/frontend-design"));
        assert!(quickstart_folder("../x").is_err());
        assert!(quickstart_folder("a/b").is_err());
        assert!(quickstart_folder("").is_err());
        assert!(quickstart_folder(".hidden").is_err());
        assert!(!valid_subpath("../etc"));
    }
}

/// A fresh, empty folder for a first project: ~/Projects/<name>, or <name>-2, -3... when that one already has
/// files in it. The name is limited to letters, digits, spaces, dots, dashes and underscores.
pub fn quickstart_folder(name: &str) -> Result<String, String> {
    let name = name.trim();
    if name.is_empty() || name.len() > 60 || name.starts_with('.') || !name.chars().all(|c| c.is_alphanumeric() || " ._-".contains(c)) {
        return Err("Unsupported folder name".into());
    }
    let root = platform::home_dir().join("Projects");
    for n in 1..100 {
        let dest = if n == 1 { root.join(name) } else { root.join(format!("{name}-{n}")) };
        let empty = fs::read_dir(&dest).map(|mut d| d.next().is_none()).unwrap_or(true);
        if !dest.exists() || (dest.is_dir() && empty) {
            fs::create_dir_all(&dest).map_err(|e| format!("Couldn't create {}: {e}", dest.display()))?;
            return Ok(dest.to_string_lossy().into_owned());
        }
    }
    Err("Too many folders with that name in Projects".into())
}

/// Anthropic's starter repos that are a head start rather than a plugin.
const STARTERS: &[&str] = &[
    "anthropics/launch-your-agent",
    "anthropics/claude-code-playground",
    "anthropics/claude-quickstarts",
    "anthropics/prompt-eng-interactive-tutorial",
];

/// Clones a starter repo into ~/Projects/<name> (or reuses it) and returns the folder.
pub fn clone_starter(repo: &str) -> Result<String, String> {
    if !STARTERS.contains(&repo) {
        return Err("Unknown starter".into());
    }
    let name = repo.rsplit('/').next().unwrap_or("starter");
    let root = platform::home_dir().join("Projects");
    let dest = root.join(name);
    if dest.join(".git").is_dir() {
        // Already cloned: bring it up to date, quietly.
        let _ = crate::gitops::git(&["pull", "--ff-only", "-q"], Some(&dest), &[]);
        return Ok(dest.to_string_lossy().into_owned());
    }
    fs::create_dir_all(&root).map_err(|e| e.to_string())?;
    let url = format!("https://github.com/{repo}.git");
    let o = crate::gitops::git(&["clone", "--depth", "1", "-q", &url, &dest.to_string_lossy()], Some(&root), &[])?;
    if !o.ok {
        return Err(format!("Couldn't clone {repo}: {}", o.stderr.lines().last().unwrap_or("git error")));
    }
    Ok(dest.to_string_lossy().into_owned())
}
