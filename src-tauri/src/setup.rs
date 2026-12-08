//! Launch-time housekeeping, so an app installed from the release installer needs no install script:
//! keeps Sway's pi extensions current and records where Sway lives (for `/gui` in terminal pi).

use std::fs;

use crate::platform;

/// The companion extensions, embedded at build time.
const EXTENSIONS: &[(&str, &str)] = &[
    ("pi-app.ts", include_str!("../../extension/pi-app.ts")),
    ("pi-brain.ts", include_str!("../../extension/pi-brain.ts")),
    ("pi-tools.ts", include_str!("../../extension/pi-tools.ts")),
    ("pi-pc.ts", include_str!("../../extension/pi-pc.ts")),
    ("sway-context.ts", include_str!("../../extension/sway-context.ts")),
    ("sway-guard.ts", include_str!("../../extension/sway-guard.ts")),
];

pub fn run() {
    let agent = platform::normal_agent_dir();
    let ext_dir = agent.join("extensions");
    if fs::create_dir_all(&ext_dir).is_ok() {
        for (name, text) in EXTENSIONS {
            let path = ext_dir.join(name);
            if fs::read_to_string(&path).ok().as_deref() != Some(*text) {
                let tmp = path.with_extension("ts.tmp-sway");
                if fs::write(&tmp, text).is_ok() {
                    let _ = fs::rename(&tmp, &path);
                }
            }
        }
    }
    // Where this Sway is installed: the /gui command in terminal pi reads this.
    if let Ok(exe) = std::env::current_exe() {
        let s = exe.to_string_lossy().into_owned();
        let s = s.strip_prefix(r"\\?\").map(str::to_owned).unwrap_or(s);
        let marker = agent.join("sway-app.txt");
        if fs::read_to_string(&marker).ok().as_deref() != Some(s.as_str()) {
            let _ = fs::write(marker, s);
        }
    }
}
