---
name: design-checks.md
description: "hihi-promo-video: Motion and asset checks."
version: "1.0.0"
updated: "2026.12.30"
---

# Motion and asset checks

## Reference-inspired originality

Sample the opening, middle beats, transitions, and ending of the reference, not only its poster frame.
Separate transferable qualities such as editorial energy, contrast, pacing, illustrated objects, or expressive type from distinctive devices such as crossing diagonal strips, a recurring shutter, or a particular object transformation.
For an originality brief, describe a new core visual behavior and how it connects the beats before animating.
Compare the resulting sequence with the reference at the level of composition and motion as well as surface styling.

## Product images

Inspect the original image on the actual scene background.
Transparent backgrounds are useful for product compositions; a deliberately matching opaque backdrop can also work when the brief permits it.
Retain original product labels, shapes, and colors, and record any generated interpretation rather than describing it as pixel-identical extraction.
Keep the original photography and the display derivative as separate files.

Measure the visible subject bounds rather than centering the whole PNG canvas.
Use consistent alpha thresholds when measuring transparent assets and inspect soft shadows separately.
For an equal-height lineup, scale each visible subject to the intended height, then align its center or baseline according to the composition.
A presentation box and a bottle are different subjects; decide which belongs in the layout before calculating the bounds.
After geometric alignment, inspect whether an optical adjustment is needed and record it explicitly.
Use representative final video frames to catch off-center padding, undersized products, opaque rectangles, halos, or distorted proportions.

## Typography and copy

Choose the hierarchy intentionally; equal-size lines suit some two-line titles but are not a universal rule.
Use the actual font family metadata for native rendering, including any weight suffix, alongside the browser alias.
For example, a file's native family can be `Cormorant Garamond SemiBold` while the preview loads it under `Film Display`.
Fallback can change glyph widths enough to make an apostrophe appear detached from its following `s`.
Inspect the rendered brand name and punctuation in both browser and encoded video; replacing one apostrophe character is not a substitute for fixing an unintended font fallback.
Keep punctuation attached to the intended word and avoid accidental spaces introduced during splitting or per-letter animation.

If fonts are subsetted, derive the glyph set from final copy, labels, UI text, punctuation, and accented characters, and invalidate the subset cache when that set changes.
Ensure the browser loads every embedded FontFace before drawing the first frame.
Keep font licenses with the redistributed assets and offline HTML.

Make on-screen numbers unambiguous.
A large `02` may read as a scene number when the intended claim is two rounds; use a nearby label or clearer wording.
Keep scene numbering visually distinct from product counts, steps, dates, or quantities.
Review localized copy and dates against the authoritative source, including what a public visitor can actually access.

## Motion and renderer parity

Use deterministic geometry derived from time and data; avoid browser-only CSS animation for content that must also appear in the MP4.
For resvg, prefer explicit measured path lengths for stroke-dash animations; normalized `pathLength="1"` behavior may differ from Chromium.
Compare any unsupported filters, masks, blend modes, or nested SVG behavior between the browser and native renderer early.
Apply preview sizing CSS to the root SVG (`#stage > svg`) so nested artwork keeps its own dimensions.
Give grid and flex children `min-width: 0` so transport controls do not force horizontal overflow on narrow screens.
Scan geometry attributes for non-finite numbers; scanning the entire SVG string can falsely match text or base64 image data.

## QR codes

Decode the source before choosing it and retain the intended public destination exactly.
Keep sufficient quiet space, contrast, and a stable reading hold; avoid stretching, cropping, or animating the code while it is meant to be scanned.
Test the final encoded frame after scaling to likely delivery sizes, since a perfect source image can become unreadable in the video.
If tests fail, increase displayed size or simplify the surrounding composition and test again.
Preserve supplied originals during requested filing and use a small inventory with hashes to verify renaming did not alter bytes.
Do not imply a physical print size from pixel dimensions alone when DPI or intended dimensions are absent.
