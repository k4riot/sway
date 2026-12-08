//! Review and pull requests: the working tree's changes (including new files) as a diff, without touching your
//! staging area; commit; and branch + push + open a pull request with the GitHub CLI. Plus reading an issue so
//! the agent can fix it.

use std::path::Path;
use std::process::{Command, Stdio};

use serde::Serialize;

use crate::gitops::{self, git, WorktreeDiff};
use crate::platform;

/// Everything changed since the last commit, new files included. Uses a temporary index so your own staging
/// area is left exactly as it is.
pub fn working_diff(cwd: &Path) -> Result<WorktreeDiff, String> {
    let tmp = std::env::temp_dir().join(format!("sway-review-index-{}", std::process::id()));
    let idx = tmp.to_string_lossy().to_string();
    let env = [("GIT_INDEX_FILE", idx.as_str())];
    let head_ok = git(&["rev-parse", "--verify", "-q", "HEAD"], Some(cwd), &[])?.ok;
    if head_ok {
        let _ = git(&["read-tree", "HEAD"], Some(cwd), &env)?;
    }
    let _ = git(&["add", "-A", "--", "."], Some(cwd), &env)?;
    let base = if head_ok { "HEAD" } else { "4b825dc642cb6eb9a060e54bf8d69288fbee4904" }; // git's empty tree
    let files = gitops::parse_numstat(&git(&["diff", "--cached", "--numstat", base], Some(cwd), &env)?.stdout);
    let mut patch = git(&["diff", "--cached", "--no-color", base], Some(cwd), &env)?.stdout;
    let _ = std::fs::remove_file(&tmp);
    const MAX: usize = 600_000;
    let truncated = patch.len() > MAX;
    if truncated {
        let mut cut = MAX;
        while !patch.is_char_boundary(cut) {
            cut -= 1;
        }
        patch.truncate(cut);
    }
    Ok(WorktreeDiff { add: files.iter().map(|f| f.add).sum(), del: files.iter().map(|f| f.del).sum(), files, patch, truncated })
}

fn gh(args: &[&str], cwd: &Path) -> Result<(bool, String, String), String> {
    let mut cmd = Command::new("gh");
    cmd.args(args).current_dir(cwd).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped()).env("GH_PROMPT_DISABLED", "1").env("NO_COLOR", "1");
    platform::hide_console(&mut cmd);
    let out = cmd.output().map_err(|_| "GitHub CLI (gh) isn't installed. Get it from cli.github.com, then sign in.".to_string())?;
    Ok((out.status.success(), String::from_utf8_lossy(&out.stdout).trim().to_string(), String::from_utf8_lossy(&out.stderr).trim().to_string()))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GhStatus {
    pub installed: bool,
    pub signed_in: bool,
    pub remote: String,
    pub branch: String,
    pub default_branch: String,
}

pub fn gh_status(cwd: &Path) -> GhStatus {
    let (installed, signed_in) = match gh(&["auth", "status"], cwd) {
        Ok((ok, _, _)) => (true, ok),
        Err(_) => (false, false),
    };
    let remote = git(&["remote", "get-url", "origin"], Some(cwd), &[]).map(|o| if o.ok { o.stdout } else { String::new() }).unwrap_or_default();
    let branch = git(&["rev-parse", "--abbrev-ref", "HEAD"], Some(cwd), &[]).map(|o| o.stdout).unwrap_or_default();
    let default_branch = git(&["symbolic-ref", "--short", "refs/remotes/origin/HEAD"], Some(cwd), &[])
        .ok()
        .filter(|o| o.ok)
        .map(|o| o.stdout.trim_start_matches("origin/").to_string())
        .unwrap_or_else(|| "main".into());
    GhStatus { installed, signed_in, remote, branch, default_branch }
}

/// A branch name from a title: "Fix the login bug!" -> "sway/fix-the-login-bug".
pub fn branch_name(title: &str) -> String {
    let slug: String = title
        .to_lowercase()
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
        .collect::<String>()
        .split('-')
        .filter(|s| !s.is_empty())
        .take(7)
        .collect::<Vec<_>>()
        .join("-");
    format!("sway/{}", if slug.is_empty() { "changes".into() } else { slug })
}

pub fn commit_all(cwd: &Path, message: &str) -> Result<String, String> {
    if message.trim().is_empty() {
        return Err("Write a commit message first".into());
    }
    let add = git(&["add", "-A"], Some(cwd), &[])?;
    if !add.ok {
        return Err(format!("git add failed: {}", add.stderr));
    }
    let mut c = git(&["commit", "-q", "-m", message], Some(cwd), &[])?;
    // No name/email set up for git (common on a fresh PC): commit as your GitHub account if the GitHub CLI is
    // signed in (its private no-reply address), otherwise as "Sway".
    if !c.ok && is_identity_error(&c.stderr) {
        let (name, email) = fallback_identity(cwd);
        let n = format!("user.name={name}");
        let e = format!("user.email={email}");
        c = git(&["-c", &n, "-c", &e, "commit", "-q", "-m", message], Some(cwd), &[])?;
    }
    if !c.ok {
        return Err(if c.stdout.contains("nothing to commit") || c.stderr.contains("nothing to commit") { "Nothing to commit".into() } else { format!("git commit failed: {}", c.stderr.lines().last().unwrap_or("")) });
    }
    Ok(git(&["rev-parse", "--short", "HEAD"], Some(cwd), &[])?.stdout)
}

pub fn is_identity_error(stderr: &str) -> bool {
    let s = stderr.to_lowercase();
    s.contains("tell me who you are") || s.contains("unable to auto-detect email") || s.contains("empty ident name") || s.contains("user.email")
}

fn fallback_identity(cwd: &Path) -> (String, String) {
    if let Ok((true, out, _)) = gh(&["api", "user", "--jq", "[.login, (.id|tostring)] | join(\" \")"], cwd) {
        let mut it = out.split_whitespace();
        if let (Some(login), Some(id)) = (it.next(), it.next()) {
            return (login.to_string(), format!("{id}+{login}@users.noreply.github.com"));
        }
    }
    ("Sway".into(), "sway@localhost".into())
}

/// Commits what's there (on a new branch when you're on the default branch), pushes and opens a pull request.
/// Returns the pull request's URL.
pub fn open_pr(cwd: &Path, title: &str, body: &str, message: &str) -> Result<String, String> {
    let st = gh_status(cwd);
    if !st.installed {
        return Err("GitHub CLI (gh) isn't installed. Get it from cli.github.com, then sign in.".into());
    }
    if !st.signed_in {
        return Err("Sign in to GitHub first (gh auth login).".into());
    }
    if st.remote.is_empty() {
        return Err("This repository has no GitHub remote (origin) yet.".into());
    }
    let mut branch = st.branch.clone();
    if branch == st.default_branch || branch == "HEAD" || branch.is_empty() {
        branch = branch_name(title);
        let sw = git(&["switch", "-c", &branch], Some(cwd), &[])?;
        if !sw.ok {
            let sw2 = git(&["switch", &branch], Some(cwd), &[])?;
            if !sw2.ok {
                return Err(format!("Couldn't create the branch {branch}: {}", sw.stderr.lines().last().unwrap_or("")));
            }
        }
    }
    let dirty = !git(&["status", "--porcelain"], Some(cwd), &[])?.stdout.is_empty();
    if dirty {
        commit_all(cwd, if message.trim().is_empty() { title } else { message })?;
    }
    let push = git(&["push", "-u", "origin", &branch], Some(cwd), &[])?;
    if !push.ok {
        return Err(format!("git push failed: {}", push.stderr.lines().last().unwrap_or("")));
    }
    let (ok, out, err) = gh(&["pr", "create", "--title", title, "--body", body, "--head", &branch, "--base", &st.default_branch], cwd)?;
    if ok {
        return Ok(out.lines().last().unwrap_or(&out).to_string());
    }
    // Already open for this branch: return that one.
    if err.contains("already exists") {
        if let Ok((true, url, _)) = gh(&["pr", "view", &branch, "--json", "url", "-q", ".url"], cwd) {
            return Ok(url);
        }
    }
    Err(format!("Couldn't open the pull request: {}", err.lines().last().unwrap_or(&err)))
}

/// Opens a console window running `gh auth login` (GitHub sign-in in the browser).
pub fn gh_login() -> Result<(), String> {
    let mut cmd = if cfg!(windows) {
        let mut c = Command::new("cmd");
        c.args(["/C", "start", "GitHub sign-in", "cmd", "/K", "gh auth login --web --git-protocol https && echo. && echo Done. You can close this window."]);
        c
    } else if cfg!(target_os = "macos") {
        let mut c = Command::new("osascript");
        c.args(["-e", "tell application \"Terminal\" to do script \"gh auth login --web --git-protocol https\"", "-e", "tell application \"Terminal\" to activate"]);
        c
    } else {
        let mut c = Command::new("x-terminal-emulator");
        c.args(["-e", "gh auth login --web --git-protocol https"]);
        c
    };
    cmd.spawn().map(|_| ()).map_err(|e| format!("Couldn't open a terminal for the GitHub sign-in: {e}"))
}

/// An issue (number or URL) as JSON: title, body, labels, comments.
pub fn issue(cwd: &Path, reference: &str) -> Result<serde_json::Value, String> {
    let r = reference.trim();
    if r.is_empty() || r.contains(char::is_whitespace) {
        return Err("Give an issue number or link".into());
    }
    let (ok, out, err) = gh(&["issue", "view", r, "--json", "number,title,body,labels,comments,url,state"], cwd)?;
    if !ok {
        return Err(format!("Couldn't read that issue: {}", err.lines().last().unwrap_or(&err)));
    }
    serde_json::from_str(&out).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn spots_missing_git_identity() {
        assert!(is_identity_error("*** Please tell me who you are."));
        assert!(is_identity_error("fatal: unable to auto-detect email address (got 'x@y.(none)')"));
        assert!(is_identity_error("fatal: empty ident name (for <runner@host>) not allowed"));
        assert!(!is_identity_error("nothing to commit, working tree clean"));
    }

    #[test]
    fn branch_names() {
        assert_eq!(branch_name("Fix the login bug!"), "sway/fix-the-login-bug");
        assert_eq!(branch_name("  "), "sway/changes");
        assert_eq!(branch_name("Add dark mode toggle to the settings page please now"), "sway/add-dark-mode-toggle-to-the-settings");
    }

    #[test]
    fn working_diff_includes_new_files_and_keeps_the_index() {
        if !git(&["--version"], None, &[]).map(|o| o.ok).unwrap_or(false) {
            return;
        }
        let d = std::env::temp_dir().join(format!("sway-rev-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(d.join("a.txt"), "one\n").unwrap();
        gitops::repo_init(&d).unwrap();
        std::fs::write(d.join("a.txt"), "two\n").unwrap();
        std::fs::write(d.join("new.txt"), "fresh\n").unwrap();
        let w = working_diff(&d).unwrap();
        assert_eq!(w.files.len(), 2);
        assert!(w.patch.contains("+fresh") && w.patch.contains("+two"));
        // The real index wasn't touched: new.txt is still untracked.
        assert!(git(&["status", "--porcelain"], Some(&d), &[]).unwrap().stdout.contains("?? new.txt"));
        let id = commit_all(&d, "Change things").unwrap();
        assert!(!id.is_empty());
        assert_eq!(working_diff(&d).unwrap().files.len(), 0);
        let _ = std::fs::remove_dir_all(&d);
    }
}
