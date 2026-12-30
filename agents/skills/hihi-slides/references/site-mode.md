---
name: site-mode.md
description: "hihi-slides: Site mode: preview over HTTP and publish online."
version: "1.0.0"
updated: "2026.12.30"
---

# Site mode: preview over HTTP and publish online

Use this when the user asks to preview decks in a browser tab, share a link, or put decks online.

The site is an explicitly requested independent delivery destination.
Keep active offline production files at their canonical project-root paths and pass each selected package explicitly; never choose the first root package glob.
Site copies do not authorize copying private notes, restructuring active build sources, or deduplicating historical submissions.

```
python3 sdk/site.py ~/project/slides-site ~/project/topic.hihideck   # create or update; --remove DECK_ID unpublishes
```

The command converges `slides-site/`: it verifies the presenter against `runtime.lock.json`, validates and copies public decks only (never notes), rebuilds each public viewer, writes the index page, and creates `wrangler.jsonc`, `.gitignore` and `public/_headers` once.
Re-running changes nothing new, and the presenter is never regenerated per deck.
Serving and deploying use Cloudflare's `wrangler` through `npx` (Node.js required).

## Preview

- **In the hihi sandbox** (the `HIHI_PORTS` environment variable is set, for example `127.0.0.1:8787 → 8787`): if a port is published, run `npx wrangler dev --ip 0.0.0.0 --port <container port>` in `slides-site/` and give the user `http://localhost:<host port>/`.
  If no port is published, tell the user to restart the session with `hihi cli --port 8787`.
- **Anywhere else:** run `npx wrangler dev --port 8787` in `slides-site/`.
  If the user's browser runs on the same machine, give them `http://localhost:8787/`.
  If you run on a remote box the user cannot reach, say so and offer to package `slides-site/public/` for download instead; never claim a URL works without checking it.

## Publish online

Only when the user asks.
Run `npx wrangler deploy` in `slides-site/`.

- Credentials: in the hihi sandbox the Cloudflare token comes from `hihi.conf`.
  Elsewhere use the host's own mechanism (an existing `wrangler login`, or a `CLOUDFLARE_API_TOKEN` the user provides).
  Never read or print token files yourself; if no credentials are configured, stop and tell the user.
- Before deploying, tell the user the site is public to anyone with the URL unless they protect it with Cloudflare Access.
- After deploying, check that the URL returns 200 and report it.

On the site, each deck page reads, runs a slideshow, or switches to presenter mode with the deck already loaded; private notes stay on the presenter's own computer.
