---
name: pixel-web.md
description: "hihi-theme: Pixel UI on the Web."
version: "1.0.0"
updated: "2026.12.30"
---

# Pixel UI on the Web

Read this reference when applying the `pixel` UI theme to HTML, or maintaining its Web resources.
The cross-platform visual rules live in [pixel](../pixel.md); the selected palette remains authoritative for colour.

## Starter and specimen

Keep headings, values, labels, and controls in semantic HTML.
Use static raster artwork for static scenes, integer-aligned SVG for simple shapes, and canvas when procedural drawing or animation adds value.
Use original or authorized artwork and fonts appropriate to the product.
Inspect generated raster assets for deliberate pixel structure instead of assuming an image-generation request guarantees a native pixel grid.

The optional [CSS starter](../assets/pixel/hihi-pixel.css) provides typography, geometry, and components inside a `.px-ui` wrapper.
It deliberately defines no colour values: bind its colour roles to the selected palette or the project's existing theme before using it.
Copy only useful components or map their roles to existing project tokens.
The wrapper scopes component selectors; it does not isolate the host stylesheet or provide Shadow DOM encapsulation.

Open the [offline specimen](../assets/pixel/specimen.html) with both sibling stylesheets to inspect scene selection, keyboard controls, a bounded meter, note feedback, and motion preference.
Its separate [sample palettes](../assets/pixel/specimen-palettes.css) keep Moss and Clay values out of the UI starter.
Those palettes and the specimen's fixed illustration colours demonstrate integration; they are not a requirement to recolour a product or add a theme picker.
The specimen is not an artwork-fidelity benchmark or a required page template.

## Identity

Build a coherent illustrated place around the interface's actual work.
Pixel imagery supplies atmosphere and context; typography, spacing, and controls supply usability.
Choose open editorial spacing for reading or a compact framed layout for frequent interaction.
Illustration should relate to the task; avoid arbitrary scenery in every panel.

## Colour roles

Bind every colour role used by the copied components, including action labels, focus, and essential edges.
The sample-palettes stylesheet is the authority for the specimen's executable colour values; UI-only use does not load that file.

| Token | Binding responsibility |
| --- | --- |
| `--px-paper` | Background around content |
| `--px-page` | Main content surface |
| `--px-ink` | Reading text and values |
| `--px-muted` | Readable secondary text |
| `--px-line` | Nonessential dividers |
| `--px-edge` | Essential control boundaries |
| `--px-primary` | Main action and selected fill |
| `--px-primary-strong` | Hover and deeper emphasis |
| `--px-on-primary` | Text on the primary action |
| `--px-focus` | Visible keyboard focus, independently mapped |
| `--px-soft` | Contextual surfaces |
| `--px-shadow` | Shallow solid shadow |
| `--px-ochre`, `--px-rose`, `--px-blue` | Optional decorative accents, constrained by the selected palette |
| `--px-warm-ink`, `--px-alert-ink`, `--px-cool-ink` | Readable textual accents, with labelled meaning |

Do not use pale borders or decorative accents alone to identify an essential control or status.
Pair colour with text, shape, or a selected border.
Concentrate visual detail in the artwork, with quiet surfaces across most of the UI.
Map all accents to roles allowed by the chosen palette, even when several starter roles share one colour.
Keep primary-action text and focus separate from surface and hover tokens, even when their default values happen to match.
The specimen includes Moss and Clay light presets; other palettes and dark surfaces require a complete, checked role mapping.

## Typography

| Responsibility | Starting size | Treatment |
| --- | --- | --- |
| Page title | 28–36px | Serif, medium weight, relaxed line-height |
| Section heading | 18–24px | Same serif family |
| Reading copy | 14–16px | Sans-serif, 1.6–1.8 line-height |
| Controls and support copy | 13–16px | Readable sans-serif |
| Metadata | 12–13px | Mono, modest tracking |
| Display quantity | 36–56px | Mono with tabular figures |

Adjust letter spacing by language; do not carry wide Chinese-title tracking into long English headings.
Use fallbacks with adequate coverage for the content, including CJK where needed.
Use complete licensed fonts or subsets with coverage appropriate to the product's text.
Compact status panels can use a clear sans-serif or legible bitmap display face while preserving normal-resolution reading text.
Pixel fonts may supply a small accent but should not impair reading copy.

## Rhythm and material

Start with a 4px rhythm: 4, 8, 12, 16, 24, 32, and 48px.
Adapt the rhythm to content density while keeping related edges and gaps on consistent units.
Fine 1px outlines and shallow offset shadows suit reading surfaces; compact controls can use stronger outlines and inset highlight and shade bands.
Keep corners nearly square and use one coherent material treatment, such as stacked paper or a lightly bevelled control panel.
Reserve rich shading and lighting for the illustration.
Place very subtle grain behind text or on a surface, without intercepting input.
Use a few material cues per view so rules, corner steps, or a small label establish hierarchy without obscuring content.
Stepped corners suit featured frames; ordinary controls can remain rectangles.

## Scene art direction

Create a specific inhabited setting rather than abstract pixel wallpaper.
A window seat, workbench, garden, desk, harbour, or familiar street can establish context when it fits the new domain.
Compose a foreground edge, a legible middle-distance subject, and a quieter distant layer.
Frame the main activity with contextual foliage, architecture, shelving, or props, leaving a clear area for interaction.

Use consistent lighting and coherent highlight, midtone, and shadow ramps within the selected palette's restrictions.
Build shapes from deliberate pixel clusters and texture material boundaries instead of scattering equal noise everywhere.
Reserve the sharpest local contrast and detail for the focal area.
Maintain a shared effective pixel size, perspective, and shading style across backgrounds, characters, props, and thumbnails.

Pixel imagery can use rich shading and textured clusters; it does not imply a fixed colour count.
A limited per-scene ramp can help compact art, subject to the chosen palette's restrictions.
Keep interactive silhouettes and focal detail distinct from quieter background texture.
The specimen demonstrates integration with simple art; choose original or authorized artwork at the fidelity required by the product.

## Pixel rendering

Choose a logical resolution suited to the detail, such as 192 × 86 for a small scene or 384 × 172 for more detail.
Choose the aspect ratio for the content and available work area.
Set canvas backing dimensions explicitly and use `image-rendering: pixelated` for display.
Disable `imageSmoothingEnabled` before drawing scaled assets and after resetting backing dimensions.
Round destination coordinates for pixel-aligned primitives.
Prefer integer CSS scales when exact uniform pixels matter, centring or letterboxing as needed.
Fluid scaling can serve responsive layouts, but inspect fractional scaling on target displays.
Keep high-DPI text as ordinary DOM text.
Do not multiply the logical art resolution by device pixel ratio without considering intended visible pixel size.
Avoid repeated bitmap resampling.
For SVG pixel icons, use filled integer-aligned geometry and `shape-rendering: crispEdges`; ordinary stroke icons need not be described as pixel art.

## Components

| Component | Treatment | Suitable use |
| --- | --- | --- |
| Scene frame | Inset, thin edge, stepped corner, shallow lower shadow | Focal illustration or preview |
| Paper panel | Bright surface, thin border, small offset shadow | History, reading, settings |
| Primary button | Main-colour fill, mapped on-action label, lower shadow | Main local action |
| Secondary button | Paper fill, distinct boundary | Supporting action |
| Activity card | Thumbnail above title and concise copy | Destination, task, option |
| Segmented meter | Square segments, visible value, accessible name | Bounded quantity |
| Timeline | Thin rule, square markers, readable entries | History or narrative progress |
| Tabs | Text, underline, selected state | Related views of one region |
| Context label | Quiet rectangle or square marker | Place, category, time, state |
| Compact status or action strip | Stronger shared frame, icon with label, aligned quantities | Frequent actions or dense state readouts |

Retain normal component semantics.
A card that acts is a button; a destination is a link.
A toggle is not a tab, and a decorative scene does not need button semantics.
Use borders, underlines, position changes, or text alongside colour to show state.
Provide hover, focus, press, selected, and disabled states where applicable.
Aim for touch controls around 44px where practical and maintain adequate spacing.
Use `type="button"` for non-submit actions and native disabled state where applicable; disabled cards should not lift or press.
Use a stable accessible label for a pressed-state toggle.
Keep loading, empty, and error treatments relevant to the product, with text that describes the next useful action.

## Responsive composition

Use a centred bounded canvas with generous outer space.
Scene-led work can use a wide content region and narrow history or utility rail.
Dense or reading-led work should use a layout appropriate to its task.
Collapse a rail below the main content once it becomes cramped, often near 800px for similar density.
Turn four image cards into two per row, then one if labels or controls no longer fit.
Wrap metadata and controls before shrinking reading text.
Give small screens roughly 16–20px outer space and allow important content to grow vertically.
Keep image overlays brief and move them below the illustration when they collide.
For a workspace or continuous interaction, consider available height as well as width.
Keep the main surface stable while descriptions or logs expand; place secondary information in a rail, dock, or independently scrollable region when appropriate.
Allow flex and grid children to shrink with `min-width: 0` or `min-height: 0` where needed, and keep essential controls reachable in short landscape windows.
Retain browser zoom and text scaling; scope gesture capture to a direct-interaction surface when needed.

## Motion

Separate ambient decoration from task state.
Animate a few meaningful details, such as water glints, steam, a turning page, or a small character action.
Use stepped 6–12-frame feedback over roughly 300–600ms for discrete changes when appropriate.
Slow drift and brief fades can also fit the visual language; choose motion for the task rather than requiring uniform stepping.
Bound render cadence and avoid repainting static thumbnails continuously.
Render a stable frame when paused or reduced motion is requested, suspend hidden-document animation, and continue necessary task updates independently.
Use a real toggle with a stable label and pressed state for motion preference.
The specimen follows the operating system until its toggle is used; an explicit choice then controls both CSS and canvas for that page session.
Without an explicit choice, CSS also respects reduced motion before JavaScript runs.
A small timer bounds the ambient scene to about six paints per second, and hidden documents schedule no decorative paints.
A full application with continuous simulation can choose a bounded animation-frame loop instead; do not advance meaningful task time by counting decorative frames.
Sound is optional and should be opt-in when present.

## Style checks

- Check the main interaction's visible result and keyboard activation, including its meaningful limit or failure state.
- Check a narrow viewport around 320px, a desktop viewport, long labels, and enlarged text.
- Check actual text and essential-control contrast in each selected palette and relevant state: normally 4.5:1 for reading text, 3:1 for large text, and 3:1 for essential non-text indicators where required.
- Keep canvas interaction available through equivalent DOM controls and descriptions.
- Does the page communicate its task with the illustration hidden?
- Is there a clear distinction between detailed art and restrained UI?
- Do headings, reading text, and quantities have distinct typographic roles?
- Are pixels crisp at actual sizes, without mismatched sprite scales?
- Are important actions and support text readable on a narrow viewport?
- Do focus, selection, progress, and pause states make sense without colour alone?
