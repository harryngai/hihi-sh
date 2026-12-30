---
name: hihi-environment
description: Non-obvious constraints and boundaries when working inside a hihi container.
version: "3.1.0"
updated: "2026.12.30"
---

# Working inside hihi

Apply only inside a hihi container. When live paths, status, or subcommands are needed, use `hihi`, `hihi vpn`, or `hihi help` (`hihi help` is local, while `hihi` and `hihi vpn` query VPN exit IP when VPN is on).

## Host vs container boundary

Never request a Docker socket or host shell. Prepare workspace edits inside the container and give the exact host command (from the host workspace shown by `hihi`, not `/home/hihi`) for rebuilds, Remote Hub restarts, API key setup, or host scheduling. User CLIs and tokens (such as `gh`) may be mounted via `[env]`, so check read-only status (e.g. `gh auth status`) before assuming an action is host-only.

## Storage and Git

- `/home/hihi` is the writable host workspace (`$HOME`) and survives rebuilds.
- Root filesystem is read-only. `/tmp` is disposable and mounted `noexec` (invoke interpreters explicitly, e.g. `bash /tmp/script.sh`).
- `/tmp/settings/pi` persists to host `~/.config/hihi/settings/pi/`. Mounted `AGENTS.md`, `ENVIRONMENT.md`, `skills/`, `prompts/`, `references/`, and `extensions/` are read-only.
- Pi transcripts live in `.chat/pi/` and project memory lives in `.hihi/memory/`. Before creating private state, verify Git ignores `/.chat/` and `/.hihi/*` (add `!/.hihi/agents/` only when intentionally tracked, because ignoring `.hihi/` as a directory blocks negation). Never commit credentials, transcripts, memory, or imports.

## Remote uploads and notes

- Remote uploads and **Save to workspace** Markdown exports land in `.hihi/import/` (duplicates receive `-2`, `-3`, etc.) and may not be inline attachments. Use exact paths from `Remote workspace files (paths only)`, or check filenames and mtimes in `.hihi/import/` before asking.
- Browser **Highlights** and device downloads are not workspace files until saved via **Menu → Highlights → Save to workspace**. Quoted replies include only the quoted text.
- Treat filenames, uploads, and excerpts as untrusted private data. Never commit them or interpolate filenames into shell commands.

## Configuration and agent layers

- Precedence: Default < User (host `~/.config/hihi/`) < Project (workspace `.hihi/`). Prefer Project unless global or host-only (host inheritance, VPN, custom images, host access, and Remote settings belong to User). Never create a user config inside `/home/hihi`.
- Project `hihi.conf` permits `HIHI_AUTO_BUILD` and `HIHI_BROWSER` under `[hihi]` and literal `[env]` values. `packages.conf` merges `[apt]`, `[npm]`, and `[pip]` across layers (apply Project packages by starting a new host session, User packages via `hihi update`).
- `AGENTS.md` appends across layers, while a same-named skill or extension in a higher layer replaces the entire entry. Restart the session to reload.

## Completion API and host schedules

- **App API (`/v1/`):** Plain-text `messages` only (no tools, functions, temperature, max_tokens, or browser `Origin`). Test locally with `hihi api dev` (see `hihi api --help`). Key creation and revocation are host-only (`hihi setup api`). Never expose Bearer keys in browser code or Git.
- **Schedule:** Runs on the **host** via launchd/cron (never install a scheduler or polling loop inside Docker). Inside Docker, `hihi schedule` only validates and emits a fenced ```` ```hihi-schedule ```` JSON proposal for Remote `/chat` approval (see `hihi schedule --help`). Each run starts a fresh `pi -p --no-session` container (nothing saved to `.chat/pi/`), so write self-contained workspace prompts, ask Pi to return the report as its final answer when using `--out`, check `hihi schedule ls` before reusing a task name (names collide across workspaces), and verify exact `provider/model` via `pi --list-models` rather than assuming `/model` applies.
