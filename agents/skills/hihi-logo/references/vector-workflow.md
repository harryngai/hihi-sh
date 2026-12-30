---
name: vector-workflow.md
description: "hihi-logo: Editable vector workflow."
version: "1.0.0"
updated: "2026.12.30"
---

# Editable vector workflow

Use when the user requests editable geometry or a manual construction tutorial. Preserve the distinction between steps visible in the source clip and recommended implementation details.

## Construct

1. Place the subject photo on a reference layer and lock it. Use a separate layer for construction.
2. Identify dominant contours and 3–5 recognition cues. Keep a simple landmark sketch or brief.
3. Build broad masses with polygons, a few arcs or curves, and simple circular details. Use an annular arc with a round cap only when it fits the subject, as it does for the reference tail.
4. Create closed foreground regions. Merge connected masses and subtract unwanted regions. Preserve deliberately detached overlapping parts.
5. Create gaps and interior holes as real negative space. For transparent deliverables, use compound paths or Boolean subtraction rather than opaque white shapes covering the foreground.
6. Remove helper lines and unnecessary points. Refine junctions and corners while preserving intentional angles and recognizable proportions.
7. Hide the photo and inspect a single foreground fill on a contrasting flat background. Refine optical balance before coloring or adding requested typography.

## Illustrator implementation

Select overlapping paths and use Shape Builder (Shift+M). Drag across regions to merge them; hold Alt on Windows or Option on macOS to remove regions. Use this as a practical implementation of the recording's apparent region-building method.

Use Object > Path > Simplify selectively to reduce unnecessary anchor points. Inspect the resulting contour; automatic simplification can change corners that carry identity.

Primary documentation, checked 2026-10-25:

- [Adobe: Create shapes using Shape Builder](https://helpx.adobe.com/illustrator/desktop/manage-objects/reshape-transform-objects/create-shapes-using-the-shape-builder-tool.html)
- [Adobe: Simplify paths automatically](https://helpx.adobe.com/illustrator/desktop/draw-shapes-and-paths/modify-paths/auto-simplify-paths.html)

Other vector editors can implement the same construction with equivalent union, subtraction, and node-editing operations. Verify current commands for the user's chosen application before giving exact menu paths.

## SVG requirements

- Supply true path or shape elements with an appropriate viewBox.
- Use one foreground fill; add a background rectangle only for a requested background version.
- Use compound-path holes with a suitable fill rule, or actual subtracted geometry.
- Keep intentional detached components as separate subpaths or shapes with the same fill.
- Exclude embedded images, linked source photos, filters, gradients, and construction scaffolding from the final mark.
- Render and inspect the result. Check for malformed paths, clipping, self-intersections, stray fragments, and lost cutouts.
- Check the requested size and inverted presentation where practical. Describe only the checks actually performed.

When starting from a generated raster concept, reconstruct its important contours into clean paths. Treat automatic tracing as a draft if used; simplify and inspect it before delivery. Judge the result by the intended geometry and identity rather than pixel-for-pixel photographic similarity.
