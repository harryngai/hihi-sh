---
name: hihi-local-web
description: Build, secure, or extend local-first private web apps exposed over Cloudflare Tunnel (Mode A shared host tunnel, Mode B dedicated tunnel, or Mode C quick tunnel) with stealth 502 routing, QR/TOTP pairing, WebAuthn Passkeys, stateful opaque sessions, and optional scoped Bearer tokens. Zero external npm dependencies.
metadata:
  version: "1.0.0"
  updated: "2026.12.30"
---

# Local-First Web App over Cloudflare Tunnel

Use this skill for private web apps that run on a loopback host port (`127.0.0.1:<port>`) behind `cloudflared`, with zero inbound port forwarding and zero external npm dependencies.

## Choose the right architecture

| Need | Use |
|---|---|
| Host-bound data, local CLI/containers/hardware, personal PWA | **`hihi-local-web`** (this skill) |
| Cloud edge app, Workers/KV/D1/Durable Objects/Containers | `hihi-cfworker` |
| Raw non-HTTP service (e.g. host SSH) with zero custom UI | Cloudflare Tunnel + Cloudflare Access (Zero Trust policy) |

## Choose the tunnel topology

| Mode | When to use | Lifecycle |
|---|---|---|
| **Mode A — Shared host tunnel** (`TUNNEL_MODE=shared`) | Recommended default for persistent multi-app hosts. One `cloudflared` daemon per `(device, network-namespace)`. | Host infrastructure owns `cloudflared` (`launchers/host-cloudflared.*`). Each app only starts/stops its own loopback server. Cloudflare remotely managed ingress hot-reloads new hostnames without restarting `cloudflared`. Stopping one app leaves its port closed so Cloudflare naturally returns `502`. |
| **Mode B — Dedicated per-app tunnel** (`TUNNEL_MODE=dedicated`) | Distributable CLIs, on-demand kill-switch apps, separate network namespaces (e.g. VPN netns vs direct), or isolated high-privilege services. | App controller (`scripts/ctl.sh`) manages both the Node server and its own `cloudflared --token-file` process. |
| **Mode C — Ephemeral quick tunnel** (`TUNNEL_MODE=quick` / `--quick`) | Local prototypes and temporary mobile testing with no Cloudflare API token. | App controller starts `cloudflared --url http://127.0.0.1:<port>`, captures `https://*.trycloudflare.com`, and removes it on stop. |

## Template layout & upstream sync

Copy only needed files from `template/` beside this `SKILL.md`:

- `template/lib/auth.mjs` — TOTP (RFC 6238), CBOR/COSE WebAuthn Passkeys (ES256/RS256 + legacy SPKI read compat), strict `signCount` anti-rollback, dual rate limiting, in-memory SHA-256 pairing tokens (`POST`-only redemption), stateful opaque hashed `__Host-` sessions (`SameSite=Strict`), strict `isDirectLocalhost`, Safari-safe `verifySameOrigin`, optional scoped Bearer tokens, and atomic `0600` persistence.
- `template/lib/qr.mjs` — ISO 18004 `buildMatrix` (ECC-L, V1–V9), `renderSvg`, compact half-block `renderTerminal`, and `renderTerminalBest` (prioritizes system `qrencode -t UTF8 -m 2`).
- `template/lib/local-server.mjs` — `/_local/{health,pair,revoke,qr}` control plane, stealth `502` drop (`destroy` or `http502`), strict CSP/security headers, bounded body readers, and recursive `.mjs` freshness checker.
- `template/public/auth.js` — Zero-dependency WebAuthn browser helper sending `attestationObject` on registration.
- `template/scripts/cf-setup.mjs` — Idempotent Cloudflare Named Tunnel & DNS provisioning for Mode A (`--bootstrap-shared-tunnel`, `--shared-tunnel`, `--remove-route` with port-collision guard) and Mode B (dedicated tunnel with optional `--path` regex and `--delete-dedicated`). Uses `--config-file` (never `--env-file`, which Node.js v22 intercepts).
- `template/scripts/ctl.sh` — Colorful TTY-gated, clean `env -i` launcher supporting `TUNNEL_MODE|APP_TUNNEL_MODE=shared|dedicated|quick|none`, `owned_pid` + `/_local/health` PID recovery, direct `kill -0` child polling for `cloudflared`, and `setup|start|stop|status|pair|revoke`. Run `<app> setup` interactively to configure Mode A (numbered menu of existing tunnels), Mode B, Mode C, local-only, or `5) Remove / clean up`. Changing tunnel mode or hostname automatically revokes all sessions, TOTP, passkeys, and Bearer tokens.
- `template/scripts/pair.mjs` — Colorful localhost pairing CLI (`qrencode -t UTF8 -m 2` first, half-block UTF-8 fallback, plus `/_local/qr` link). Shows Step 1 TOTP QR only when a tunnel URL is active (or `--totp` is passed).
- `template/launchers/` — Linux `systemd` and macOS `launchd` templates for Mode A host tunnel and app daemons.

Keep vendored core files (`auth.mjs`, `qr.mjs`, `local-server.mjs`) byte-identical with upstream headers (`// upstream: hihi-local-web/template/lib/<file>` and `// version: 1.0.0`). Place app-specific route logic or legacy export aliases in thin adapter modules.

## Non-negotiable security rules

Read [references/security-and-ops.md](references/security-and-ops.md) before configuring auth, tunnels, or daemon units.

1. Bind HTTP servers strictly to `127.0.0.1` and launch them with scrubbed `env -i` so tunnel/Cloudflare credentials never enter the app process.
2. Restrict `/_local/*` with `isDirectLocalhost(req)` (blocking `cf-ray`, `cf-connecting-ip`, `x-forwarded-for`, `x-forwarded-proto`, and `forwarded`) and reject any Bearer header.
3. Expose only the explicit app prefix (e.g. `/v1`); drop `/` and unknown probes via `stealthDrop` (`req.socket.destroy()` for Cloudflare native `502`, or explicit `502` behind path-scoped ingress). Never serve a domain-wide `/favicon.ico`, `/apple-touch-icon.png`, or `/apple-touch-icon-precomposed.png` fallback; serve app-specific content-hashed branding assets via `createBrandAssets()`.
4. Redeem pairing tokens only via `POST`, store only SHA-256 digests in memory, and never persist plaintext pairing/session/Bearer tokens. Direct `127.0.0.1` and direct LAN (no proxy/CF headers) pair with the single-use token only (no TOTP); Named Tunnel and Quick Tunnel traffic always require TOTP 2FA (plus Passkeys on fixed HTTPS domains).
5. Separate cookie sessions (`__Host-` + `Secure` on HTTPS, `HttpOnly`, `SameSite=Strict`, hashed opaque tokens for per-device revocation) from scoped Bearer tokens. Reject Bearer headers on cookie-only endpoints (`403`) and reject browser `Origin` headers on Bearer-only endpoints (`403`).
6. Read `hihi-shell` before editing `.sh` scripts. Store `cloudflared` tunnel tokens in `0600` files passed via `--token-file`.

## Commands

```bash
node --test tests/*.test.mjs   # run core verification tests
bash -n template/scripts/ctl.sh # syntax check shell launcher
```
