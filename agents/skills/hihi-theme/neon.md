---
name: neon.md
description: "hihi-theme: Neon."
version: "1.0.0"
updated: "2026.12.30"
---

# Neon

Provides: `palette`, `ui`.

Deep-purple surfaces and electric accents, with compact arcade geometry and tactile controls.
The palette and UI parts can be selected independently.

## Tokens

| Token | Hex | Role |
|---|---|---|
| bg | #080517 | Background; text on a filled accent |
| panel | #1C0F37 | Panels, cards, header bar |
| raised | #2A184E | Raised surfaces such as key-cap chips |
| line | #2D1952 | Dividers and grid lines |
| ink | #EEFAFF | Primary text |
| dim | #968CBE | Secondary text |
| faint | #5C5280 | Invalid, empty, or disabled items |
| cyan | #00F0FF | Selection, focus, links; player one |
| lime | #C6FF2D | Values, hints, rewards, success |
| pink | #FF41C8 | Secondary accent, game objects; player two |
| red | #FF4665 | Damage, danger, errors |
| violet | #B780FF | Categories (item types, tags, series) |
| yellow | #FFDE55 | Categories (item types, tags, series) |
| orange | #FF9F48 | Categories (item types, tags, series) |
| blue | #5AA4FF | Categories (item types, tags, series) |
| black | #000000 | Shadow under floating cards |

## Palette rules

1. Each app takes one accent as its identity, used for its mark, title, and identity decorations where present.
   Any accent can be an identity, category colours included; within one family of apps, check the existing assignments and give each app a different one.
2. The app's own chrome (key hints, page dots, dividers, title) uses its identity accent, with the semantic state roles below taking precedence.
3. When an app shows items that belong to other apps, each item's card, mark, meter, and outline take that item's accent, not the host's.
4. Invalid or empty slots fall back to faint; a focus frame around one uses dim so it stays visible.
5. In interface chrome, cyan means selection, focus, and links, and lime means values, hints, rewards, and success; never use either as a category there.
   Game tiles, pieces, and effects may use any accent, because each also gets a second cue under the shared rules in [the entrypoint](SKILL.md).
6. Build surface hierarchy from bg, panel, and raised, with line for quiet separation and stronger semantic colours for meaningful emphasis.
   Use ink for reading text and dim for secondary text; faint is for low-emphasis traces and unavailable items rather than essential instructions.
   Use bg for labels on bright accent fills, and check essential boundaries independently of decorative grid lines.

## UI rules

The required UI character is compact modular alignment, crisp rectilinear frames, clear display hierarchy, and visible control feedback.
These rules can use another palette; deep purple and electric hues belong to the palette part.

1. Choose a small geometry unit and use its multiples for related spacing, outlines, corner steps, and shadow offsets.
   Use square or stepped frames and clear surface layers to organize the content.
2. Use a strong display hierarchy for titles, short labels, and values, with aligned counters and key hints.
   A legible bitmap or compact monospaced display face can reinforce the character; use readable normal-resolution text for longer copy and languages the display face does not cover.
   Adapt type sizes to the renderer instead of shrinking text to preserve a grid.
3. Give controls a clear raised, focused, selected, pressed, and disabled appearance where those states apply.
   A shallow highlight and shade band can suggest a key surface; pressing can move it by one geometry unit and shorten its shadow.
   Keep focus visible while stationary and show selection with an outline, marker, or label as well as colour.
4. Group related actions and readouts into compact modules, with stable widths for repeated choices where useful.
   Wrap controls or move secondary material into an appropriate adjacent or stacked region when space is tight.
   Keep the main content, long labels, and essential actions readable at narrow widths and short heights.
5. Keep icons and bitmap artwork on a coherent effective pixel grid with consistent silhouettes and lighting.
   Use integer display scales when crisp uniform pixels matter, and retain sharp platform text for reading and controls.

## Optional palette effects

Where the existing UI supports gradients or glow, derive them from the identity accent and background or panel tokens.
Solid colours and visible markers preserve the same roles in limited renderers.

## Optional UI effects

Hard offset shadows, a sparse background dot grid, layered display lettering, and stepped frame details can reinforce depth.
Keep glow local to a focal or active element, with all colour treatments governed by the selected palette.
Brief press or selection feedback can use a small stepped movement; respect reduced motion and keep the state change visible without animation.

## UI platform adaptation

- **CLI/TUI:** use aligned monospaced groups, character-rule frames, clear key hints, and markers or inverse fills for focus and selection.
  Preserve the hierarchy when shadows, bitmap fonts, or multiple colour levels are unavailable.
- **HTML/GUI:** use semantic controls with square or stepped frames, consistent outline and offset units, and crisp bitmap assets where appropriate.
  Keep normal keyboard operation, browser or toolkit scaling, and readable fallback type.
