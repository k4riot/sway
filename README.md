<p align="center">
  <img src="docs/hero.png" alt="Sway: every coding agent you use, in one beautiful desktop app" width="100%">
</p>

<p align="center">
  <a href="https://github.com/k4riot/sway/releases/latest"><img src="https://img.shields.io/github/v/release/k4riot/sway?style=for-the-badge&label=download&color=4cc3ff" alt="Download the latest release"></a>
  <img src="https://img.shields.io/badge/platform-Windows%2010%20%7C%2011-0b0c10?style=for-the-badge&logo=windows&logoColor=white" alt="Windows">
  <img src="https://img.shields.io/badge/built%20with-Rust%20%2B%20Tauri%202-0b0c10?style=for-the-badge&logo=rust&logoColor=white" alt="Rust + Tauri 2">
  <img src="https://img.shields.io/badge/license-MIT-0b0c10?style=for-the-badge" alt="MIT license">
  <a href="https://patreon.com/k4riot"><img src="https://img.shields.io/badge/support-Patreon-f96854?style=for-the-badge&logo=patreon&logoColor=white" alt="Support on Patreon"></a>
</p>

<h3 align="center">The free AI coding agent that never stops.</h3>

<p align="center">
Hit a rate limit? Sway switches to the next free model and keeps going. Chat runs long? It condenses the old part and
keeps going. Sway runs <b>pi, Claude Code, Codex, OpenCode and Gemini CLI</b> in one desktop app, and uses your
subscriptions, free models and local models together so you rarely pay a cent.
</p>

<p align="center">
  <a href="https://github.com/k4riot/sway/releases/latest"><b>⬇️ Download Sway for Windows</b></a> &nbsp;·&nbsp;
  <a href="#screenshots">Screenshots</a> &nbsp;·&nbsp;
  <a href="CHANGELOG.md">Changelog</a> &nbsp;·&nbsp;
  <a href="CODE_SIGNING_POLICY.md">Code signing policy</a> &nbsp;·&nbsp;
  <a href="https://patreon.com/k4riot">Support on Patreon</a>
</p>

<p align="center">
<b>1.</b> Download the installer &nbsp;→&nbsp; <b>2.</b> Run it (no admin needed) &nbsp;→&nbsp; <b>3.</b> Pick your models. That's it.<br>
<sub>Sway sets up everything it needs on first launch. Nothing else to install.</sub>
</p>

<p align="center">
  <img src="docs/demo.gif" alt="A free model hits its daily limit; Sway switches to another model and finishes the task" width="100%"><br>
  <sub>A free model runs out mid-task, Sway switches to the next model and finishes the job. (<a href="docs/demo.mp4">MP4</a>)</sub>
</p>

---

## 🆕 What's new

**Latest:** 👁️ **Live preview with click-to-edit** · ⏰ **Scheduled tasks** · 🆚 **Compare models**: one task on 2–4 models side by side, an AI judge, keep the best · 🎬 **Highlight reels**: one click turns a finished task into a short video to post · 🔀 **Automatic hand-off**: when Claude Code or Codex hits its usage limit in terminal mode, Sway carries
on with the same task in the chat · 🌙 **Night shift** · 🚀 **Quick start** · ♾️ **Chats that never end**: no more constant compacting on small models, and the full history stays
searchable · 📦 **One-click setup**: the installer now sets up Node.js and pi by itself · **1.0.0:** ♾️ **Autopilot**: switch it on, answer an in-depth interview about what you want, then walk away while
Sway builds, tests, looks at and keeps improving the work until you turn it off · ✅ every result is **checked against
what you asked** (and visual work is actually looked at) before it counts as done · ⚡ faster, right-first-time work ·
💬 questions appear right above the chat box, one click to answer · 🖱️ models drive your real mouse and keyboard ·
📐 works in any window size.
[Full changelog →](CHANGELOG.md)

<table>
  <tr>
    <td width="64%"><img src="docs/screenshots/live.png" alt="Live view next to the chat"></td>
    <td width="36%"><img src="docs/screenshots/live-panel.png" alt="Live view close-up: lead, router forks, tool lanes, advisor"></td>
  </tr>
  <tr>
    <td colspan="2">
      <b>📡 Live view</b>: watch the agent work. The lead model, every router decision (model picks, failovers,
      account switches), live lanes for search, grep, read, edit and shell, the advisor and a session log, all
      updating as it happens. Open it with <code>/live</code> or the header button.<br>
      <b>🧑‍🏫 Advisor</b>: a stronger model reviews the work before it's called done and steps in on repeated errors.
      It never writes code; your main model applies the advice.
    </td>
  </tr>
</table>

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/graph.png" alt="Knowledge graph of a project"><br><b>🕸️ Knowledge graph</b>: map any project with Graphify, then ask it questions</td>
    <td width="50%"><img src="docs/screenshots/accounts.png" alt="Several accounts for one provider"><br><b>👥 Multiple accounts</b>: switch accounts on limits, or take turns every prompt</td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/local-model.png" alt="Unlimited local model picked for your PC"><br><b>♾️ Never run out</b>: the best uncensored local model for your PC, set up in one click</td>
    <td><img src="docs/screenshots/plugins.png" alt="Plugins directory"><br><b>🧩 Plugins</b>: Claude's connectors, skills and plugins, for every model</td>
  </tr>
</table>

<p align="center"><a href="CHANGELOG.md"><b>See everything that changed →</b></a></p>

---

## Why Sway?

Terminal agents are powerful, but juggling five CLIs, five config folders and five rate limits gets old fast. Sway puts
them all behind one fast, native, good-looking app:

- 🔁 **Never stuck on a rate limit.** When a model hits a quota, runs out of credit or goes down, Sway switches to the
  next best model *on the spot* and picks up exactly where it stopped. It switches back when your model resets.
  Several accounts per provider, and an unlimited local model as the last stop.
- ♾️ **Chats that never end.** When a conversation outgrows the model, Sway condenses the oldest part between turns
  and keeps the full original searchable, so nothing is lost and you never hit "context full".
- 🧠 **A real GUI for pi.** Streaming markdown, styled tables, tool cards with live output and diffs, images and
  video inline, a step-by-step progress panel, and every slash command.
- 🖥️ **All your CLIs, one click away.** Terminal mode finds every coding agent installed on your PC and opens the one
  you pick in an embedded terminal, in your project folder.
- 📡 **See what it's doing.** The Live view maps the lead model, router decisions and tool activity in real
  time, and an optional advisor model reviews the work before it's done.
- 🕸️ **Understands your codebase.** A built-in knowledge graph (Graphify) of any project, explorable in the app
  and available to the agent.
- 🔌 **Connect anything in a minute.** A first-run screen to sign in with Claude, ChatGPT or Copilot subscriptions,
  paste keys for 14 popular providers, pick up local models from Ollama or LM Studio, or add any custom endpoint.
- 🧩 **Claude's plugins, with any model.** A Claude-style directory of connectors (Notion, GitHub, Figma, Stripe…),
  Anthropic's official plugins and your own Claude skills and MCP servers, installed in one click for *every* model.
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
    <td><img src="docs/screenshots/connect.png" alt="Connect providers: subscriptions and API keys"><br><b>Connect providers</b>: subscriptions and API keys</td>
    <td><img src="docs/screenshots/connect-local.png" alt="Local models and custom providers"><br><b>Local and custom models</b>: Ollama, LM Studio, any endpoint</td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/plugins.png" alt="Plugins directory: connectors"><br><b>Plugins</b>: a Claude-style directory of connectors (Notion, GitHub, Figma, Stripe…)</td>
    <td><img src="docs/screenshots/connections.png" alt="Plugins directory: skills"><br><b>Skills & workflows</b>: Anthropic's official plugins, your Claude ones, or any GitHub repo</td>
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

### 🚀 Quick start, then providers
The first time you open Sway, **Quick start** gets you to a first result in about a minute: sign in once with an
account you already have (**GitHub**, free with Copilot's free plan, or **Claude** or **ChatGPT**), then pick a
ready-made first task (a mini game, a personal website or a handy tool) and watch Sway build and open it.

Everything else lives on the **Connect providers** screen (Settings → Providers or `/providers`, or "More ways" on
Quick start):

- **Subscriptions**: sign in with **Claude Pro/Max**, **ChatGPT Plus/Pro** or **GitHub Copilot**. No API key needed.
- **API keys** for **Anthropic, OpenAI, Google Gemini, OpenRouter, xAI, Groq, Mistral, DeepSeek, Cerebras, Z.AI,
  Hugging Face, Fireworks, OpenCode Zen and Vercel AI Gateway**. Paste, Save, done. Each card links to the page where
  you create a key and shows how many models it unlocked.
- **Local models**: Sway scans for **Ollama, LM Studio, llama.cpp, vLLM and Jan** running on your PC and lists their
  models. Tick the ones you want and they're added as free models.
- **Custom providers**: any OpenAI-compatible, OpenAI Responses, Anthropic or Google endpoint, with your own base URL,
  key and model ids. Great for company proxies and self-hosted servers.

- **Gateways**: **MagmaRouter**, **Outrun** and **UnleashedAPI** cards, plus **Add any gateway** for any
  OpenAI-compatible service. One key loads the gateway's whole live model list into pi.
- **Multiple accounts**: every provider has an **Accounts** button. Save several sign-ins or API keys, then choose
  **Switch on limits** (stay on one, move on when it's out) or **Auto-cycle** (take turns every prompt).
- **Local brain**: press **Make it the brain** and the local model routes the work: for every task it picks the
  best of your models (subscriptions and free first, the strongest for hard work), moves to its next pick on
  limits or errors, and checks the result, handing poor work to another model to fix. Super simple things it answers
  itself, and when no other model can work it does the job.
- **Never run out**: under Local models, Sway reads your GPU, video memory and RAM and recommends the best
  uncensored (abliterated) model that fits, from a 2B up to Qwen 3.6 35B. One click installs Ollama, downloads
  it and registers it as `sway-local`, the final stop in failover.

Keys are written to pi's `auth.json` in your user folder and are only ever sent to that provider. Sway never shows a
saved key again, just its last four characters.

### 📡 Live view and Advisor
- **Live view** (`/live`, or the header button) docks a terminal-style panel beside the chat:
  - the **lead** model with its effort level,
  - the **router fork layer**: how many times this turn Sway picked a model, failed over or switched account,
  - **tool lanes** for search, grep, read, edit and shell, with counts, errors and status,
  - the **advisor** column with its last advice, and a colour-coded **session log**.
- **Advisor** (Routing → Failover → Advisor): choose a stronger model and when it steps in: *Review before done*
  (after a turn that edited files) and/or *Step in on repeated errors* (the same tool error twice). It reviews
  and advises; the lead applies the advice and verifies. One review per prompt keeps it cheap.

### 🕸️ Knowledge graph
Built on [Graphify](https://pypi.org/project/graphifyy/). Open it from the sidebar, `/graph` or Ctrl+Shift+G:
- **Install** in one click, then **build or update** a graph of the current project (no LLM needed, no tokens).
- Explore it as a force-directed map coloured by community, search nodes, open details and jump to the file.
- **Ask / Path / Explain** the graph, and read its report (god nodes, surprising connections).
- Optional **auto-update on every commit**. pi gets the Graphify skill and knows when a graph exists.

### 🧩 Plugins: connectors, skills & workflows
One **Plugins** page, laid out like Claude's directory: search, **All / Connectors / Skills** tabs and an **Add** menu.
It brings Claude's ecosystem into Sway so it works with every model you use:

- **Connectors**: official hosted MCP servers in one click: Notion, GitHub, Linear, Figma, Canva, Stripe, Supabase,
  Sentry, Vercel, Hugging Face, Intercom, Attio, Amplitude, Buildkite, Context7, DeepWiki and more, plus local ones
  (Playwright, Filesystem, Memory). Sign-in opens in your browser the first time pi uses one.
- **Popular workflows**: read live from Anthropic's official [claude-plugins-official](https://github.com/anthropics/claude-plugins-official)
  marketplace, plus collections like [Superpowers](https://github.com/obra/superpowers). Installing adds the plugin's
  skills (as pi skills), slash commands (as `/` prompt templates) and MCP servers.
- **From your Claude**: the Claude Code plugins, personal skills and MCP servers already on your PC (Claude Desktop and
  Claude Code), one at a time or **Add all**.
- **Add** → a custom connector (URL or command), any skill or plugin from GitHub (`owner/repo`), or a **pi package**
  (`npm:…` / `git:…`, browse [pi.dev/packages](https://pi.dev/packages)).

Everything lands in pi's own folders (`skills/`, `prompts/`, `mcp.json`), so it works in the GUI and in Terminal
mode, and private mode keeps its own set.

### 🎭 Per-model instructions
In **Routing → Models**, every model has an **Instructions** button. Write how that model should talk, the role or
skills it should use, or a character to play, and it's added to the system prompt whenever that model answers, from
the first message of every chat. Other models never see it, and it follows the model through automatic failover.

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

**🔀 Automatic hand-off.** When a CLI prints that it hit its usage limit ("Claude usage limit reached", "You've hit
your usage limit", quota exceeded…), Sway shows a short countdown and then carries on with the same task in the chat,
where routing can use every model you have. It hands over that agent's own conversation (Sway reads Claude Code's and
Codex's session files for the folder) plus the last screen of the terminal, and the next model checks `git status`
and the diff before continuing, so a half-finished edit isn't trusted blindly. **Stay here** cancels it, the
**Hand off** button does it any time, and the switch on the Terminal mode screen turns it off.

### ♾️ Autopilot: hand it the whole job
- **One switch** next to the Sway logo. Describe what you want and Sway **interviews you in depth** first, one
  clickable question at a time: the goal, every feature, your quality bar, look and feel, tech, performance, edge cases
  and how it will be tested. It writes all of it to a spec in your project.
- **Then you can leave.** It builds to the spec, writes and runs tests, runs the app and looks at it, and fixes what
  looks or behaves wrong.
- **It never stops on its own.** Each round it audits the work against the spec like a demanding reviewer and makes
  the most valuable improvements. A question it asks while you're away picks the recommended answer after a short
  countdown (you choose how long, or have it wait for you).
- **Turn it off** and it finishes into a final result: nothing half-done, all tests passing, a README, a summary.

### 🌙 Night shift: it keeps working while you sleep
Line up tasks in the queue, switch on **Night shift** (or type `/nightshift <task>`) and go to bed. When every model
runs out of quota, Sway doesn't stop: it reads when each provider's limit resets, waits for the first one, and picks
the task up exactly where it stopped. It keeps the PC awake while work is waiting, moves on without waiting for your
sign-offs, and leaves a **morning report**: what got done, what needs your review, which models did the work and what
it cost (usually **$0 extra**, because free models and your subscriptions come first).

### 👁️ Live preview: click anything to change it
Click the preview button (or `/preview`) and your app runs right next to the chat: Sway starts its dev server
(`npm run dev`, pnpm, yarn, bun…) or serves a plain HTML site, with hot reload. Click **Pick**, click any element on
the page and say what should change ("make this bigger and green"): the agent gets the element's text, selector,
size and styles and finds it in your code. Build errors and page errors show up as a red badge with **Fix it**,
which hands the error and the dev server output to the agent. Phone and tablet sizes are one click away.

### 🔍 Review, pull requests and issues
Click the branch badge (or `/review`) to see every change since the last commit, file by file. Click any line to
leave a comment, then send all your comments to the agent to address. **Commit** or **Open pull request**: Sway makes
a branch, commits, pushes and opens the PR with the GitHub CLI, description filled in. `/issue 42` (or a link) hands
a GitHub issue to the agent, which reproduces and fixes it, and the pull request closes the issue.

### ⏰ Scheduled tasks: recurring jobs on autopilot
Type `/schedule every weekday at 9am: run the tests and fix anything that fails`, or open **Schedules** in the queue.
Sway understands plain English (every morning, every night, every Monday 10am, every 3 hours…), runs each task in its
own folder through the queue, unattended, with routing and failover, and a run missed while Sway was closed happens
once when you open it. On Windows it can open itself when you sign in, and with Night shift on, scheduled work waits
out quota limits instead of failing.

### 🆚 Compare models: keep the best version
Not sure which model will do a task best? Click the compare button next to the chat box (or type `/compare <task>`),
tick 2 to 4 models and start. Each one does the whole task in its own copy of your project, side by side, live.
When they finish you see what each changed (files, lines, the full diff, its own summary), another model judges the
anonymous versions and picks one with a short reason, and you click **Keep this one**: only that version's edits land
in your project, with a rewind point first. Your project isn't touched until you choose.

### 🎬 Highlight reels: post what you built
When a task finishes, click **🎬 Make a reel** on the "Finished" line (or type `/reel`). Sway turns the chat into a
~25-second video: your prompt typing out, every file it edited and command it ran ticking past, the result (the last
screenshot, or the biggest change as code) with the tests that pass, a receipt (time, files, lines, what it cost),
and an end card. Pick **vertical 9:16** for TikTok, Shorts and Reels or **wide 16:9** for X and YouTube, copy the
ready-made caption, and click **Save video**: an MP4 lands in `Videos/Sway`. It's recorded inside the app (no
ffmpeg, no upload, no account) with a small Sway watermark.

### ✅ Checked before it counts as done
- Every result is checked against **what you actually asked**, not just whether it compiled. Work that's unfinished,
  skipped an install, hid an error or was never looked at goes back automatically (to the same model, then a stronger
  one), and you get a simple **Yes / No** at the end. Say No and Sway asks what's wrong and who should fix it.
- The quick checks need no AI at all, so they run on every task even without a local model.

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
- Session sidebar grouped by project, with a right-click menu: **Rename, Share as HTML, Fork, Delete**
- Context-window meter · cost tracking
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
| **Any model provider pi supports** | through pi (Anthropic, OpenAI, Google, OpenRouter, xAI, Groq, Mistral, DeepSeek, …), set up in the Connect screen |
| **Local model servers** | Ollama, LM Studio, llama.cpp, vLLM, Jan (OpenAI-compatible API on localhost) |
| **Codex, Claude Code, OpenCode, Gemini CLI, …** | runs the CLI you pick in an embedded pseudo-terminal |
| **Obsidian** | Pi Brain is a normal Obsidian vault; "Open in Obsidian" jumps straight to a note |
| **ffmpeg** (optional) | samples frames from attached videos |
| **Windows Terminal** (optional) | pop-out terminal hand-off |

---

## Install

### Option 1: the installer (easiest)

1. Download **`Sway_x.y.z_x64-setup.exe`** from the [latest release](https://github.com/k4riot/sway/releases/latest) and run it.
   It installs for your user only, so no admin rights are needed. Until the installer is code-signed, Windows
   SmartScreen may say it "protected your PC": click **More info → Run anyway**. The code is all here to read.
2. Open Sway. The first time, it sets up the free pi coding agent for you (and a private copy of Node.js if you don't
   have it) in a small window. It takes about a minute and changes nothing else on your PC.
3. Sway opens on **Quick start**: sign in once (GitHub works free), pick a first task, and watch it build.

Sway installs and updates its pi extensions by itself on every launch, so `/gui` in terminal pi works straight away.

### Option 2: build from source

**Requirements**
- Windows 10 or 11 (WebView2 is preinstalled)
- [Rust](https://rustup.rs) with the MSVC toolchain
- [Node.js](https://nodejs.org) and the pi coding agent: `npm i -g @earendil-works/pi-coding-agent`
- *Optional:* any other coding CLIs you want in terminal mode, ffmpeg, Obsidian

**Build and install (one double-click)** (this also adds the `pi app` shortcut command)
```powershell
git clone https://github.com/k4riot/sway.git
cd sway
# double-click "Build and open Sway.cmd", or:
powershell -ExecutionPolicy Bypass -File .\install.ps1
```

On first launch Sway opens on **Quick start**: one sign-in and a ready-made first task. Subscriptions, API keys and
local models are on the **Connect providers** screen ("More ways").

The installer builds Sway, installs it to `%LOCALAPPDATA%\Programs\pi-app`, adds Start Menu and Desktop shortcuts,
installs the companion pi extensions, and adds a tiny `pi` shim so `pi app` opens Sway (every other `pi …` command
goes to your real pi, untouched). The first build downloads crates and takes a few minutes.

Remove everything with `uninstall.ps1`. Your pi sessions are never modified.

### Option 3: let a coding agent build it from source

Paste this into any coding agent that can run commands on your PC (Claude Code, Codex CLI, pi, OpenCode, Gemini CLI, …).
It installs everything, builds Sway and opens it on the **Connect providers** screen, ready for you to add your keys:

```text
Install and launch Sway (https://github.com/k4riot/sway) on this Windows PC.

1. Check for these and install only what's missing, using winget. Tell me before each install:
   - Git:            winget install --id Git.Git -e
   - Rust (MSVC):    winget install --id Rustlang.Rustup -e   then run: rustup default stable-msvc
                     If linking fails with "link.exe not found", install Visual Studio Build Tools with the
                     "Desktop development with C++" workload: winget install --id Microsoft.VisualStudio.2022.BuildTools -e
   - Node.js LTS:    winget install --id OpenJS.NodeJS.LTS -e
   - pi agent:       npm install -g @earendil-works/pi-coding-agent
   Open a new shell after installing so PATH changes apply.
2. Clone the app:    git clone https://github.com/k4riot/sway.git "$HOME\sway"
3. Build + install:  cd "$HOME\sway"; powershell -ExecutionPolicy Bypass -File .\install.ps1
   The first build downloads crates and takes a few minutes. If it fails, read the error, fix the cause and re-run.
4. Launch it:        Start-Process "$env:LOCALAPPDATA\Programs\pi-app\pi-app.exe"
5. Sway opens on its "Welcome to Sway" (Connect providers) screen. Stop there and tell me it's ready.
   Do NOT enter, ask for, or handle any API keys yourself. I'll add my keys, subscriptions and local models there.
```

<details>
<summary><b>Prefer to do it yourself?</b></summary>

```powershell
git clone https://github.com/k4riot/sway.git
cd sway
powershell -ExecutionPolicy Bypass -File .\install.ps1   # or double-click "Build and open Sway.cmd"
```
Requirements are listed under [Install](#install).
</details>

## Use it

| You want to… | Do this |
|---|---|
| Open Sway in a project | `pi app` in the folder, or the Sway shortcut and **Open folder** |
| Chat with pi | just type; Enter sends, or steers while pi is working |
| Run Codex / Claude Code / OpenCode | **Terminal mode** → click the tile |
| Move a terminal pi session into the GUI | type `/gui` in terminal pi |
| Go private | **Private mode** (bottom left) → PIN |
| Add or change API keys | Settings → **Providers**, or type `/providers` |
| Add connectors, skills and Claude plugins | **Plugins** in the sidebar, or `/plugins` |
| Give a model its own personality or rules | Routing → Models → **Instructions** |
| Stop worrying about rate limits | nothing: auto failover is on by default |
| Use several accounts for one provider | Providers → **Accounts** on that provider |
| Work through a list of tasks overnight, through quota limits | `/nightshift <task>`, or Queue → **Night shift** |
| Split a big task across several models at once | Type it, then press the parallel agents button (or `/swarm <task>`) |
| Undo what the agent did | Hover your message → **Rewind** (or `/rewind`) |
| See what each model did and saved | `/stats` (brain stats) and `/usage` (usage meter) |
| Talk instead of typing | The mic button or Ctrl+Shift+Space |
| Start from Anthropic's starter repos | Plugins → **Starter kits** |
| Let a local model route every task | Providers → Local models → **Make it the brain** |
| Get an unlimited local fallback | Providers → Local models → **Install Ollama and the model** |
| Watch the agent work | `/live` or the Live button in the header |
| Have a second model review the work | Routing → Failover → **Advisor** |
| Map and query your codebase | **Knowledge graph** in the sidebar, or `/graph` |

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
node --test tests/*.test.mjs   # UI logic: routing, the quality check, Autopilot, output handling
cd src-tauri
cargo test   # Rust unit tests (crypto vectors, private mode, sessions, settings, tools)
cargo run    # debug build
```

Open `ui/index.html?mock=1` from a static server to click through the whole interface with sample data.

## Credits

- [pi coding agent](https://github.com/badlogic/pi-mono), the agent Sway was built around
- [Graphify](https://pypi.org/project/graphifyy/) for the knowledge graph, [Ollama](https://ollama.com) for local models
- [Tauri](https://tauri.app), [portable-pty](https://github.com/wez/wezterm/tree/main/pty), [xterm.js](https://xtermjs.org),
  [marked](https://marked.js.org), [DOMPurify](https://github.com/cure53/DOMPurify), [highlight.js](https://highlightjs.org)

Codex, Claude Code, OpenCode, Gemini, Copilot and the other tool names are trademarks of their respective owners.
Sway is an independent project, not affiliated with or endorsed by any of them. Terminal-mode tiles use simple
lettered badges, not the vendors' logos.

## Code signing policy

Free code signing provided by [SignPath.io](https://about.signpath.io), certificate by
[SignPath Foundation](https://signpath.org) (application pending). Who builds, reviews and approves releases, and
what Sway sends where: [CODE_SIGNING_POLICY.md](CODE_SIGNING_POLICY.md).

## License

[MIT](LICENSE) © 2026 k4riot
