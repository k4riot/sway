# Sway roadmap

Goal: people download Sway, get a first win in a minute, and tell others. The pitch everywhere:
**"The free AI coding agent that never stops."**

## Phase 1: fix the funnel (now)
- [x] Releases built by GitHub Actions for Windows, macOS and Linux
- [x] First launch sets up Node.js (portable, no admin) and pi by itself
- [x] README leads with the pitch and a 3-step install; the developer install prompt moved down
- [x] Publish 1.0.1 (Windows, macOS, Linux)
- [ ] Check the installer on a clean Windows PC
- [x] Code signing policy published (CODE_SIGNING_POLICY.md)
- [ ] SignPath Foundation application (needs the maintainer's name, email and agreement), see docs/RELEASING.md
- [x] Repo description updated to the pitch
- [x] Demo GIF at the top of the README (docs/demo.gif, docs/demo.mp4 for social posts)
- [ ] Longer 60-second video for YouTube/TikTok
- [x] First win in 60 seconds: Quick start (one sign-in, a ready-made first task; providers screen after)
- [ ] Mac and Linux builds: built by the release workflow (beta), need testing
- [ ] Check the one-click update flow works from 1.0.1 to the next release

## Phase 2: features other apps have that Sway is missing
- [x] Parallel agents (already in Sway: `/swarm`, each agent in its own git worktree)
- [x] Voice input (already in Sway: mic button or Ctrl+Shift+Space)
- [x] Second-model review (already in Sway: Routing → Failover → Advisor)
- [x] Compare models: one task on 2-4 models side by side, an AI judge, keep the best
- [ ] Review flow: diff review with line comments, one-click GitHub pull request
- [x] Scheduled tasks ("every weekday at 9am: fix failing tests")
- [ ] Phone remote: start and check tasks from a phone

## Phase 3: features only Sway has
- [x] **Night shift:** queue tasks before bed; when free quotas run out, wait for the reset and keep going; wake
      up to tested results and a "$0 spent" receipt
- [x] **Automatic hand-off:** when Claude Code, Codex or another CLI hits its limit mid-task, Sway takes the task
      over in the chat with that agent's conversation and keeps working, with no command to type
- [ ] **Real leaderboard:** which free model actually does best on your own code, plus an opt-in community board
      by task type, posted weekly
- [x] **Highlight reels:** one click turns a finished build into a ~25-second video for TikTok/X/Shorts, with a
      small Sway watermark
- [ ] **Game-dev mode:** live link to Roblox Studio and Unreal, the agent playtests from screenshots

## Already done
- [x] Chats that never end (scaled compaction, proactive condensing, `recall_chat` over the full history)
- [x] Routing and failover that avoid models too small for the chat
