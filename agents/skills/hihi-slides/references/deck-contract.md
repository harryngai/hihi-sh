# hihi Deck 1.0: data, rendering and operation

The public discriminator is `schema: "hihi-deck/1.0"`. Presenter 2.3.0 supports the trusted built-in `renderer: "svg/1"`. Private notes use `hihi-notes/1.0` separately. Contract/schema version, app version and deck `revision` are different.

## Public package

```json
{
  "schema": "hihi-deck/1.0",
  "id": "my-topic",
  "revision": "1.0.0",
  "title": "An authored presentation",
  "language": "en",
  "renderer": "svg/1",
  "requires": ["shared-objects", "paired-themes"],
  "width": 1200,
  "height": 675,
  "themes": {"light": "<role map>", "dark": "<role map>"},
  "assets": {},
  "pages": ["<ordered page objects>"],
  "exports": []
}
```

This abbreviated sketch is explanatory, not valid fixture JSON. The `hihi-slides` skill ships `assets/minimal-deck.json`, a complete valid one-page deck. `contracts/deck.schema.json` is the structural schema; `contracts/contract.mjs` is the canonical semantic validator used by the browser and CLI. The schema alone cannot check cross-page identity, page order in exports, group cycles or source truth.

Required theme roles in both maps: `background`, `surface`, `text`, `muted`, `border`, `accent`, `accentText`, `focus`. Values are six-digit hex colors. Additional role names are allowed, with the same names in both themes. Node fills/strokes reference roles, `none`, or explicit hex colors. No CSS URLs or imported scripts are allowed.

`language` is a BCP 47 tag such as `en`, `zh-HK` or `zh-Hant-HK` (default `en`). Presenter 2.3.0+ tags slide content with it, and the exporter writes it on every text run, so CJK text gets the right regional glyph forms. Set it whenever the deck is not English.

**Background.** Presenter 2.3.0+ paints the `background` role behind every slide. Earlier presenters do not, so portable decks still start each state with a full-canvas rect: `{"id":"bg","kind":"rect","x":0,"y":0,"w":<width>,"h":<height>,"fill":"background"}`. Reserved node IDs: `bg` and `background` are the slide backdrop (kept as the starting pose when replaying the first state, never picked by pointer highlights); `halo` is also excluded from highlight hit-testing.

A page has `id`, `title`, optional `chapter`/`summary`, `entryStep`, `completeStep`, and ordered `steps`. The entry is the first step; complete is the last. Steps have globally unique `id`, `duration` in seconds, and an explicit complete node list for that reading stop. The final step is the single standard PPTX/PDF page. In-page reveals do not add pages. The last state cannot rely on an earlier slide having played.

## Nodes and transforms

Every node has a stable `id`, `kind`, finite `x/y`, and kind-specific fields:

| Kind | Geometry |
|---|---|
| `text` | `text`, `fontSize`, optional `fontFamily` (CSS stack), `weight`, `align` (start/middle/end), `spacing`; x/y is the SVG baseline anchor. **One line only:** text never wraps; split paragraphs into several nodes (see `sdk/author.py` in the skill) |
| `rect` | `w`, `h`, optional corner radius `r` |
| `circle` | `r`; x/y is the center |
| `ellipse` | `rx`, `ry`; x/y is the center |
| `line` | `x2`, `y2` |
| `path` | numeric SVG `d`, declared local `w/h`; x/y offsets its local geometry |
| `image` | `asset`, `alt`, `w/h`; fitted with preserved aspect ratio |
| `group` | optional `rotate`, positive `scaleX/scaleY`; x/y translates the group |

Nodes may have `parent` naming a group in the same state. The renderer uses actual parent transforms; children keep local coordinates. Cycles and missing parents are rejected. A persistent node ID must not change kind or parent across the deck. True reparent bridges are not implemented: use a designed new-identity handoff or request a separately released renderer feature.

Common appearance fields: `fill`, `stroke`, `strokeWidth`, `opacity`, `rotate`. Opacity is 0..1. Rotation on ordinary nodes is around x/y; group rotation is around local origin. Painter order follows nodes and SVG group stacking. Do not expect children of distinct groups to interleave arbitrarily.

Motion fields: `t0/t1` define 0 <= t0 < t1 <= 1; `enter` is fade/grow/draw/pop/rise/trace. `curve: [c1dx,c1dy,c2dx,c2dy]` supplies cubic-control offsets relative to the start/end x/y. Only compatible numeric pose fields interpolate. Strings (including text and path `d`) are not geometry-morphed. Do not animate raw data values to invent results. The exact start/end are authoritative; targets should already be readable and complete.

Effect fields (renderer 1.1, presenter 2.2.0+), each declared in `requires`:

| Field | Capability | Kinds | Meaning |
|---|---|---|---|
| `gradient: {type, angle?, stops}` | `gradients` | rect, circle, ellipse, path | `type` linear or radial; `angle` in degrees, clockwise, linear only; `stops` exactly two `[offset 0..1, colour]` pairs in order. Replaces `fill`. |
| `glow` | `glow` | any drawn node | Blur radius 0..64 in slide units; interpolates, so it can pulse. Decorative: dropped at Light/Minimal quality and omitted from PPTX/PDF with a report entry. |
| `trace` | `trace` | line, path, rect, circle, ellipse | Fraction 0..1 of the stroke drawn; interpolates. `enter: "trace"` draws a new stroke in. A final state must be fully traced, except a line, which exports shortened. |

The renderer accepts all capabilities listed in `CAPABILITIES` in the contract module. `requires` lists essential supported capabilities; an unknown requirement blocks import. There is no dynamic imported-script/plugin execution or optional-feature auto-detection in version 1.0.

## Assets and package variants

An asset entry has `mime` and exactly one of `path` or `data` (a base64 data URI with that MIME). Image types: PNG, JPEG, WebP. Downloads: PDF and non-macro PPTX. No font binaries, HTML, JavaScript or raw SVG file assets. SVG illustrations can use validated path geometry; photographic/complex artwork may be raster with honest provenance.

Folder package: `deck.json` contains pages and asset paths relative to its own folder. Browser folder input provides selected files; the app reads only those files. Missing files are errors. Absolute paths, backslashes, traversal, encoded paths, remote URLs and queries/fragments are rejected. Source can be organized into page/chapter files, but an authoring script must assemble the declared ordered manifest before import.

Packed package: a `.hihideck` is the same JSON with embedded asset data. It is not ZIP. The CLI packer also rejects filesystem symlinks escaping the deck directory. Browser ZIP expansion is intentionally not included.

Each export declares `theme`, `format`, asset ID, ordered `pageIds` and `stateIds`. The lists must match all logical pages and their complete states. This verifies the declaration, not the actual file's page count; separately inspect actual PDFs/PPTX. The UI exposes only declared, loaded files. It does not synthesize a pretend export.

## Playback ownership

Presenter owns arrow routing, deck selection, page/reveal navigation, authoritative session state, timing, interruption snapshots, annotations and window synchronization. A deck owns topic visuals, shared identities, geometry and chosen transition timing. A deck cannot register global keyboard listeners or fetch private presenter state.

Internal renderer calls are `draw(svg, nodes, tokens, assets)`, `interpolate(from, to, phase)`, `dissolve(from, to, phase)` and `actualBounds(svg, objectId)`. The app supplies phase, targets, UI and validated semantic commands. Stable states can be addressed directly. Only `goto`, `next` and object `highlight` interactions are supported; `goto` references page ID and optional step ID.

Viewer playback excludes hidden time and stalls. Shared presenter/audience playback follows accepted live state; returning output resynchronizes instead of replaying old actions. Audience commands are allowed only through a scoped port and for the active deck key. Acknowledgments describe state receipt, not frame-identical mirroring.

## Notes and compatibility

Private note object: `{schema:"hihi-notes/1.0", deckId, revision, notes:{pageId: text}}`. It is a separate file, explicit import and private download. New deck revisions do not silently inherit old-revision notes; author a deliberate migration.

Same ID and revision implies identical public content. Increment revision for any content/asset change. Future app patch/minor releases should continue to support this contract or supply an explicit migration. An unsupported major contract is rejected rather than coerced. No blanket promise of compatibility with future releases is made.

## Validation messages and warnings

`validateDeck` reports every independent problem in one error (envelope problems first, then pages, steps, nodes, interactions and exports). `lintDeck` adds advisory warnings that never block import: capabilities used but not listed in `requires`, partial opacity or partial trace in a complete state (the static exporter rejects them), text outside the canvas, and a malformed `language`. `node sdk/deck.mjs validate --strict` fails on warnings.
