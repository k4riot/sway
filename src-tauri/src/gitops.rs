//! Git plumbing for rewind (checkpoints) and parallel agents (swarm worktrees).
//!
//! Checkpoints live in a *shadow* repository kept in Sway's own data folder, pointed at the
//! project with --work-tree. The project's own .git (if any) is never touched by checkpoints, and
//! projects that aren't git repos can be rewound too.

use std::collections::hash_map::DefaultHasher;
use std::fs;
use std::hash::{Hash, Hasher};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use serde::Serialize;

use crate::platform;

/// Folders that are never worth snapshotting (huge, rebuildable).
const EXCLUDES: &[&str] = &[
    "node_modules/", "target/", ".git/", "dist/", "build/", ".next/", ".venv/", "venv/", "__pycache__/",
    ".cache/", ".turbo/", ".gradle/", "graphify-out/cache/", "*.log",
];

pub struct Out {
    pub ok: bool,
    pub stdout: String,
    pub stderr: String,
}

pub fn git(args: &[&str], cwd: Option<&Path>, env: &[(&str, &str)]) -> Result<Out, String> {
    let mut cmd = Command::new("git");
    cmd.args(args).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    if let Some(c) = cwd {
        cmd.current_dir(c);
    }
    for (k, v) in env {
        cmd.env(k, v);
    }
    // Never prompt (credentials, editors) from a background command.
    cmd.env("GIT_TERMINAL_PROMPT", "0").env("GIT_EDITOR", "true");
    platform::hide_console(&mut cmd);
    let out = cmd.output().map_err(|_| "Git isn't installed. Install it from git-scm.com to use rewind and parallel agents.".to_string())?;
    Ok(Out {
        ok: out.status.success(),
        stdout: String::from_utf8_lossy(&out.stdout).trim().to_string(),
        stderr: String::from_utf8_lossy(&out.stderr).trim().to_string(),
    })
}

fn must(o: Out, what: &str) -> Result<String, String> {
    if o.ok {
        Ok(o.stdout)
    } else {
        let msg = o.stderr.lines().last().unwrap_or("").to_string();
        Err(format!("{what} failed{}", if msg.is_empty() { String::new() } else { format!(": {msg}") }))
    }
}

fn key(path: &Path) -> String {
    let canon = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let mut h = DefaultHasher::new();
    canon.to_string_lossy().to_lowercase().hash(&mut h);
    let name: String = canon
        .file_name()
        .map(|n| n.to_string_lossy().chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_').take(24).collect())
        .unwrap_or_default();
    format!("{name}-{:016x}", h.finish())
}

// ------------------------------------------------------------------ checkpoints (rewind)

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Checkpoint {
    pub id: String,
    pub label: String,
    pub time_ms: i64,
    pub files: usize,
}

fn shadow_dir(cwd: &Path) -> PathBuf {
    platform::app_config_dir().join("checkpoints").join(key(cwd))
}

/// Runs git against the shadow repository for `cwd`, creating it on first use.
fn shadow(cwd: &Path, args: &[&str]) -> Result<Out, String> {
    let dir = shadow_dir(cwd);
    if !dir.join("HEAD").is_file() {
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        must(git(&["init", "--bare", "-q", &dir.to_string_lossy()], None, &[])?, "Setting up rewind")?;
        let _ = fs::create_dir_all(dir.join("info"));
        let _ = fs::write(dir.join("info").join("exclude"), EXCLUDES.join("\n") + "\n");
        // Don't let line-ending conversion make a restore differ from what was saved.
        let gd = format!("--git-dir={}", dir.to_string_lossy());
        let _ = git(&[&gd, "config", "core.autocrlf", "false"], None, &[]);
        let _ = git(&[&gd, "config", "core.longpaths", "true"], None, &[]);
    }
    let gd = format!("--git-dir={}", dir.to_string_lossy());
    let wt = format!("--work-tree={}", cwd.to_string_lossy());
    let mut full: Vec<&str> = vec![&gd, &wt, "-c", "user.name=Sway", "-c", "user.email=sway@localhost", "-c", "core.quotepath=false"];
    full.extend_from_slice(args);
    git(&full, Some(cwd), &[])
}

fn guard_dir(cwd: &Path) -> Result<(), String> {
    if !cwd.is_dir() {
        return Err("That folder doesn't exist".into());
    }
    // Snapshotting a whole home folder or drive would be huge and slow.
    let home = platform::home_dir();
    let canon = fs::canonicalize(cwd).unwrap_or_else(|_| cwd.to_path_buf());
    if canon == fs::canonicalize(&home).unwrap_or(home) || canon.parent().is_none() {
        return Err("Open a project folder to use rewind (not your whole home folder or a drive)".into());
    }
    Ok(())
}

/// Saves the project's current files. Returns the new checkpoint, or None if nothing changed.
pub fn checkpoint_create(cwd: &Path, label: &str) -> Result<Option<Checkpoint>, String> {
    guard_dir(cwd)?;
    must(shadow(cwd, &["add", "-A", "--", "."])?, "Saving a checkpoint")?;
    let has_head = shadow(cwd, &["rev-parse", "--verify", "-q", "HEAD"])?.ok;
    if has_head && shadow(cwd, &["diff", "--cached", "--quiet"])?.ok {
        return Ok(None);
    }
    let label: String = label.replace(['\r', '\n'], " ").chars().take(140).collect();
    must(shadow(cwd, &["commit", "-q", "--allow-empty", "--no-verify", "-m", if label.is_empty() { "checkpoint" } else { &label }])?, "Saving a checkpoint")?;
    let id = must(shadow(cwd, &["rev-parse", "HEAD"])?, "Saving a checkpoint")?;
    let files = shadow(cwd, &["ls-tree", "-r", "--name-only", "HEAD"])?.stdout.lines().count();
    Ok(Some(Checkpoint { id, label, time_ms: now_ms(), files }))
}

pub fn checkpoint_list(cwd: &Path) -> Result<Vec<Checkpoint>, String> {
    if !shadow_dir(cwd).join("HEAD").is_file() {
        return Ok(vec![]);
    }
    let o = shadow(cwd, &["log", "-n", "60", "--format=%H%x1f%ct%x1f%s"])?;
    if !o.ok {
        return Ok(vec![]);
    }
    Ok(o.stdout
        .lines()
        .filter_map(|l| {
            let mut p = l.split('\u{1f}');
            let id = p.next()?.to_string();
            let t: i64 = p.next()?.parse().ok()?;
            let label = p.next().unwrap_or("").to_string();
            Some(Checkpoint { id, label, time_ms: t * 1000, files: 0 })
        })
        .collect())
}

/// Puts every file back exactly as it was at `id`: changed files are restored, files that were
/// added afterwards are removed. The current state is saved first, so a rewind can be undone.
pub fn checkpoint_restore(cwd: &Path, id: &str) -> Result<usize, String> {
    guard_dir(cwd)?;
    if !id.chars().all(|c| c.is_ascii_hexdigit()) || id.len() < 7 {
        return Err("Unknown checkpoint".into());
    }
    must(shadow(cwd, &["cat-file", "-e", &format!("{id}^{{commit}}")])?, "Finding that checkpoint")?;
    let _ = checkpoint_create(cwd, "Before rewind");
    // Files that exist now but didn't at the checkpoint.
    let added = shadow(cwd, &["diff", "--name-only", "--diff-filter=A", id, "HEAD"])?.stdout;
    let changed = shadow(cwd, &["diff", "--name-only", id, "HEAD"])?.stdout.lines().count();
    for rel in added.lines().filter(|l| !l.is_empty()) {
        let p = cwd.join(rel);
        if p.starts_with(cwd) {
            let _ = fs::remove_file(&p);
        }
    }
    must(shadow(cwd, &["checkout", "-f", id, "--", "."])?, "Rewinding")?;
    // Record the rewound state as the latest checkpoint.
    let _ = shadow(cwd, &["add", "-A", "--", "."]);
    let _ = shadow(cwd, &["commit", "-q", "--no-verify", "-m", &format!("Rewound to {}", &id[..7])]);
    Ok(changed)
}

/// Files changed since a checkpoint (for the rewind preview).
pub fn checkpoint_diff(cwd: &Path, id: &str) -> Result<Vec<String>, String> {
    if !id.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err("Unknown checkpoint".into());
    }
    let _ = shadow(cwd, &["add", "-A", "--", "."]);
    let o = shadow(cwd, &["diff", "--cached", "--name-status", id])?;
    Ok(o.stdout.lines().take(200).map(|s| s.replace('\t', " ")).collect())
}

/// What changed since a checkpoint, with line counts and the diff (for the "files changed this turn" chip).
pub fn checkpoint_patch(cwd: &Path, id: &str) -> Result<WorktreeDiff, String> {
    if !id.chars().all(|c| c.is_ascii_hexdigit()) || id.len() < 7 {
        return Err("Unknown checkpoint".into());
    }
    let _ = shadow(cwd, &["add", "-A", "--", "."]);
    let files = parse_numstat(&shadow(cwd, &["diff", "--cached", "--numstat", id])?.stdout);
    let mut patch = shadow(cwd, &["diff", "--cached", "--no-color", id])?.stdout;
    let truncated = patch.len() > PATCH_MAX;
    if truncated {
        let mut cut = PATCH_MAX;
        while !patch.is_char_boundary(cut) {
            cut -= 1;
        }
        patch.truncate(cut);
    }
    Ok(WorktreeDiff { add: files.iter().map(|f| f.add).sum(), del: files.iter().map(|f| f.del).sum(), files, patch, truncated })
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

// ------------------------------------------------------------------ swarm worktrees

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoInfo {
    pub is_repo: bool,
    pub root: String,
    pub branch: String,
    pub dirty: usize,
}

pub fn repo_info(cwd: &Path) -> Result<RepoInfo, String> {
    let root = git(&["rev-parse", "--show-toplevel"], Some(cwd), &[])?;
    if !root.ok {
        return Ok(RepoInfo { is_repo: false, root: String::new(), branch: String::new(), dirty: 0 });
    }
    let branch = git(&["rev-parse", "--abbrev-ref", "HEAD"], Some(cwd), &[])?.stdout;
    let dirty = git(&["status", "--porcelain"], Some(cwd), &[])?.stdout.lines().count();
    Ok(RepoInfo { is_repo: true, root: root.stdout, branch, dirty })
}

/// Makes `cwd` a git repo with a first commit, so parallel agents have something to branch from.
pub fn repo_init(cwd: &Path) -> Result<(), String> {
    guard_dir(cwd)?;
    must(git(&["init", "-q"], Some(cwd), &[])?, "git init")?;
    if !cwd.join(".gitignore").exists() {
        let _ = fs::write(cwd.join(".gitignore"), "node_modules/\ntarget/\ndist/\n.venv/\n__pycache__/\n");
    }
    must(git(&["add", "-A"], Some(cwd), &[])?, "git add")?;
    must(
        git(&["-c", "user.name=Sway", "-c", "user.email=sway@localhost", "commit", "-q", "--allow-empty", "-m", "Initial commit"], Some(cwd), &[])?,
        "First commit",
    )?;
    Ok(())
}

pub fn swarm_root(cwd: &Path) -> PathBuf {
    platform::app_config_dir().join("swarm").join(key(cwd))
}

fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 40 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

/// The commit agents start from: HEAD plus your uncommitted (tracked) changes, without touching
/// your working tree or stash list.
pub fn swarm_base(cwd: &Path) -> Result<String, String> {
    let head = must(git(&["rev-parse", "HEAD"], Some(cwd), &[])?, "Reading HEAD")?;
    let stash = git(&["stash", "create"], Some(cwd), &[])?;
    Ok(if stash.ok && !stash.stdout.is_empty() { stash.stdout } else { head })
}

/// Creates a separate working copy (git worktree) for one agent.
pub fn worktree_add(cwd: &Path, id: &str, base: &str) -> Result<String, String> {
    if !valid_id(id) || !base.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err("Invalid worker".into());
    }
    let dir = swarm_root(cwd).join(id);
    if dir.exists() {
        let _ = git(&["worktree", "remove", "--force", &dir.to_string_lossy()], Some(cwd), &[]);
        let _ = fs::remove_dir_all(&dir);
    }
    let _ = fs::create_dir_all(swarm_root(cwd));
    let branch = format!("sway/swarm-{id}");
    let _ = git(&["branch", "-D", &branch], Some(cwd), &[]);
    must(git(&["worktree", "add", "-q", "-b", &branch, &dir.to_string_lossy(), base], Some(cwd), &[])?, "Creating a working copy")?;
    Ok(dir.to_string_lossy().into_owned())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MergeResult {
    pub id: String,
    pub files: Vec<String>,
    pub conflicts: Vec<String>,
    pub error: Option<String>,
}

/// Brings one agent's changes into your project as uncommitted edits (3-way, so overlapping
/// edits by different agents merge where they can and leave conflict markers where they can't).
pub fn worktree_merge(cwd: &Path, id: &str, base: &str) -> Result<MergeResult, String> {
    if !valid_id(id) {
        return Err("Invalid worker".into());
    }
    let dir = swarm_root(cwd).join(id);
    let mut res = MergeResult { id: id.into(), files: vec![], conflicts: vec![], error: None };
    let _ = git(&["add", "-A"], Some(&dir), &[]);
    let files = git(&["diff", "--cached", "--name-only", base], Some(&dir), &[])?.stdout;
    res.files = files.lines().filter(|l| !l.is_empty()).map(String::from).collect();
    if res.files.is_empty() {
        return Ok(res);
    }
    let patch = git(&["diff", "--cached", "--binary", base], Some(&dir), &[])?;
    if !patch.ok {
        res.error = Some("Couldn't read the agent's changes".into());
        return Ok(res);
    }
    let pfile = swarm_root(cwd).join(format!("{id}.patch"));
    fs::write(&pfile, patch.stdout + "\n").map_err(|e| e.to_string())?;
    let apply = git(&["apply", "--3way", "--whitespace=nowarn", &pfile.to_string_lossy()], Some(cwd), &[])?;
    let _ = fs::remove_file(&pfile);
    if !apply.ok {
        // Files left with conflict markers.
        let un = git(&["diff", "--name-only", "--diff-filter=U"], Some(cwd), &[])?.stdout;
        res.conflicts = un.lines().filter(|l| !l.is_empty()).map(String::from).collect();
        if res.conflicts.is_empty() {
            res.error = Some(apply.stderr.lines().last().unwrap_or("Couldn't apply the changes").to_string());
        }
    }
    // Leave merged changes as normal unstaged edits.
    let _ = git(&["reset", "-q"], Some(cwd), &[]);
    Ok(res)
}

const SKIP_DIRS: &[&str] = &[".git", "node_modules", "target", "dist", "build", ".next", ".venv", "venv", "__pycache__", ".idea", ".vs", "out", ".cache", "vendor", "Library", "obj", "bin"];

/// Files in a project for @-mentions: what git tracks plus new files it doesn't ignore; without git, a shallow walk
/// that skips build and dependency folders. Relative paths with '/', at most `max`.
pub fn project_files(cwd: &Path, max: usize) -> Vec<String> {
    if let Ok(o) = git(&["ls-files", "-co", "--exclude-standard"], Some(cwd), &[]) {
        if o.ok && !o.stdout.is_empty() {
            return o.stdout.lines().filter(|l| !l.is_empty()).take(max).map(|l| l.replace('\\', "/")).collect();
        }
    }
    let mut out = Vec::new();
    let mut stack = vec![(cwd.to_path_buf(), 0usize)];
    while let Some((dir, depth)) = stack.pop() {
        let Ok(rd) = fs::read_dir(&dir) else { continue };
        for e in rd.flatten() {
            let p = e.path();
            let name = e.file_name().to_string_lossy().into_owned();
            if p.is_dir() {
                if depth < 6 && !SKIP_DIRS.contains(&name.as_str()) && !name.starts_with('.') {
                    stack.push((p, depth + 1));
                }
            } else if let Ok(rel) = p.strip_prefix(cwd) {
                out.push(rel.to_string_lossy().replace('\\', "/"));
                if out.len() >= max {
                    return out;
                }
            }
        }
    }
    out.sort();
    out
}

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct FileStat {
    pub path: String,
    pub add: u32,
    pub del: u32,
    pub binary: bool,
}

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct WorktreeDiff {
    pub files: Vec<FileStat>,
    pub add: u32,
    pub del: u32,
    /// The unified diff (cut off past PATCH_MAX bytes).
    pub patch: String,
    pub truncated: bool,
}

const PATCH_MAX: usize = 400_000;

/// Parses `git diff --numstat` ("12\t3\tpath", "-\t-\tpath" for binary files).
pub fn parse_numstat(out: &str) -> Vec<FileStat> {
    out.lines()
        .filter_map(|l| {
            let mut it = l.splitn(3, '\t');
            let (a, d, p) = (it.next()?, it.next()?, it.next()?);
            if p.is_empty() {
                return None;
            }
            let binary = a == "-" || d == "-";
            Some(FileStat { path: p.to_string(), add: a.parse().unwrap_or(0), del: d.parse().unwrap_or(0), binary })
        })
        .collect()
}

/// What one agent changed in its working copy, compared with where it started (for side-by-side review).
pub fn worktree_diff(cwd: &Path, id: &str, base: &str) -> Result<WorktreeDiff, String> {
    if !valid_id(id) || !base.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err("Invalid worker".into());
    }
    let dir = swarm_root(cwd).join(id);
    if !dir.exists() {
        return Err("That working copy is gone".into());
    }
    let _ = git(&["add", "-A"], Some(&dir), &[]);
    let files = parse_numstat(&git(&["diff", "--cached", "--numstat", base], Some(&dir), &[])?.stdout);
    let mut patch = git(&["diff", "--cached", "--no-color", base], Some(&dir), &[])?.stdout;
    let truncated = patch.len() > PATCH_MAX;
    if truncated {
        let mut cut = PATCH_MAX;
        while !patch.is_char_boundary(cut) {
            cut -= 1;
        }
        patch.truncate(cut);
    }
    Ok(WorktreeDiff { add: files.iter().map(|f| f.add).sum(), del: files.iter().map(|f| f.del).sum(), files, patch, truncated })
}

pub fn worktree_remove(cwd: &Path, id: &str) -> Result<(), String> {
    if !valid_id(id) {
        return Err("Invalid worker".into());
    }
    let dir = swarm_root(cwd).join(id);
    let _ = git(&["worktree", "remove", "--force", &dir.to_string_lossy()], Some(cwd), &[]);
    let _ = fs::remove_dir_all(&dir);
    let _ = git(&["branch", "-D", &format!("sway/swarm-{id}")], Some(cwd), &[]);
    let _ = git(&["worktree", "prune"], Some(cwd), &[]);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn have_git() -> bool {
        git(&["--version"], None, &[]).map(|o| o.ok).unwrap_or(false)
    }

    #[test]
    fn project_files_skip_build_folders() {
        let dir = std::env::temp_dir().join(format!("sway-pf-{}", now_ms()));
        fs::create_dir_all(dir.join("src")).unwrap();
        fs::create_dir_all(dir.join("node_modules/x")).unwrap();
        fs::write(dir.join("src/a.ts"), "a").unwrap();
        fs::write(dir.join("node_modules/x/i.js"), "x").unwrap();
        fs::write(dir.join("README.md"), "r").unwrap();
        let f = project_files(&dir, 100);
        assert!(f.contains(&"src/a.ts".to_string()) && f.contains(&"README.md".to_string()));
        assert!(!f.iter().any(|p| p.contains("node_modules")));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn numstat_parsing() {
        let f = parse_numstat("12\t3\tsrc/a.rs\n-\t-\tlogo.png\n0\t7\told name.txt\n");
        assert_eq!(f.len(), 3);
        assert_eq!((f[0].add, f[0].del, f[0].binary), (12, 3, false));
        assert!(f[1].binary);
        assert_eq!(f[2].path, "old name.txt");
    }

    #[test]
    fn checkpoint_round_trip() {
        if !have_git() {
            return;
        }
        let dir = std::env::temp_dir().join(format!("sway-cp-{}", now_ms()));
        fs::create_dir_all(dir.join("src")).unwrap();
        fs::write(dir.join("src/a.txt"), "one").unwrap();
        let cp = checkpoint_create(&dir, "first").unwrap().unwrap();
        fs::write(dir.join("src/a.txt"), "two").unwrap();
        fs::write(dir.join("src/new.txt"), "added").unwrap();
        assert!(checkpoint_create(&dir, "second").unwrap().is_some());
        assert!(checkpoint_create(&dir, "same").unwrap().is_none());
        let d = checkpoint_patch(&dir, &cp.id).unwrap();
        assert_eq!(d.files.len(), 2);
        assert!(d.patch.contains("+two") && d.patch.contains("+added"));
        checkpoint_restore(&dir, &cp.id).unwrap();
        assert_eq!(fs::read_to_string(dir.join("src/a.txt")).unwrap(), "one");
        assert!(!dir.join("src/new.txt").exists());
        assert!(checkpoint_list(&dir).unwrap().len() >= 3);
        let _ = fs::remove_dir_all(&dir);
        let _ = fs::remove_dir_all(shadow_dir(&dir));
    }

    #[test]
    fn swarm_worktree_merge() {
        if !have_git() {
            return;
        }
        let dir = std::env::temp_dir().join(format!("sway-sw-{}", now_ms()));
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("a.txt"), "a\n").unwrap();
        fs::write(dir.join("b.txt"), "b\n").unwrap();
        repo_init(&dir).unwrap();
        let base = swarm_base(&dir).unwrap();
        let w1 = PathBuf::from(worktree_add(&dir, "w1", &base).unwrap());
        let w2 = PathBuf::from(worktree_add(&dir, "w2", &base).unwrap());
        fs::write(w1.join("a.txt"), "a changed\n").unwrap();
        fs::write(w2.join("c.txt"), "new\n").unwrap();
        let d1 = worktree_diff(&dir, "w1", &base).unwrap();
        assert_eq!((d1.files.len(), d1.add, d1.del), (1, 1, 1));
        assert!(d1.patch.contains("+a changed"));
        assert_eq!(worktree_diff(&dir, "w2", &base).unwrap().files[0].path, "c.txt");
        let r1 = worktree_merge(&dir, "w1", &base).unwrap();
        let r2 = worktree_merge(&dir, "w2", &base).unwrap();
        assert_eq!(r1.files, vec!["a.txt"]);
        assert!(r1.conflicts.is_empty() && r2.conflicts.is_empty());
        // (git may convert line endings to CRLF on Windows)
        assert_eq!(fs::read_to_string(dir.join("a.txt")).unwrap().trim_end(), "a changed");
        assert!(dir.join("c.txt").exists());
        worktree_remove(&dir, "w1").unwrap();
        worktree_remove(&dir, "w2").unwrap();
        let _ = fs::remove_dir_all(&dir);
        let _ = fs::remove_dir_all(swarm_root(&dir));
    }
}
