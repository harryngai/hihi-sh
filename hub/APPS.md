---
name: hihi Apps
description: Per-folder setup/on/off/ask for OpenAI-compatible /v1/ completions via sandboxed Pi.
version: 2.3.4
updated: 2026.12.25
---

# hihi Apps (`/v1/` Completion option)

One hihi Hub exposes standard capabilities as separate options:

| Option | Auth | Endpoints | Typical consumer |
|---|---|---|---|
| **Completion** | Bearer key (`hihi_v1_...`) | `GET /v1/models`, `POST /v1/chat/completions` | External apps, backends, workers, CLI scripts |
| **Agent** | Session Cookie (TOTP / Passkey) | `WS /ws`, `/api/sessions` | `hihi remote` / `chat.hihi.sh` browser UI |
| **Files** | Session Cookie | `/api/files`, `/api/file`, `/api/import-file` | `hihi remote` / `chat.hihi.sh` browser UI |
| **Voice** | Session Cookie | `/api/voice/*` | `hihi remote` / `chat.hihi.sh` browser UI |

Every App key grants **Completion only**. It cannot open Remote WebSocket sessions, read or write workspace files, run shell commands, or access Voice.

## Per-folder quick start (host)

Just like `hihi remote`, configure and run each API from its project folder. Keys and configuration stay outside the folder under `~/.local/state/hihi/apps/` (`keys.json` and `keys/<name>.key`, mode `0600`) so nothing secret lands in Git.

```sh
cd ~/projects/my-app
hihi remote            # ensure the folder's Remote container and Hub are running
hihi api               # first run asks for model, creates key and prints URL
hihi api ask "Hello"   # test using the folder's saved key
```

Other commands:

```sh
hihi api ls                       # list configured API keys (use --json for machine output)
hihi api key [name] [--path]      # print raw key (or file path with --path)
hihi setup api [host]             # configure model, key and optional dedicated hostname
hihi setup api --tunnel           # use named tunnel or Hub quick tunnel
hihi setup api --quick-tunnel     # use trycloudflare.com (overrides named tunnel)
hihi setup api --no-tunnel        # localhost only (keeps key)
hihi setup api revoke [name|--all]# revoke key(s) and remove managed key files
```

`hihi stop` stops the Hub and tunnel (keeping API keys). `hihi setup remote revoke` revokes paired mobile devices and API keys.

## Call `/v1/chat/completions`

Use any standard HTTP client or OpenAI-compatible SDK with `baseURL` set to `http://127.0.0.1:8765/v1` (or the printed tunnel URL + `/v1`):

```sh
KEY=$(hihi api key)
curl -sS http://127.0.0.1:8765/v1/chat/completions \
  -H "Authorization: Bearer $KEY" \
  -H "Content-Type: application/json" \
  -d '{"messages":[{"role":"user","content":"Hello"}]}'
```

## Develop inside a workspace

Inside a `hihi pi` workspace, test against a temporary loopback `/v1/` server backed by a separate restricted Pi process (never your coding session):

```sh
echo "Hello" | hihi api dev --model provider/model -- hihi api ask
```

`dev` passes `HIHI_APP_URL` (`http://127.0.0.1:<port>`) and a private temporary `HIHI_APP_KEY_FILE` (mode `0600`) to your command, then deletes the key on exit.

## Security and limits

- App requests run in `/tmp` with `--no-session --no-tools --no-mcp --no-extensions --no-prompt-templates --no-skills --no-themes --no-context-files --no-approve --offline`.
- Requests carrying a browser `Origin` header are rejected (`403`). Keep keys on your backend or device, never in browser code.
- `model` in the request body must match the key's bound `provider/model`, key name, or `"default"`. Unsupported parameters (such as `tools`, `functions`, `temperature`, `max_tokens`) return `400`.
- Limits: 64 KiB JSON body, 32 messages / 32 KiB total text, 1 active request per key, 4 globally, 12 requests/minute per key, 120-second deadline. Disconnecting aborts the running Pi task.
- Streaming (`stream: true`) emits standard SSE `chat.completion.chunk` events with 15-second `: keepalive` comments for Cloudflare compatibility.
- Dedicated hostnames configured via `hihi setup api [host]` are pinned to that folder's key.
- No automatic model fallback. Provider terms, quotas and billing still apply.
