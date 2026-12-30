---
name: continuity-and-choreography.md
description: "hihi-slides: Continuity and choreography."
version: "1.0.0"
updated: "2026.12.30"
---

> **v5 ownership:** this is design/review guidance. Author public deck data using the pinned contract. Do not reimplement presenter controls, clocks or transport. Unsupported engine features require an independent presenter release, not a per-deck core patch.

# Continuity and choreography

## Four layers of continuity

**Narrative:** the next question follows from what the audience now knows.

**Semantic:** the same entity or relationship remains identifiable. A logo that persists while everything else resets is only branding continuity.

**Spatial:** position, orientation, visual hierarchy, and attachment preserve the viewer’s mental map while the viewpoint changes.

**Temporal:** the first frame starts from the actual current pose and the final frame equals a complete reading state. Navigation does not leave fragments behind.

Fix higher-level discontinuity before polishing easing.

## The handoff contract

Record `from`, `to`, the explanatory purpose, shared IDs or explicit chapter cut, invariant meanings, entering/exiting objects, route, parent spaces, camera action, text schedule, settled state, reduced-motion route, and data checks.

Example, product engineering:

> A component in the full assembly retains its silhouette and selection color. The camera moves closer while the rest of the assembly becomes context. The component opens to show its documented subparts. Labels stay parented to their parts. The final diagram holds in a front-facing readable view.

Example, evidence:

> A selected series remains the same series, with the same unit and period. The surrounding series become muted context, not deleted observations. Its detail view preserves axis context. The new annotation distinguishes observation from interpretation.

## Reusable transformation recipes

| Recipe | Good use | Invariant | Failure to avoid |
|---|---|---|---|
| Overview → detail → return | Architecture, anatomy, system design | Selected object and orientation | Unmotivated camera teleport |
| Progressive construction | Mechanism, process, equation | Already explained components | Rebuilding everything on every click |
| Regroup the same entities | Taxonomy, experiment grouping | IDs, counts, cohort meaning | Decorative dots silently becoming data |
| Aligned comparison | Options, iterations, before/after | Comparable scale and labels | Different crops/scales faking improvement |
| Artifact → annotation → context | History, research, close reading | Source artifact and locator | Invented quotation or uncited excerpt |
| Plan → layer/cutaway → plan | Spatial hierarchy, physical design | Parent-child relationship | Graphic or label drifting off its plane |
| Trace → focus → reconnect | Software/data flow, supply chain | Route meaning and direction | Implying measured flow without evidence |
| Evidence → implication | Analysis, explanation | Source context and qualification | Making correlation look like causation |
| Chapter handoff | Genuinely unrelated subjects | Navigation and overall design | Forcing a semantic morph |
| Opening → resolved overview | Summary, synthesis | Original question or model | A compulsory closing-dot trick |

Recipes are conceptual. They do not establish facts or promise an existing renderer supports them.

## A richer motion phrase

Orient the viewer with a small cue. Transform the main relationship with a legible path. Reveal the newly relevant detail. Settle all essential elements before reading. Design a deliberate hold and a route out.

A typical compound handoff might allocate early progress to focus, the middle to movement, and the last segment to labels and settling. These are artistic allocations. Tune them to the frame; do not use a fixed percentage or duration as an accessibility claim.

Animate related properties together: a panel’s translation, its local chart, and its label positions form one group. Separate unrelated concerns: camera motion, object-local construction, text change, and background reveal should be stateful but not fight for attention.

Use stagger according to meaning: sequence index, distance from a focus, hierarchy depth, or group membership. Random stagger often weakens an explanation. Seed any decorative randomness and leave it outside quantitative interpretation.

## Geometry and parenting

A child must be evaluated in its parent’s coordinate system at every subframe:

`world(child) = world(parent) × local(child)`

`screen(child) = camera × world(child)`

Parent chains require cycle detection. Labels can counter-rotate for readability only through an explicit billboard/annotation rule; do not claim they are physically attached if they intentionally remain screen-aligned.

When changing parents, preserve the world transform at the handoff or use a documented transition-only bridge. Equal local coordinates under different parents do not refer to the same screen location. The bundled minimal motion utility rejects parent changes rather than hiding this problem.

## Interruption and arbitrary navigation

At a new input: evaluate the current pose at that timestamp; copy it without mutation; make it the origin of the new transition; capture masks and camera as well as objects; reset transition-local time; preserve input responsiveness. An interrupted route may use a simpler direct move, but its origin and endpoint must remain exact.

Back, replay, and direct jumps are separate cases. Reverse playback may retrace a route; moving back may instead use a new route from the current pose. Do not label these as the same behavior unless implemented that way.

Independent target states allow complete static exports, reduced motion, random access, and deterministic testing. Re-entering a slide must not depend on old timers, DOM classes, or accumulated particles.

## Data integrity during movement

Separate presentation geometry from factual values. Geometry may interpolate while data text retains real labeled values. Never animate 12 into 18 as though those intermediate integers were observed. For a chart-representation change, carry unit, population, time period, and denominator. Keep scale changes explicit.

If marker correspondence is conceptual rather than one-to-one, label it and do not assert conservation of individuals. Assert only invariants the representation actually supports.
