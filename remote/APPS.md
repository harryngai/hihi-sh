---
name: hihi Apps
description: OpenAI-compatible /v1/ completions served by the hihi Hub through sandboxed Pi.
version: 2.0.0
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

## Issue and revoke keys (host)

Keys are bound to a running `hihi --remote pi` container ID and an exact `provider/model`. Only the SHA-256 hash is stored under `~/.local/state/hihi/apps/v1.sqlite` (mode `0600`).

```sh
mkdir -p -m 700 "$HOME/.config/hihi-keys"
hihi app pair my-app --container hihi-cli-12345 \
  --model provider/model \
  --out "$HOME/.config/hihi-keys/my-app.key"
```

Add `--persona "Short system instructions"` to set default instructions, or `--tunnel` to allow access through a configured named HTTPS Cloudflare Tunnel (with `HIHI_REMOTE_LAN=0` and Remote auth enabled).

Manage keys:

```sh
hihi app list
hihi app revoke my-app
hihi app revoke --all
```

`hihi remote off` stops the Hub and keeps App keys. `hihi remote revoke` revokes both browser pairings and App keys. Re-pair after replacing the target container.

## Call `/v1/chat/completions`

Use any standard HTTP client or OpenAI-compatible SDK. Set `baseURL` to `http://127.0.0.1:8765/v1` (local) or `https://<your-tunnel-host>/v1` (named tunnel).

```sh
KEY=$(cat "$HOME/.config/hihi-keys/my-app.key")
curl -sS http://127.0.0.1:8765/v1/chat/completions \
  -H "Authorization: Bearer $KEY" \
  -H "Content-Type: application/json" \
  -d '{"messages":[{"role":"user","content":"Hello"}]}'
```

Or with the built-in helper:

```sh
echo "Hello" | hihi app ask --key-file "$HOME/.config/hihi-keys/my-app.key"
echo "Hello" | hihi app ask --key-file "$HOME/.config/hihi-keys/my-app.key" --stream
```

With Node.js `fetch`:

```js
const res = await fetch(`${process.env.HIHI_APP_URL}/v1/chat/completions`, {
  method: 'POST',
  headers: {
    Authorization: `Bearer ${apiKey}`,
    'Content-Type': 'application/json',
  },
  body: JSON.stringify({
    messages: [{ role: 'user', content: 'Hello' }],
    stream: false,
  }),
});
const data = await res.json();
console.log(data.choices[0].message.content);
```

## Develop inside a workspace

Inside a `hihi pi` workspace, test against a temporary loopback `/v1/` server backed by a separate restricted Pi process (never your coding session):

```sh
echo "Hello" | hihi app dev --model provider/model -- hihi app ask
```

`dev` passes `HIHI_APP_URL` (`http://127.0.0.1:<port>`) and a private temporary `HIHI_APP_KEY_FILE` (mode `0600`) to your command, then deletes the key on exit.

## Security and limits

- App requests run in `/tmp` with `--no-session --no-tools --no-mcp --no-extensions --no-prompt-templates --no-skills --no-themes --no-context-files --no-approve --offline`.
- Requests carrying a browser `Origin` header are rejected (`403`). Keep keys on your backend or device, never in browser code.
- `model` in the request body must match the key's bound `provider/model`, key name, or `"default"`. Unsupported fields such as `tools`, `tool_choice`, or `functions` return `400`.
- Limits: 64 KiB JSON body, 32 messages / 32 KiB total text, 1 active request per key, 4 globally, 12 requests/minute per key, 120-second deadline. Disconnecting aborts the running Pi task.
- Streaming (`stream: true`) emits standard SSE `chat.completion.chunk` events with 15-second `: keepalive` comments for Cloudflare compatibility.
- No automatic model fallback. Provider terms, quotas and billing still apply.
