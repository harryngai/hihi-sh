---
name: hihi-cfworker
description: Build, scaffold, or extend a Cloudflare Worker serving static pages and a TypeScript API, with optional storage, passkeys, hidden admin routes, or private pages. Use for Worker or edge web apps, Wrangler, Workers KV, or D1.
metadata:
  version: "1.23.0"
  updated: "2026.12.25"
---

# Cloudflare Worker

For existing Workers, preserve layout, framework, and provisioning commands; edit affected entry points in place.
For new projects, copy only needed files from `template/` beside this file (`wrangler.jsonc`, `src/index.ts`, `src/apps/example.ts`, `public/`, `setup.sh`, `package.json`, `tsconfig.json`, `.gitignore`) and strip unused placeholders/routes.

## Rules

1. Preserve existing Worker/package names, theme tokens, and frontend stack (vanilla JS is fine for small apps; pin any added dependencies).
2. Validate all request inputs in each `src/apps/*.ts` handler; return `400` on invalid input.
3. Omit CORS for same-origin APIs; if cross-origin is needed, allow only the named origin.
4. Set secrets via `npx wrangler secret put NAME`, type them in `Env`, and read via `env.NAME`.
5. **Access control:** For passkeys, secret/admin routes, or private pages, read [references/access-control.md](references/access-control.md) first. Set `assets.run_worker_first: true` with explicit routes and a default `404`; authorize both HTML and API/download endpoints.
6. **Provisioning (`setup.sh`):** Read `hihi-shell` before editing. Make resource creation idempotent, validate returned IDs, and patch `wrangler.jsonc` without overwriting existing configured resources.

## Commands

```bash
npm install           # if dependencies are missing/changed
./setup.sh --provision  # only after approval to provision the template's KV namespaces
npx wrangler dev      # local verification
npx wrangler deploy   # only when explicitly asked
```
