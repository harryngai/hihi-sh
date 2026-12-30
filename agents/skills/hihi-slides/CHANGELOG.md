---
name: CHANGELOG.md
description: "hihi-slides: hihi-slides changelog."
version: "1.0.0"
updated: "2026.12.30"
---

# hihi-slides changelog

## 6.8.0 — 2026-10-22

- Production files have one canonical root location; all working material uses `build/<deck-id>/`.
- `sdk/author.py build`, `check` and `handoff` orchestrate existing tools through temporary self-contained staging with explicit deck selection.
- Reports record format/theme selections, source freshness and canonical hashes; embedded companions match delivered bytes.
- Shared START conflicts, changed output files and unresolved private-note edits stop without silently replacing user work.
- Two-deck layout regressions cover real exports, rebuilds, privacy, asset boundaries, handoffs, runtime conflicts and failure cleanup.
- Skill guidance, templates and examples use the production layout; optional sites and historical submissions remain separate deliveries.
- The presenter, synchronized SDK copies and runtime lock are unchanged.

## 6.7.0 — 2026-10-11

Targets hihi Presenter 2.3.0 (see `hihi-presenter/CHANGELOG.md`).

Chinese and other non-Latin decks
- PPTX/PDF exports write the deck `language` and the font as Latin, East Asian and complex-script typeface on every run, so `zh-HK` decks keep Traditional glyph forms instead of Simplified fallbacks.
- PDF text no longer wraps mid-word: text boxes do not auto-fit or wrap, CJK characters are measured at 1em or more, and CJK/Latin spacing is allowed for.
- The exporter warns (stderr and `export-report.json` `warnings`) when the first requested font is not installed, and names the substitute it used.
- Viewers and the presenter apply `deck.language` as the page `lang`, so browsers pick regional glyphs.
- All Python tools read and write UTF-8 regardless of the system locale.

Authoring
- New `sdk/author.py`: deck builder with step inheritance, automatic background rect, CJK-aware single-line paragraph splitting, and `attach-exports`.
- New `assets/minimal-deck.json` and `examples/zh-hk-typhoon-signals.py`.
- The presenter paints the theme `background` behind every slide; the background rect, reserved IDs and single-line text are documented in the contract.
- Validation reports all errors at once and prints advisory warnings: undeclared capabilities, partial final opacity or trace (export blockers), text off the canvas and malformed `language`. `--strict` turns warnings into failures. Existing valid decks stay valid.
- `check_runtime.py` also checks that the skill's copies of the contract, SDK and references match the presenter, and `--start out/START.html` checks a copied START.html.

Skill text
- SKILL.md is shorter and loads references only when a step needs them; site mode moved to `references/site-mode.md`.
- `references/mobile-motion.md` now covers only what deck authors control; Canvas/video guidance and a missing companion file reference were removed.
- `references/sdk-guide.md` documents commands from the skill directory, prerequisites, warnings and fonts.
- hihi-sandbox specifics (`/opt/hihi`, `HIHI_PORTS`, `hihi.conf`, `hihi cli`) are conditional, with generic fallbacks.
- Palettes from `../hihi-palette/` are used only if present, with a rule for deriving a light theme from a dark-only palette.
- The planning templates in `assets/` and `examples/acceptance-briefs.md` are linked; `python3` is used throughout; stale "Presenter 1.0" wording removed; description trigger terms expanded.

## 6.6.0 — 2026-10-01

Baseline before this changelog (hihi Presenter 2.2.0).
