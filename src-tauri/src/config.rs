//! App settings and locating the real `pi` executable.

use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::platform;

/// Marker file placed next to our `pi` shims so we never launch ourselves.
pub const SHIM_MARKER: &str = "pi-app-shim.marker";

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    /// Explicit path to pi (pi.cmd / pi.exe / pi). Empty = auto-detect.
    pub pi_path: String,
    /// Extra arguments for every pi process (e.g. `--provider anthropic`).
    pub pi_args: Vec<String>,
    /// "dark" | "light" | "system"
    pub theme: String,
    pub prefer_windows_terminal: bool,
    /// Frames sampled from attached videos (needs ffmpeg on PATH). 0 = attach path only.
    pub video_frames: u32,
    pub show_thinking: bool,
    pub expand_tools: bool,
    pub font_size: u32,
    pub sidebar_open: bool,
    pub default_cwd: String,
    /// "provider/modelId" entries pinned to the top of the model picker.
    pub pinned_models: Vec<String>,
    /// Auto-route definitions (OmniRoute-style combos), owned by the UI.
    pub routes: Vec<serde_json::Value>,
    /// Id of the active route; empty = plain single-model mode.
    pub active_route: String,
    /// Auto-failover settings (triggers, backup chain, switch-back), owned by the UI.
    pub failover: serde_json::Value,
    /// false = list only free models and subscription providers (paid ones behind "Show all").
    pub show_all_models: bool,
    /// Providers you pay a flat subscription for; their models are always listed.
    pub subscription_providers: Vec<String>,
    /// Private mode only: the models offered in pickers ("provider/modelId").
    pub private_models: Vec<String>,
    /// Private mode only: lock the screen after this many idle minutes (0 = never).
    pub auto_lock_minutes: u32,
    /// Extra terminal-mode tools: [{ "name": "...", "command": "..." }].
    pub custom_tools: Vec<serde_json::Value>,
    /// The first-run "Connect providers" screen has been completed or skipped.
    pub setup_done: bool,
    /// Per-model instructions ("provider/modelId" -> text), added to the system prompt for that model.
    pub model_instructions: std::collections::BTreeMap<String, String>,
    /// Plugins installed from the Plugins directory (name -> what was added), for "Installed" badges.
    pub installed_plugins: serde_json::Value,
    /// Per provider: "failover" (switch accounts on limits) or "cycle" (take turns every prompt).
    pub account_rotation: serde_json::Value,
    /// OpenAI-compatible gateways added in Providers ({ id, name, base }).
    pub custom_gateways: Vec<serde_json::Value>,
    /// The unlimited local model used when everything else is out ({ tag, name, ctx }).
    pub local_fallback: serde_json::Value,
    /// Advisor model that reviews at checkpoints ({ model, onDone, onRepeat }).
    pub advisor: serde_json::Value,
    /// Local "brain" that picks a model for each task and checks the work ({ on, model, review, redos }).
    pub local_brain: serde_json::Value,
    /// Ask the user to sign off before a task counts as done (null = on).
    pub signoff: serde_json::Value,
    /// Built-in workflows (Superpowers, CLI-Anything): { auto: bool, superpowers: bool, cliAnything: bool }.
    pub workflows: serde_json::Value,
    /// Desktop notifications: { on, always, kinds: { done, signoff, question, error, queue } }.
    pub notifications: serde_json::Value,
    /// Per-project memory: { on }.
    pub memory: serde_json::Value,
    /// Task queue: { fresh, unattended }.
    pub queue: serde_json::Value,
    /// First-run setup finished.
    pub onboarded: bool,
    /// Started/Finished markers in the chat (null = on).
    pub show_lifecycle: serde_json::Value,
    /// Parallel agents ({ agents, review }).
    pub swarm: serde_json::Value,
    /// Snapshot before every message (rewind). Missing means on.
    pub rewind: serde_json::Value,
    /// Autopilot: { autoPickSec, maxRounds }.
    pub autopilot: serde_json::Value,
    /// Private mode routing: { uncensoredFirst, tiers: { "provider/model": "uncensored" | "normal" } }.
    pub private_routing: serde_json::Value,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            pi_path: String::new(),
            pi_args: Vec::new(),
            theme: "dark".into(),
            prefer_windows_terminal: true,
            video_frames: 6,
            show_thinking: true,
            expand_tools: false,
            font_size: 14,
            sidebar_open: true,
            default_cwd: String::new(),
            pinned_models: Vec::new(),
            routes: Vec::new(),
            active_route: String::new(),
            failover: serde_json::Value::Null,
            show_all_models: false,
            subscription_providers: vec![
                "anthropic".into(),
                "openai".into(),
                "openai-codex".into(),
            ],
            private_models: Vec::new(),
            auto_lock_minutes: 15,
            custom_tools: Vec::new(),
            setup_done: false,
            model_instructions: Default::default(),
            installed_plugins: serde_json::Value::Object(Default::default()),
            account_rotation: serde_json::Value::Object(Default::default()),
            custom_gateways: Vec::new(),
            local_fallback: serde_json::Value::Null,
            advisor: serde_json::Value::Null,
            local_brain: serde_json::Value::Null,
            signoff: serde_json::Value::Null,
            workflows: serde_json::Value::Null,
            notifications: serde_json::Value::Null,
            memory: serde_json::Value::Null,
            queue: serde_json::Value::Null,
            onboarded: false,
            show_lifecycle: serde_json::Value::Null,
            swarm: serde_json::Value::Null,
            rewind: serde_json::Value::Null,
            autopilot: serde_json::Value::Null,
            private_routing: serde_json::Value::Null,
        }
    }
}

/// Normal and private mode keep separate app settings.
fn settings_path() -> PathBuf {
    if crate::private::is_private() {
        crate::private::settings_path()
    } else {
        normal_settings_path()
    }
}

fn normal_settings_path() -> PathBuf {
    platform::app_config_dir().join("settings.json")
}

/// Writes the per-model instructions where Sway's pi extension reads them (the current mode's agent
/// folder), so they apply in the GUI, in Terminal mode and after a failover switch alike.
pub fn write_model_instructions(settings: &Settings) {
    let map: serde_json::Map<String, serde_json::Value> = settings
        .model_instructions
        .iter()
        .filter(|(k, v)| !k.trim().is_empty() && !v.trim().is_empty())
        .map(|(k, v)| (k.clone(), serde_json::Value::from(v.trim())))
        .collect();
    let path = platform::pi_agent_dir().join("sway-model-instructions.json");
    if map.is_empty() {
        let _ = fs::remove_file(&path);
        return;
    }
    if let Ok(text) = serde_json::to_string_pretty(&serde_json::Value::Object(map)) {
        if fs::read_to_string(&path).ok().as_deref() != Some(text.as_str()) {
            if let Some(dir) = path.parent() {
                let _ = fs::create_dir_all(dir);
            }
            let tmp = path.with_extension("json.tmp");
            if fs::write(&tmp, text).is_ok() {
                let _ = fs::rename(&tmp, &path);
            }
        }
    }
}

/// Normal mode's settings as JSON (used to seed private mode's on first setup).
pub fn load_normal_value() -> serde_json::Value {
    fs::read_to_string(normal_settings_path())
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_else(|| serde_json::to_value(Settings::default()).unwrap_or_default())
}

pub fn load() -> Settings {
    fs::read_to_string(settings_path())
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

pub fn save(settings: &Settings) -> Result<(), String> {
    let path = settings_path();
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let json = serde_json::to_string_pretty(settings).map_err(|e| e.to_string())?;
    // write-then-rename so a crash never leaves a half-written file
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, json).map_err(|e| e.to_string())?;
    fs::rename(&tmp, &path).map_err(|e| e.to_string())
}

fn exe_dir() -> Option<PathBuf> {
    std::env::current_exe()
        .ok()?
        .parent()
        .map(Path::to_path_buf)
}

/// Resolution order: settings override → PI_APP_PI_BIN → path recorded by the installer →
/// PATH (skipping our shim folder) → common install locations.
pub fn find_pi(settings: &Settings) -> Option<PathBuf> {
    let explicit = settings.pi_path.trim();
    if !explicit.is_empty() {
        let p = PathBuf::from(explicit);
        if p.is_file() {
            return Some(p);
        }
    }
    if let Some(p) = std::env::var_os("PI_APP_PI_BIN").map(PathBuf::from) {
        if p.is_file() {
            return Some(p);
        }
    }
    if let Some(dir) = exe_dir() {
        if let Ok(recorded) = fs::read_to_string(dir.join("real-pi.txt")) {
            let p = PathBuf::from(recorded.trim());
            if p.is_file() {
                return Some(p);
            }
        }
    }
    let skip = |dir: &Path| dir.join(SHIM_MARKER).exists();
    if let Some(p) = platform::which("pi", &skip) {
        return Some(p);
    }
    let home = platform::home_dir();
    let mut fallbacks: Vec<PathBuf> = Vec::new();
    if cfg!(windows) {
        if let Some(appdata) = std::env::var_os("APPDATA") {
            fallbacks.push(PathBuf::from(appdata).join("npm").join("pi.cmd"));
        }
        fallbacks.push(home.join(".bun").join("bin").join("pi.exe"));
    } else {
        fallbacks.push(home.join(".bun").join("bin").join("pi"));
        fallbacks.push(home.join(".local").join("bin").join("pi"));
        fallbacks.push(PathBuf::from("/usr/local/bin/pi"));
        fallbacks.push(PathBuf::from("/opt/homebrew/bin/pi"));
    }
    fallbacks.into_iter().find(|p| p.is_file())
}

#[cfg(test)]
mod tests {
    use super::Settings;

    /// Every setting the UI saves must survive a save and reload; an unknown key is silently dropped.
    #[test]
    fn ui_settings_round_trip() {
        let json = serde_json::json!({
            "theme": "light",
            "autopilot": { "autoPickSec": 30, "maxRounds": 10 },
            "privateRouting": { "uncensoredFirst": false, "tiers": { "ollama/x": "normal" } },
            "queue": { "fresh": false },
            "localBrain": { "on": true },
            "notifications": { "on": false },
        });
        let s: Settings = serde_json::from_value(json).unwrap();
        let back = serde_json::to_value(&s).unwrap();
        assert_eq!(back["theme"], "light");
        assert_eq!(back["autopilot"]["autoPickSec"], 30);
        assert_eq!(back["autopilot"]["maxRounds"], 10);
        assert_eq!(back["privateRouting"]["uncensoredFirst"], false);
        assert_eq!(back["privateRouting"]["tiers"]["ollama/x"], "normal");
        assert_eq!(back["queue"]["fresh"], false);
        assert_eq!(back["localBrain"]["on"], true);
    }

    #[test]
    fn missing_settings_get_defaults() {
        let s: Settings = serde_json::from_str("{}").unwrap();
        assert_eq!(s.theme, "dark");
        assert!(s.autopilot.is_null());
    }
}
