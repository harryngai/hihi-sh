---
name: sdk-guide.md
description: "hihi-slides: Authoring SDK (skill copy)."
version: "1.0.0"
updated: "2026.12.30"
---

# Authoring SDK (skill copy)

Presenting needs only a browser.
Authoring and packing use Node.js 18+; exporting and building the one-file viewer use Python 3.10+.
Developer tools are not installed silently and are not needed at showtime.

Run project authoring commands from the **project root**, using the maintained skill path as shown below.
Runtime maintenance commands run from the skill directory.
`sdk/deck.mjs`, `sdk/export_deck.py` and `contracts/` here are byte-identical copies of the bundled presenter's files; `python3 sdk/check_runtime.py hihi-presenter` fails if they drift.
The presenter's own SDK reference is `hihi-presenter/docs/SDK.md`.
Read [project layout](project-layout.md) for the authoritative production paths, multi-deck selection and private-note update rules.

## Prerequisites

| Step | Needs |
|---|---|
| validate, pack | `node` |
| `sdk/author.py`, `sdk/check_runtime.py`, viewer build | `python3` (stdlib only) |
| `sdk/export_deck.py` | `pip install python-pptx pillow`; LibreOffice (`soffice`) for PDF; `cairosvg` only for path artwork; fontconfig (`fc-match`) for font discovery |
| PDF inspection and page renders | Poppler: `pdfinfo`, `pdftotext`, `pdftoppm` |

Install exporter prerequisites before offline authoring, and only with the user's permission.
The stock hihi CLI image has Python and Node for authoring and HTML output. It does not preinstall LibreOffice, a slide export virtual environment or the CJK fonts. For static companions, use an explicitly provisioned environment with the dependencies above.
Older images need rebuilding before those tools are available; changing a Dockerfile does not update a running container.

## Commands

```bash
SLIDES_SKILL=/absolute/path/to/maintained/hihi-slides
DECK_ID=topic

# Author the manifest and initial private notes source.
PYTHONPATH="$SLIDES_SKILL/sdk" python3 "build/$DECK_ID/source/build.py"

# Strict validation, complete-state exports, attachment, packing and viewer generation.
python3 "$SLIDES_SKILL/sdk/author.py" build "$PWD" --deck "$DECK_ID"

# Validate only this declared deck and list its public production handoff files.
python3 "$SLIDES_SKILL/sdk/author.py" check "$PWD" --deck "$DECK_ID"
python3 "$SLIDES_SKILL/sdk/author.py" handoff "$PWD" --deck "$DECK_ID"

# On a new project, narrow delivery to editable PPTX and static PDF only.
python3 "$SLIDES_SKILL/sdk/author.py" build "$PWD" --deck "$DECK_ID" --formats pdf pptx
```

The final example is an alternative first-build format selection, not an instruction to remove files from an existing full delivery.
The project builder reuses the existing strict validator, packer, exporter, `attach-exports`, viewer builder and runtime checker.
It packs local media only after the existing asset-boundary checks pass.
Exports are generated and attached inside a unique temporary package under `build/<deck-id>/`; selected companions move to the root, while reports stay in `build/<deck-id>/exports/`.
Generated manifests embed the companions without persistent duplicate files or paths that escape the deck directory.
The low-level tools retain their existing overwrite protections and boundary requirements.
Do not use their old in-boundary export layout as the project's production layout.

`attach-exports` checks deck ID, revision and page/state lists; the project adapter also records resolved source hashes and compares embedded bytes with canonical root companions.
Re-running an authoring script can reset the generated manifest, so run `build` again after authoring to regenerate current attachments.
The builder preserves the previous set on export failure and rolls back a failed file replacement.
Edited notes require reconciliation or explicit `--update-notes`; conflicting START bytes and unowned/modified output files are rejected.
Rebuilds do not modify historical submissions or unrelated project files.

## Warnings

Validation warnings are advisory so existing decks stay valid, but treat each as a defect unless you justify it in the report:
- **uses X without declaring it** — add the capability to `requires`.
- **partial opacity in a final state** / **partial trace** — the exporter will reject it; make final states fully opaque and traced.
- **text extends past the canvas** — move or split the line (estimates CJK at 1em, other characters at 0.5em).
- **language is not a BCP-47 tag** — use e.g. `en`, `zh-HK`, `zh-TW`, `ja`.

## Fonts and languages

- Set `language` on the deck.
  The viewer sets it as the page language and the exporter writes it on every text run, together with the font as Latin, East Asian and complex-script typeface, so Traditional Chinese decks keep Traditional glyph forms.
- Text boxes never wrap or auto-fit.
  CJK characters are measured at 1em or more, with allowance for CJK/Latin spacing.
- When the first requested family is not installed on the export machine, stderr prints `WARNING: font ... not installed` and `export-report.json` lists it under `warnings`.
  The PDF then uses the next installed family or a system substitute.
  Install the font or inspect the PDF pages and report the substitution.
  The PPTX still names the requested font for the viewer's machine.

## Exporter scope

Text and ordinary shapes stay native, groups are resolved to transformed elements, and local raster images stay images.
Path artwork is rasterized separately and listed in the report.
Skew, nonuniformly scaled text, partially transparent final states and partially traced shapes are rejected with an actionable error.
Gradients become native gradients; glow is omitted with a report entry.
Native PowerPoint animation and exact SVG typography are not claimed.
Review each page image.

## Migration

`node sdk/deck.mjs migrate old/deck.json --id new-id --out converted/deck.json --normalize-timing` converts only the old `fancy-presenter-deck/1` flat-SVG JSON.
It does not migrate private notes or exports.

## Pin the presenter

Author a new deck, not a new presenter.
Updating the presenter requires its own release with a deliberate `runtime.lock.json` update; never patch it per topic.
