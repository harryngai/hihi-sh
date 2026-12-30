---
name: pixel.md
description: "hihi-theme: Pixel."
version: "1.0.0"
updated: "2026.12.30"
---

# Pixel

Provides: `ui`.

Create an illustrated place around the product's actual task, with deliberate pixel geometry and readable interface layers.
The required relationship is coherent pixel imagery where supported, consistent rectilinear controls, and text with clear hierarchy.
Use the existing or explicitly selected palette; this theme supplies no colour values.

## UI rules

1. Give a task-relevant scene or focal illustration room to establish place and mood where the renderer supports it.
   Choose composition for the actual product: an illustrated banner, one quiet reading column, a work area, or a history view can all fit.
2. Choose edge weight and depth for the task: fine rules and quiet paper surfaces suit reading, while stronger outlines and shallow bevels suit compact controls or status panels.
   Keep a consistent edge unit, nearly square corners, and shared highlight and shadow directions across related controls.
   Use ruled edges, small square markers, or occasional stepped frames to support hierarchy.
3. Separate display headings, reading copy, and quantities or metadata by typographic responsibility.
   Serif display and sans-serif reading text suit editorial layouts; clear sans-serif or legible bitmap labels can suit compact panels.
   Use monospaced or tabular figures for quantities, counters, and metadata.
   On a fixed-font renderer, express those distinctions through spacing, weight, and alignment.
   Pixel fonts are optional accents; reading text remains clear at normal platform resolution.
4. Build illustrations from deliberate pixel clusters with a shared effective pixel size, perspective, lighting, and focal area.
   Compose foreground framing, a legible subject, and quieter distant layers when the scene benefits from depth.
   Keep silhouettes and interactive objects distinct from background texture.
   Artwork may use richer colour ramps only when the selected palette permits them; respect restrictions such as a single accent.
5. Let the task determine which controls, cards, meters, or timelines are useful.
   Carry the visual relationship into new products without inheriting a sample's brand, journal, game mechanics, or column layout.
6. Keep the main work area stable while values, descriptions, and feedback change.
   Group secondary information into an appropriate rail, dock, or expandable region; adapt it to available height as well as width.
   Keep notices and overlays clear of the current action and essential controls.

## Optional effects

Shallow solid shadows, inset highlight and shade bands, stacked-paper depth, subtle grain, stepped frames, and ambient scene details can reinforce the chosen material.
Use a coherent material treatment within a view rather than adding every effect.
Use brief feedback or a few quiet animated details where supported; stepped motion is one option rather than a universal requirement.
Show a stable frame for reduced motion and provide a pause control for sustained decorative motion.
Keep meaningful task updates independent of decorative rendering.

## Platform adaptation

- **CLI/TUI:** use character-cell rhythm, restrained rule frames, square markers, segmented readouts where useful, and clear text hierarchy.
  Detailed illustration, paper texture, and shadows are optional and may be omitted.
- **HTML:** read [pixel Web implementation](references/pixel-web.md) for semantic markup, the optional CSS starter, pixel rendering, and verification.
- **Native GUI:** use the toolkit's semantic controls and palette roles; reserve pixel treatment for suitable artwork, frames, and icons while retaining sharp text and focus indicators.

The [offline Web specimen](assets/pixel/specimen.html) demonstrates integration with sample palettes; its colours are not part of this UI theme.
