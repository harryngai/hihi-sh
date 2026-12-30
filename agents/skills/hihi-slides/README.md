---
name: README.md
description: "hihi-slides: hihi-slides."
version: "1.0.0"
updated: "2026.12.30"
---

# hihi-slides

The authoring skill for hihi Deck presentations; this folder is its master record.
Its version and last-updated date live in the `SKILL.md` frontmatter.

The hihi Presenter release the skill targets is bundled unchanged at `hihi-presenter/`.
`runtime.lock.json` holds its hashes, and `python3 sdk/check_runtime.py hihi-presenter` verifies them.
The presenter's own tests live in `hihi-presenter/tests/` (see `hihi-presenter/README.md` for how to run them).
`contracts/`, `sdk/deck.mjs`, `sdk/export_deck.py`, `references/deck-contract.md` and `references/runtime-boundary.md` are byte-identical copies of presenter files so that commands work from this folder; `check_runtime.py` fails if they drift.
`sdk/author.py` is a dependency-free helper for writing deck manifests; `assets/` holds planning templates and `minimal-deck.json`; `examples/zh-hk-typhoon-signals.py` is a full Traditional Chinese example.
The [project layout](references/project-layout.md) defines canonical root production files and `build/<deck-id>/` working material.
`sdk/author.py build|check|handoff PROJECT --deck ID` uses `sdk/build_project.py` to orchestrate the unchanged released tools through temporary self-contained staging.
Skill-level tests: `python3 tests/author_test.py` and `python3 tests/project_test.py`.
The project fixture needs the full export stack documented in the SDK guide and supplies two independently selected decks.
Changes are listed in `CHANGELOG.md`.

`sdk/site.py` builds the optional `slides-site/` (presenter, public decks, viewers, index) for `npx wrangler dev` or `npx wrangler deploy`.
`HELP.md` holds example prompts, defaults, presenting steps, and tips; show it with `/hihi-slides help` in Claude Code or `$hihi-slides help` in Codex.
