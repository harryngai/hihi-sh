---
name: hihi-pixel-art
description: Turn a subject name (e.g. "treasure chest", "fire mage") or pixel-art/sprite request into one polished game-style pixel-art image, or exact-size animated frames when requested.
metadata:
  version: "1.23.0"
  updated: "2026.12.25"
---

# hihi-pixel-art

Turn a subject name or pixel-art brief into one cohesive, game-style pixel-art image using the available image-generation tool. A bare subject name is sufficient to generate directly.

## Art direction and composition

- **Style:** Crisp stair-step contours, connected shading clusters, consistent apparent pixel scale, restrained palette, selective dark coloured outlines, and upper-left lighting (unless the subject emits light). Avoid blur, airbrushing, random noise, unnecessary dithering, watermarks, or fake checkerboard transparency.
- **Isolated subjects (objects, creatures, characters):** Single centered subject with padding and **real alpha transparency** (PNG). Keep plain subjects faithful without unsolicited faces, limbs, or effects.
- **Scenes:** Opaque background with one clear focal point and foreground/midground/background depth.
- **References:** Match pixel scale, cluster style, and palette from supplied references while keeping the new subject; ignore UI/watermarks.

## Generate, verify, and technical constraints

1. Generate one image by default from a concise visual brief (explicitly specify real transparency vs. opaque scene). If image generation is unavailable, return the completed prompt.
2. **Verify output:** Inspect the image for silhouette clarity, material separation, pixel coherence, and **actual alpha channel** (never trust a white/checkerboard preview). Fix defects with focused edits.
3. **Apply only when requested:**
   - **Exact-size icons/stills:** Create/verify at target grid dimensions; inspect native + nearest-neighbor zoom.
   - **Palette/alpha limits:** Verify actual colour/alpha counts.
   - **Seamless tiles:** Check all seams against repeated neighbours (no sprite padding).
   - **Sprite sheets/animation:** Match requested states, dimensions, anchors, and supply a manifest if needed.
