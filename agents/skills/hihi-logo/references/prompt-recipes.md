---
name: prompt-recipes.md
description: "hihi-logo: Prompt recipes."
version: "1.0.0"
updated: "2026.12.30"
---

# Prompt recipes

Inspect the actual photo before substituting the bracketed fields. Keep every image's role explicit. Use the active tool's image-reference mechanism; prose alone does not attach an image.

## One balanced concept

Use this structure for a rendered conversion:

```text
Use case: style-transfer
Asset type: minimal geometric logo concept
Input images: Image 1 is the subject photo. [Image 2 is a style reference only.]
Request: Reinterpret the subject in Image 1 as a bold, minimal silhouette logo.
Preserve: [subject], [orientation and pose], [three concrete recognition cues].
Shape language: Use a few broad filled forms, deliberate straight segments,
and smooth circular or flowing curves where the subject requires them.
Retain the characteristic contour; simplify incidental photographic bumps.
Contrast broad curves with angular geometry, with subtle corner softening.
Negative space: Use clear cutouts to separate [overlapping parts]. Keep only
[essential internal detail, if any]. Allow separate filled components when
needed to preserve readable overlaps.
Palette: [foreground] on [background], with all holes in the background color.
Composition: One isolated mark, [source framing/orientation], generous clear space.
Exclude: photographic texture, shading, gradients, outlines, fine linework,
construction guides, scenery, lettering, symbols, and mockup presentation.
```

For transparent output, replace the palette sentence with: “One opaque [color] fill on a transparent background, with real transparent holes and gaps.” Set the image tool's actual transparency option as required; do not accept a checkerboard drawn into the image.

If no clean subject photo is attached, ask for it. Do not use the bundled red panda as a substitute subject.

## Controlled variants when requested

Keep identity, pose, orientation, framing, and palette fixed. Change only the abstraction level:

| Variant | Instruction |
| --- | --- |
| Faithful | Retain more of the characteristic outline and a few essential identity details; keep all fills flat. |
| Balanced | Reduce the subject to its most informative contours and a small number of functional cutouts. |
| Reduced | Keep only the strongest silhouette cues; remove secondary details that survive only at large size. |

Avoid presenting differently posed animals or unrelated logo concepts as simplification variants.

## Focused revision prompts

Use only the relevant revision and restate the identity and pose invariants:

- Too detailed: “Keep the pose and [identity cues]. Consolidate small edge changes into longer clean contours. Remove texture and decorative internal lines.”
- Parts merge: “Keep the outer silhouette. Widen the negative-space gap between [parts] so they remain separate at small size.”
- Identity drifts: “Restore [specific distinguishing contour or proportion] from the source photo while preserving the current flat geometric treatment.”
- Too angular: “Keep the polygonal body structure. Smooth only [characteristic curve] and soften tiny corner joins.”
- Too soft: “Keep [characteristic curve]. Simplify [other edges] into deliberate straight segments while preserving the source proportions.”
- Eye becomes distracting: “Keep all geometry except the eye. Reduce it to a restrained cutout, or omit it in the tiny-size version.”

## Prompt-only delivery

Return a finished prompt with the user's known specifics filled in. If the user requests a generic template, retain only the placeholders that genuinely need a future photo or palette. Do not claim the prompt guarantees an editable SVG or an exact pixel palette.
