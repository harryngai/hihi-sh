---
name: hihi-logo
description: Convert a photo into a minimal geometric silhouette logo with one solid foreground colour and intentional negative space, draft prompts for this method, or match the curved-tail/angular-body style. Preserve source identity and pose, distinguishing raster concepts from editable vector.
metadata:
  version: "1.23.0"
  updated: "2026.12.25"
---

# hihi-logo

Translate a subject photo into purposeful geometric contours and negative-space cutouts while preserving recognizable proportions and gesture.

## 1. Inputs and identity

- Prompt/method requests: return only the requested prompt or method without generating images.
- Conversion requests: inspect the user's source photo first (request one if missing; never treat `references/frames/` as the subject). Default to black on white, source pose/orientation, no text, and one strong concept.
- For the red-panda recording style, read [references/reference-study.md](references/reference-study.md) and inspect `references/frames/` (ignore UI/watermarks/text in those frames).
- Extract 3–5 identity cues (gesture/orientation, proportions, key appendages, 0–2 essential internal marks) and strip photographic texture/scenery.

## 2. Geometry and contract

- Build from a few large masses using deliberate straight segments, circular arcs, and smooth curves; contrast flowing curves with angular body geometry for the recording style.
- Carve background-coloured gaps wide enough for small sizes to separate overlapping parts; remove all construction guides.
- Enforce **one** uniform foreground fill and **one** uniform contrasting background (or real transparent cutouts). No gradients, shading, outlines, mockups, or unsolicited text.

## 3. Production route

- **Raster concept:** Use the available image-generation tool with the source photo as reference and [references/prompt-recipes.md](references/prompt-recipes.md). Label output as a raster concept.
- **Editable vector (SVG):** Follow [references/vector-workflow.md](references/vector-workflow.md) using true paths/booleans—never wrap a PNG inside an SVG. If vector tooling is unavailable, state the limitation.
- **Tutorial:** Explain reference placement, shape construction, boolean ops, optical cleanup, and recoloring.

## 4. Inspect and deliver

Check recognition, smooth contours, negative-space clarity, small-size legibility (~32/64/128px), polarity reversal, and true vector paths if SVG. Deliver the mark/method with retained identity cues and exact output format.
