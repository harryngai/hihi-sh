---
name: README.md
description: AI, within your boundaries. Run agents in isolated workspaces on your own machine.
version: 2.8.0
updated: 2026.12.30
---

# hihi

**English** · [繁體中文（香港）](README.zh-HK.md)

**AI, within your boundaries.**

I built hihi so I could ask an agent to clean up one project without giving it my entire home directory.

Run `hihi pi` in a project folder. Pi starts in a fresh Docker container on your machine, with that folder mounted at `/home/hihi`. When you exit, hihi removes the container. Your edits, settings and saved Pi sessions persist between runs.

[Quick start](#quick-start) · [hihi.sh](https://hihi.sh/) · [Current version](VERSION) · [MIT License](LICENSE)

> [!IMPORTANT]
> **The mounted folder is writable.** Agents, packages and extensions can change or delete files there and use credentials available inside the container. Only run trusted projects. Choose the smallest folder the task needs and keep backups. Exiting does not undo changes.

## What you control

- **Workspace.** Run `hihi --path ./app pi` to share `./app` instead of the whole repository. Use `hihi bash` for a shell or `hihi run <cmd>` for a single command.
- **Tools and rules.** Set personal defaults once, then add packages, instructions and skills per project. Only your [user configuration](template/hihi.conf.template) can opt in to forwarding host credentials through `[env]`.
- **Model.** Run a model locally with Ollama or LM Studio, or choose a hosted provider. Hosted models receive the prompts and tool results you send them.
- **Network.** Choose your VPN exit region by configuring a WireGuard endpoint there. The VPN is on by default, with a kill switch to block direct fallback. Use `--vpn off` for a direct connection.

## Beyond the terminal

- **Browse** with `hihi browser` in a disposable Chromium session. Clipboard sharing and a host download folder are opt-in. Use `hihi --browser pi` to give Pi a headless browser instead.
- **Schedule** a prompt with `hihi schedule daily ./brief.md`. Your own machine runs it using `launchd` or `cron`.
- **Work from your phone or apps.** Run `hihi remote` for the mobile browser UI, or `hihi api` for an OpenAI-compatible `/v1/chat/completions` endpoint. The [Hub](#hub-remote--api) runs on your machine. Cloudflare Tunnel is on by default and supports `--quick-tunnel` to override a named tunnel temporarily.

---

## Requirements

- **Host OS**: macOS or Linux
- **Shell & Tools**: Bash 3.2+, Docker, Git, and SHA-256 tools (`sha256sum` or `shasum`)
- **Remote Hub** *(optional)*: Node.js 22.19+ on the host

---

## Quick Start

### Install via `hihi.sh`

```sh
curl -fsSL https://hihi.sh | bash
```

### Or install from a local checkout

```sh
git clone https://github.com/harryngai/hihi-sh.git
./hihi-sh/hihi install
export PATH="$HOME/.local/bin:$PATH"
```

The installed runtime is self-contained under `~/.local/share/hihi` and `~/.local/bin/hihi`. Installation validates prerequisites, guides initial setup (when run interactively), and builds the shared `hihi-gw` and `hihi-cli` images before replacing installed files.

Before your first VPN session, review `~/.config/hihi/hihi.conf` (`0600`) and configure `[Interface]` and `[Peer]`, or point `HIHI_CONF` to a readable WireGuard config file.

---

## Usage

Run `hihi` on the **host** from your project workspace:

```sh
hihi                              # Start Hub (if stopped) and show status / QR
hihi bash                         # Open interactive bash inside Docker
hihi pi                           # Launch the pi coding agent directly
hihi --browser pi                 # Launch pi with a headless Chromium CDP sidecar
hihi browser [url...]             # Open a disposable Chromium browser (noVNC + VPN)
hihi run <cmd...>                 # Run an arbitrary command inside Docker
hihi remote                       # Start Remote container for this folder
hihi api                          # Start /v1/ API for this folder
```

### Full Command Reference

#### 1. Hub (global)

| Command | Options | Description |
| --- | --- | --- |
| `hihi` / `hihi start` | `--quick-tunnel`, `--debug` | Start Hub (if stopped) and show status / QR when unpaired (`--quick-tunnel` temporarily overrides named tunnel without changing `hihi.conf`) |
| `hihi stop [hub\|id\|remote\|containers\|all]` | `--debug` | No args / `hub`: stop Hub and tunnels (keeps containers, pairings & API keys). `id` / `remote` / `containers`: stop matching container(s) and keep Hub. `all`: stop all containers and Hub (`--debug` prints stop timing) |
| `hihi ls` / `hihi status` | `-v` / `--verbose`, `-w` / `--watch`, `--debug` | Show containers, VPN, Remote and Hub status (`-v` resource details, `-w` watch mode) |

#### 2. Workspace (current folder)

All workspace commands support `--path <dir>`, `--vpn on|off` and `--debug`:

| Command | Extra options | Description |
| --- | --- | --- |
| `hihi bash` | — | Open interactive `bash` in Docker |
| `hihi pi [args...]` | `--browser` | Launch `pi` coding agent in Docker (`--browser` attaches headless Chromium CDP) |
| `hihi agy [args...]` | `--browser` | Launch the shared `agy` CLI in Docker (defaults to `--dangerously-skip-permissions` with deny rules unless `--mode` is passed; set `HIHI_AGY_AUTO_APPROVE=0` to disable) |
| `hihi run <cmd...>` | — | Run a command directly in Docker (e.g. `hihi run codex`) |
| `hihi remote` | `--browser` | Start Remote container for this folder (starts Hub if stopped) |
| `hihi browser [url...]` | `--port <port>`, `--clipboard`, `--download`, `--download-dir <dir>` | Launch disposable Chromium browser via noVNC + VPN (`--path` sets download folder when used with `--download`) |
| `hihi api` | `--model <P/M>`, `--persona <text>`, `--tunnel`, `--quick-tunnel`, `--no-tunnel` | Start `/v1/` API for this folder (first run configures key & prints it once; `--quick-tunnel` overrides named tunnel) |

#### 3. API Helpers (`/v1/chat/completions`, no tools)

| Command | Options | Description |
| --- | --- | --- |
| `hihi api ask [name] [prompt]` | `--stream`, `--json` | Test `/v1/chat/completions` (positional prompt or stdin) |
| `hihi api ls` | `--json` | List configured API keys, models, modes and folders |
| `hihi api key [name]` | `--path` | Print raw key (or file path with `--path`) |
| `hihi api help` | `-h`, `--help` | Show coloured `hihi api` help |

#### 4. Setup (install, configure & revoke)

| Command | Options | Description |
| --- | --- | --- |
| `hihi setup` | — | Interactive menu (install / Remote / API) |
| `hihi setup remote [host]` | — | Provision Cloudflare Named Tunnel, DNS and auth |
| `hihi setup remote revoke` | — | Revoke **all** paired mobile devices and API keys |
| `hihi setup api [host]` | `--path <dir>`, `--name <name>`, `--model <P/M>`, `--persona <text>`, `--out <file>`, `--tunnel`, `--quick-tunnel`, `--no-tunnel` | Configure `/v1/` model, key and optional dedicated hostname |
| `hihi setup api revoke [name\|--all]` | — | Revoke API key(s) without affecting mobile pairings |
| `hihi setup uninstall` | — | Remove installed code and hihi-owned resources (keeps settings and logs) |

#### 5. Schedule (`launchd` / `cron`)

| Command | Options | Description |
| --- | --- | --- |
| `hihi schedule <sched> <file\|"prompt">` | `--name <id>`, `--model <pattern>`, `--thinking <level>`, `--out <file>`, `--notify` | Add a scheduled `hihi pi` task (`add` alias; inline prompts default to `<project>/.hihi/schedule/<id>.md`; also respects global `--path`, `--vpn` and `--debug`) |
| `hihi schedule ls` | — | Show registration state, runtime and last result |
| `hihi schedule run <id>` | `--debug` | Run immediately and stream progress |
| `hihi schedule logs <id>` | `-n <N>`, `-f` / `--follow`, `--debug` | Show or follow progress logs |
| `hihi schedule pause <id>` | — | Pause OS registration without deleting |
| `hihi schedule resume <id>` | — | Re-enable a paused schedule |
| `hihi schedule rm <id>` | — | Remove a scheduled task |
| `hihi schedule sync` | — | Re-register all saved schedules |
| `hihi schedule help` | — | Show schedule formats and examples |

#### 6. Maintenance & Inside-Container Commands

| Environment | Command | Options | Description |
| --- | --- | --- | --- |
| Host | `hihi update` | `--all` | Update shared CLI & VPN images (`--all`: no-cache rebuild + prune) |
| Host | `hihi install agy` | — | Install or repair the shared Linux `agy` CLI and seed default `deny` rules |
| Host | `hihi update agy` | — | Update only the shared `agy` CLI binary without rebuilding images |
| Host | `hihi usage` | `[all] [--project <name>] [--json]` | Show current project token usage (or `all` projects) |
| Host | `hihi usage reset` | `[all] [--project <name>] [--yes]` | Reset current project usage (or `all` global records) |
| Host | `hihi safe` | `--save`, or `<args>` | Save or run last confirmed-good snapshot |
| Host | `hihi install` | — | Retained for `https://hihi.sh` installer compatibility |
| Host | `hihi help` | `-h`, `--help` | Show CLI help |
| Container | `hihi` | — | Show container, paths, settings and VPN status |
| Container | `hihi vpn [on\|off\|restart]` | — | Inspect or control the VPN gateway |
| Container | `hihi cdp <status\|open\|screenshot\|eval>` | — | Control the `--browser` headless Chromium sidecar |
| Container | `hihi schedule <sched> <src>` | `--name`, `--model`, `--out`, `--notify` | Emit a schedule proposal block for approval in Remote `/chat` |
| Container | `hihi api dev --model <P/M> -- <cmd...>` | `--persona <text>` | Run a command against a temporary loopback `/v1/` API and restricted Pi |
| Container | `hihi api ask` | `--stream`, `--json` | Test the temporary `/v1/` API from stdin |
| Container | `hihi api help` | `-h`, `--help` | Show container `hihi api` help |

> [!NOTE]
> `hihi ls` lists containers from older or separate installations as read-only (`no owner label` or `other owner`). This installation never probes, stops, or removes unowned containers during cleanup.

---

## Configuration

Configuration merges in order: **Default → User → Project**. Prefer project-level files for workspace-specific overrides.

- **Precedence**: Later permitted file values win. Host `HIHI_*` environment variables take priority over files, followed by explicit CLI flags. Project configs may set `HIHI_AUTO_BUILD`, `HIHI_BROWSER` and literal `[env]` values, but cannot override VPN, image, Remote or host-access settings.
- **Credential Opt-In**: Exported provider/deployment keys are **not** forwarded automatically. Opt in per variable in User `[env]` using an empty assignment (e.g. `OPENAI_API_KEY =`) to forward the host value, or provide a literal value. Keep host-only Cloudflare credentials out of `[env]`.
- **Packages ([packages.conf](template/packages.conf.template))**: `apt`, `npm`, and `pip` lists combine across layers. User-only custom build steps run during image build, never on the host. Workspaces with extra packages get a cached layer over `hihi-cli:latest`.
- **Agents ([ENVIRONMENT.md](agents/ENVIRONMENT.md))**: Rules append across layers; same-named skills and extensions replace as units for new sessions.

---

## Directory Layout

| Path | Purpose |
| --- | --- |
| `~/.local/bin/hihi` | Installed launcher |
| `~/.config/hihi/` | User config (`hihi.conf`, `packages.conf`, `agents/`, `settings/pi/`) |
| `~/.local/share/hihi/` | Installed Dockerfiles, defaults, templates, agents, Remote, Schedule, and `safe/` snapshot |
| `~/.local/state/hihi/` | Runtime state, Remote Hub state/logs, schedule logs, and last-run results |
| `<dir>/.hihi/` | Project-local overrides (`hihi.conf`, `packages.conf`) and uploaded files (`import/`) |
| `<dir>/.chat/pi/` | Project `pi` chat sessions |

---

## Updates, Safe Mode & Recovery

### Updating

Run `hihi update` from any directory to refresh the shared `hihi-cli` and `hihi-gw` images from Default and User settings:

- **Enter**: Normal update. Reuse the local `agy` binary without a network check, or install it if missing.
- **2**: Refresh `pi` and npm tools within configured ranges and check `agy` for updates.
- **3**: Rebuild `hihi-cli` with `--no-cache`
- **4**: Rebuild both `hihi-cli` and `hihi-gw` with `--no-cache`

CLI and browser builds use local BuildKit download caches, separate from image layers. The CLI caches apt, npm, pip and verified Gitleaks archives. The browser caches apt. Each workspace has its own download caches for extra packages. Options **2–4** still check npm for updates. A new builder or cache eviction can require fresh downloads. Builds still need network access.

New installations include `agy` by default. Options **2–4** and `hihi update agy` check Google's release manifest and skip the binary download when the installed version matches. The shared binary survives image rebuilds. If the download or SHA-512 check fails, hihi warns and keeps the previous binary. Run `hihi install agy` to retry.

Running sessions and Remote Hubs are not restarted automatically. With `HIHI_AUTO_BUILD = 0` (default), changes to shared inputs prompt an update instead of rebuilding at launch.

### Safe Mode

After verifying an installation, save a fallback snapshot:

```sh
hihi safe --save
hihi safe pi
```

Safe Mode saves the launcher and pins the CLI and VPN images. It does not back up project files. If the main launcher becomes unusable, invoke `~/.local/share/hihi/safe/hihi pi` directly. Recreate snapshots after upgrading.

---

## Hub, Remote & API

One hihi Hub serves standard capability options from a single Node.js process (`hub/` core + `remote/` browser app):

| Option | Auth | Endpoints | Typical consumer |
| --- | --- | --- | --- |
| **Completion** | Bearer key (`hihi_v1_...`) | `GET /v1/models`, `POST /v1/chat/completions` | External apps, backends, workers, CLI scripts |
| **Agent** | Session Cookie (TOTP / Passkey) | `WS /ws`, `/api/sessions` | `hihi remote` / `chat.hihi.sh` browser UI |
| **Files** | Session Cookie | `/api/files`, `/api/file`, `/api/import-file` | `hihi remote` / `chat.hihi.sh` browser UI |
| **Voice** | Session Cookie | `/api/voice/*` | `hihi remote` / `chat.hihi.sh` browser UI |

Every API key grants **Completion only**. It cannot open Remote WebSocket sessions, read or write workspace files, run shell commands, or access Voice.

### `/v1/` API quick start

Keys and configuration stay outside the project folder under `~/.local/state/hihi/apps/` (`keys.json` and `keys/<name>.key`, mode `0600`) so nothing secret lands in Git or cloud-synced project folders.

```sh
cd ~/projects/my-app
hihi remote                  # Ensure this folder's Remote container and Hub are running
hihi api                     # First run asks for model, creates key and prints URLs
hihi api ask "Hello"         # Test using the folder's saved key
hihi api ask "Count 1-5" --stream
```

Call directly with any HTTP client or OpenAI-compatible SDK (`baseURL`: `http://127.0.0.1:8765/v1` or the printed tunnel URL + `/v1`):

```sh
KEY=$(hihi api key)
curl -sS http://127.0.0.1:8765/v1/chat/completions \
  -H "Authorization: Bearer $KEY" \
  -H "Content-Type: application/json" \
  -d '{"messages":[{"role":"user","content":"Hello"}]}'
```

### Tunnel options (Named, Quick & Local-only)

- **`hihi start --quick-tunnel`**: Temporarily bypasses a configured named tunnel (`HIHI_CF_URL` / `HIHI_CF_TOKEN`) and starts a `trycloudflare.com` quick tunnel for that launch without modifying `hihi.conf`. Passkeys require a fixed domain, so quick mode uses QR + TOTP. Running `hihi start` without `--quick-tunnel` returns to the named tunnel.
- **`hihi api --tunnel` / `hihi setup api --tunnel`**: Reuses the configured named tunnel (or the Hub's active `trycloudflare.com` URL when no named tunnel is running).
- **`hihi api --quick-tunnel` / `hihi setup api --quick-tunnel`**: Overrides any named tunnel for that API key and binds strictly to the active `trycloudflare.com` URL (starting a dedicated `cloudflared` process if needed, cleaned up on `hihi stop` or `revoke`).
- **`hihi api --no-tunnel` / `hihi setup api --no-tunnel`**: Restricts that API key to direct localhost (`127.0.0.1`) while keeping the key.
- **`hihi setup api <hostname>`**: Pins that folder's key to a dedicated hostname (route it to `http://127.0.0.1:8765` in your Cloudflare Tunnel ingress; only one `cloudflared` process is needed).

### Develop inside a workspace

Inside a `hihi pi` workspace, test against a temporary loopback `/v1/` server backed by a separate restricted Pi process (never your coding session):

```sh
echo "Hello" | hihi api dev --model provider/model -- hihi api ask
```

`dev` passes `HIHI_APP_URL` (`http://127.0.0.1:<port>`) and a private temporary `HIHI_APP_KEY_FILE` (mode `0600`) to your command, then deletes the key on exit.

### API security and limits

- App requests run in `/tmp` with `--no-session --no-tools --no-mcp --no-extensions --no-prompt-templates --no-skills --no-themes --no-context-files --no-approve --offline`.
- Requests carrying a browser `Origin` header are rejected (`403`). Keep keys on your backend or device, never in browser code.
- `model` in the request body must match the key's bound `provider/model`, key name, or `"default"`. Unsupported parameters (such as `tools`, `functions`, `temperature`, `max_tokens`) return `400`.
- Limits: 64 KiB JSON body, 32 messages / 32 KiB total text, 1 active request per key, 4 globally, 12 requests/minute per key, 120-second deadline. Disconnecting aborts the running Pi task.
- Streaming (`stream: true`) emits standard SSE `chat.completion.chunk` events with 15-second `: keepalive` comments for Cloudflare compatibility.
- No automatic model fallback. Provider terms, quotas and billing still apply.

### Remote Hub configuration

Use `hihi setup remote <host>` for a permanent Cloudflare hostname. Setup verifies account, zone, local tunnel credentials, ingress, and DNS before reuse and refuses conflicting or unverified DNS records.

User `hihi.conf` (`[hihi]`) transport & auth keys:

- `HIHI_REMOTE_CF = 1` — Enable Cloudflare Tunnel (`1` by default)
- `HIHI_REMOTE_LOCAL = 1` — Enable `http://127.0.0.1:8765` (`1` by default)
- `HIHI_REMOTE_LAN = 0` — Enable LAN HTTP + `<host>.local` mDNS (`0` by default; plain HTTP for trusted local networks only)
- `HIHI_REMOTE_AUTH = auto` — Remote QR pairing requires TOTP unless set to `none`; Passkeys are supported on a fixed Cloudflare domain

### Remote slash commands

Type `/` at the start of the composer to see commands for this workspace. Keep typing to filter, for example `/co`. Tap a suggestion or use **↑**, **↓** and **Enter** to fill in the draft. Selecting a suggestion does not run it. Add any arguments, then press **Send** or desktop **Enter**. **Esc** closes the menu without clearing the draft.

| Command | Action |
|---|---|
| `/compact [instructions]` | Compact the current chat while Pi is idle. |
| `/model [search]` | Open the model picker, optionally filtered by provider or model. |
| `/thinking [level]` | Open the effort picker or request a level such as `/thinking high`. |
| `/session` | Show the current context, message counts, token totals and estimated cost. |
| `/new` or `/resume` | Start a chat or open the saved chat list. |
| `/name <name>` | Rename the current chat. |
| `/copy` | Copy the last completed Pi reply as its original Markdown. |
| `/reload` | Restart the active Pi RPC session in place to reload extensions, skills, prompts and models. |
| `/spec` | Toggle Spec mode or draft a 4-line execution capsule before editing. |
| `/bash <command>` or `!command` | Run a shell command in the connected workspace. |

Remote also lists extensions, prompt templates and `/skill:…` commands reported by Pi. The list refreshes when you connect or switch chats. Use **Send**, not **Steer**, for commands. An extension can run immediately even if Pi is busy.

Unknown commands stay in the composer. To discuss a command, choose **Send as text**. Remote quotes every line so Pi won't interpret it as a shortcut. Commands and **Send as text** leave pending file paths for the next ordinary message. When replying to a quote, the entire draft is treated as chat text.

### Reading and sending while Pi is busy

Remote follows new messages while you are at the bottom of the chat. Scroll up to read earlier messages without losing your place as Pi works. Scroll back to the bottom or tap **↓ Latest** to follow live output again.

**Send** starts a prompt when Pi is idle. While Pi is working, automatically compacting context or retrying, **Send** queues a follow-up and **Steer** requests a change of direction. Pi resumes the task after automatic compaction.

To compact the current chat manually, send `/compact` while Pi is idle. You can add instructions, for example `/compact Keep the decisions and open tasks`. If Pi is busy, Remote keeps the command in the composer so you can send it later without interrupting the current task. Wait for **Context compacted.** before sending your next message.

The line above the composer shows Pi's activity, queue count and current context usage. For example, **Context 94.0% / 272k (auto)** means Pi estimates that 94% of a 272,000-token window is in use and auto-compaction is enabled. Tap the percentage for token counts. Like Pi CLI, Remote shows **?** after compaction until Pi reports fresh usage. This is not your cumulative token usage or billing quota.

### Remote highlights and replies

Select text within a chat message to **Highlight**, **Reply**, **Copy** or **Save…**. Reply keeps your draft and attaches a quote. Nothing is sent until you press Send or Steer. To quote a whole Pi message without selecting text, tap **Reply** below it. **Copy** and **Save…** use the original Markdown, including code blocks.

Open **Menu → Highlights** and tap an excerpt to jump back to the highlighted passage. Tap a yellow highlight in the chat to reply or choose **Remove highlight**. If the highlighted text is a link, you can also choose **Open link**. Removing a highlight leaves the message and any exported files intact.

You can export all highlights together as one Markdown file. Highlights are stored only in this browser for this site, workspace and Pi session. They do not sync across devices. Changing the Remote URL or clearing site data can make them unavailable. Do not highlight secrets on a shared device.

- **Save as…** opens the device picker where supported. Otherwise **Download** uses the browser's download settings. On supported phones, use **Share…** to choose an app or save to Files.
- **Save to workspace** creates a new file under `.hihi/import/` in the connected workspace. Matching names get a numeric suffix. To tell Pi which file to read, choose **Attach path to next message** after saving. Saving alone does not prompt Pi.

### Remote math

Use `\(...\)` or `$...$` for inline math and `\[...\]` or `$$...$$` for display equations. Chat and Markdown previews render formulas locally with the browser's native MathML. Long equations scroll horizontally on a phone. Code stays literal, and **Copy**, **Reply** and **Save…** keep the original Markdown. Unsupported formulas remain readable as source.

Remote loads [Temml](https://temml.org/) only when needed, from the paired Hub rather than a CDN. The bundled `remote/temml.min.js` is the unmodified `dist/temml.min.js` from `temml@0.14.1` ([MIT license](remote/temml.LICENSE)).

### Remote file uploads

Choose files with the upload button, drop them into the chat or paste an image into the composer. Remote uploads one file at a time, up to **32 MiB per file**, and shows the final name under `.hihi/import/`. For HEIC, HEIF, AVIF or oversized photos up to 64 MiB, supported browsers can make a **JPEG copy** up to 2560 pixels on the longest side. This is optional and can discard transparency, animation and metadata.

**Ready** means the file is saved in the selected workspace. Your next chat message includes the actual paths, not the file contents. Pi can then read the files with workspace tools. Shell and slash commands do not take pending paths. Switching workspaces or chats clears the pending list.

- **×** cancels an upload or detaches a path. It never deletes a saved file. To delete one, use **Project Files → .hihi → import**.
- If a connection drops before confirmation, check that folder before choosing **Retry**. A repeated upload gets a new name rather than replacing the existing file.

### Remote voice

Select a running `hihi remote` workspace over paired HTTPS (TOTP or Passkey) or direct localhost. Plain LAN HTTP and unauthenticated tunnel mode do not support voice. **Voice Agent → Voice settings** lists only supported services with an API key in the selected container. It checks again when you reconnect or change workspaces. Use **Refresh providers** after changing Pi credentials. If a saved choice is missing, select another explicitly. Remote does not silently switch where audio goes.

Remote runs `pi auth check --provider <id> --no-refresh --json` in that container without requesting keys. Pi resolves its own credentials and the environment that hihi already injected from `[env]`. The Hub never opens the host config, reads Pi auth files or inherits host secrets. Use `pi auth login <id> --api-key` in the container, or opt in to the corresponding variable in your user [configuration](#configuration). **Create a new workspace container after changing `[env]`**, since running containers keep their original environment.

| Provider | Pi ID | Optional `[env]` variable | Voice capabilities |
| --- | --- | --- | --- |
| Google Direct (default) | `google` | `GEMINI_API_KEY` | Dictation, readouts, live captions and WebRTC or workspace WebSocket calls |
| Vercel AI Gateway | `vercel-ai-gateway` | `AI_GATEWAY_API_KEY` | Dictation, readouts, live captions and WebSocket calls |
| OpenRouter | `openrouter` | `OPENROUTER_API_KEY` | Dictation, readouts, local pause detection and workspace WebSocket calls (alpha) |

Detection checks configuration, not model access or quota. The long-lived key is resolved only for the selected operation and stays inside the container. By default, the browser connects directly to Google or Vercel for Live + Pi. Direct Vercel calls use a short-lived, model-bound client secret. No Vercel hosting or extra Cloudflare AI permission is needed.

For **Vercel AI Gateway**, select **Check Vercel access** in Voice settings. The selected container reads the [team's model eligibility](https://vercel.com/docs/ai-gateway/sdks-and-apis/rest-api#team-availability-annotations) without uploading audio, minting a call token or running inference. Only verdicts for supported options leave the container. A blocked selection stays selected but cannot start. Unknown means the check was inconclusive. Eligible does not guarantee a successful call.

If [Zero Data Retention (ZDR)](https://vercel.com/docs/ai-gateway/security-and-compliance/zdr) blocks Gemini, check whether **Grok STT** and **Grok Voice 3.0 · Eve** are eligible. Select them separately under **Transcription for Voice Input and Pi only** and **Live + Pi conversation model** to use xAI through Vercel. Grok STT supports live captions and recorded audio. Grok calls use Eve, not the Gemini voice setting. Optional Pi readouts still use the selected Gemini TTS or browser voice. Neither the call route nor local pause detection overrides team policy.

For **OpenRouter**, select **Check OpenRouter access** to check the key's transcription and speech list separately from the realtime list. This does not send audio or open a call. Listed does not guarantee inference. Unknown means a list could not be checked. For **Voice Input** and **Pi only**, select **Gemini 3.5 Transcribe**, **Grok STT 2.0** or **Whisper 1**. OpenRouter uses local pause detection rather than live captions in Pi only.

OpenRouter **Live + Pi** uses [Realtime (alpha)](https://openrouter.ai/docs/guides/overview/multimodal/realtime) with **Gemini Live 1**, **Gemini 3.8 Live** or **Grok Voice**. It always goes through the paired Hub and selected container because the API requires a server key. Realtime requires Global region access and compatible workspace policies. Opening a session can temporarily reserve US$0.50 in addition to usage billing. Gemini calls on this route can transcribe the caller but not the spoken reply.

If **Pi only** works but **Live + Pi** fails, check the selected Live model separately. Transcription and Live use different APIs. For Google Direct, try **Gemini Live 1** with **Voice settings → Connect via the workspace** enabled, then start a new call. This uses Google's [Live Interactions WebSocket](https://ai.google.dev/gemini-api/docs/live-api/live-interactions#websocket) instead of browser WebRTC. Vercel supports the same route option and also offers **Gemini 3.8 Live**.

With the workspace route enabled, call audio and captions travel through the paired Hub and selected container. Only that container connects to the chosen provider. This can add latency. The setting is saved separately for each provider on this device and shown before each call. Remote does not retry, reroute a call or change models on failure.

Pi already supplies the reasoning model list. A new text model, OAuth login or arbitrary API key does not establish a voice protocol. Voice capabilities come from the trusted adapters in [remote/gemini.mjs](remote/gemini.mjs), not a separate browser preset list.

- **Voice Input** (microphone): hold and release to dictate, or tap once to start and again to finish. Keyboard users can activate the button twice. The transcript is appended to the current message. Edit it and use the normal Send button. Dictation never submits or executes a command on its own.
- **Voice Agent → Live + Pi**: talk normally or ask for a workspace task. Tap **Review Pi task** for a suggestion or **Ask Pi** to edit your last transcribed words or type a new request. Check the workspace and choose **Approve & send** or **Discard**. Neither ends the call.
- Keep talking while Pi works. The panel shows progress and a short result. For a follow-up about the result, ask Pi again in the same workspace. The live model does not receive Pi replies or gain workspace access. **End call** stops voice, not Pi. **Abort** stops Pi without hanging up.
- The mic and playback pause during review and optional readouts, then return to their previous mute settings. Choose whether to read the reply on each task. This uses the configured browser or cloud voice, not the live model. The call stays connected and can still incur charges during pauses. The ten-minute limit still applies.
- **Web search** is off for every new **Live + Pi** call. Enable it before **Start conversation** to let the model look up public information when needed. End the call to change this choice. It does not change Pi's tools or approve tasks. Search activity appears when the service reports it. Search can cost extra, and the provider may retain data.
  - **Google Direct** supports Gemini Live 1 and Gemini Live Duplex 1 on both routes. [Google Search](https://ai.google.dev/gemini-api/docs/terms#grounding-with-google-search) retains prompts, context and output for 30 days. Google suggestions appear with the reply when provided. They are cleared on hangup.
  - **OpenRouter** uses its [Realtime search tool](https://openrouter.ai/docs/guides/overview/multimodal/realtime#tools-and-function-calling) with Exa, not a separate key. Free and BYOK endpoints cannot use this tool. [Inference ZDR does not cover Exa](https://openrouter.ai/docs/guides/features/server-tools#privacy-and-regional-availability).
  - **Vercel AI Gateway** calls do not offer search. [Model ZDR does not guarantee tool ZDR](https://vercel.com/docs/ai-gateway/security-and-compliance/zdr). No provider or route is switched for search.
- **Captions** are on by default in **Live + Pi**. Follow **You** and **AI** separately, even when you speak at the same time. Toggle captions during a call without reconnecting. The text comes from the call itself, not a second transcription service. What appears and how quickly it updates depend on the model. The browser remembers the switch, not the captions.
- In **Pi only** (Pi Assistant without a live call), pause to finish a request. With local pause detection, tap **Finish & transcribe** if quiet speech or background noise prevents automatic completion. This sends the current recording once. **Cancel** discards it. Review every task. The mic is off during approval and Pi execution. The panel shows tool progress and can read out a short result. By default the mic reopens after a successful reply.

**Approve & send** sends a plain prompt to the selected Pi session. Check the task and workspace carefully: Pi can run tools and change files. Stopping audio, switching workspaces or leaving the tab stops voice, not Pi. Use Abort to cancel Pi.

Hong Kong Cantonese with English terms is the default. Voice settings stay in the browser and do not change the Pi reasoning model. **Test mic** stays local. Recording, calls and speech tests can incur provider charges. Local pause detection still sends the utterance to the selected service. Optional spoken results are off by default. Cloud readouts send a filtered excerpt of Pi's answer to the selected provider, and browser voices may use a network service. Filtering cannot guarantee removal of secrets.

If a voice request fails, use **Refresh providers** to check the paired Hub and selected workspace without uploading audio or running inference. This checks configuration, not provider access or quota. If the Hub returns no details (HTTP 502), compare with paired localhost on the host to isolate a possible tunnel issue. When reporting a failure, include the operation, provider and error message, not URLs, keys or recordings. Remote never retries audio automatically.

Remote does not save recordings. Approved prompts and replies enter normal Pi history. Audio and captions stay off the shared Pi RPC stream. The Hub limits requests to 30 starts per minute, four concurrent adapters and one minute per recorded utterance. These are not spending caps. Run `node --test tests/remote-voice.test.mjs` for local tests with simulated Docker, Pi, Google, Vercel and OpenRouter services.

---

## Host Schedules

```sh
hihi schedule '0 9 * * 1-5' ./report.md --name digest --out './reports/%Y%m%d.md'
hihi schedule ls
hihi schedule logs digest -f
```

- Prompts are re-read on every run; editing `report.md` does not require re-registration.
- `hihi schedule run <name>` executes immediately and streams progress to `stderr`.
- Add `--debug` to `run` or `logs` to inspect model turns and tool timings.
- `hihi setup uninstall` unregisters OS jobs while preserving task definitions and logs; run `hihi schedule sync` after reinstalling to restore them.

---

## Container Network Diagnostics

Inside a running container, run `hihi` or `hihi vpn` to check gateway status, latest WireGuard handshake, external IP probe, DNS, and IPv6. Use `hihi vpn on|off|restart` to control an active gateway.
