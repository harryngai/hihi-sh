---
name: hihi CLI changelog
description: User-facing changes to hihi CLI.
version: "2.6.44"
updated: 2026.12.30
---

# hihi CLI changelog

## Unreleased

- Auto-generate concise AI titles for untitled chat sessions in Remote **Resume Chat Session** using `openai-codex/gpt-6.3-astra` (with active-model fallback and `HIHI_TITLE_MODEL` override), and gently backfill older untitled sessions in the background without overwriting manual renames.
- Copy individual code blocks in Remote chat without including the surrounding message or language label.

## 2.5.0 - 2026.12.30

- Delete open chats from Remote history. After confirmation, Remote stops running work and opens a fresh chat in each affected tab before removing the saved conversation.
- Explain container abbreviations in compact status and keep VPN and flag columns aligned when a browser is running.

## 2.4.1 - 2026.12.30

- Enforce stealth-safe branding and favicon handling in `hihi-local-web` (`IMPLICIT_BRAND_PATHS`, `isImplicitBrandPath`, `createBrandAssets`) and Remote Hub: stealth-drop `/favicon.ico`, `/apple-touch-icon.png`, and `/apple-touch-icon-precomposed.png`, and serve content-hashed app-specific asset filenames instead of query-string versioning.

## 2.4.0 - 2026.12.30

- Reuse BuildKit downloads across CLI and browser rebuilds, with separate caches for workspace packages.

## 2.3.1 - 2026.12.30

- The shared CLI image now includes `poppler-utils` for extracting text and rendering PDF pages.

## 2.3.0 - 2026.12.30

- The shared CLI image now includes Cloudflare CLI (`cf`) alongside Wrangler. Existing Wrangler projects need no migration.

## 2.2.9 - 2026.12.30

- `hihi ls` marks pairs running a CLI image built with project packages as `pp` (`proj-packages`).

## 2.2.8 - 2026.12.30

- Give Remote Chat, Schedule and Usage distinct purple tab icons.

## 2.2.7 - 2026.12.30

- Add `hihi-local-web` skill with zero-dependency core modules (`auth.mjs`, `qr.mjs`, `local-server.mjs`), Mode A/B/C Cloudflare Tunnel tooling (`cf-setup.mjs`, `ctl.sh`, `pair.mjs`), and tests.
- Align Remote Hub (`remote/{hub,auth,qr,local-server}.mjs`, `remote/ui.js`) with `hihi-local-web`: CBOR/COSE WebAuthn Passkeys (`attestationObject` with legacy `spki` login compat), strict `signCount` anti-rollback, dual TOTP/Passkey rate limiting, in-memory SHA-256 `POST`-only pairing tokens, stateful opaque hashed `__Host-` sessions (`SameSite=Strict`), single-device logout, direct localhost/LAN token-only pairing, and `http_status:502` tunnel catch-all default.
- Fix `isHttpsRequest()` to infer HTTPS from `configuredOrigin` only when `Host` matches, preventing `Secure`/`__Host-` cookies from being dropped on `http://127.0.0.1` form `POST`s with `Origin: null`.
- Restore container `hihi _fetch` so the interactive bash prompt reports VPN exit details instead of `unverified`, and drop stale `1.2.0`/`2.0.0` version fallbacks.
- Wait for `Page.loadEventFired` in `hihi cdp` before checking `document.readyState` to avoid returning premature empty snapshots.
- Add `--out` field to the Remote `/schedule` editor to prevent clearing `--out` on save, and roll back external prompt files if schedule validation fails.
- Enforce same-origin `Origin` checks on authenticated Hub `POST` endpoints, stop trusting spoofable `x-forwarded-host`, stream `usage.jsonl`, use timing-safe API key digest comparison, and remove unused legacy helpers and commands.
- Support `--opt=value` flags and symlink/size checks in container `hihi-schedule`, and remove unused `remote.sh on` helper wording.
- Extract Remote UI styles and script into `/ui.css` and `/ui.js`, and modularize `hihi usage` (`hub/usage-cli.mjs`) and `hihi status` (`hub/status.sh`).
- Update docs and clean up obsolete skill artifacts and missing frontmatter headers.

## 2.2.6 - 2026.12.30

- Default inline schedule prompts to `<project>/.hihi/schedule/<id>.md` while keeping explicit file paths anywhere supported.
- Add `/spec` prompt template, Spec toggle, and one-tap capsule actions in Remote `/chat`.
- Surface stale backend `.mjs` restart status in Remote `/chat`, `/schedule`, and `/usage`.
- Fix nested Markdown lists and preserve `<ol start="N">` numbering in Remote `/chat`.

## 2.2.5 - 2026.12.29

- Add `/reload` to the Remote `/chat` slash command menu to restart the active Pi RPC session in place and reload extensions, skills, prompts, and models without dropping the chat.

## 2.2.4 - 2026.12.29

- Document `.hihi/memory/` as the workspace project memory directory in `ENVIRONMENT.md` and ignore `.chat/` in `hihi-sh/.gitignore`.

## 2.2.3 - 2026.12.29

- Clarify in `AGENTS.md` that environment and workspace details are operational context rather than a user profile, and personalize general answers only when explicitly requested.

## 2.2.2 - 2026.12.29

- Load `ENVIRONMENT.md` on demand only for workspace/runtime tasks, restore sequential-mutation and rule-hygiene guidance in `AGENTS.md`, make `hihi` status commands conditional, and fix the `/.hihi/*` + `!/.hihi/agents/` `.gitignore` pattern in `ENVIRONMENT.md`.

## 2.2.1 - 2026.12.29

- Tighten default `agents/AGENTS.md` and `agents/ENVIRONMENT.md` (cutting combined prompt size by ~53%) by merging overlapping rules and moving low-frequency schedule/API manuals to `--help` and tool schemas.

## 2.2.0 - 2026.12.29

- Package the `agy`, Ollama, and LM Studio extensions as standalone `@hihi-sh/pi-providers` (`agents/extensions/providers/`), move `agy` tool usage logging into `agents/extensions/usage.ts`, harden import-file deletion against symlinks, and remove legacy non-provider `agy` Remote fallback code.

- Add inline **Rename**, **Download Markdown**, and **Delete** buttons (with open-chat protection) to the Remote **Resume Chat Session** list.

## 2.1.0 - 2026.12.29

- Select Antigravity in Pi’s model picker or hihi Remote. Requests still run through the official `agy` CLI, while Pi saves chat history and reconnects to the agy conversation on resume. Use `/agy mode` to switch between plan and execute, and `/agy clear` to start fresh without deleting chat history.

- Install the shared `agy` CLI by default. Normal updates reuse the local binary. Refresh and rebuild options check for new versions without downloading the same version again.

- Handle non-interactive Pi `extension_ui_request` events (`notify`, `setStatus`, etc.) properly in Remote `/chat` instead of rendering them as `Action required` input dialogs with a `Submit` button.

- Move Remote `agy` controls (`Pi`/`agy`, `plan`/`execute`, `model`, `new`) into the existing **Select Model** modal and show them only when the `/agy` extension command is loaded in the active session.

- Scope `hihi usage` and `hihi usage reset` to the current workspace folder by default, adding `all` (`hihi usage all`, `hihi usage reset all`) for global scope.

- Add `hihi usage reset [--project <name>] [--yes]` to safely clear all or per-project records from the global usage ledger (with confirmation prompt; leaves per-project `.hihi/usage.jsonl` untouched).

- Add `/usage` web dashboard (`remote/usage.html`) and authenticated `/api/usage` endpoint in `remote/hub.mjs` with responsive mobile/laptop layout, daily `pi` vs `agy` stacked SVG bar chart, source split bar, and project/model breakdowns.
- Add compact `Pi | agy` control strip (`mode`, `model`, `new`) above the Remote composer and a `Usage` link in the Remote menu, plus automatic `ctx.ui.select` + `ctx.ui.confirm` fallback in `agents/extensions/agy.ts` for non-TTY/Remote sessions.

- Colorize `hihi usage` output (respecting `NO_COLOR`/TTY) and namespace `agy` usage records under `agy/<model>` so they never collide with direct API providers such as `google/<model>`.

- Simplify `agents/extensions/agy.ts` by removing redundant `effort` selection (reasoning effort is already encoded in most `agy` model IDs).

- Upgrade `/agy model`, `/agy mode`, and `/agy effort` pickers to custom TUI selectors supporting `Enter` (session only) and `Ctrl+S` (save as default in `settings.json`), with `[default]` and current markers.

- Add interactive pickers (`ctx.ui.select`) for `/agy mode`, `/agy model`, and `/agy effort`, and persist defaults under `"agy"` in Pi `settings.json` (with `.pi/settings.json` project override support).

- Add `/agy` command (`on`, `off`, `mode`, `model`, `effort`, `models`, `new`, `help`, and one-shot `<prompt>`) plus `step_update` live progress and step summaries in `agents/extensions/agy.ts` (0 Pi tokens in direct/sticky mode).

- Add `agents/extensions/usage.ts` (and `agy` tool logging in `agy.ts`) to record token usage metadata (no prompts or replies) to both global `~/.local/state/hihi/usage/usage.jsonl` and per-project `.hihi/usage.jsonl`, plus `hihi usage [--project <name>] [--json]` on the host.

- Move `agy` CLI management to the host (`hihi install agy`, `hihi update agy`, `hihi agy`) and remove container-side `hihi install agy`. Store credentials, deny rules and sessions in `~/.config/hihi/settings/agy/` (mode `0700`) and the shared Linux binary in `~/.local/state/hihi/opt/agy/agy`, mounting merged `AGENTS.md` and `skills/` read-only.
- Add optional `agents/extensions/agy.ts` Pi extension to delegate heavy, multimodal, or multi-step tasks directly through the official `agy` CLI via `stream-json` (inactive when `agy` is not installed; defaults to read-only `mode="plan"`), including `effort` selection and `agy_models` for live provider/model discovery.

- Move Remote chat UI to `/chat` (with PWA `start_url` and `/pair` redirect updated). Proxied requests to `/` and unknown paths drop the connection (Cloudflare `502 Bad Gateway`), while direct localhost `/` redirects to `/chat`.
- Add `/schedule` web UI and authenticated `/api/schedules*` endpoints backed directly by `schedule/schedule.sh` (view, create, edit, linked Provider/Model dropdowns with full `pi --list-models` output, run, logs, pause, resume, remove and sync). Add `pause` and `resume` subcommands to `hihi schedule`.
- Add a **Markdown** toggle (saved in `localStorage`) to the `/schedule` Logs dialog with HTML-escaped rendering for headings, lists, quotes, code blocks, tables and `http(s)` links.
- Add **Effort** (`--thinking`) selector to `/schedule`, `hihi schedule` CLI and container proposal blocks, and remove redundant `(optional)` labels where `default` is offered.
- Isolate Remote `PiSession` instances per browser tab (`tab` ID in `sessionStorage`, with 10-minute idle cleanup) so multiple tabs on the same container can view different histories independently.
- Standardize `hihi stop`: `stop` / `stop hub` stops only the Hub and tunnels; `stop <id>` / `stop remote` / `stop containers` stop matching container(s) while keeping the Hub; `stop all` stops all containers and the Hub (preserving pairings and API keys).
- Prevent `/api/schedules/save` from overwriting an existing schedule belonging to another project (returns HTTP `409`).
- Align container helper commands under `hihi`: `hihi cdp` (replacing `hihi-cdp`) and `hihi schedule` (replacing `hihi-schedule`, emitting validated `hihi-schedule` proposal blocks for approval in Remote `/chat` without mounting host schedules into Docker), bundled under `/opt/hihi/bin/` with non-root build self-checks.
- Overlay the Remote text-selection action bar (`#pickBar`) on the footer to prevent overlap and flashing when highlighting the last message.

## 2.0.0 - 2026.12.28

### Added

- Shared `hub/` core (`sandbox.mjs`, `app.mjs`, `app-cli.mjs`, `cf-setup.mjs`) extracted out of `remote/` for HTTP/WebSocket helpers, JSON-formatted Docker workspace verification with immutable container IDs, and the Pi RPC bridge.
- `remote/` now holds only the built-in browser app (`hub.mjs`, `ui.html`, `voice*`, `gemini.mjs`, `qr.mjs`, `remote.sh`) consuming `hub/`.
- OpenAI-compatible **Completion** option on the same Hub (`GET /v1/models`, `POST /v1/chat/completions`, streaming SSE with 15-second keepalive) with scoped, revocable Bearer keys stored in `keys.json` (mode `0600`, no SQLite warning) and strict per-folder hostname pinning.
- `hihi api` CLI with coloured, grouped help and per-folder `hihi api`, `ask`, `ls` and `key` on the host, plus `dev` and `ask` inside the CLI image (`/opt/hihi/app/`).
- `hihi start --quick-tunnel` (and `hihi --quick-tunnel`) to temporarily bypass a configured named tunnel with a `trycloudflare.com` quick tunnel without modifying `hihi.conf`.
- `hihi api` / `hihi setup api` support `--tunnel`, `--quick-tunnel` (overrides named tunnel) and `--no-tunnel` (localhost only).
- Unified `hihi setup` entry point (`setup remote [host|revoke]`, `setup api [host|revoke]`, `setup uninstall`), plus `hihi` / `hihi start` / `hihi stop`, `hihi bash`, `hihi run <cmd...>` and `hihi remote` (without `--remote pi`).
- Hub version reporting in `/_local/health` and `/api/sessions` with a restart warning in `hihi ls` when the running Hub differs from the installed version.

### Changed

- Consolidated the `/v1/` API guide into `README.md` and removed `hub/APPS.md` and `hihi api docs`.
- `hihi` (no args) now starts the Hub if stopped and shows status/QR; use `hihi bash` to open interactive bash and `hihi run <cmd...>` to run arbitrary commands.
- `hihi remote` (Cookie/Passkey, Agent, Files, Voice) and `hihi api` (Bearer, Completion) share `hub/` while keeping credentials, processes and workspace permissions strictly separated.
- `hihi setup remote revoke` also disables API keys, while `hihi stop` stops the Hub and keeps pairings and keys. Restart existing Hubs after updating to load `/v1/` routes.

## 1.23.0 - 2026.12.25

### Added

- See container resource usage by workspace with `hihi status -v` and inspect stop timing with `hihi stop --debug`.

- **Live + Pi** combines conversation with reviewed Pi tasks in one call. Keep talking while Pi works, see progress and optionally hear a short reply. **Pi only** remains available without a live call.
- Enable **Web search** for an individual Live + Pi call with Google Direct or OpenRouter. Search is off by default. See provider-specific privacy and fee notices before starting.
- Follow both speakers with separate live captions during Conversation, including overlapping speech on Gemini Live Duplex 1. Turn captions on or off without ending the call.
- Use OpenRouter Realtime (alpha) for Conversation through the paired workspace. Check the models listed for the selected key, or choose Gemini, Grok STT or Whisper for transcription.
- Finish and transcribe a Pi Assistant recording manually when local pause detection misses the end of a request.
- Check Vercel model eligibility, including Zero Data Retention restrictions, before recording. Choose Grok STT for dictation and Pi Assistant or Grok Voice 3.0 for Conversation without changing team policy.
- Offer a workspace WebSocket connection for Google Direct and Vercel calls, with separate route preferences for each provider. Add Gemini 3.8 Live on Vercel.

### Fixed

- Show live microphone levels during Conversation, including Gemini Live Duplex 1. Muting the mic or ending the call clears the meter.
- Send Google’s scoped WebRTC credential in a header, distinguish call setup errors and allow brief network interruptions.
- Start the Remote voice adapter explicitly in the selected workspace. Show separate errors for provider access, billing, network failures and Hub connectivity instead of a generic 502.

## 1.22.0 - 2026.12.25

### Added

- Type `/` in Remote to find chat controls, skills, prompt templates and extensions. Tap or use the arrow keys and Enter to fill in a command. Unsupported commands stay in the draft unless you choose **Send as text**.

### Fixed

- Keep your place when you scroll up in Remote chat, even as replies and tool results arrive. Tap **↓ Latest** to resume following the conversation.
- Run `/compact` with optional instructions as Pi's manual context compaction command in Remote instead of sending it as a chat message.

## 1.21.0 - 2026.12.25

### Added

- Render inline and display LaTeX equations in Remote chat and Markdown previews without sending formulas to an external service.
- See Pi's current context usage alongside the auto-compaction status above the Remote composer. Tap the percentage for token counts.
- Tap **Reply** next to **Copy** and **Save…** to quote an entire Pi message without selecting text.
- Jump from a Remote highlight to its original passage. Tap highlighted text to remove the highlight or open an underlying link.
- Paste images or drop files into Remote, retry failed uploads and optionally convert unsupported photos to JPEG. Attach the saved paths to your next chat message, including Markdown saved to the workspace.

### Fixed

- Queue Remote messages instead of rejecting them while Pi is auto-compacting or retrying. Show when Pi is compacting and how many messages are queued, including after reconnecting.
- Stream Remote uploads directly up to 32 MiB per file, without Base64 overhead. Only complete files appear in the import folder, and duplicate names never overwrite earlier uploads.

## 1.20.0 - 2026.12.25

### Added

- Highlight text in Remote chats, reply with a quote, and copy or save a reply, a selection or all highlights in a chat as Markdown.

## 1.19.1 - 2026.12.24

### Fixed

- Show Pi provider errors, including quota limits, in live and resumed Remote chats even when the model returns no text.

## 1.19.0 - 2026.12.23

### Added

- Add Voice Input for dictation and Voice Agent for realtime Conversation or reviewed Pi Assistant tasks with captions and optional readouts. Discover Google Direct, Vercel AI Gateway and OpenRouter from the selected workspace’s Pi credentials and effective `hihi.conf` environment. Voice controls follow provider capabilities. API keys stay in the container.

### Changed

- Allow `hihi update` and `hihi install` to rebuild directly from `~/.local/share/hihi` without requiring a persistent source checkout.
- Redesign `hihi ls` with a responsive table/list layout based on terminal width, compact flags (`r`, `s`, `pa`), parallel VPN probing with live in-place updates, and `-v`/`-w` flags.
- Strip secondary YAML frontmatter and template HTML comments when merging `AGENTS.md` layers, and update bundled agent guides for interactive TTY shells and container storage boundaries.

## 1.18.0 - 2026.12.20

### Changed

- Show scheduled task milestones, warnings and run summaries by default. Agents can report measured progress with the schedule-only `progress` tool. Add `--debug` to `schedule run` or `schedule logs` for model turns and tool timings from the same log.

### Fixed

- Show running hihi containers without a matching owner label separately in `hihi ls`. Keep them read-only and check VPN status only by verified container ID.

## 1.16.0 - 2026.12.15

### Changed

- Stage and validate installs, rebuild changed images, and restrict Docker cleanup to this installation. Stop older sessions before upgrading. Existing unlabelled resources are not removed automatically.
- Update shared CLI and VPN images once from any directory. Build only extra Project packages at launch and reuse them across workspaces. Non-default CLI images must already exist locally and are managed separately.
- Distinguish version updates from same-version syncs. Show CLI and VPN rebuilds and whether Remote Hub needs a restart. Omit the cleanup message when no images were removed.
- Show live model and tool progress in scheduled runs and logs. Separate registration from execution in `schedule ls`, record interruptions and keep progress out of reports.
- Keep settings, credentials, chat sessions, schedule definitions and logs on uninstall. Use `hihi schedule sync` after reinstalling.
- Save complete Safe Mode snapshots with pinned image IDs. Recreate old snapshots with `hihi safe --save` after verifying the new installation.
- **Configuration migration:** opt in to host variables by listing each key under User `[env]`. Move VPN, image, host access, Remote settings and custom build commands out of Project. Review the updated templates before upgrading.
- Combine rules and package lists, replace same-named skill and extension entries, and keep package and Python caches out of the workspace.
- Report gateway readiness, handshake and a cached exit probe separately. Keep the gateway isolated during restart.
- Require explicit permanent tunnel setup. Remote QR pairing now requires TOTP unless disabled. Start Pi only for selected workspaces and limit history reads, logs and connection buffers.

### Fixed

- Match exact scheduler IDs, retain existing jobs when registration fails, and preserve the last good report on task or output failure.
- Refuse conflicting Cloudflare DNS records and tunnels. Clear active connections and outstanding pairing challenges when revoking access.
- Read the CLI product version from `hihi/VERSION` independently of source file revisions.

## 1.15.6 - 2026.12.11

### Added

- Schedule inline prompts or Markdown files, select a model, and save dated output with `--out`.
- Test scheduling with a sandboxed add, list, run, log and remove cycle.

### Changed

- Render the container's status command and shell configuration from standalone sources.
