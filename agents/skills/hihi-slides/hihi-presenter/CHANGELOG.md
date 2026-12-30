---
name: CHANGELOG.md
description: "hihi-slides: 2.3.2 · 2026.12.03."
version: "1.0.0"
updated: "2026.12.30"
---

# 2.3.2 · 2026.12.03

- Keep stable SVG sibling order without reparenting unchanged nodes.
- Send pointer-only updates on an established audience channel. Connection and resync still send the full public state.
- Bound input and packed asset allocation, and render only the requested export themes.

# 2.3.0 — 2026-10-11

- Renderer: every slide SVG paints the deck's `background` theme role, so a deck
  without a full-canvas `background`/`bg` rect no longer shows the stage's dark
  default behind light-theme ink. Decks that draw their own background are
  unchanged.
- Slide content carries the deck `language` (viewer `<html lang>`, audience
  document, presenter stage/previews/print), so browsers choose the right CJK
  glyph forms (e.g. `zh-HK`) when a named font is missing.
- Contract module: `validateDeck` reports every independent problem (envelope
  problems first) instead of only the first; valid decks stay valid. New
  advisory `lintDeck` (used by `sdk/deck.mjs`, `--strict` to fail): undeclared
  capabilities, export-blocking partial opacity/trace in complete states,
  off-canvas text, non-BCP-47 `language`.
- Exporter: text runs carry Latin, East Asian and complex-script typefaces plus
  the deck language (CJK previously fell back to Simplified Chinese glyphs);
  text boxes no longer auto-fit, so LibreOffice no longer wraps CJK mid-line;
  CJK measured at least 1em per character; missing requested fonts reported in
  `export-report.json` `warnings`; `--timeout`; clean error messages instead of
  tracebacks; nothing is written when an export fails.
- `build_app.py` and all Python tools read and write UTF-8 explicitly.
- Tests: output folders are created, the browser comes from
  `CHROMIUM_EXECUTABLE`, `chromium` on PATH, or Playwright's bundled build.
- `runtime.lock.json` now also pins `sdk/deck.mjs` and `sdk/export_deck.py`.

# 2.2.0 — 2026-10-02

- Renderer 1.1: two-stop linear and radial `gradient` fills, `glow` (an
  interpolated blur halo) and `trace` (an interpolated fraction of a stroke,
  plus `enter: "trace"`). Decks opt in through the new `gradients`, `glow` and
  `trace` capabilities; the contract stays `hihi-deck/1.0`.
- Light and Minimal quality drop glow filters.
- Exports: gradients become native PowerPoint gradients (paths rasterize as
  before), glow is omitted with a report entry, and a partly traced line exports
  shortened; other partly traced final strokes need an adapter.

# 2.1.0 — 2026-10-02

- The one-file deck (`build_app.py --viewer`) now carries presenter mode: a
  **Presenter mode** button opens the presenter console from the same file with
  the deck already loaded, ready for **Open audience window**.
- Viewer **Fullscreen** starts a slideshow: the slide fills the screen and the
  controls hide after 2.2 seconds idle, using the audience-window policy.
- The one-file page is titled with the deck title.
- A presenter built with an initial deck adds it to its library.

# 2.0.0 — 2026-10-01

- Rename Fancy Presenter to hihi Presenter and Fancy Deck to hihi Deck.
- Rename file formats: `fancy-deck/1.0` → `hihi-deck/1.0`, `fancy-notes/1.0` →
  `hihi-notes/1.0`, `.fancydeck` → `.hihideck`, and the app folder to
  `hihi-presenter/`. Breaking: older Fancy decks and notes no longer import;
  change their `schema` field and extension to convert them.
- Rename the window protocol namespace, diagnostics globals and browser-storage
  keys; notes saved in the browser by 1.x are not carried over.
- Remove superseded 1.0.0 and 1.0.1 validation baselines and file manifests.

# 1.0.2 — 2026-10-01

- Replace persistent body-hover audience controls with a 2.2-second idle policy.
- Wake controls on movement/touch/Tab, retain keyboard focus, and keep actual
  disconnection recovery available. A mouse-focused Fullscreen button no longer
  pins the panel; Escape restores focus to the slide.
- Keep link heartbeats and incoming slide changes from resetting inactivity.
- Add Live slide selection beside live navigation. Choices follow the active
  deck and synchronize with both windows, while private browsing stays private.
- Jump to complete reading states, keep reveal/page distinctions, validate the
  target index, and support late pages without a hardcoded count.
- Retain the 1.0.1 origin-handshake repair and Fancy Deck 1.0 compatibility.
- Add focused policy/browser tests and regenerate the release integrity lock.

See validation/REPORT.md for executed tests and physical-device limits.

# 1.0.1 — 2026-10-01

Correct file/opaque origin handling in the audience handshake; use the window
security context rather than the URL origin alone. Add connection-origin helpers,
initial grace period, retry and diagnostic download. Preserve exact HTTP(S)
origin checks, owned-window checks and bootstrap keys. Improve pending status and
isolate per-peer send failures. Existing Fancy Deck 1.0 data needs no migration.

Physical Safari/direct file startup remains unverified. See CONNECTION-HELP.md
and validation/REPORT.md; do not claim this patch is device-certified.
