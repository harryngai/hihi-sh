---
name: SDK.md
description: "hihi-slides: Authoring SDK."
version: "1.0.0"
updated: "2026.12.30"
---

# Authoring SDK

Presenting needs only a browser. Authoring/packing uses Node.js; compiling HTML and exporting use Python. Developer tools are not silently installed and are not required at showtime.

Commands below run from the **presenter app directory** (the `hihi-slides` skill folder carries identical `sdk/deck.mjs`, `sdk/export_deck.py` and `contracts/`, checked by its `sdk/check_runtime.py`), unless using an absolute SDK path.

```bash
# Validate a folder manifest. Runs the canonical cross-reference checks.
node sdk/deck.mjs validate path/to/deck/deck.json   # add --strict to fail on warnings

# Resolve local assets into one public importable JSON package.
node sdk/deck.mjs pack path/to/deck/deck.json --out path/to/my-topic.hihideck

# A packed package cannot have unresolved paths.
node sdk/deck.mjs validate path/to/my-topic.hihideck --resolved

# Generate editable static PPTX and PDFs for complete logical pages.
python3 sdk/export_deck.py path/to/my-topic.hihideck --out path/to/exports

# Optional public self-paced viewer; no private note data is accepted.
python3 sdk/build_app.py --viewer path/to/my-topic.hihideck --out path/to/my-topic.html
```

`validate` lists every problem at once and prints advisory warnings to stderr (undeclared capabilities, export blockers, off-canvas text, malformed `language`). Pack refuses to overwrite unless `--overwrite` is explicit. `export_deck.py` similarly has `--overwrite`; use a versioned new output directory by preference. Validate source facts and visuals independently.

To attach actual exports, add four asset paths/data entries and `exports` mappings, then repack. The browser then provides working downloads. Creating a manifest entry alone does not create a file.

## Export adapter scope

Static exporter prerequisites: Node.js, Python 3.10+, `python-pptx`, Pillow, and LibreOffice for PDF. The optional `cairosvg` dependency is required only for path artwork rasterization. Install prerequisites before offline authoring (`pip install python-pptx pillow cairosvg`); the presenter itself uses none of these packages. `--timeout SECONDS` overrides the LibreOffice timeout per theme.

Text and ordinary shapes remain native. Groups are resolved to transformed elements. Skew and nonuniformly scaled text reject with an actionable error rather than being approximated silently. Local raster images remain images. Safe SVG path artwork is rasterized separately and listed in the export report; the whole slide is not flattened. Native PowerPoint animations, live themes or exact SVG typography parity are not claimed. Review each final page and font fallback on your target machines.

Export atomicity: both themes are built in a staging directory and copied only after successful generation. Default outputs have one complete state per page; no extra reveal pages. The core exporter does not create a private notes handout.

## Migration

```bash
node sdk/deck.mjs migrate old/source/deck.json --id cyber-risk-board \
  --out converted/deck.json --normalize-timing
```

The migration understands only the old `fancy-presenter-deck/1` flat-SVG JSON, not arbitrary generated HTML. `--normalize-timing` explicitly clips old timing ends above 1 and reports the count. It does not extract, migrate or publish private notes automatically. Add export assets/coverage separately. See the migrated cyber example.

## Pin the presenter

Author a new deck, not a new START.html. A portable bundle may contain an unchanged released app, `decks/<topic>/` and public exports, with notes outside that public directory. There is no need to rebuild the app to add a deck. `build_app.py` without --viewer is an app-developer command, not an authoring requirement.

The skill's `sdk/check_runtime.py` checks its pinned immutable source/build hashes against an available app directory. Updating the app requires its own release and a deliberate lock update, not per-topic monkey-patching.

## Fonts and languages in exports

Each text run carries the requested family as Latin, East Asian and complex-script typeface and the deck `language` as its language, so PowerPoint and LibreOffice keep regional CJK glyph forms (for example Traditional Chinese for `zh-HK`). Text boxes never auto-fit or wrap; CJK characters measure at least one em. When no requested family is installed on the export machine, `export-report.json` lists it under `warnings` and the PDF uses a substitute: install the font, or check the PDF pages before delivering.
