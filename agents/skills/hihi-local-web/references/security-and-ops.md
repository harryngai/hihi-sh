---
name: security-and-ops.md
description: Security invariants, tunnel topology lifecycle, OS daemon setup, and verification checklist for hihi-local-web.
version: "1.0.0"
updated: "2026.12.30"
---

# Security & Operations Reference (`hihi-local-web`)

## 1. Security invariants

- **Loopback only:** App servers listen on `127.0.0.1:<port>`. Never expose `0.0.0.0` unless explicitly running isolated local LAN testing with a warning.
- **Process isolation:** Start app servers through `env -i PATH="$PATH" HOME="$HOME" ...` passing only required app variables. Never pass `CLOUDFLARE_API_TOKEN`, `TUNNEL_TOKEN`, or unrelated API keys into the web server process.
- **Direct localhost control plane (`/_local/*`):** Verify loopback socket address, localhost `Host`, matching `Origin` if present, absence of `cf-ray`, `cf-connecting-ip`, `x-forwarded-for`, `x-forwarded-proto`, and `forwarded`, and absence of any `Authorization: Bearer` header.
- **Stealth entry:** Expose only the explicit entry prefix (e.g. `/v1` or `/chat`). Unrecognized paths, unexpected methods, or bare `/pair` without `?t=` drop the TCP socket (`req.socket.destroy()`) so Cloudflare serves its native `502 Bad Gateway`, or return a minimal `502` when ingress already restricts the path regex. Always use `http_status:502` as the tunnel catch-all rule (both Mode A and Mode B) so unknown paths/hostnames are indistinguishable from an offline origin.
- **Stealth-safe branding & favicon handling:**
  - Never serve a domain-wide `/favicon.ico`, `/apple-touch-icon.png`, or `/apple-touch-icon-precomposed.png` fallback (`IMPLICIT_BRAND_PATHS`); stealth-drop them exactly like `/` and unknown paths.
  - Only explicitly recognised app routes (e.g. `/chat`, `/v1`, `/schedule`) may advertise their own `<link rel="icon">`, `<link rel="apple-touch-icon">`, `<link rel="manifest">`, and Open Graph/Twitter metadata.
  - Use app-specific, content-hashed asset filenames via `createBrandAssets()` (e.g. `/<slug>-icon-<hash>.png`, `/<slug>-manifest-<hash>.webmanifest`, `/<slug>-og-<hash>.png`) instead of query-string-only cache busting (`?v=...`) for Safari and CDN reliability. Serve them with `Cache-Control: public, max-age=86400, immutable` and `X-Content-Type-Options: nosniff`.
  - Allowlist only required public static branding assets. Never leak private data, session state, or device details through branding assets or link previews.
  - **Cache purge note:** If a domain previously served `/favicon.ico` (or unhashed icons), perform a one-time Cloudflare **Custom URL Purge** (e.g. `https://<host>/favicon.ico`, `https://<host>/apple-touch-icon.png`, `https://<host>/apple-touch-icon-precomposed.png`) after deploying the stealth-drop fix.
- **Pairing tokens:** 32 random bytes (`base64url`), stored only in memory as SHA-256 hex digests, 10-minute TTL, capped at 64 pending entries. Never write pairing tokens to disk. Always require `POST` to redeem (prevents link previewers or browser prefetching from consuming tokens on `GET`).
- **TOTP (RFC 6238):** 160-bit Base32 secret, SHA-1, 6 digits, 30s step, ±1 window, constant-time comparison. Rate limit failures (5 attempts / 60s per IP + bucket).
- **WebAuthn Passkeys:** Parse `attestationObject` on the server with CBOR/COSE verification (`authData` -> `rpIdHash`, UP `0x01`, AT `0x40`, optional UV `0x04` when `userVerification: 'required'`, credential ID match, ES256 `-7` or RS256 `-257` stored as JWK). Never trust raw client-supplied SPKI during new registration. Consume challenges atomically once (5-minute TTL, bounded at 512 without evicting live entries). Enforce strict `signCount` anti-rollback: whenever either stored or asserted `signCount` is non-zero, require `asserted > stored`. Rate limit login attempts (10 / 60s per IP).
- **Stateful opaque sessions:** 32 random bytes (`base64url`), persisted on disk strictly as SHA-256 hex digests. Prefix cookie name with `__Host-` on HTTPS with `Path=/; HttpOnly; SameSite=Strict; Secure`. Infer HTTPS from `configuredOrigin` only when the request `Host` matches `configuredOrigin` (never merely from `!isDirectLocalhost(req)`), because browsers may send `Origin: null` on `http://127.0.0.1` form `POST`s under `Referrer-Policy: no-referrer` and silently drop `Secure`/`__Host-` cookies over plain HTTP. Support single-device revocation (`revokeSession` / `revokeSessionById`) and full revocation (`revokeAll`).
- **CSRF protection:** Reject any state-changing request whose `Sec-Fetch-Site` is present and neither `same-origin` nor `none`. Require exact `Origin` match when present. For Safari form `POST`s under strict referrer policies that send `Origin: null` or omit `Origin`, allow only when `Sec-Fetch-Site === 'same-origin'`, `Referer` matches an allowed origin, or the request is direct localhost.
- **Scoped Bearer isolation:** Store only SHA-256 digests. Reject any request carrying `Authorization: Bearer` on all cookie-only routes (`403`) even when a valid session cookie is also present. Reject Bearer requests carrying a browser `Origin` header (`403`).
- **HTTP headers:** Send `Cache-Control: private, no-store`, `X-Robots-Tag: noindex, nofollow, noarchive`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, and strict CSP without inline scripts or styles where practical.
- **Private storage:** State directories mode `0700`. State and tunnel token files must be regular files (no symlinks) mode `0600`. Write updates atomically using `O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW` + `fsync` + `rename`.
- **QR code convention:** Terminal output prioritizes system `qrencode -t UTF8 -m 2`. Web `/_local/qr` SVG and no-`qrencode` terminal fallback use `lib/qr.mjs` (`buildMatrix`, ISO 18004 ECC-L V1–V9, compact half-block UTF-8).

## 2. Tunnel topology & port allocation

Assign each app on a host a unique loopback port (for example `8765`–`8799`). Keep one `cloudflared` daemon per `(device, network-namespace)` for persistent apps (Mode A).

### Mode A: Shared Host Tunnel

1. Bootstrap once per `(device, netns)`:
   ```bash
   node scripts/cf-setup.mjs --bootstrap-shared-tunnel host-apps --token-file ~/.config/cloudflared/host-apps.token
   ```
2. Install the host `cloudflared` unit from `template/launchers/host-cloudflared.service.template` (Linux `systemd`) or `template/launchers/host-cloudflared.plist.template` (macOS `launchd`).
3. Attach each app (refuses duplicate local `service` port bindings and never overwrites unrelated DNS or sibling routes):
   ```bash
   node scripts/cf-setup.mjs --shared-tunnel host-apps \
     --hostname app1.example.com --service http://127.0.0.1:8770 --path '^/v1(/.*)?$'
   ```
4. Set `TUNNEL_MODE=shared` in the app's launcher so `start`/`stop` manage only the app server and never touch `cloudflared`.
5. Retire an app route without affecting sibling apps:
   ```bash
   node scripts/cf-setup.mjs --remove-route --shared-tunnel host-apps --hostname app1.example.com
   ```

### Mode B: Dedicated Per-App Tunnel

```bash
node scripts/cf-setup.mjs \
  --hostname app.example.com --service http://127.0.0.1:8780 --path '^/v1(/.*)?$' \
  --token-file ~/.config/my-app/cf.token --config-file ~/.config/my-app/config.env --env-prefix MY_APP
```

Set `TUNNEL_MODE=dedicated` in `ctl.sh`. Always pass tunnel tokens via `--token-file` (`0600`) rather than exposing tokens in process command lines.

### Mode C: Ephemeral Quick Tunnel

Set `TUNNEL_MODE=quick` or run `./scripts/ctl.sh start --quick` for local testing on a temporary `https://*.trycloudflare.com` URL. No Cloudflare API token is required. Stop cleans up the quick tunnel process and URL state file.

## 3. Legacy state migration

When migrating older apps that stored stateless HMAC secrets, plaintext `pairTokens`, or raw `spki` passkeys:

- `createAuthStore` preserves `totpSecret`, `totpConfirmed`, `passkeys` (reading legacy `spki` keys during login verification), and existing hashed Bearer tokens.
- Plaintext `pairTokens` and legacy HMAC signing secrets are dropped; existing browser cookies expire once on upgrade and users sign back in via their existing Passkey or a fresh pairing QR.

## 4. Verification checklist

- [ ] `/` and unknown paths return `502` or drop TCP connection (never expose app HTML or API listings).
- [ ] `/_local/health` returns `403` when `cf-ray`, `cf-connecting-ip`, `x-forwarded-for`, `x-forwarded-proto`, or `forwarded` is present, or when `Authorization: Bearer` is sent.
- [ ] `GET /pair?t=...` performs zero state mutation; only `POST` redeems and deletes the single-use token.
- [ ] Pairing fails with `429` after 5 invalid TOTP codes; Passkey login fails with `429` after 10 invalid assertions.
- [ ] WebAuthn registration rejects malformed `attestationObject`, mismatched `rpIdHash`/`origin`/`challenge`, and login rejects non-advancing `signCount` (`N -> N`, `N -> 0`).
- [ ] Cookie sessions use `__Host-` + `Secure` on HTTPS, `HttpOnly`, `SameSite=Strict`, and single-device logout invalidates the server-side digest immediately.
- [ ] Cross-origin `POST`/`DELETE` fail with `403`; Safari `Origin: null` succeeds only with `Sec-Fetch-Site: same-origin` or matching `Referer`.
- [ ] Scoped Bearer tokens succeed only on their write endpoint without `Origin`, and fail with `403` on all cookie routes (even alongside a valid cookie).
- [ ] `cf-setup.mjs` rejects DNS collisions, differing existing routes, and shared-tunnel port collisions.
- [ ] `ctl.sh` in `TUNNEL_MODE=shared` never starts or kills `cloudflared`; in `dedicated` and `quick` modes it manages only its own `owned_pid`.
