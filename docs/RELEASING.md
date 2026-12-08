# Releasing Sway

Installers are built by GitHub Actions (`.github/workflows/release.yml`) from the code in the repo, for Windows,
macOS and Linux, so the download always matches the source.

## Publish a release

1. Set the new version in **both** `src-tauri/tauri.conf.json` and `src-tauri/Cargo.toml` (for example `1.0.2`),
   and add it to `CHANGELOG.md`. Commit and push to `main`.
2. On GitHub: **Releases → Draft a new release**, create the tag `v1.0.2` (same number), give it a title and click
   **Publish release**.
3. The Release workflow starts by itself (repo **Actions** tab, about 15–25 minutes) and attaches
   `Sway_1.0.2_x64-setup.exe` plus the macOS and Linux builds to that release.

To rebuild an existing release: **Actions → Release → Run workflow** and pick the tag.

## Get rid of the SmartScreen warning (code signing)

Unsigned installers show a red "Windows protected your PC" screen that makes most people give up. Two ways to sign:

- **SignPath Foundation (free for open source).** Sway qualifies: MIT license, public repo, builds made by GitHub
  Actions. It needs at least one earlier release and two-factor login on GitHub and SignPath. Apply at
  https://signpath.org, then add their signing step to the release workflow. The publisher shown will be
  "SignPath Foundation".
- **Azure Artifact Signing (formerly Trusted Signing).** Paid monthly, signs under your own name, and needs an
  identity check by Microsoft. Check the current price and eligibility on Azure's pricing page.

Signing also needs time to build SmartScreen reputation, so start early.
