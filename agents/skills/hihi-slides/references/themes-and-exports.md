---
name: themes-and-exports.md
description: "hihi-slides: Appearance and complete-state exports in the modular workflow."
version: "1.0.0"
updated: "2026.12.30"
---

# Appearance and complete-state exports in the modular workflow

The skill designs paired slide themes.
The released presenter resolves System/Light/Dark and keeps console appearance independent.
Do not rewrite that controller to author a topic.
Geometry, page order, identity and content stay the same across themes; RGB values need not.
Use semantic roles and compare actual rendered labels, data marks, image mattes and source text.
Do not globally invert photography or evidence.

Light/dark PPTX and PDF are separate fixed-appearance files.
Standard count is one final complete step per logical page in declared order, not one file page per reveal.
Deliver only the formats requested or already selected for the deck. A new deck without a format request defaults to HTML, so office exports are optional.
Main files exclude presenter controls, cursor, pen, timers and private notes.
A notes handout is a separately named deliberate private variant.

The four standard companions live at the project root as `<deck-id>-light.pdf`, `<deck-id>-dark.pdf`, `<deck-id>-light.pptx` and `<deck-id>-dark.pptx`.
`build/<deck-id>/exports/` contains export reports rather than duplicate standalone companions.
Use the [project build adapter](project-layout.md) to export, attach and pack inside temporary staging without escaping the deck asset boundary.
The single root `<deck-id>.html` retains both themes and downloads validated embedded companions whose bytes match the root files.
Do not generate separate light/dark HTML viewers.

The package's export list contains only supported MIME assets that exist and can be loaded.
It records theme, format, asset ID and all page/complete-state IDs.
This proves the manifest mapping only: separately inspect actual page counts and rendered content in the selected office exports. Review every page for a first export or redesign. For local edits, review changed pages and broaden when shared fonts or layout affect others.
PDF is static.
Native editable text and shapes in PPTX are not the HTML choreography.

`sdk/export_deck.py` uses complete SVG data, not HTML screenshots.
It preserves text/shapes and resolves parent transforms.
Path artwork uses a disclosed raster fallback.
It rejects skew, nonuniform text scale and partially transparent final-state objects rather than silently outputting misleading geometry.
Different graphics may need an independently authored export representation.
Image-based assets remain images, not fabricated editable diagrams.

The public viewer builder belongs to the released app.
It is optional when the app is unavailable, with truthful disclosure.
A single HTML file has no invisible server or universal editable-PPTX converter.
The presenter app downloads supplied companion files; its buttons are not placeholders.
Authoring tools may require installed dependencies; presenting in START.html does not.

Effects in exports: gradients become native PowerPoint gradients (path artwork stays rasterized), glow is omitted with a report entry, and a final state must be fully traced except for a line, which exports shortened.

Background: every theme's `background` role is painted behind the slide by Presenter 2.3.0+, and exports always use it.
Still start each state with the full-canvas `bg` rect (`sdk/author.py` adds it) so decks stay readable in older presenters.

Fonts and language: set the deck `language`.
Exports write it on every text run together with the font as Latin, East Asian and complex-script typeface, so CJK text keeps its regional glyph forms (Traditional for `zh-HK`/`zh-TW`, Simplified for `zh-CN`, Japanese for `ja`).
Fonts are not embedded: the PPTX names the requested font for the viewer's machine, and the PDF uses what is installed on the export machine.
Read the exporter's `warnings` (also printed as `WARNING: font ...` on stderr).
If the requested font is missing, install it or report the substitute, and inspect the PDF pages for correct glyphs and unbroken lines.
