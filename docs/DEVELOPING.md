# Developing Sway

**Sway** (formerly Pi desktop) is a Rust (Tauri 2) desktop app for the **pi coding agent**
(npm `@earendil-works/pi-coding-agent`). The app gives pi a Codex/Claude-style
GUI while keeping pi's terminal mode. Primary target: **Windows 10/11**.

## Where things are

| What | Path |
|---|---|
| Project (source of truth) | `<repo folder>` |
| Installed app | `%LOCALAPPDATA%\Programs\pi-app\pi-app.exe` (+ `bin\` shims, `real-pi.txt`) |
| Real pi launcher | `%USERPROFILE%\.pi\agent\bin\pi.cmd` |
| pi agent dir | `%USERPROFILE%\.pi\agent` (settings, `models.json`, `sessions\`, `extensions\`) |
| App settings | `%APPDATA%\pi-app\settings.json` |
| Pi Brain vault | `%USERPROFILE%\Documents\Pi Brain` |
| Build + install + launch | double-click `Build and open Sway.cmd` (runs `install.ps1`, logs to `build.log`) |

**Close Pi before rebuilding**: the installer refuses to overwrite a running `pi-app.exe`.
The UI (`ui/`) is embedded into the exe at compile time, so **any UI change needs a rebuild**.
A release build takes about 3 minutes (LTO); dependencies are cached in `src-tauri\target`.

## Architecture

```
pi-app.exe (Rust, src-tauri/src)              webview UI (ui/, plain ES modules, no bundler)
├─ rpc.rs       spawns `pi --mode rpc` ◄─JSONL─► js/rpc.js (PiClient: ids, events, extension UI)
├─ pty.rs       ConPTY terminal (portable-pty) ► js/termview.js (xterm.js) = in-app Terminal mode
├─ sessions.rs  lists ~/.pi/agent/sessions        js/sidebar.js
├─ media.rs     attachments (images b64, video frames via ffmpeg, text inline)   js/composer.js
├─ brain.rs     reads Pi Brain vault notes + [[wikilinks]], read/write/trash    js/brain.js (graph)
├─ models_cfg.rs  adds custom providers/models to ~/.pi/agent/models.json       js/routing.js
├─ tools.rs     terminal-mode launcher: detects coding CLIs (codex, claude, opencode, gemini, ...), private homes
├─ terminal.rs  external terminal window (wt.exe or new console)
├─ private.rs   Private mode: mode flag, PIN lock (crypto.rs PBKDF2), ~/.pi/private storage, normal→private sync
├─ crypto.rs    dependency-free SHA-256 / HMAC / PBKDF2 (tested against RFC vectors)
├─ config.rs    app settings struct (serde camelCase; unknown UI-owned blobs are serde_json::Value)
└─ main.rs      Tauri commands + arg parsing (`pi-app [app] [DIR] [--cwd] [--session] [-c]`)

extension/pi-app.ts   /gui command; in the app (PI_APP=1) registers `display` + `progress` tools
extension/sway-context.ts Context budgets scaled to each model's window, proactive compaction between turns,
                          chunked summaries on a model that fits, and the `recall_chat` tool over the full history
extension/pi-brain.ts Pi Brain memory (Obsidian vault): brain_learn/recall/feedback/blackboard tools,
                      /brain command, retrieval injected via before_agent_start sections
```

pi's RPC protocol docs: in the pi-mono repo, `packages/coding-agent/docs/rpc.md`, `rpc-commands.md`, `json.md`,
`rpc-extension-ui.md`, `extensions.md`, `models.md`. pi's **TUI built-in slash commands do not exist over RPC**,
so `ui/js/commands.js` re-implements them (model picker, /resume, /tree, /fork, /compact, /export, ...). TUI-only
ones (/mcp, /login, /share, ...) hand the session to Terminal mode.

### UI modules (ui/js)
- `main.js`: App controller: process lifecycle, event routing, routing/failover logic, terminal hand-off, settings
- `transcript.js` + `render.js`: streaming markdown (marked + DOMPurify + highlight.js in `ui/vendor`), tool cards,
  styled tables + status pills, `display` cards, media previews
- `composer.js`: input, slash palette, attachments (picker, drag-drop via Tauri event, paste), history
- `commands.js`: built-in slash commands, session/tree/fork/export/settings modals
- `models.js`: model picker (pins via right-click menu, routes, failover row, "Show all models" switch)
- `routing.js` + `modelui.js` + `router.js`: Routing panel (Failover / Auto routes / Models), provider-grouped lists,
  pointer-drag reordering, OmniRoute-style routing (smart / priority / round-robin / cheapest), cooldowns parsed
  from provider retry hints, refusal/limit/error failover with switch-back
- `progress.js`: Progress panel (steps from the `progress` tool + files used in the session)
- `brain.js`: in-app force-directed graph of the vault + note panel (rate, promote, retire, edit, delete)
- `termlauncher.js`: Terminal mode launcher (big monogram tiles per detected CLI, custom tools, 1-9 shortcuts)
- `termview.js`: embedded xterm terminal (pi or any tool via `pty_start {tool}`); `/gui` or exiting pi returns to the GUI on the same session
- `private.js`: Private mode: keypad lock screen, first-run setup (PIN, confirm, models), enter/leave, idle auto-lock
- `autopilot.js`: Autopilot: the interview → build → improvement rounds → final pass cycle; hooks into `sendPrompt`,
  the after-run check and the sign-off
- `localbrain.js`: the local brain (model picks, reviews) and `hardChecks`, the instant quality rules that run with
  or without a brain
- `activity.js`, `queue.js`, `notify.js`, `doctor.js`, `setup.js`, `popout.js`, `workflows.js`: Activity panel, task
  queue, desktop notifications, self-test, setup wizard, pop-out windows, Superpowers/CLI-Anything install
- Tests: `tests/*.test.mjs` (`node --test tests/*.test.mjs`); see `tests/README.md`
- `mock.js`: fake backend used when the UI runs in a plain browser (for UI tests)

## Current state

Everything below is built and was verified in the real app on the user's PC, except where noted:
GUI chat over RPC, all slash commands, attachments, rich tables/cards, Progress panel, session sidebar,
model pins, auto routes, auto failover, Routing panel, custom models, Pi Brain extension + in-app graph,
in-app Terminal mode, Desktop/Start Menu shortcuts, the `pi app` shim.

**Private mode (new, Dec 2026).** Sidebar bottom-left "Private mode" button → PIN keypad (first run: create PIN,
confirm, pick models) → the backend flips a global flag (`private::is_private()`) and the UI reloads with a red theme
(`html[data-private]`). While private:
- `platform::pi_agent_dir()`, `sessions::sessions_dir()`, `brain::vault_dir()`, `config::settings_path()` resolve to
  `~/.pi/private/{agent, agent/sessions, Pi Brain, settings.json}`; every pi child gets `PI_CODING_AGENT_DIR`,
  `PI_BRAIN_DIR`, `PI_BRAIN_SHARED_DIR` (normal vault, read-only) and `PI_APP_PRIVATE=1` (`platform::apply_mode_env`).
- Flows normal → private only: extensions/prompts/skills/themes/bin mirrored (newer wins), custom models merged,
  normal chats listed in a "Normal mode" sidebar group (opening one copies it, `import_session`), Brain view has a
  Private | Normal (read-only) toggle, pi-brain.ts retrieves normal lessons marked read-only. `auth.json` syncs both
  ways (newest wins) so OAuth refreshes don't log the other mode out.
- Model pickers list only `privateModels` (first = default; also written to private pi settings `enabledModels`).
- PIN: 4-12 digits, PBKDF2-SHA256 210k iterations, `~/.pi/private/lock.json`; 5 misses → 30 s lockout, doubling to
  15 min. Auto-lock after idle (default 15 min, Settings), Ctrl+Shift+L locks. "Forgot PIN?" erases private mode.
- The PIN gates the app; files on disk are not encrypted.
- Composer history uses its own localStorage key in private mode.

**Rename to Sway (Dec 2026).** Display name, window title, shortcuts (Sway.lnk; old Pi.lnk removed), icons (wave
logo, `src-tauri/icons`, inline `ICONS.sway`). Internal ids are unchanged on purpose: exe `pi-app.exe`, identifier
`dev.pi.desktop` (WebView data/localStorage), `%APPDATA%\pi-app`, the `pi app` shim.

**Terminal mode = launcher.** The sidebar button opens `termlauncher.js`: tiles for each CLI `tools.rs` finds (PATH
plus npm/bun/cargo/.local/WinGet/scoop folders). pi keeps the old hand-off (stops RPC, TUI on the session); other tools
run in the embedded terminal alongside the GUI in the current folder. Private mode: codex (CODEX_HOME), claude
(CLAUDE_CONFIG_DIR) and opencode (XDG_DATA_HOME/XDG_STATE_HOME) get `~/.pi/private/tools/<id>`, seeded once with the
login files; other tools share history with normal mode (tile says "shared").

**Failover:** with no backups chosen it uses every picker model (best suited first); limit errors abort pi's auto-retry
and switch at once; account-wide quotas bench the provider's sibling free models; reset times ("00:00 UTC") are
parsed; cooldowns persist in localStorage per mode.

**Free/subscription model filter** (previous step) is included in this package too.

### Not yet verified on the real PC
- Private mode end to end (built and tested only against mock.js + Rust unit tests with stand-in crates)
- That pi honours `enabledModels`/`defaultProvider`/`defaultModel` in the private settings.json
- `/gui` typed inside the embedded terminal (should shut down TUI pi and return to the GUI)
- Adding a custom model end to end (writes models.json, reloads pi)
- `display` / `progress` / brain tools driven by a real model (tested with fakes only)
- Refusal detection heuristics (`router.js isRefusal`) against real model output

## Hard-won gotchas (read before changing things)
1. **Windows PowerShell 5.1** turns native-command stderr into error records; with `$ErrorActionPreference='Stop'`
   cargo's progress output becomes fatal. `install.ps1` runs cargo/npm through `cmd.exe /d /c "... 2>&1"`.
   Also avoid PS7-only syntax (e.g. scriptblock `-replace`); write files with UTF-8 **no BOM**.
2. **Tauri on Windows disables HTML5 drag-and-drop** while native file drop (`dragDropEnabled`) is on. Reordering uses
   pointer events (`modelui.js orderList`). Don't switch to HTML5 DnD.
3. **ConPTY** can keep the output pipe open after the child exits; `pty.rs` polls `try_wait` and drops the session.
   `.cmd` launchers are started via `cmd.exe /d /c`.
4. xterm.js isn't vendored: `install.ps1` fetches `@xterm/xterm@5` + `@xterm/addon-fit@0.10` with npm into
   `ui/vendor/xterm/` before building. Without it, Terminal mode falls back to an external window.
5. CSS: a global `[hidden]{display:none!important}` is required (some elements set `display`).
6. The `h()` helper takes classes as `div.a.b`; never pass a class string with spaces (`className: 'a.b'`).
7. Holding a `MutexGuard` temporary in a tail `if let` expression fails to compile (needs a trailing `;`).
8. Only one pi process should own a session file at a time: GUI ↔ terminal hand-offs stop one side first.
9. The UI's settings live in Rust `config::Settings`; add new fields there (with defaults) or saves will drop them.

## How to test
- Rust unit tests: `cd src-tauri && cargo test`
- UI without the desktop shell: serve `ui/` with any static server and open `index.html`; `mock.js` simulates pi
  (streaming, tool calls, failures `[fail]`, refusals `[refuse]`, brain graph). Playwright scripts drove it during dev.
- After a real build, check `build.log` in the project folder.

