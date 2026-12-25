---
name: hihi-promo-video
description: Create or revise short motion promos with pitch-led typography for a brand, product, app, or event, with MP4 delivery and optional offline previews. Slide decks and live-action editing use their own workflows.
metadata:
  version: "1.23.0"
  updated: "2026.12.25"
---

# Promo Video

Create a concise visual argument with readable pitch typography and purposeful motion. For local edits, retain the approved story, direction, and tooling; update the source and recheck affected frames and export.

## Brief and art direction

- Read the source project, brand assets, and any reference video first; verify dates, prices, counts, and public vs. private QR/URLs against authoritative content.
- Default new promos to a sibling `<source-name>-promo/promo-YYYY-MM-DD-vN/` folder with one editable story manifest (and private notes kept outside the distributable archive).
- When given a reference, extract pacing, typography density, and transition mechanics, then build a fresh organizing idea and scene grammar suited to the subject (do not just swap copy/colours).
- Propose duration, aspect ratio, scene count, and audio from the brief (reasonable fallback if unspecified: 30s, 9:16 portrait, silent). Read [references/design-checks.md](references/design-checks.md) for layout, multilingual type, imagery, or QR checks.

## Production and verification

- Reuse existing project tooling if present; otherwise use the bundled SVG renderer (`scripts/render.mjs`, `scripts/check.mjs`) after reading [references/render-contract.md](references/render-contract.md). Note: the bundled exporter is silent.
- Drive preview and export from the same deterministic `frame(time)` function; embed fonts/assets for offline previews with font notices.
- Verify rendered frames and final MP4 (dimensions, duration, FPS, decode, audio, QR decode at delivery size, and offline player controls if changed).
- Deliver the video and clean editable source (excluding caches, credentials, and private notes); report paths, checks, and any unverified limits.
