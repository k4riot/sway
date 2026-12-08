# Code signing policy

Free code signing provided by [SignPath.io](https://about.signpath.io), certificate by
[SignPath Foundation](https://signpath.org).

> Status: Sway has applied to the SignPath Foundation open source program. Until the application is approved,
> releases are not signed yet and Windows SmartScreen may show a warning.

## What gets signed

Only Sway's own release files, built from this public repository by GitHub Actions
([`.github/workflows/release.yml`](.github/workflows/release.yml)) on GitHub-hosted runners:

- `Sway_<version>_x64-setup.exe` (the Windows installer)
- `pi-app.exe` inside it (the Sway program)

Third-party components (for example Node.js and the pi coding agent, which Sway's first-run setup downloads from
their official sources) are not signed with this certificate.

## Team roles

| Role | Who |
|---|---|
| Authors (committers) | [Repository collaborators](https://github.com/k4riot/sway/graphs/contributors), led by [@k4riot](https://github.com/k4riot) |
| Reviewers | [@k4riot](https://github.com/k4riot) reviews every change from outside contributors before it is merged |
| Approvers | [@k4riot](https://github.com/k4riot) approves every signing request, one release at a time |

All team members use multi-factor authentication for GitHub and SignPath.

## Privacy policy

Sway has no telemetry and never sends information about you or your use of it to the project. It only connects to:

- the AI providers, local models, gateways and connectors **you** set up, to send them your prompts;
- GitHub (`api.github.com`) to check whether a newer Sway release exists;
- on first run, if needed: nodejs.org (Node.js) and the npm registry (the pi coding agent), to set them up.

Each of those services has its own privacy policy, which applies to what you send them. Everything else (chats,
settings, memory, private mode) stays on your PC.

## Installing and removing

The installer installs for the current user only (no admin rights) and changes nothing system-wide. First-run
setup shows in its own window what it is installing, and puts Node.js in `%LOCALAPPDATA%\Sway\node` when you don't
already have it. Uninstall Sway from Windows Settings → Apps; delete `%LOCALAPPDATA%\Sway` to remove that Node.js
copy too.
