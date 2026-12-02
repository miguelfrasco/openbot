# Miguel's OpenBot fork

This repository tracks [nightly-labs/openbot](https://github.com/nightly-labs/openbot) and adds a small set of fork-only features. Upstream stays the reference for security fixes and releases.

## What differs from upstream

| Area | Upstream | This fork |
| --- | --- | --- |
| Auto model | Pick a fixed model per agent | **Claude Auto** and **Codex Auto** (`model` id `auto`) pick model tier and reasoning effort per turn on subscription providers |
| `install-server.sh` | Downloads from `nightly-labs/openbot` releases | Honors `OPENBOT_RELEASES_URL` so a server can install fork builds |
| Hosted updates | `openbot-hosted-update` and the in-app update check read `nightly-labs/openbot` releases | Both read `miguelfrasco/openbot` releases (`scripts/hosting/openbot-hosted-update`, `UPDATE_RELEASES_URL` in `src/main/download-url.ts`) |
| Release branch | `main` only | `miguel-release` fast-forwards when [Fork upstream sync](.github/workflows/fork-upstream-sync.yml) succeeds |
| Container image | `ghcr.io/nightly-labs/openbot` | `ghcr.io/miguelfrasco/openbot` on successful sync |
| GitHub Releases | Upstream publishes all desktop targets | This fork publishes **linux arm64** AppImage, `latest-linux-arm64.yml`, and checksums for Pi and arm64 servers |

License files and PolyForm Noncommercial notices are unchanged.

## Auto model behavior

- **Providers:** Claude Code and Codex (ChatGPT subscription) only. API-key, OpenRouter, and other providers are unchanged.
- **Picker:** Each connected subscription provider lists **Claude Auto** or **Codex Auto** like any other model. CLI: `openbot-cli agent set-model <agent> auto`.
- **Routing:** Before each turn, heuristics (prompt size, code/diff markers, attachments, planning language, tool-heavy cues) pick a tier. Usage-limit and failed-model state from the existing `UsageLimitGate` steps tiers down. Opus and other paid tiers stay allowed; **Fable** is never auto-selected.
- **Stickiness:** Tiers escalate after a failed turn in the same thread. They de-escalate on a new task, not every reply.
- **Failover:** Provider backup models and usage-limit return paths are unchanged. Auto does not switch between Claude and Codex mid-thread.
- **Quota step-down:** Uses the cached provider-account usage snapshot from the last successful usage read (`ProviderRuntime.cachedUsageSnapshot`). Snapshots older than 30 minutes, past their window duration, or after a window reset are ignored. At or above 80% used, Auto steps down one tier; at or above 95%, it picks the cheapest tier.
- **Configuration:** `OPENBOT_AUTO_CLASSIFY=0` disables the borderline tie-break (default is on). **There is no Haiku (or other) classification API call in this fork** — routing is heuristics-only until a later change adds an optional classifier.
- **UI:** No per-message model label. Debug logs use the `auto-model` logger.

## Upstream sync automation

Workflow: `.github/workflows/fork-upstream-sync.yml`

1. Nightly (and manual **workflow_dispatch**), read the newest `v*` tag from upstream.
2. Skip when `miguel-release` already contains that tag and a GitHub Release with assets exists. Use **force** on manual runs to rebuild anyway.
3. Create `auto/<tag>` from the upstream tag and cherry-pick fork-only commits from `main` (`--not upstream/main`, no merge commits). When `main` has a merge commit, follow the parent that already contains the upstream tag (the v0.77+ fork line), not the old v0.76.1 squash parent.
4. Run `bun install --frozen-lockfile`, the 12 Auto model tests, and `bun run typecheck:node`.
5. On success, fast-forward `miguel-release`, push matching tag `v*`, and run the **release** job on **`ubuntu-24.04-arm`** (native arm64).
6. The release job installs Codex, Claude, and Grok provider runtimes (same as upstream Linux arm64), builds `dist:linux:arm64`, checks the package and updater metadata, and publishes a [GitHub Release](https://github.com/miguelfrasco/openbot/releases) with the AppImage, `latest-linux-arm64.yml`, and `SHA256SUMS-linux-arm64.txt` (`install-server.sh` and the in-app updater read these).
7. Push `ghcr.io/miguelfrasco/openbot:<tag>`, `:<version>`, and `:latest`.
8. On conflict or test failure, open a GitHub issue labeled `upstream-sync` and leave `miguel-release` unchanged.

## Fork releases (hosted servers)

Hosted servers (`openbot-hosted-update`) fetch `https://github.com/miguelfrasco/openbot/releases/latest/download/latest-linux-arm64.yml`, then `download/v<version>/OpenBot-<version>-arm64.AppImage`, and check its SHA-512. The version must be plain `X.Y.Z` (no suffix) and newer than the installed one by `sort -V`; the AppImage's `X-AppImage-Version` must match.

To publish a release after a sync to upstream `vX.Y.Z`:

1. Merge the sync into `main` (package.json at `X.Y.Z`).
2. Push the tag: `git tag vX.Y.Z <main commit> && git push origin vX.Y.Z`. The [Fork release](.github/workflows/fork-release.yml) workflow builds `out/`, repacks the official `vX.Y.Z` arm64 AppImage with it (`scripts/fork/repack-linux-release.mjs`), and publishes `OpenBot-X.Y.Z-arm64.AppImage`, `latest-linux-arm64.yml` and `SHA256SUMS-linux-arm64.txt` as the latest release.

Local equivalent: `bun install --frozen-lockfile && bun run build && node scripts/fork/repack-linux-release.mjs X.Y.Z arm64 release` (needs `squashfs-tools`).

Docker image for Pi containers (on the Pi, from the release AppImage):

```bash
mkdir -p ~/openbot-image-X.Y.Z && cd ~/openbot-image-X.Y.Z
curl -fLO https://github.com/miguelfrasco/openbot/releases/download/vX.Y.Z/OpenBot-X.Y.Z-arm64.AppImage
curl -fLO https://github.com/miguelfrasco/openbot/releases/download/vX.Y.Z/SHA256SUMS-linux-arm64.txt
sha256sum -c SHA256SUMS-linux-arm64.txt
mv OpenBot-X.Y.Z-arm64.AppImage OpenBot.AppImage
curl -fLo Dockerfile https://raw.githubusercontent.com/miguelfrasco/openbot/vX.Y.Z/docker/Dockerfile
sudo docker build --platform linux/arm64 --build-arg VERSION=X.Y.Z-auto --build-arg REVISION=<commit> -t openbot-fork:X.Y.Z-auto .
```

## Install from fork builds

### systemd server (Raspberry Pi and other Linux arm64/x86_64)

**Fork build:**

```bash
export OPENBOT_RELEASES_URL=https://github.com/miguelfrasco/openbot/releases
curl -fsSL "https://raw.githubusercontent.com/miguelfrasco/openbot/miguel-release/scripts/install-server.sh" | sudo bash
```

The install script reads `latest/download/latest-linux-arm64.yml` from that releases URL and downloads `OpenBot-<version>-arm64.AppImage`.

**Back to official upstream:**

```bash
unset OPENBOT_RELEASES_URL
curl -fsSL https://raw.githubusercontent.com/nightly-labs/openbot/main/scripts/install-server.sh | sudo bash
sudo openbot update
```

### Docker

**Fork image:**

```bash
docker pull ghcr.io/miguelfrasco/openbot:latest
docker run --detach --name openbot -v openbot-data:/data ghcr.io/miguelfrasco/openbot:latest
```

**Official upstream:**

```bash
docker pull ghcr.io/nightly-labs/openbot:latest
```

Stop the fork container, point your compose file or run command at `ghcr.io/nightly-labs/openbot:latest`, and keep the same `/data` volume only when versions are compatible (match major upstream tags).

## Develop on the fork

```bash
git remote add upstream https://github.com/nightly-labs/openbot.git
git fetch upstream --tags
git checkout main
git rebase upstream/v0.77.0
git cherry-pick <your-fork-commits>
```

Keep feature code in `src/backend/agent/auto-model/` and small integration hooks to ease rebases.