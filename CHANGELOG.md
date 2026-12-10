# Changelog

All notable changes to Sway. The newest changes are at the top.

## Unreleased

### Added
- **Bypass mode for the safety guard** (`/guard`, or the 🛡️ badge in the status bar while it's on). Sway only stops
  to ask when it truly matters: deleting outside the project or whole drives, formatting disks, force-pushing to
  main, dropping databases, piping internet scripts into a shell, publishing, committing secrets and system files.
  Cleanup inside the project just runs. Set it everywhere or per project; team policy still applies.
- **End-to-end tests in CI** with the real pi agent, a scripted model and the guard, on Windows and Linux.

### Changed
- Guard questions are a proper "Hold on — check this first" card with the exact command; Block is the default.

### Fixed
- Blocking a command no longer makes the quality check tell the agent to "fix" it (which nudged it to work around
  you), and the Finished line says "you blocked a command" instead of "some tools failed".
- The branch badge no longer runs under the toolbar on narrow windows.

## 1.2.0 · 2026-12-09

### Added
- **Compare models.** Run one task on 2–4 models at once (the new button next to the chat box, or `/compare`). Each
  works in its own copy of the project, side by side and live. When they're done you get each version's files, line
  counts, full diff and summary; another model judges the anonymous versions and picks one with a reason (switchable),
  and **Keep this one** brings only that version into your project, after a rewind point.

- **Scheduled tasks.** `/schedule every weekday at 9am: run the tests and fix anything that fails` (or **Schedules**
  in the queue). Plain-English rules (daily, weekdays, a day of the week, every few hours, "every morning/night"),
  each in its own folder; a due task goes through the queue unattended. Runs missed while Sway was closed happen once
  when it opens (within 12 hours). Optional on Windows: open Sway when you sign in.

- **Live preview with click-to-edit.** Your app runs next to the chat (dev server or static site, behind a small
  local proxy with hot reload). Pick any element and say what to change; build and page errors get a Fix it badge;
  phone/tablet sizes; static sites reload after edits.
- **Review and pull requests.** `/review` (or click the branch badge): every change since the last commit, file by
  file; click any line to comment and send the comments to the agent; commit; or **Open pull request** (new branch,
  commit, push and PR with the GitHub CLI, description filled in). `/issue 42` hands a GitHub issue to the agent and
  the pull request then closes it.
- **Phone remote.** `/phone` shows a QR code: on the same Wi-Fi, your phone sees what Sway is doing, the latest
  messages and the queue, can send a task or add to the queue, answer a sign-off and stop a run. Off by default;
  the link carries a random key.
- **Telegram.** `/telegram`: connect your own bot (from @BotFather) and control Sway from anywhere: send a task,
  /status, /stop, /queue. It messages you when a task finishes, fails or needs you. Only the paired chat is obeyed;
  the token stays on this PC and never appears in the process list.
- **Mac and Linux:** Night shift keeps the computer awake (caffeinate / systemd-inhibit) and "open Sway when I sign
  in" works (LaunchAgent / XDG autostart).
- **Sway from other tools.** `/mcp`: an MCP server so Claude Code, Cursor, Codex or Claude Desktop can hand Sway
  tasks and check on them (`sway_status`, `sway_run_task`, `sway_queue_task`, `sway_stop`), with the config to paste.
  From a script or shortcut: `sway --task "fix the build"` (add `--queue` to queue it).
- **Replays.** `/replay` saves the chat as one HTML file that plays it back step by step (prompt, tool steps,
  answers) in any browser, with keys, emails and your user name removed.
- **Linked folders.** In `/project`, link other projects (say the backend for this frontend): the agent is told it
  may change them too, and the safety guard treats them as part of the project.
- **Game dev mode** (Unity, Unreal, Godot, Roblox, web games) and ready-made schedules (morning test run, nightly
  dependency update, weekly docs refresh, weekly code health).
- **Portable mode.** A file named `portable` next to Sway keeps all of Sway's and pi's data in a `data` folder beside
  it, for a USB stick.
- **Share image.** The highlight reel window can copy a still image of the result card for posts.
- **Work modes.** One click (the Mode chip by the chat box, or `/mode`): **App builder** for people who don't code
  (plain words, always shows the result), **Learning** (explains each step, ends with an exercise), **Bug hunter**
  (failing test first, then the fix and the proof), **Data** (real numbers from your files, charts, cleaned copies)
  and **Docs**. `/readaloud` reads replies aloud; `/deploy` puts the project online and returns the public link.
- **Trust and money.** Secrets guard (.env, keys), monthly audit log, organisation `policy.json`, a monthly budget
  for pay-per-token models (switches to free at 100%), a per-task cost estimate, a leaderboard of the models that do
  best on your work, and a weekly recap.

### Improved (lots of small things that add up)
- **Chat:** `@` attaches a project file · Ctrl+F finds text in the chat · pin messages or selections to the top ·
  select text to Explain / Ask about it · one-click prompts after pasting a screenshot · retry any reply with
  another model · Continue after a stop · replies show the model's real name.
- **While it works:** "editing app.ts · 1m 12s" in the status bar · Working / Done / Needs you in the window title
  and a new tray icon · a soft chime when a long task finishes while you're elsewhere · a nudge to switch when a
  model goes silent · the context meter says plenty of room / filling up / nearly full.
- **Safety:** Sway asks before risky commands (rm -rf, force-push, reset --hard, dropping tables, curl | sh,
  publishing) and before edits outside the project · each finished task shows the files it changed with Undo ·
  a git branch badge with the uncommitted file count.
- **Settings:** Ctrl+K finds any action · Ctrl+/ shortcut sheet · `/project` for a per-folder model and AGENTS.md
  instructions · high contrast theme, font choice, compact layout · export / import settings (never keys) ·
  the window remembers its size and position · Esc closes panels consistently.
- **Sidebar:** star and archive chats, filter by Starred / This folder / This week · status dots (done, problem,
  waiting for you) · tidier chat titles.
- **When things go wrong:** errors in plain words with the button that fixes them (sign in again, use another
  model, compact, retry) · one automatic retry for network blips · `/report` copies a scrubbed problem report and
  opens GitHub.
- **First run and start-up:** starter tasks that fit the project (Rust, web, Python, Unity, Unreal, Godot, Roblox…)
  · a progress bar while pi is set up · a "What's new" card after updates · a disk-space check before downloading
  local models · the window shows its content before pi has finished starting.

## 1.1.0 · 2026-12-08

### Added
- **Quick start: a first win in about a minute.** The first screen after install is no longer a wall of providers
  and a six-step tour. Sign in once with an account you already have (GitHub, free with Copilot's free plan, or a
  Claude or ChatGPT subscription), and Sway picks a good model from it and offers three ready-made first tasks (a
  mini game, a personal website, a handy tool) that it builds in a fresh project folder and opens for you. API keys,
  gateways and local models are one click away ("More ways"); the full tour is still `/setup`.
- **Night shift: the queue keeps going through quota limits.** Turn it on in the queue (or `/nightshift <task>`).
  When every model is out of quota, the current task waits for the first reset (Sway reads the reset times from the
  providers' errors) and then carries on where it stopped, instead of failing. Sway keeps the PC awake while work is
  waiting (switchable), picks a night shift back up after a restart, and finishes with a morning report: tasks done,
  to review and needing attention, how long it waited, which models did the work, and the extra cost (pay-as-you-go
  keys only; free models and subscriptions count as $0).

- **Automatic hand-off between agents.** When Claude Code, Codex, Gemini CLI or another CLI in terminal mode says it
  hit its usage limit, Sway counts down a few seconds and carries on with the same task in the chat, using any model
  you have. It hands over the agent's conversation (read from Claude Code's and Codex's own session files, in
  private mode from their private copies) and the last screen of the terminal, and tells the next model to check the
  real state of the files first. "Stay here" cancels it; a **Hand off** button in the terminal bar does it on demand;
  a switch on the Terminal mode screen turns it off. Hand-off chats are titled after the task (↪ …).

- **Highlight reels.** One click on a finished task (the 🎬 button on the "Finished" line, or `/reel`) turns it into
  a ~25-second video: the prompt, the files edited and commands run, the result with passing tests, a receipt of
  time, files, lines and cost, and an end card. Vertical 9:16 or wide 16:9, a ready-to-paste caption, saved as an
  MP4 in `Videos/Sway`. Recorded in the app with no ffmpeg or upload; includes a small Sway watermark.

### Fixed
- An unattended queue no longer hangs when no model is available at all: the task is marked as needing attention
  (or, with Night shift, waits for the reset).

## 1.0.1 · 2026-12-07

### Fixed
- **No more constant compacting.** pi sized its compaction for 200K+ models (keep the newest 20K tokens, leave 16K
  free). On a 32K or 40K model (free tiers, the local brain) that meant either compacting every turn or not being
  able to compact at all, so long chats ended in "Context overflow recovery failed". Budgets now scale with each
  model's window, and Sway condenses older messages between turns, before the window overflows, even halfway
  through a long task. Your own per-model settings in `settings.json` still win.
- **The router no longer shrinks your chat.** Picking or failing over to a model too small for the conversation so
  far used to compact the history away for every model after it. Routes, the local brain and failover now prefer
  models the chat fits (with room to grow), and move to a bigger one when it outgrows the current model.

### Added
- **One-click setup.** The first time Sway opens without pi, it sets everything up by itself: a portable copy of
  Node.js if you don't have one (no admin rights, nothing installed system-wide) and the pi coding agent. Sway starts
  on its own when it's done.
- **Nothing is lost when a chat is condensed.** The model gets a `recall_chat` tool that searches the full original
  history (pi keeps every message), so exact code, errors and instructions from earlier come back on demand.
- **Better summaries.** History too long for one summary is summarized in parts, on a model that can hold it: the
  current one if it's big enough, otherwise a free or subscription model with a large window (in private mode,
  only your private models). A task still in progress keeps your request word for word.
- Condensing is quiet: a short "Condensing older messages…" status and a divider you can expand, no warnings.

## 1.0.0 · 2026-12-06

A full test-and-polish pass over the whole app: every screen clicked through and checked at several window sizes,
the risky code reviewed, and an automated test suite added so these stay fixed.

### Added
- **Private mode: uncensored models first.** Abliterated and uncensored models (recognised by name, or moved by
  hand in Settings → Private mode) get every chance first, strongest first. Your smartest normal models take over
  only once all of them have failed, refused or had their work sent back by the quality check, and Sway says when
  it switches. Private mode starts on the strongest uncensored model. Settings show both tiers in the order they're
  tried; click a model to move it, or switch the whole thing off.
- **Private mode has everything normal mode has, kept separate.** Superpowers and CLI-Anything are now set up in
  private mode too (and anything installed later in normal mode reaches it). The task queue, model stats, rewind
  snapshots, project memory and the built-in browser's profile (sign-ins, cookies, history) each have their own
  private copy.
- **Autopilot settings.** Choose how long Autopilot waits before answering its own questions (30 s, 1 min, 3 min, or
  wait for you), and optionally a number of rounds after which it wraps up by itself (never, by default).
- **Quality checks without a local model.** Sway's instant checks (claiming a sandbox, skipping an install, hiding
  tool errors, visual work nobody looked at) now run on every task, even with the local brain off. Work that fails
  them goes back to the model, at most twice, before you're asked.
- **A higher bar for every model.** Code must be normally formatted and readable (never crammed onto long lines);
  the hard cases a field is known for get tested (tall stacks and fast objects in physics, rounding in money,
  malformed input in parsers, tiny and huge windows in UIs); and features the request implies aren't written off as
  "limitations".
- **Automated tests.** 35 tests for routing, private mode, the quality check, Autopilot and output handling, plus Rust tests that
  every setting survives a restart. CI runs them and type-checks the pi extensions on every change.

### Fixed
- **Private mode leaked into normal mode.** Tasks queued in private mode (with their full text) showed in normal
  mode's queue, private usage counted in normal mode's stats, and project memory and the browser profile were shared.
  Each is now separate.
- **Models your account can't use were retried again and again** (e.g. "gpt-5.5-pro is not supported when using
  Codex with a ChatGPT account"). They're now skipped for a day, longer if it keeps happening, and the chat says why.
- **Model strength was misjudged:** every Gemini model was treated as a small "mini" model, Dolphin models were
  scored as Phi, and a model's size (8B vs 70B) was ignored. Routing now ranks them properly.
- **The sidebar could start hidden** after the narrow-window change, depending on startup timing.
- **Pressing Esc to close a panel stopped the running task.** Esc now closes the open panel or drawer first, and only
  stops a task when there's nothing left to close.
- **The quality check sent good work back.** Mentioning containers, cross-compiling or that "X is not installed" (as
  part of the feature) counted as a failure, and words like "style", "design" or "app" demanded a screenshot for
  non-visual work. Each rule now matches only what it's meant to catch. It also used to miss "sandboxed".
- **Progress and Live panels covered the answer.** They now share one slot (opening one closes the other), the chat
  and the chat box move aside to make room when the window is wide enough, and Esc closes them.
- **Small windows.** Panels ran off the left edge and the sidebar squeezed the chat to a sliver. Below 760 px the
  sidebar now slides over the chat when opened and closes after you pick something; panels fit the width.
- **Autopilot settings were lost on restart** (the settings file dropped them). They're now saved.
- **Sway's own follow-up prompts** (retries, hand-offs, advisor) appeared as if you'd typed them. They're now a
  compact line you can expand.
- **Sign-off card:** the Yes and No buttons no longer split onto separate lines in a narrow chat.
- **Queue:** "Queued" notifications no longer cover the drawer's task box, and notifications sit beside an open
  drawer instead of over it.
- **Session tree** previews show plain text instead of raw Markdown tables and symbols.
- **Knowledge graph:** the community chips in the header can be scrolled instead of being cut off.
- **Empty chat:** the suggestions sit in a tidy 2 × 2 grid ("Make it faster" replaces "Compare options").
- **Route notes** keep their label on one line instead of wrapping word by word.
- **Building on a nearly full drive** failed minutes in with "no space on device" buried in compiler output. The
  installer now checks first, and if the drive is short of space it builds on your local drive with the most room
  instead (it says which). Only if no drive has about 6 GB free does it stop, with what to do.
- Removed dead code in the account screen, two unused variables and a compiler warning.

## 0.9.0 · 2026-12-03

### Added
- **Autopilot.** A switch next to the Sway logo. Turn it on and describe what you want:
  1. Sway interviews you in depth, one clickable question at a time (usually 12 to 25), about the goal, every
     feature, the quality bar, look and feel, tech, performance, edge cases and how it'll be tested, then writes
     it all to `.sway/spec.md`.
  2. It tells you that you can leave, then builds to the spec, tests it, runs it and looks at it.
  3. It never stops on its own. Each round it audits the work against the spec like a demanding reviewer,
     fixes and improves the most valuable things, verifies them, and logs it in `.sway/autopilot-log.md`.
     Any question it asks while you're away picks the recommended answer after 60 seconds.
  4. Turn it off and it finishes the round it's on, then does a final pass: nothing half-done, all tests and
     the build passing, a README with how to run and use it, and a summary. Then you get the usual sign-off.
  Pressing Stop pauses it until you send a message; repeated provider errors pause it with a notification.

### Changed
- **Faster, and right the first time.** Every model now works to a time budget (a self-contained program like a
  physics engine with a demo: about 5 to 10 minutes), settles the design before typing and writes whole,
  correct files, batches independent steps, typechecks and tests each module right after writing it (so
  mistakes are caught while small), checks unfamiliar APIs instead of guessing, and fixes root causes once.
- **Superpowers is used in proportion.** Design documents, plan files and approval stops are only for big
  changes to large codebases, multi-session work, or when you ask for a design or plan. Everything else goes
  straight to building, with tests written alongside the code.
- **Questions appear just above the chat box** instead of covering the whole window. Click an answer or press
  1–5, type your own, or press Esc to skip; several questions come one at a time. Pop-out windows still use a
  centred card.
- **Sway asks only when it's needed.** Models now ask only when the answer changes what you get (scope, look,
  accounts, money, anything irreversible). Process choices (worktrees, branches, execution style, "shall I
  continue?") get a sensible default, named in one line, and the work keeps going.
- **Models know they control your PC.** Every model is told it drives your real mouse, keyboard and screen
  through the computer tool, and to open, click, run and check things itself rather than telling you to.

### Added
- **Visual work must be seen.** For apps, games, pages, demos and UI, the quality check now sends work back if
  nobody ran it and looked at it (a screenshot through the computer or browser tool). Models are told to use
  it like you would and fix anything that looks or behaves wrong.
- **Real tests for numeric work.** The quality check fails physics, maths, finance or parser work whose tests
  only prove it runs, not that the results are right (invariants, edge cases, long runs).

### Fixed
- **Browser tool: `wait`.** Models expect to wait for a page (a number of milliseconds, or until an element
  appears) and got a validation error instead. It's now an action.
- **Download and progress bars print once.** Output where a program prints a new line for every progress step
  (Playwright's browser download, pip, npm and others) now shows as one line that updates in place, like a
  real terminal. Carriage-return redraws are handled the same way.
- **Hand-offs after an instant failure.** If a model failed before doing anything, the next model was told to
  "pick up where it stopped" and went hunting for work that didn't exist. It's now told to start from the
  beginning, with your request included; when there was real progress it's told to check what's done first.
- **Models without credits kept getting picked.** A model that fails with "credits required" or a used-up quota
  is benched for longer each time it happens again (6h, 12h, 24h, up to 3 days), so it stops costing a turn
  every few hours. It's lifted as soon as that model works again.

## 0.8.3 · 2026-12-03

### Fixed
- **Python install in the self-test.** Fix now installs Python 3.13 for your user (not 3.12), so it works even
  when Windows still has a broken 3.12 registered whose files are gone (winget then refuses to reinstall
  it with "already installed"). CLI-Hub then installs with that Python.

## 0.8.2 · 2026-12-03

### Fixed
- **Ollama starts with Sway.** If it's installed but not running, Sway starts it as it opens (the tray app on
  Windows, or `ollama serve`), waits for it, then refreshes the models, so the local brain and the local model
  are ready. The self-test checks it too and starts it if needed.
- **Self-test: "pi has no models" and "brain not available" right after opening.** It read the model list
  before Sway had loaded it. It now loads the list first (waiting for pi if it's still starting) and reports
  Ollama separately, so the brain line says what's actually wrong.
- **Self-test: CLI-Hub's Fix installs Python first** when it's missing, then CLI-Hub, in one window. Install
  windows reload PATH between steps so the second step finds what the first installed.
- **Updates: "couldn't reach GitHub" when there are simply no releases yet.** Sway now tells the two apart
  and says you're on the latest version built from source.

## 0.8.1 · 2026-12-03

A full check of every screen and command in dark and light themes and in a small window.

### Fixed
- **Side panels on small windows.** Activity and Queue no longer squeeze the chat into a strip: below about
  1040 px they float over it, and on wider screens they size to the window.
- **Header with a panel open.** The chat title stays readable (it used to shrink to one letter): the folder
  chip hides and the header buttons turn into icons when space is tight.
- **Window could scroll by itself**, pushing the top bar off-screen at smaller sizes.
- **Escape closes** the Activity and Queue panels.
- **Brain stats** says "none yet" instead of "0% of 0 tasks" before any task is recorded.
- The message box says "Ask Sway anything".

### Improved
- **Settings → Sway**: the local brain, notifications, the sign-off question, project memory, the queue's
  options, and buttons for the self-test, guided setup and checking for updates, all in one place.
- CI runs on current GitHub Actions (Node 22/24); unused code removed.

## 0.8.0 · 2026-12-03

### ✨ Highlights
- **Guided setup.** The first time you open Sway (or any time with `/setup`): what Sway learned about your PC,
  the self-test with one-click fixes, accounts and the local brain, browser sign-ins, the built-in workflows,
  and notifications.
- **Self-test** (`/doctor`). Checks every part of Sway on your PC and says how to fix anything broken: pi,
  Sway's extensions and any load errors or tool conflicts, Node.js, Git, Python, Superpowers, CLI-Anything,
  CLI-Hub, the AI browser (opens a real page), PC control (compiles and pings the helper), the PC scan, your
  models and private-mode list, the local brain (round-trip), pop-out windows, notifications and updates.
  Missing tools install with one click (winget), workflows reinstall in place.
- **Desktop notifications.** When you're in another app or a game, Sway tells you when a task is done, ready
  for your sign-off, asks a question or needs a sign-in, fails, or the queue finishes, and flashes its taskbar
  button. Quiet while you're looking at Sway; choose which ones in setup.
- **Project memory** (`/memory`). Sway remembers each project: your conventions and preferences, decisions,
  lessons, what you approved and what you sent back (and why). Every model it routes to reads it first, so
  you stop repeating yourself; models add to it with a new `remember` tool. View, edit or forget it any time.
- **Task queue** (composer button, `Ctrl+Alt+Enter`, `/queue`). Line up tasks and Sway works through them
  one by one, each with the full quality loop, optionally in a fresh chat each. It waits for your sign-off
  before the next one, or in "don't wait" mode moves on when the brain passes the work and keeps every
  sign-off for you to review later (click a task to jump to it). Overnight runs, sorted.
- **One-click updates.** When a new release is out, **Update now** downloads the installer, installs it
  silently and restarts Sway on the new version.

### Fixed
- Installing the built-in workflows no longer restarts pi in the middle of a conversation (which redrew the
  chat and dropped sign-off cards): it restarts by itself only in an empty chat, otherwise it offers
  **Reload now**.

## 0.7.0 · 2026-12-03

### ✨ Highlights
- **Pop-out windows.** Progress, Knowledge graph, Live view and Activity each have a pop-out button that
  moves them into their own window: drag it anywhere, onto any display. They stay live (the main window
  streams every update), remember their position and size, and the pin keeps one on top of everything.
  The dock button puts a panel back into Sway.
- **You steer the fix when you say No.** Your reasons go to the local brain first instead of straight back
  into routing. Name a model in your answer ("use Opus for this") and the brain sends the fix there; if you
  don't, a **Who should fix it?** card lets you pick: let the brain decide, the same model again, or one of
  your other models (with each one's success rate for you), or type one.

## 0.6.1 · 2026-12-03

### Fixed
- **Private mode only ever uses the models you picked.** The best-quality ranking, failover, overflow, routes
  and swarm agents could reach for other connected models (e.g. GPT, Terra, Cyber). Every one of those paths
  now uses only your private-mode list (plus the local brain, which runs on your PC), and as a last
  safeguard any attempt to switch to another model is blocked and logged in Activity. Outside private mode,
  routing also sticks to the models in your picker list.

## 0.6.0 · 2026-12-03

### ✨ Highlights
- **Superpowers, built in.** [obra/superpowers](https://github.com/obra/superpowers) gives the AI a complete
  way of working: it brainstorms what you actually want, writes a plan, builds it test-first, reviews it, and
  verifies before calling it done (plus systematic debugging). Fitted to Sway: its questions come as
  clickable cards, its task list shows in the Progress panel, and the brain treats "here's the design,
  shall I start?" as waiting for you, not as unfinished work.
- **CLI-Anything, built in.** [HKUDS/CLI-Anything](https://github.com/HKUDS/CLI-Anything) adds
  `/cli-anything <app or repo>` (plus `:refine`, `:test`, `:validate`, `:list`) to turn any software into a
  command-line tool the AI drives reliably, and **CLI-Hub** with ready-made agent CLIs for GIMP, Blender,
  LibreOffice, Audacity, OBS, Godot, Zotero and more. Before clicking through a desktop app, the AI now
  looks for an agent-native CLI first and installs it.
- **Installed and kept up to date for you.** Sway installs all three on first run (Superpowers through
  `pi install`, CLI-Anything with a small sparse download, CLI-Hub through pip), updates them weekly, and
  shows them under **Plugins → Built into Sway** with Install/Update buttons and an auto-update switch.
  Failed installs say exactly why (e.g. Python or Git missing, with the command to install it).

## 0.5.1 · 2026-12-03

### Fixed
- **Extension clash with other web-search extensions.** If you already have an extension that provides
  `web_search`, `web_fetch`, `browser`, `ask_user` or `computer` (for example `@ollama/pi-web-search`), Sway
  now uses that one instead of loading its own copy, so pi no longer fails with "Tool … conflicts with
  pi-tools.ts".

## 0.5.0 · 2026-12-03

### ✨ Highlights
- **Nothing counts as done until you say so.** After work passes the brain's check, Sway asks **"Is this
  done to your standard?"** with Yes / No. **No** asks what's wrong (not finished, doesn't work, quality,
  wrong approach, or your own words), the brain asks one follow-up if your reason is vague, and the work goes
  straight back with all of it attached. Your answers also teach Sway which models do well for you.
  (Routing → Local brain → "Ask me before it counts as done"; quick answers skip it.)
- **The brain checks every part of what you asked.** It splits your request into each thing you asked for
  and checks every one against the answer and the tool log, so half-done, broken or unverified work doesn't
  pass.
- **Handoffs.** When a model keeps falling short, the next one takes over with a handoff: what's done, which
  files changed, which commands ran, and what's still left. If every model has tried, the brain takes over
  the work itself.
- **No silent passes.** If the brain can't check the work (it's offline or gives no verdict), Sway says so
  and asks you instead of quietly calling it done.

## 0.4.0 · 2026-12-03

### ✨ Highlights
- **The AI can use your PC.** A new `computer` tool sees the screen and uses the mouse, keyboard, windows
  and apps like a person: click, double/right-click, drag, scroll, type, shortcuts (`win+r`, `ctrl+s`…),
  open any app, file, folder or URL, focus/minimize/maximize/close windows, and the clipboard. It reads a
  window's buttons and fields by name through Windows UI Automation, so it clicks exactly instead of guessing
  pixels, and it works for text-only models too. Emergency stop: move your mouse into the top-left corner.
  (Windows; nothing to install, it uses the compiler built into Windows.)
- **Color-coded output.** Thinking is violet; tool cards get a color per kind (reads blue, edits amber, shell
  green, web indigo, PC pink, questions gold) and pulse while running; failed tools turn red. Every run is
  bracketed by **Started** and **Finished / Stopped / Error** markers with time, tool count and errors.
- **Activity panel** (header button, `Ctrl+Shift+A`, `/activity`). Everything that happened during the task
  in one timeline: thinking, every tool call with its full input and output, answers, errors, routing and
  retries. Filter by kind, search, jump to the spot in the chat, copy or export the log, and stop the run.

### Fixed
- **Attachments** show as clickable file chips on your message (click to open, right-click to show in
  folder) instead of a raw `[Attached file: …]` line and the file's whole contents.
- **Missing tools get installed, not skipped.** The work standard tells models to install what's missing
  (winget, npm, pip, cargo…) and try another way if that fails; the brain fails any answer that skipped a
  build or check because something wasn't installed.

## 0.3.0 · 2026-12-03

### ✨ Highlights
- **Best-quality work loop.** With the local brain on, every task goes to the most capable model you can use
  right now (subscriptions and free; pay-per-token too if you allow it), ranked by capability and adjusted by
  each model's real success rate with you. After each task the brain checks the result against a strict
  standard: poor work goes back to the same model with the reviewer's notes, and if it's still poor the next
  best model takes over. It keeps going until the work passes or hits your limit (Routing → Local brain:
  priority, standard, retries, give up after).
- **The AI's own browser, with your accounts.** A real Edge/Chrome the AI drives (open, read, click, type,
  screenshot). Sign in once in **Browser & accounts** (`/browser`), or import from Chrome or Edge with the
  browser's own import screen, and the AI can use those accounts. When a site needs you, Sway opens the
  window, tells you, and waits. You always type your own passwords; the AI never does.
- **Researches instead of guessing.** New `web_search` and `web_fetch` tools, and a work standard in every
  session: verify APIs, versions and facts, say what was checked, never present a guess as fact.
- **Asks you, with clickable answers.** When a choice is really yours or it's stuck after researching, the AI
  shows a question card: click an answer (or press 1–5) or type your own.
- **Knows your PC.** On first run Sway scans the computer (OS, CPU, GPU, RAM, drives, installed toolchains,
  Visual Studio/MSVC, Windows SDKs and WDK) and tells every model it's working directly on it. On Windows that
  includes "your bash is Git Bash on Windows, not a Linux container", and how to run `build.ps1` and MSBuild.

### Fixed
- **Errors are never skipped.** Unexplained tool errors, "sandbox" claims and stand-in checks (like
  cross-compiling instead of the real build) now fail the brain's check automatically and go back for a real fix.
- **Stays on the main task.** Retries always carry your original request, and finishing a subtask no longer
  counts as finishing the job.
- **Search tools.** pi's grep, find and ls are now on, so lookups no longer all go through the shell. The Live
  view counts shell reads and searches in the right lanes and adds a **web** lane.

## 0.2.0 · 2026-12-03

### ✨ Highlights
- **Parallel agents.** Type a big task and press the parallel agents button (or `/swarm <task>`). A planner
  splits it into independent parts; each part runs in its own pi, in its own git worktree, on the model best
  suited to it (spread across your models so one rate limit doesn't stall them all). Agents that hit a limit
  move to another model. When they finish, their changes are merged into your project as normal edits (3-way,
  conflicts marked), and your main model reviews the combined result and runs the checks. Watch every agent in
  the Live view. Up to 8 at once (Routing → Failover → Parallel agents).
- **Rewind.** Sway snapshots your project before every message (a shadow git repo in Sway's own folder; your
  own git history is never touched, and non-git folders work too). Hover any message and press **Rewind** to put
  your files back as they were when you sent it, with a preview of what changes. Rewinds can be undone.
  `/rewind` lists every snapshot.
- **A brain that learns.** The local brain now records how each model actually did on each kind of task
  (finished or failed, how long, how many tokens) and reads that track record when it routes. **Brain stats**
  (`/stats`) shows success rates per model and what free and subscription models saved you.
- **Instant answers.** Super simple messages are answered by the local brain directly in about a second,
  without starting the agent (no loops, no 20K-token prompt).
- **Usage meter** (`/usage`): tokens used today per model, which models are out and when they're back, and
  every account's status.
- **Talk to build.** The mic button (or Ctrl+Shift+Space) starts Windows voice typing in the message box.
- **Anthropic's repos built in.** The Plugins directory now reads three Anthropic marketplaces: the official
  plugins, **knowledge-work-plugins** (sales, marketing, finance, legal and more specialists) and **Agent
  Skills** (the skills behind Claude's Word, PDF, slide and spreadsheet work). New **Starter kits**:
  launch-your-agent, claude-code-playground, claude-quickstarts and the prompt engineering tutorial, cloned
  into your Projects folder and opened in one click.

### Added
- Update check: Sway tells you when a newer version is published (`/update` to check now).
- macOS and Linux builds (beta) in the release workflow, with compile checks in CI.
- A winget manifest (`packaging/winget`) for `winget install k4riot.Sway`.

### Fixed
- The installer closes a running Sway instead of failing the update.
- Local model setups get a 32K–64K context window, so answers aren't cut off after a few hundred tokens.

## Earlier (0.1.x)

### ✨ Highlights
- **Local brain**. Your local model can now run the show: it reads each task and hands it to the best of
  your models (subscriptions and free first, the strongest for hard work), with ranked backups for limits and
  errors. After the work it checks the result, and if it falls short the next best model takes over and fixes
  it. It answers super simple things itself (greetings, quick facts, one-liners) and takes over the work when no
  other model can. It only sees a short summary of the task, so it decides in a second or two. Turn it on with
  **Make it the brain** in Providers → Local models, or in Routing → Failover → Local brain.
- **Live view** (`/live` or the header button). A terminal-style map of what the agent is doing right now:
  the lead model, Sway's router decisions (model picks, failovers, account switches), live tool lanes for
  search, grep, read, edit and shell with counts and errors, the advisor column, a colour-coded session log
  and a status line. Built from real events, updated as they happen.
- **Advisor**. Pick a stronger model in Routing → Failover → Advisor. It reviews the work before the lead
  calls it done, and steps in when the same error happens twice. It never writes code: the lead applies the
  advice. One review per prompt, so it stays cheap.
- **Knowledge graph** (Graphify built in). Install in one click, build or update a graph of any project
  without an LLM, then explore communities, open node details, read the report and ask questions, find paths
  or explain nodes. Optional auto-update on every commit. `/graph` or Ctrl+Shift+G. pi gets the Graphify skill
  and a hint whenever a graph exists.
- **Multiple accounts per provider**. Save several sign-ins and API keys for the same provider. When one
  hits a rate limit, a daily quota, a spend cap or a rejected key, Sway switches to the next account on the
  *same model* without restarting pi. Or turn on **Auto-cycle** to take turns every prompt.
- **Unlimited local fallback**. Sway detects your GPU, video memory and RAM, recommends the best uncensored
  (abliterated) model that fits, and sets it up in one click (installs Ollama if needed). It becomes the
  very last stop in failover, so you never run out.
- **Plugins directory**. One Claude-style page for connectors, skills and plugins: search, tabs, 20 official
  connectors, Anthropic's official plugin marketplace read live, install from any GitHub repo, and import
  everything from your local Claude Code and Claude Desktop.

### Added
- **Gateways**: connect MagmaRouter, Outrun or UnleashedAPI with one key; Sway loads the live model catalogue
  and registers every model in pi, with a refresh button.
- **Add any gateway**: any OpenAI-compatible service by name, base URL and key. Saved as its own card.
- **Account manager** in Providers: use, rename or remove accounts, add another API key, or sign in with
  another account.
- **Per-model instructions**: in Routing → Models, give any model its own rules, role or personality. Only
  that model sees them, and they follow it through failover.
- Import Claude Code plugins (skills, commands, MCP servers), personal skills and MCP servers from Claude
  Desktop / Claude Code; install pi packages.
- Routing → Failover: *Switch accounts first*, *Use my other models when all of these are out* and a
  *Clear benched* button.
- Release workflow: GitHub Actions builds the Windows installer for every published release.
- CI: compile, check the UI and run the Rust tests on every push.
- Sway installs and updates its pi extensions on launch; **Install pi for me** button when pi is missing.
- Chat right-click menu: **Rename, Share as HTML, Fork, Delete** (replaces the browser's menu).

### Changed
- Local model picks are sized to fit video memory: on 6–8 GB GPUs Sway picks a 4B Claude-Opus distill or
  a 9B coder rather than a model that would spill into RAM.
- Failover overflows to your other connected models (free and subscription ones first) when the whole
  route list is out, then to the local model.

### Fixed
- Local models no longer stop after a few hundred tokens with "Response hit the output token limit": pi's
  instructions were filling their context window. Local setups now get a 32K–64K window with a lighter q8
  memory cache (existing setups are upgraded automatically, no download), and when any model runs out of room
  Sway hands the task to a model with more room, or compacts the chat and continues.
- Failover no longer loops on daily quotas: models benched until their reset are never re-picked, pi's
  pointless retries on quota and credit errors are skipped, and a clear notice is shown when everything is
  out instead of sending anyway.
- A model stuck calling the same tool over and over (small local models can loop on showing a card) is stopped
  after the third repeat and the task moves to the next model.
- "Needs more available credit" (402) and "usage credits are required" errors bench the model for hours and fail
  over straight away.
- ChatGPT sign-ins stored as `openai` are recognised in Connect.

## 0.1.0 · 2026-12-02

First release.

- A desktop GUI for the pi coding agent: streaming chat, tool cards with live output and diffs, rich output,
  progress panel, attachments and every slash command.
- Terminal mode: every coding CLI on your PC (Codex, Claude Code, OpenCode, Gemini CLI and more) in an
  embedded terminal.
- Connect providers: subscriptions, API keys for 14 providers, local models and custom endpoints.
- Smart routing and automatic failover with quota-reset awareness.
- PIN-locked Private mode with separate chats, memory and models.
- Pi Brain: self-improving memory in an Obsidian vault.
- One-prompt install.
