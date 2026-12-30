---
name: page-count-and-long-decks.md
description: "hihi-slides: Page count and long-deck production."
version: "1.0.0"
updated: "2026.12.30"
---

> **v5 ownership:** this is design/review guidance. Author public deck data using the pinned contract. Do not reimplement presenter controls, clocks or transport. Unsupported engine features require an independent presenter release, not a per-deck core patch.

# Page count and long-deck production

This policy applies to every newly authored deck; explicit user instructions take precedence.

## Resolve the brief once

| Brief | Required behavior |
|---|---|
| New deck, no page-count instruction | Exactly **10 pages total**. State the default and start; do not ask for a count unnecessarily. |
| Exact count, for example 6, 60, 64, 100, 120 | Deliver exactly that count. There is no skill-imposed maximum. |
| “60+” or “at least 60” | Select and record a concrete target of at least 60, then deliver the whole target. |
| Range, for example 45–55 | Choose and record a target inside the range. Do not silently leave that range. |
| “At most 8” | Choose a count at or below 8. A user ceiling is valid; it is not a skill ceiling. |
| “10 content pages plus a cover and references” | Normalize the stated scope to 12 total, with the cover and one references page explicitly included outside the 10 content pages. Do not infer extra pages not actually requested. |
| Existing-deck edit without a length change | Preserve the established count and scope. A new-deck default is not permission to truncate an existing deck. |
| Talk duration but no page count | Use 10 pages; adjust pacing and in-page builds. Do not silently derive a different total from minutes. |

The basic count includes cover/title, agenda, chapter dividers, references, appendix, and closing pages. Exclusions must come from the brief, not from an attempt to hide extra slides. A ten-page deck is not ten content pages plus unspecified extras.

## Pages, states, themes, and files are different

A **logical page** is a slide counted in the requested deck. A **build** is a presenter-controlled reveal within that page. A **complete state** is the selected final reading view for static export. One page can contain multiple builds without adding to the page count.

Every standard output uses the same ordered page manifest and count. A 10-page HTML presentation has 10 logical pages even if there are 18 reveal stops; the primary light and dark PowerPoints each have 10 slides and the primary light and dark PDFs each have 10 pages. Theme copies are not added together as a 40-page deck.

If native PowerPoint animation cannot be authored, use the final complete page state in the main counted companion. Optional cumulative-build decks or notes handouts are separate, accurately named variants with separately reported counts. Do not silently inflate the main deck. A 60-page PDF must not be exported from only the 3 currently mounted browser views.

## Plan before producing a long deck

Create the entire argument and page inventory before detailed layout. Allocate chapter page budgets that sum to the resolved total. Chapters follow the topic, not a fixed industry template. Reserve space for necessary evidence and caveats, and include title, summary, sources, and closing in the budget.

An illustrative **64-page allocation** could be: opening/context 6, foundations 10, mechanism 14, worked examples/evidence 14, implications/limitations 10, synthesis/next steps 6, references/appendix 4. This is a sum-check example, not a mandatory seven-chapter story. Never pad a short argument by copying 64 versions of one graphic.

Maintain a page ledger: ordinal, persistent ID, chapter, assertion, source IDs, main visual, incoming/outgoing handoff, build IDs, final export state, and production/review status. Keep the global art direction, type scale, source vocabulary, numerical invariants, and light/dark token meanings shared across chapters. Vary density and composition; do not make every page equally dense or every transition a spectacular camera move.

Use a clear return-to-context or chapter handoff when a literal shared object cannot honestly persist. Continuity must not imply false data correspondence. Preserve reading holds and mobile choreography throughout, including later chapters.

## Work in internal batches without shrinking scope

Build manageable batches, for example 8–12 pages when appropriate for the tool and complexity. **That batch size is not the deck's maximum.** The agent proceeds through the full manifest; it does not make the user send “continue” after each batch or substitute an outline for the requested deck.

Before each batch, load the global direction/tokens, evidence ledger, chapter plan, and neighboring handoff contracts. After each batch, save source, assets, validation evidence, stable IDs, and actual completion status. Check the seam against the next chapter. Rebuild changed batches with input-aware caches; invalidate stale states when source values or tokens change.

Do not promise background work or invent unexecuted checks. If an actual tool failure blocks final output, preserve useful partial files, identify the exact missing pages/formats and the real error, and do not describe that partial delivery as the completed requested deck. No arbitrary page cap is different from claiming infinite memory, time, or verified performance on every device.

## Scale runtime and export independently

Keep a lightweight complete manifest. Lazy-create expensive scenes/assets, prefetch the next destination, and evict inactive heavy resources after safe holds. Keep both ends of an active transition available. Stop hidden animation loops; keep semantic reading text accessible for the current view. Direct jumps and backward navigation must resolve a late page independently of playback history.

A phone receives lighter optional effects or drawing resolution, not a smaller deck or an automatic motion-off policy. User/system reduced motion still controls the accessible alternative independently. Test first, middle, last, chapter boundaries, late-page jumps, interrupted transitions, rotation, and repeat navigation.

Export from the **full source manifest**, not a virtualized DOM snapshot. Resolve each complete page, fonts and assets; retain order and sources in both themes. Make conversion timeouts configurable, log actual failures, and retry/batch safely when needed. Batching source conversion must not introduce duplicate covers, missing notes, or extra unrequested files in place of the whole deck.

## Count validation tools

`scripts/page_policy.py` offers:

- `resolve_request(...)`: applies default/exact/minimum/range/existing-count policy without a fixed maximum.
- `make_page_plan(...)`: creates ordered IDs and final-state placeholders; this is a scaffold, not authored slide content.
- `validate_page_plan(...)`: checks positive counts, the resolved target, unique page/state IDs, contiguous ordinals, and optional full contract state coverage.
- `validate_export_states(...)`: checks the complete ordered final-state list, including omissions, duplicates and reordering.

Use the `init` and `check` CLI commands documented in the README. `validate_contract.py --page-plan` connects the plan to narrative states. `export_static.py --page-plan` rejects mismatched final states before writing files. The script interfaces intentionally do not parse arbitrary prose; the agent must resolve the user's actual wording into the brief and count mode.

The narrative schema, theme-delivery schema, and static-scene format keep their earlier version strings. Small existing fixtures remain explicit test fixtures; an exporter rendering three supplied pages does not mean the authoring default changed back to three.

## Acceptance and delivery

Compare **requested → resolved → planned → authored → exported** counts. Match ordered IDs and source-state markers, not count alone. Check every page for placeholders, missing sources, accidental repetition, clipping and unreviewed assets. Render every PPTX/PDF page; use numbered contact sheets in groups and inspect dense or critical pages enlarged. Review every chapter seam, not just the opener and closer.

Report actual counts per output and identify optional variants. A passing structural validator proves bookkeeping, not originality, factual accuracy, smooth playback, PDF accessibility, or good graphic design. A generated 64-page synthetic test proves that those particular files were not capped or truncated, not that every complex 64-page topic deck has been designed or tested.
