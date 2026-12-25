---
name: hihi-theme
description: Apply or compose colour palettes and UI themes across CLI, TUI, HTML, native GUI, and other renderers. Use for named themes (neon, 35, pixel), palette-only or UI-only requests, or cosy/pixel-art interfaces. Standalone sprites belong to hihi-pixel-art.
metadata:
  version: "1.23.0"
  updated: "2026.12.25"
---

# hihi-theme

Apply reusable palette and/or UI rules from sibling `<name>.md` files, leaving unspecified parts unchanged.

| Theme | Provides | Character |
|---|---|---|
| [neon](neon.md) | palette, ui | Deep purple, electric accents, compact arcade geometry |
| [35](35.md) | palette, ui | Warm paper and ink, orange-red accent, monospaced grids |
| [pixel](pixel.md) | ui | Coherent pixel illustration with readable framed/paper UI |

## Select and apply

1. Identify the target renderer, requested theme(s), and requested parts (`palette`, `ui`, or both). If ambiguous or missing, list available themes and ask.
2. Compose at most one provider per part (e.g. `35` palette + `pixel` UI). Palette-only preserves layout/type/motion; UI-only preserves existing colours.
3. Define semantic colour tokens once in the project's theme mechanism (CSS vars, toolkit resources, constants); never repeat raw hex values or invent `TBD` values.
4. Keep light and dark variants aligned; never rely on colour alone for focus, selection, or error states; keep text and controls legible.

## Adapt by renderer

- **CLI/TUI:** Map roles to supported terminal colours (including monochrome fallback); omit textures, shadows, and illustrations; keep redirected output readable.
- **HTML/GUI:** Keep semantic controls, keyboard focus, scaling, and `prefers-reduced-motion`. For `pixel` on web, read [references/pixel-web.md](references/pixel-web.md).

Verify contrast, state distinguishability, and affected viewport/terminal sizes; report selected parts and any unverified limits.
