<p align="center">
  <img src="docs/hero.png" alt="Sway: every coding agent you use, in one beautiful desktop app" width="100%">
</p>

<p align="center">
  <img src="https://img.shields.io/badge/platform-Windows%2010%20%7C%2011-0b0c10?style=for-the-badge&logo=windows&logoColor=white" alt="Windows">
  <img src="https://img.shields.io/badge/built%20with-Rust%20%2B%20Tauri%202-0b0c10?style=for-the-badge&logo=rust&logoColor=white" alt="Rust + Tauri 2">
  <img src="https://img.shields.io/badge/license-MIT-0b0c10?style=for-the-badge" alt="MIT license">
  <a href="https://patreon.com/k4riot"><img src="https://img.shields.io/badge/support-Patreon-f96854?style=for-the-badge&logo=patreon&logoColor=white" alt="Support on Patreon"></a>
</p>

<h3 align="center">Your coding agents deserve a real home.</h3>

<p align="center">
Sway gives the <a href="https://github.com/badlogic/pi-mono">pi coding agent</a> a polished desktop GUI, runs
<b>Codex CLI, Claude Code, OpenCode, Gemini CLI</b> and more right inside the same window, keeps working when a model
runs out of quota, and has a PIN-locked <b>Private mode</b> that keeps its chats and memory completely separate.
</p>

---

## Why Sway?

Terminal agents are powerful, but juggling five CLIs, five config folders and five rate limits gets old fast. Sway puts
them all behind one fast, native, good-looking app:

- 🧠 **A real GUI for pi.** Streaming markdown, styled tables, tool cards with live output and diffs, images and
  video inline, a step-by-step progress panel, and every slash command.
- 🖥️ **All your CLIs, one click away.** Terminal mode finds every coding agent installed on your PC and opens the one
  you pick in an embedded terminal, in your project folder.
- 🔁 **Never stuck on a rate limit.** When a model hits a quota, runs out of credit or goes down, Sway switches to the
  next best model *on the spot* and picks up exactly where it stopped. It switches back when your model resets.
- 🔒 **Private mode.** One click turns the app red behind a PIN: separate chats, separate memory, separate models.
  Nothing private ever leaks into normal mode.
- 🪄 **It learns from its mistakes.** Pi Brain stores lessons in an Obsidian vault and feeds the relevant ones back
  to the model, so the same mistake doesn't happen twice.
- ⚡ **Native and light.** Rust + Tauri 2 on the system WebView. No Electron, no bundler, no telemetry.

---

## Screenshots

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/chat.png" alt="Chat with rich tables, status cards and the progress panel"><br><b>Chat</b>: rich tables, status cards, live progress</td>
    <td width="50%"><img src="docs/screenshots/terminal-launcher.png" alt="Terminal mode launcher with every coding CLI"><br><b>Terminal mode</b>: every coding CLI on your PC</td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/failover.png" alt="Automatic failover when a free quota runs out"><br><b>Auto failover</b>: quota hit, switched, kept going</td>
    <td><img src="docs/screenshots/routing.png" alt="Routing and failover settings"><br><b>Routing</b>: failover, auto routes, model order</td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/private-lock.png" alt="Private mode PIN keypad"><br><b>Private mode</b>: PIN keypad lock</td>
    <td><img src="docs/screenshots/private.png" alt="Private mode with red theme"><br><b>Private mode</b>: same app, separate everything</td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/brain.png" alt="Pi Brain memory graph"><br><b>Pi Brain</b>: self-improving memory in Obsidian</td>
    <td><img src="docs/screenshots/models.png" alt="Model picker with pins and routes"><br><b>Model picker</b>: pins, routes, free and subscription filter</td>
  </tr>
</table>

---

## Features

### 💬 A desktop GUI for pi
- **Streaming chat**: markdown, syntax-highlighted code with copy, GFM tables styled for comparisons (numbers
  right-aligned, words like *Running* / *Failed* become coloured pills), collapsible thinking, per-message token use and cost.
- **Tool cards**: bash with live output, edits as coloured diffs, reads and writes with highlighting, previews of images
  and videos the agent creates, grep/find/ls, MCP and extension tools.
- **Rich output**: the agent can show tables, status cards and local images, video and audio inline (`display` tool).
- **Progress panel** (Ctrl+J): the agent's step plan as a timeline with a progress bar, plus every file it read,
  edited or created this session. Click to open.
- **Attachments**: picker, drag and drop, paste screenshots. Videos are sampled into frames (with ffmpeg).
- **Every slash command**: `/model`, `/resume`, `/tree`, `/fork`, `/compact`, `/export`, `/settings` and the rest,
  rebuilt as proper dialogs. Extension commands, prompt templates and skills work natively.
- **Same sessions as the terminal**: `/gui` in terminal pi moves the session into Sway; terminal mode moves it back.

### 🖥️ Terminal mode: every coding agent in one window
Click **Terminal mode** and Sway shows a big tile for each coding CLI it finds on your PC. Click one (or press 1–9)
and it opens inside the app, in your current project folder.

| Detected automatically | | |
|---|---|---|
| pi | Codex CLI (OpenAI) | Claude Code (Anthropic) |
| OpenCode (SST) | Gemini CLI (Google) | Copilot CLI (GitHub) |
| Qwen Code | Cursor Agent | Crush (Charm) |
| Amp (Sourcegraph) | Droid (Factory) | Kimi CLI |
| Kilo Code | Cline | Auggie (Augment) |
| Goose (Block) | Aider | **+ any CLI you add** |

Sway searches your PATH plus the usual npm, bun, cargo, `.local`, WinGet, scoop, pnpm and Volta folders, so CLIs
show up even when your PATH is out of date. Anything else can be added with **Add a tool**.

### 🔁 Smart routing and automatic failover
- **Auto failover**: when a model hits a rate limit, a daily quota, runs out of credit, errors or refuses, Sway
  reroutes to the best-suited backup *immediately* (it skips pointless retries) and continues the task.
- **Knows when quotas reset**: it reads provider hints like *"refills at 00:00 UTC"* or *"resets in 2h"*, benches the
  model until then (even across restarts) and switches back automatically.
- **Shared quotas handled**: if a provider's free tier is used up, all of its free models are set aside together, so
  Sway doesn't waste time cycling through them.
- **Zero setup**: no backups configured? Sway uses the next best of your listed models.
- **Auto routes** (OmniRoute-style): Smart, Priority, Round-robin or Cheapest-first across a set of models.
- **Model filter**: pickers show free models and your subscription providers by default; paid per-token models sit
  behind a "Show all" switch, so you don't burn money by accident.

### 🔒 Private mode
- One click on **Private mode** (bottom left) and a **PIN keypad** appears. On first use you set a PIN and pick the
  models private mode may use.
- The whole app turns **red**, so you always know where you are.
- **Completely separate**: its own chats, its own Pi Brain vault, its own settings, prompt history and model list.
  Codex, Claude Code and OpenCode get their own private history folders too.
- **Private can see normal, never the reverse**: open a normal chat in private mode (it makes a private copy), and
  browse normal memory read-only.
- **Auto-lock** after idle time (default 15 minutes), Ctrl+Shift+L to lock now, lockout after repeated wrong PINs.
- The PIN is stored as a salted PBKDF2-SHA256 hash (210,000 iterations).

> The PIN keeps people out of private mode inside the app. Private files on disk are not encrypted.

### 🪄 Pi Brain: memory that improves itself
- When you tell the agent a result was bad, it fixes it and saves a **lesson**: what went wrong, how it was fixed and
  a rule for next time, as a note in an Obsidian vault.
- Before every prompt the most relevant lessons are retrieved (relevance, recency, quality, project) and given to the
  model.
- Lessons are rated, the proven ones are promoted to *Collective Wisdom*, and a "dream" pass decays and archives stale ones.
- Browse it all in an in-app **force-directed graph**, or open the vault in Obsidian.

### ✨ The details
- Dark, light or system theme · keyboard-first (Ctrl+K palette, Ctrl+L models, Ctrl+P cycle, Ctrl+N new chat)
- Session sidebar grouped by project · context-window meter · cost tracking
- Extension UI: dialogs, notifications, status bar entries, widgets
- `pi app` opens Sway in the current folder; plain `pi` still runs the terminal exactly as before

---

## How it works

```
 Sway (Rust, Tauri 2)                                   WebView UI (plain ES modules, no bundler)
 ├─ pi --mode rpc  ◄──────────── JSONL ─────────────►   chat, tool cards, palette, dialogs
 ├─ ConPTY pseudo-terminal ────────────────────────►    xterm.js: pi TUI, Codex, Claude Code, OpenCode, …
 ├─ tool detection (PATH + common install folders)      terminal-mode launcher
 ├─ attachments (images → base64, video → ffmpeg frames, text → inline)
 ├─ session index (~/.pi/agent/sessions)                sidebar, resume, tree, fork
 ├─ Pi Brain vault reader (Obsidian notes + [[links]])  memory graph
 └─ Private mode: PIN check, separate storage, env redirection for every child process
```

Sway drives pi through its official **RPC mode**, so every provider, model, extension, skill, prompt template and
MCP server you use in terminal pi works the same way here, with the same session files.

### Specs

| | |
|---|---|
| **Platform** | Windows 10 / 11 (x64). The code is cross-platform Tauri, but only Windows is tested today. |
| **Backend** | Rust 2021, Tauri 2, portable-pty (ConPTY) |
| **Frontend** | Vanilla ES modules, marked, DOMPurify, highlight.js, xterm.js |
| **Agent protocol** | pi RPC (JSONL over stdio) |
| **Memory** | Markdown notes in an Obsidian-compatible vault |
| **Security** | PBKDF2-HMAC-SHA256 PIN hash (RFC-tested, no extra crates), constant-time compare, timed lockout |
| **Telemetry** | None. Sway never phones home. |

### Connections

| Connects to | How |
|---|---|
| **pi coding agent** | spawns `pi --mode rpc`; companion extension adds `/gui`, `display` and `progress` tools |
| **Any model provider pi supports** | through pi (Anthropic, OpenAI, Google, OpenRouter, local models, custom providers) |
| **Codex, Claude Code, OpenCode, Gemini CLI, …** | runs the CLI you pick in an embedded pseudo-terminal |
| **Obsidian** | Pi Brain is a normal Obsidian vault; "Open in Obsidian" jumps straight to a note |
| **ffmpeg** (optional) | samples frames from attached videos |
| **Windows Terminal** (optional) | pop-out terminal hand-off |

---

## Install

**Requirements**
- Windows 10 or 11 (WebView2 is preinstalled)
- [Rust](https://rustup.rs) with the MSVC toolchain
- [Node.js](https://nodejs.org) and the pi coding agent: `npm i -g @earendil-works/pi-coding-agent`
- *Optional:* any other coding CLIs you want in terminal mode, ffmpeg, Obsidian

**Build and install (one double-click)**
```powershell
git clone https://github.com/k4riot/sway.git
cd sway
# double-click "Build and open Sway.cmd", or:
powershell -ExecutionPolicy Bypass -File .\install.ps1
```

The installer builds Sway, installs it to `%LOCALAPPDATA%\Programs\pi-app`, adds Start Menu and Desktop shortcuts,
installs the companion pi extensions, and adds a tiny `pi` shim so `pi app` opens Sway (every other `pi …` command
goes to your real pi, untouched). The first build downloads crates and takes a few minutes.

Remove everything with `uninstall.ps1`. Your pi sessions are never modified.

## Use it

| You want to… | Do this |
|---|---|
| Open Sway in a project | `pi app` in the folder, or the Sway shortcut and **Open folder** |
| Chat with pi | just type; Enter sends, or steers while pi is working |
| Run Codex / Claude Code / OpenCode | **Terminal mode** → click the tile |
| Move a terminal pi session into the GUI | type `/gui` in terminal pi |
| Go private | **Private mode** (bottom left) → PIN |
| Stop worrying about rate limits | nothing: auto failover is on by default |

---

## 💖 Support Sway

Sway is free and open source, and it always will be. If it saves you time or you just enjoy using it, you can support
development on **Patreon**:

<p align="center">
  <a href="https://patreon.com/k4riot"><img src="https://img.shields.io/badge/Become%20a%20patron-f96854?style=for-the-badge&logo=patreon&logoColor=white" alt="Become a patron on Patreon"></a>
</p>

It's completely optional, and Sway stays fully featured either way. Stars, bug reports and pull requests are just as
welcome. Thank you! 🙏

## Contributing

Issues and pull requests are welcome. See [docs/DEVELOPING.md](docs/DEVELOPING.md) for the architecture, module
map and the hard-won Windows gotchas. The UI runs in a plain browser against a mock backend (`ui/js/mock.js`), so you
can work on the interface without building the Rust side: serve `ui/` with any static server and open `index.html`.

```powershell
cd src-tauri
cargo test   # Rust unit tests (crypto vectors, private mode, sessions, tools)
cargo run    # debug build
```

## Credits

- [pi coding agent](https://github.com/badlogic/pi-mono), the agent Sway was built around
- [Tauri](https://tauri.app), [portable-pty](https://github.com/wez/wezterm/tree/main/pty), [xterm.js](https://xtermjs.org),
  [marked](https://marked.js.org), [DOMPurify](https://github.com/cure53/DOMPurify), [highlight.js](https://highlightjs.org)

Codex, Claude Code, OpenCode, Gemini, Copilot and the other tool names are trademarks of their respective owners.
Sway is an independent project, not affiliated with or endorsed by any of them. Terminal-mode tiles use simple
lettered badges, not the vendors' logos.

## License

[MIT](LICENSE) © 2026 k4riot
