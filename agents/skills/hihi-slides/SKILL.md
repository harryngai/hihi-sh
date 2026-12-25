---
name: hihi-slides
description: Author topic-specific motion presentations with HTML slideshow/presenter modes, light/dark themes, optional private notes, and PPTX/PDF exports (including CJK). Use for decks, slides, slideshows, keynote talks, or hihi-slides help.
argument-hint: <topic and audience> | help
metadata:
  version: "1.23.0"
  updated: "2026.12.25"
---

# hihi-slides

**Contract: `hihi-deck/1.0` (`svg/1`) · Target: hihi Presenter 2.3.0**

Act as art director and motion/information designer. **Reuse the presenter at `hihi-presenter/`; redesign the story.** Never regenerate presenter controls or transport.

Request: `$ARGUMENTS`
- Empty/placeholder (and no deck named in chat): reply with Quick start from [HELP.md](HELP.md) and stop.
- `help`: answer from [HELP.md](HELP.md) and stop.

## Modes & operating contract

- **New/redesign:** establish brief + visual direction → author deck → review outputs.
- **Local edit:** reuse brief, page count, direction, and format selection; update source, bump `revision`, reconcile notes, rebuild, and review affected pages/handoffs.
- **Export only:** reuse deck; build/check only requested formats.
- **Defaults:** 10 logical pages ([page-count policy](references/page-count-and-long-decks.md)); `--formats html` on first build (`pdf pptx html hihideck notes` for full bundle); vivid energy unless calm is requested.
- **Invariants:** author both light and dark themes (never invert photos/evidence); keep essential text still while reading; preserve labels/units/uncertainty; never invent citations or claim PDFs have motion.

## Workflow

1. **Brief & layout:** Resolve topic, audience, language (BCP-47, e.g. `en`, `zh-HK`), count, and outputs. Read [references/project-layout.md](references/project-layout.md) and [references/deck-contract.md](references/deck-contract.md) before writing deck data. Read [narrative-and-evidence.md](references/narrative-and-evidence.md) for sourced/data decks, or [runtime-boundary.md](references/runtime-boundary.md) only if asked about presenter behavior.
2. **Design:** Pass the topic-swap test. Give ≥2 distinct accent roles (or apply `../hihi-theme/<name>.md` when a named theme is requested, adapting dark-only palettes to light). Use local fonts covering the deck language; never distribute font binaries. Read [art-direction.md](references/art-direction.md) as needed.
3. **Storyboard & author:** Plan assertions, handoffs ([continuity-and-choreography.md](references/continuity-and-choreography.md)), and complete final stills before animating. Generate `deck.json` via [`sdk/author.py`](sdk/author.py) (`Deck`, `page()`, `text()`, `paragraph()`, `step()`), not by hand. Read [themes-and-exports.md](references/themes-and-exports.md) and [mobile-motion.md](references/mobile-motion.md) when relevant.
4. **Private notes:** Keep separately as `hihi-notes/1.0` in `build/<deck-id>/source/notes-source.json` (delivered as `<deck-id>.private-notes.json` when `notes` is selected). Never leak private notes into public fields or exports.
5. **Build & verify** (from project root; requires Node 18+ and Python 3.10+—see [sdk-guide.md](references/sdk-guide.md)):
   ```bash
   SLIDES_SKILL=/absolute/path/to/maintained/hihi-slides
   DECK_ID=topic
   PYTHONPATH="$SLIDES_SKILL/sdk" python3 "build/$DECK_ID/source/build.py"
   python3 "$SLIDES_SKILL/sdk/author.py" build "$PWD" --deck "$DECK_ID" --formats html
   ```
   Omit `--formats` on rebuilds to preserve prior format selection. Fix validation errors and check rendered pages/exports visually in both themes.
6. **Deliver:** Point users only to project output files (never sandbox/skill paths like `/var/lib/hihi/agents/shared`). Mention `START.html` / `<deck-id>.html` / private notes import as applicable. For web hosting/previews, read [site-mode.md](references/site-mode.md).
