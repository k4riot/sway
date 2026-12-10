# Real-PC test pass — Sway 1.2.0

Every headline feature must run once in the **installed app** on a real Windows PC before 1.2.1.
Items 1–8 have only ever been tested in the browser demo or against fakes, so they come first.

Mark each item `pass`, `fail` or a note. A `fail` becomes a fix in 1.2.1 the same week.

How to install: download the installer from the
[1.2.0 release](https://github.com/k4riot/sway/releases/tag/v1.2.0), or build locally with
`install.ps1`. Launch from the Desktop shortcut, not from `cargo run` — the packaged exe is what
users get.

## Never tested outside the demo

| # | Feature | How to test it | Result |
| --- | --- | --- | --- |
| 1 | Phone remote | Enable remote in Settings, open the shown URL **on your phone over the same Wi-Fi**, send a task, approve a tool call from the phone | |
| 2 | Telegram | Create a real bot with @BotFather, paste the token, `/start` from Telegram, send a task, confirm the finish ping arrives | |
| 3 | Tray icon | Close the window to tray, confirm the icon appears, the menu items work, and double-click restores the window | |
| 4 | Autostart | Turn on "Open at sign-in", **reboot**, confirm Sway starts once and only once | |
| 5 | Portable mode | Copy the portable build to a USB stick, run it on a path with a space in it, confirm settings land next to the exe and not in `%APPDATA%` | |
| 6 | Live preview | Open a real Vite app, start the dev server, confirm the preview loads, hot-reloads on an edit, and click-to-edit targets the right element | |
| 7 | Pull requests | On a real GitHub repo, let Sway open an actual PR; check the branch, title, body and that it appears on github.com | |
| 8 | Compare models | Run one task on 3 models, confirm each works in its own copy, the diffs and judge verdict appear, and **Keep this one** merges only that version | |

## Core loop

| # | Feature | How to test it | Result |
| --- | --- | --- | --- |
| 9 | Fresh install | Install over 1.0.1, confirm settings and sessions survive and the version shows 1.2.0 | |
| 10 | First run | Rename `%APPDATA%\pi-app` aside, launch cold, confirm onboarding works with no stale config | |
| 11 | Chat over RPC | Send a task that edits 3+ files; streaming, tool cards and file list all correct | |
| 12 | Routing | Let a route pick a model, confirm the chosen model matches the panel and the badge | |
| 13 | Failover | Exhaust or unplug the first model, confirm Sway switches, says so, and switches back later | |
| 14 | Compaction | Hold a long chat past the budget, confirm it compacts and `recall_chat` still finds earlier facts | |
| 15 | Terminal mode | Launch a CLI tile, run a command, `/gui` back, confirm the same session continues | |

## Keeps users

| # | Feature | How to test it | Result |
| --- | --- | --- | --- |
| 16 | Private mode | Set a PIN, enter private mode, confirm the red theme, separate sessions dir, and idle auto-lock | |
| 17 | Pi Brain | Learn a fact, confirm it comes back in a later chat and shows in the graph | |
| 18 | Night shift | Queue 2 tasks, start Night shift, confirm the PC stays awake and both finish unattended | |
| 19 | Schedules | Set a run 5 minutes out, confirm it fires with the window closed to tray | |
| 20 | Report and recovery | `/report` scrubs secrets; kill the app mid-task and confirm it reopens without losing the session | |

## Result

- Items passed: _/20
- Fixes queued for 1.2.1:
