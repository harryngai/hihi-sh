---
name: brief.template.md
description: "hihi-slides: Presentation brief."
version: "1.0.0"
updated: "2026.12.30"
---

# Presentation brief

Topic and boundary:
Audience and prior knowledge:
Audience question:
Main takeaway:
Purpose (explain/review/propose/teach/showcase/other):
Language and script:
Context (live/recorded/self-read):
Talk length / reading requirements:
Page-count instruction (quote or accurate summary):
Resolved count (new-deck default: exactly 10):
Count mode (default/exact/minimum/range/existing):
Count scope (title, dividers, references, appendix and closing included unless explicitly scoped otherwise):
Logical pages versus in-page animation builds:
Deck ID (unique within this project; also the production filename stem):
Page plan path (build/<deck-id>/design/page-plan.json):
Requested formats and editability:
Aspect ratio and target viewing environment:
Brand constraints and provided assets:
Accessibility / reduced-motion needs:
Allowed research and source material:
Facts that must remain visible:
Unresolved evidence / explicit assumptions:
Privacy, licensing, and output restrictions:

## Creative responsibility
Choose a subject-specific narrative, graphic system, and motion concept.
Do not ask the user to design the deck.
Record consequential assumptions and proceed with a useful first version.

## Mobile delivery
Target phones/browsers, portrait/landscape reading plan, essential preserved transitions, rendering-quality defaults, motion-preference controls, and physical-device test availability:


## Themes and exports

- Themes: light + dark; HTML default System, with manual selection.
- Motion preference and rendering quality: independent of theme.
- Default root outputs: one theme-switching HTML, public .hihideck, unchanged START.html, two editable light/dark PPTX files, two static light/dark PDFs, separate .private-notes.json.
- Working sources, notes-source.json, instructor records, renders and reports: build/<deck-id>/.
- Explicit user/brand exceptions:
- Print default: light; dark available.
- Static complete-state/build selection and aspect ratio:
- Target viewers and native animation requirements:
- Export action: author.py build with temporary self-contained staging; companion downloads match canonical root files.

## Length policy
No arbitrary upper page limit.
Honor 60+ or other explicit counts; plan and deliver the whole deck, not a shorter substitute.
An exact count may not drift during layout or export.
Long-deck chapters and internal batch sizes organize work without shrinking the deliverable.
Do not invent evidence or repeat filler to satisfy length.

## Presenter and local-network delivery
- Presenter console and same-computer audience outputs:
- Approved phone remote available (requires reachable private LAN, not internet):
- Runtime already installed / offline asset readiness:
- Private notes location; phone sharing approval; audience/export exclusions:
- Scene adapter (flat reference SVG or explicitly authored richer renderer):
- Network deployment (loopback default; LAN opt-in; trusted HTTP or trusted TLS):
- Browser, physical-phone, WAN-disconnected LAN, and fullscreen test scope:
