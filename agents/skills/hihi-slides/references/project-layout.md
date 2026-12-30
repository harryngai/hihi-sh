---
name: project-layout.md
description: "hihi-slides: Production files and build work."
version: "1.0.0"
updated: "2026.12.30"
---

# Production files and build work

Read this before creating paths, building exports, rebuilding, or selecting a handoff.
This layout applies to the offline deck workflow.
An explicitly requested site or portable bundle is an independent delivery record with its own destination.
Never migrate, overwrite, or deduplicate historical submissions as part of an active deck build.

## Authoritative paths

Use the declared deck ID as the filename stem and the working-directory name, including for a single deck.
`sdk/build_project.py` defines the path convention; `build/<deck-id>/validation/build-report.json` records that deck's selected formats, themes, exact production paths and hashes.
Select the deck with `--deck ID`; do not choose the first root `*.hihideck` result.
An exercise and its classroom answers require different IDs, for example `topic` and `topic-answers`.

The full bundle uses the following paths. A narrower selection creates only its chosen production files.

```text
project/
  topic-light.pdf
  topic-dark.pdf
  topic-light.pptx
  topic-dark.pptx
  topic.hihideck
  topic.html
  START.html
  topic.private-notes.json
  build/
    topic/
      source/        build.py, editable notes-source.json
      design/        brief, direction, storyboard, page plan, evidence
      public-deck/   generated deck.json, local assets/; no private records
      exports/       export-report.json; no standalone PDF or PPTX copies
      private/       instructor working records
      validation/    build-report.json, renders, checks, reports
    topic-answers/   the same six working directories for another deck
```

For a new deck without requested formats, pass `--formats html`: the production set is one theme-switching HTML viewer and the unchanged library runtime `START.html`, with editable source retained under `build/`.
The full bundle adds light/dark PDFs and PPTX files, a public package and separate private notes. Select it only when requested or needed for the agreed handoff.
The builder's direct first-run fallback remains the full set for compatibility, so explicitly pass the chosen formats for a new deck. Subsequent builds without a format argument reuse the previous report's selection.
Never create separate `light.html` and `dark.html` viewers.
Each standalone production artifact has one canonical location at the project root.
Embedded companion bytes inside the package, generated manifest and viewer are allowed; they are not extra standalone deliverables.
All working material stays under `build/<deck-id>/`, including temporary staging.
Keep supplied sources and requested deliverables; ignore rules are not a way to hide duplicate outputs.
Supplied input documents in `source/` or `design/` remain sources even when their bytes happen to match an output.
Public/private selection is a handoff rule, not filesystem access control.
Use precise repository ignore rules or private storage for notes sources and instructor records before creating confidential data; never ignore the whole production set merely to conceal duplicates.

## Working directory and dependencies

Run the following authoring commands from the **project root**.
`SLIDES_SKILL` points to the maintained skill directory, not a copied SDK.
Do not write generated files into the skill directory.
If the maintained source is available only as a read-only mount, locate its writable maintained checkout before changing the skill; do not substitute a project-specific copy.

| Operation | Required dependencies |
|---|---|
| Author, project orchestration, viewer build | Python 3.10+; orchestration itself uses only the standard library |
| Validate and pack | Node.js 18+ |
| Editable PPTX | `python-pptx`, Pillow, fontconfig (`fc-match`) and a font covering the deck language |
| Static PDF | The PPTX dependencies plus LibreOffice Impress (`libreoffice` or `soffice`) |
| Path artwork | CairoSVG and the system Cairo library |
| PDF page/text checks and rendered images | Poppler tools (`pdfinfo`, `pdftotext`, `pdftoppm`) |

The stock hihi CLI image supports HTML authoring and validation with Python and Node. It does not include the optional Office, font or Python export stack. Select an export-capable environment separately before requesting PPTX/PDF.
Activate the selected Python venv or use its interpreter for each command; the builder uses that interpreter for its Python subprocesses.
The build never installs tools or substitutes a different presenter.
Presenting the delivered HTML requires only a browser.

```bash
SLIDES_SKILL=/absolute/path/to/maintained/hihi-slides
DECK_ID=topic

# Author this deck, and notes when selected, using the existing Deck API.
PYTHONPATH="$SLIDES_SKILL/sdk" python3 "build/$DECK_ID/source/build.py"

# First build without a requested format: validate, build HTML, and check outputs.
python3 "$SLIDES_SKILL/sdk/author.py" build "$PWD" --deck "$DECK_ID" --formats html
```

For an existing deck, omit `--formats` to preserve its selected outputs. A requested full bundle uses `--formats pdf pptx html hihideck notes`.
The builder includes runtime and output checks. Use the current build report's `publicFiles` for delivery rather than immediately repeating `check` and `handoff`.
The authoring script writes `build/<deck-id>/public-deck/deck.json` with that exact ID.
When notes are selected or already exist, maintain `build/<deck-id>/source/notes-source.json` in `hihi-notes/1.0` format with matching deck ID, revision and page IDs.
Create initial notes only when absent; do not overwrite later edits each time the authoring script runs.
Keep instructor records in `private/` and never read them into public deck data, viewers or exports.
See the existing `Deck` API in `sdk/author.py` and the worked example for manifest authoring.

To deliver only the requested subset, pass `--formats pdf pptx`, `--formats pptx`, or another nonempty selection from `pdf pptx html hihideck notes`.
`START.html` accompanies a selected HTML viewer or public package; it is omitted from an exports-only set.
Use `--themes light` or `--themes dark` for an explicitly requested single-theme companion set.
The locked exporter may generate both themes and intermediate PPTX files in temporary staging; only selected formats and themes survive as production files.
HTML always retains its existing theme switching.
An omitted selection on a subsequent build reuses the previous report's selection.
If a changed selection would leave earlier production files, the build stops so those records can be preserved or archived deliberately.
It does not delete them automatically.

## Asset boundary and rebuilds

The original manifest's local media must resolve inside `public-deck/`, without parent traversal or escaping symlinks.
The maintained packer validates this before resolving the base package.
The build exports into a unique temporary directory under that deck's build subtree, attaches exports inside the temporary package boundary, then repacks them into validated data assets.
It moves selected companions to their root destinations and leaves only reports in `exports/`.
The regenerated manifest embeds companions instead of using paths that escape its own directory.
Staging and intermediate packages are removed on normal completion, exceptions and keyboard interruption.
Do not weaken the packer, use `../`, introduce escaping symlinks, or retain duplicate PDF/PPTX copies to make attachment work.
The released SDK copies, presenter source, START bytes and runtime lock stay unchanged.

The build rejects a conflicting root `START.html` before replacing outputs.
Several decks may share that file only when its runtime bytes match the pinned release.
Existing production files are replaced only when the preceding report identifies their unchanged bytes as this deck's outputs.
An unowned or externally modified output is preserved and reported as a conflict.
Staged validation precedes replacement; a replacement failure restores the earlier files.
Source freshness includes resolved local media, not only deck ID, revision or page IDs.
The checker compares embedded companion bytes with canonical files and verifies that the viewer carries the same deck as the generated manifest.

`notes-source.json` is the editable authoring source; the root `.private-notes.json` is its separately delivered copy.
Before rebuilding after presenter edits, import the downloaded notes into `notes-source.json` and deliberately reconcile revision/page changes.
If source and delivered notes differ, the build stops without overwriting them.
Only an intentional `--update-notes` replaces the delivered copy from the reconciled source.
Never automatically merge private notes into public fields.

## Checking and handoff

Keep useful check evidence and render images under `validation/`. A separate PASS / FAIL / NOT TESTED report is needed only for a requested audit or material verification gaps.
When changing the project builder, run `python3 tests/project_test.py` from the skill directory for the temporary two-deck regression fixture. Deck authoring does not require running the builder's regression suite.
The fixture exercises actual exports, rebuilds, notes conflicts, package boundaries, companion bytes, handoff selection, shared-runtime conflicts and failure cleanup.
Its root inventory check applies to a newly created fixture project only.
Existing repositories can contain unrelated files and independent delivery records; never remove them to satisfy a clean-fixture inventory.
Record visual review and runtime integration separately from structural layout checks.
Pre-existing lint warnings in historical examples are separate findings, not newly introduced layout regressions.

The `handoff` command checks the selected deck and returns an explicit list of public production filenames. Use it when handing over an existing build without current validation. A successful fresh build already supplies the checked file list.
Copy only those files for students; exclude `.private-notes.json` and the entire `build/` directory.
Never hand off the project directory wholesale or select files with a broad root glob.
For the instructor, deliver requested private notes and editable build sources through a private channel.
For the selected formats, open `<deck-id>.html`, import private notes in presenter mode when supplied, or use `START.html` to import public packages into the library.
