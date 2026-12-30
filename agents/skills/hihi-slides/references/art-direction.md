---
name: art-direction.md
description: "hihi-slides: Art direction: invent a visual world for the subject."
version: "1.0.0"
updated: "2026.12.30"
---

> **v5 ownership:** this is design/review guidance. Author public deck data using the pinned contract. Do not reimplement presenter controls, clocks or transport. Unsupported engine features require an independent presenter release, not a per-deck core patch.

# Art direction: invent a visual world for the subject

These are authored design heuristics, not universal rules or empirical guarantees. The objective is topic-specific expression under the user's constraints.

## Translate meaning into a visual system

Start with four questions: what exists, what relates, what changes, and what matters to the audience?

| Meaning in the material | Candidate visual forms | Candidate motion verbs |
|---|---|---|
| A component within a system | Nested diagram, annotated cutaway, section | Isolate, open, inspect, return |
| Movement through a process | Route, sequence, swimlane, document trail | Trace, hand over, assemble |
| A distribution or comparison | Appropriate chart, aligned small multiples | Group, isolate, align, reveal |
| Time and changing context | Timeline, dated artifacts, documented map | Advance, compare periods, revisit |
| Texture, craft, or physical form | Photography, detail crop, material section | Reveal, slide a mask, rotate when justified |
| An argument supported by evidence | Claim/evidence relationship, annotated excerpt | Underline, bring forward, connect |
| Competing interpretations | Parallel views with equal comparison structure | Align, alternate, keep context |

Translate semantic relationships, not nouns alone. A rocket is not a reason to use a launch animation for revenue. A leaf does not explain a life-cycle boundary. A network does not justify connecting entities without evidence.

## Three direction notes, one decision

Write three compact options, each with a distinct thesis, primary forms, image treatment, type voice, spatial logic, and motion verbs. Then choose one and state the practical reason in two sentences. Do not require a mood-board approval round unless requested. If the brief mandates a specific brand, keep all directions inside that brand.

Example for a design-process talk:

- **Working notebook:** marked-up drafts, editorial columns, incremental annotation; motion exposes revisions.
- **Exploded assembly:** parts and dependencies, airy spatial diagrams; motion assembles the process.
- **Exhibition wall:** artifact photography and captions, quiet full-frame reveals; motion carries one artifact between contexts.

These are genuinely different ways of thinking, not three colors for the same layout.

## Design tokens with semantic roles

Record tokens rather than scattered magic constants: canvas, ink, muted ink, focal accent, secondary accent, evidence highlight, caution, background depth, type roles, spacing, line weights, and motion family. Define what a color means; do not casually reassign it to a different group later.

Typography: choose display, body, and data roles; use only as many families as needed. Expressiveness can come from scale, weight, spacing, and composition without a large font collection. Use actual font availability, script coverage, and measured text rather than assuming an arbitrary family exists. For Chinese, Japanese, Korean, RTL, or mixed scripts, verify shaping and line breaks in the actual renderer. Put a regional CJK family first in the stack and set the deck `language` (for Hong Kong: `Noto Sans CJK HK, PingFang HK, Microsoft JhengHei, sans-serif` with `zh-HK`); otherwise browsers and office apps may draw Simplified or Japanese glyph forms. Text nodes are single lines, so split CJK paragraphs with `sdk/author.py` `paragraph()` and avoid starting a line with closing punctuation. Never fake a typographic axis by claiming it is a true font variation when it is just geometric scaling.

Composition: derive the layout from the relationship. Use alignment for comparison, nesting for containment, direction for flow, and proximity for grouping. Document exceptions. Avoid using perspective to encode quantities that should be compared directly.

Imagery: choose one coherent treatment. Source-specific documentary material, diagrammatic vectors, and generated editorial illustration can coexist only when their roles and provenance are clear. Do not decorate with irrelevant stock photographs. Preserve room for editable titles and explanatory labels; do not bake essential numbers into generated images.

## Rhythm across a deck

Plan density and contrast across the whole presentation. An opening may establish a visual premise; evidence may need a calm field; a mechanism may use depth; a conclusion may return to a transformed overview. Do not make every page equally dense, equally loud, or identically framed. The evidence page and the title page have different jobs.

Use one consistent world, not a montage of unrelated styles. A section change can alter background or viewpoint while retaining typography, object identity, grid, and color meaning. High motion need not mean dark backgrounds, grain, lens effects, or a soundtrack.

## Expressiveness controls

The default is vivid; see "Energy" in SKILL.md section 2 for the minimum colour, motion and layout expectations and when calm overrides them.
Choose separately: motion amount, transition scale, graphic detail, tonal contrast, and reading density. Do not equate any one of these with “premium.” A luxury object can be expressive through light and crop; a technical system through an exact reveal of dependencies; a teaching deck through a satisfying construction of an explanation.

When asked for more motion, increase meaningful object travel, construction, coordinated reveal, or viewpoint change first. When asked for more coherence, fix the argument and the retained identity before adding more effects.

## Originality check

A designer should be able to explain why the main visual belongs to this topic and why its movement reveals this relationship. Remove decorative objects that have no role. Reuse components when their semantics match, not merely because the code is available. Topic adaptation is not randomized theming: the new direction must be supported by the brief.

Do not mandate a “wow moment” in a sober incident review or sensitive personal story. Distinctive can mean exceptionally clear and carefully paced.
