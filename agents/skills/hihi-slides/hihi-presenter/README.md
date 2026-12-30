---
name: README.md
description: "hihi-slides: hihi Presenter 2.3.2."
version: "1.0.0"
updated: "2026.12.30"
---

# hihi Presenter 2.3.2

**A reusable same-computer presentation app. HTML + JavaScript. No server.**

The app, authoring skill and data contract are separate releases:

| Component | Release | Owns |
|---|---|---|
| hihi Presenter | 2.3.2 | Library, input, windows, timing, annotations and private notes |
| hihi Deck | 1.0 (`hihi-deck/1.0`) | Compatible public data and renderer contract |
| hihi-slides skill | `version` in `../SKILL.md` | Topic-specific narrative, art direction, choreography and exports |

## Language, background and validation in 2.3.0

Slides paint the deck's `background` theme role even when a deck draws no
full-canvas rectangle, and slide content carries the deck's `language` tag so
browsers pick the right CJK glyph forms (for example Traditional Chinese for
`zh-HK`). The validator reports every problem at once and the CLI adds advisory
warnings; static exports tag text with East Asian fonts and the deck language.
See [CHANGELOG](CHANGELOG.md).

## Audience auto-hide and live slide selection in 1.0.2

The audience Fullscreen / Linked controls disappear after **2.2 seconds of
inactivity**, in windowed or fullscreen presentation. Move the pointer or tap to
show them again. Tab reveals the controls for keyboard use; they remain visible
while a control has keyboard focus. Escape returns focus to the slide and hides
normal controls. A disconnection warning and Retry remain visible. Repeated
connection heartbeats do not wake the panel. This replaces the old body-hover
rule, which kept the toolbar visible while a pointer rested anywhere on screen.

The **Live slide** selector sits beside the Previous/Next transport controls.
It lists numbered titles from the **live deck**, even while another deck is
being inspected privately. Selecting a page goes live immediately at its complete
reading state using the normal transition; it does not play the intervening
pages. Arrow/reveal navigation updates the selected page automatically. Arrow
keys inside the selector belong to that control; Escape returns focus to the
slide. Mouse selection returns focus automatically. The private navigator and
Go live workflow are unchanged. No artificial page limit was added.

The 1.0.1 connection repair is retained. Existing deck, note and export formats
are unchanged. Replace the app, not your decks; close old audience windows and
open fresh outputs from the new launcher.

## Connection repair in 1.0.1

Corrects file-URL versus messaging-origin checks, avoids the premature disconnect
warning, and adds Retry connection / Connection report controls. Read
[connection help](CONNECTION-HELP.md) for the diagnosis, the remaining physical-browser
test boundary and an optional localhost fallback. Existing deck files are unchanged.

## Present in four steps

1. Extract this folder and open **START.html** in a normal desktop browser with JavaScript enabled. Do not open it in a ZIP or a static attachment preview.
2. Choose **Import deck** and select `examples/welcome.hihideck` and/or `examples/cyber-risk.hihideck`. Alternatively, choose **Choose folder** and select `examples/welcome` or a parent folder holding multiple deck folders.
3. Select a deck in the library, inspect its pages, then choose **Go live**. Import and private inspection never change an already-live deck.
4. Click **Open audience window**, move the output to the audience display, and enter fullscreen there. Allow popups when your browser asks. Arrows work in the presenter and focused audience.

You do not need Python, Node, a terminal, Wi-Fi or internet to **present**. Build/export/test tools have separate development prerequisites.

## Your library

Keep deck folders anywhere, including a `decks/` directory beside this app. Browser access is explicit: choose the folder or select packed files. The app does not silently enumerate or monitor folders and does not write over original files.

The imported library is **session-only in this version**. Reimport files next session. Notes may be saved separately in browser storage when available, but download a private backup; file-origin storage is not a portable library/database guarantee. No IndexedDB library persistence or automatic folder rescanning is claimed.

`Export deck` downloads the inspected public package as a `.hihideck` JSON file with assets embedded. It contains no speaker notes. ZIP import is not implemented: extract a ZIP and choose its folder. `.hihideck` is JSON, not ZIP.

Duplicate identical deck/revision imports are ignored. Conflicting content with the same ID and revision is rejected; increment the deck revision. You may keep different revisions side by side. Removing a nonlive deck removes only its tab-library entry. A live deck must be switched away from before removal.

No fixed slide/deck-count ceiling is imposed. Import protects memory with **64 MiB per selected file and 256 MiB per selection batch**. These byte budgets are not page-count limits; use smaller import batches or lighter assets rather than silently dropping pages. All lightweight states stay addressable; only the live SVG and a few previews are rendered. This is not unlimited hardware capacity or an automatic heavy-media cache manager.

## Controls

| Input | Action |
|---|---|
| Left / Up, Right / Down | Previous / next reveal; cross a page boundary when needed |
| Page Up / Page Down | Previous / next logical page |
| Home / End | First entry / last complete page |
| Space / Enter | Advance, except when a focused button/control owns the key |
| R / B / F | Replay / blackout / fullscreen |
| Escape | Leave editing/drawing and focus the slide |

Typing in notes/search and using native select controls do not advance slides. A button's Enter/Space activation is not counted a second time by the global handler.

The live view is authoritative. Browse another page or deck privately; **Go live** commits the selected entry or complete state. Nonadjacent jumps need not play intervening slides. Deck changes cut cleanly rather than inventing a morph between unrelated stories.

Pointer, region highlight, object highlight, pen, and Interact are separate tools. Object bounds use the current SVG transform, including groups. Ink is slide-scoped, non-destructive, and cleared/undone separately; no pressure sensitivity or object-attached ink is claimed. Wait for a reading hold before drawing. A declared interaction may jump, advance, or highlight.

## Notes and privacy

Import notes separately, such as `private/welcome.private-notes.json`, while inspecting that deck. IDs and revision must match. Edit notes and use **Save in browser** or **Download notes**. Storage refusal is visible; downloads remain the portable fallback. Local note files/storage are plaintext, not encrypted.

Notes are not accepted in public deck data. They are not sent in audience messages, packed public deck downloads or ordinary exports. The complete project includes a `private/` folder deliberately: **do not distribute your personal notes directory as an audience handout**. Same-computer isolation is not DRM against someone who controls your computer.

## Themes, mobile and exports

Console and audience themes are independent. Audience System/Light/Dark changes preserve the current evaluated pose. Motion System/Full/Gentle/Off is independent from Quality Auto/Rich/Light/Minimal. Reduced motion uses a nonspatial dissolve; Light/Minimal do not remove explanatory objects or choreography. The SVG adapter's quality tiers reduce optional UI/shadow styling; they are not a WebGL adaptive-resolution engine.

Both examples include actual light/dark editable PPTX and static PDF files. Those downloads are pre-generated, not imaginary in-browser conversion. `sdk/export_deck.py` can generate supported complete-state exports. HTML motion is not native PowerPoint animation. `WELCOME-VIEWER.html` and `CYBER-VIEWER.html` are public standalone viewers with keyboard navigation and printing; they do not create presenter windows or phone control.

## Scope

This release deliberately focuses on **presenter and audience windows on one computer**. Phone/LAN transport is not included or silently started. The old v4 phone server is not part of this architecture; a future separately versioned transport can add it without making local presentation depend on a server.

The built-in renderer supports text, rectangles, circles, ellipses, lines, safe SVG paths, raster images, nested groups, timing windows, curved routes and shared identities. It does not import arbitrary HTML/JavaScript or include WebGL, video, audio, path-morphing, live variable fonts, or a general plugin loader. Unsupported required features produce errors rather than dead controls.

## Evidence boundary

Run the tests below; they write fresh evidence to `validation/` (git-ignored, not shipped). Launcher file-URL navigation is blocked in the creation environment. Automated UI tests therefore injected the unchanged compiled launcher, then exercised native popup/Blob loading and reload, MessageChannel, file/folder input, downloads, and keys. No policy was bypassed. Physical second-display placement, actual double-click startup, Safari/iPhone, native PowerPoint playback and accessibility certification are not claimed.

The cybersecurity deck is a migrated user example. Its facts were not newly researched in this architecture task. Four static exports are preserved byte-for-byte. See `examples/cyber-risk/MIGRATION.md`.

## Develop, do not patch per topic

`python3 sdk/build_app.py` rebuilds the app. `node --test tests/` checks contract/motion behavior. `python3 -m unittest tests/export_test.py` checks the exporter. `python3 tests/browser_test.py` (and the other `tests/*_browser.py`) run UI tests with Playwright and Chromium: `pip install playwright pymupdf python-pptx pillow cairosvg` and `python3 -m playwright install chromium`, or point `CHROMIUM_EXECUTABLE` at a Chromium/Chrome binary. These are developer steps, not presenting requirements.

Use `docs/CONTRACT.md`, `docs/SDK.md`, `docs/ARCHITECTURE.md` and `docs/MIGRATION.md`. Topic authors use the published contract; changes to app core require an independent presenter release and regression tests.
