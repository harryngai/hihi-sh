---
name: render-contract.md
description: "hihi-promo-video: SVG production contract."
version: "1.0.0"
updated: "2026.12.30"
---

# SVG production contract

Use this path for deterministic SVG motion and silent MP4 output.
It is an optional production tool, not a fixed visual template.

## Runtime

The helpers use Node.js built-ins plus `@resvg/resvg-js` resolved from the production project's dependencies, with the skill's dependencies as a secondary lookup location.
The renderer is intended for Node.js 22 or later and was exercised with `@resvg/resvg-js` 2.6.2.
Reuse a compatible installed version or add the tested package to the production project's package manifest and retain its lockfile.
Do not install dependencies into a read-only shared skill folder or borrow an unrelated application's hardcoded path.

Video export needs FFmpeg with the `libx264` encoder, available as `ffmpeg` on PATH or through `FFMPEG_BIN`.
Video checks also need `ffprobe` on PATH or through `FFPROBE_BIN`.
Browser checks use a project-resolvable `playwright` package with a working Chromium installation and runtime libraries.
QR checks use a project-resolvable `jsqr` package when `story.qr` is present.
Missing tools produce an actionable failure; do not describe the corresponding checks as passed.
The helpers do not fetch dependencies, fonts, or media.

## Project inputs

```text
promo-version/
  story.json
  data.json
  film.mjs
  assets/
    ...local images, fonts, and licenses...
  package.json
  package-lock.json
```

`film.mjs` and the production dependencies are executable code. They execute with the authoring process's permissions, including its filesystem and network access. Only run reviewed, trusted input. A browser request check is not network isolation.

`story.json` owns timing, dimensions, and approved copy.
`data.json` is optional additional production data; it must not contain a second `story` authority.
All imagery used by the film must be embedded data URLs or inline SVG by the time it reaches `frame()`.
Load raw assets in a project preparation step and regenerate `data.json` when its source assets change.
Use relative local font and license paths inside the project.

Minimal story shape:

```json
{
  "title": "A new perspective",
  "lang": "en",
  "width": 1080,
  "height": 1920,
  "fps": 30,
  "duration": 12,
  "scenes": [
    {"id": "opening", "start": 0, "end": 5, "sample": 3, "headline": "See it differently."},
    {"id": "invitation", "start": 5, "end": 12, "sample": 9, "headline": "Make it yours."}
  ]
}
```

Scene IDs must be unique lowercase slugs, spans must cover the duration without gaps or overlaps, and each representative sample must fall inside its scene.
The product of duration and fps must be an integer frame count.
Video dimensions must be even for YUV420 delivery.
Copy, themes, source pointers, creative direction, and any extra scene properties are authored for the project; the renderer does not impose a narrative schema.

Declare local fonts whenever the film uses SVG text; a font-free film can use outlined lettering or shapes.
Add font entries such as:

```json
{
  "fonts": [
    {
      "file": "assets/display-semibold.ttf",
      "family": "Film Display",
      "nativeFamily": "Actual Font Family From File",
      "weight": "600",
      "style": "normal",
      "license": "assets/display-OFL.txt"
    }
  ],
  "defaultFontFamily": "Actual Font Family From File"
}
```

In SVG text, use a stack such as `Film Display, Actual Font Family From File, serif`.
The browser registers `family` as an alias and resvg loads the same local font file using its native metadata.
The default family is a deliberate fallback, not proof of coverage or correct font selection.
Inspect critical copy in both renderers.

Optional `story.qr` selects one stable encoded frame for automated decoding:

```json
{"qr": {"time": 10, "expected": "https://example.com/", "widths": [1080, 540, 360]}}
```

Choose realistic delivery widths for the actual format.
This single-frame helper does not replace checking the duration of the stable hold or additional QR codes elsewhere in the film.

## Film module

```js
export function createFilm(data) {
  const {story} = data;
  return {
    frame(time) {
      // Return a complete SVG string at time in seconds.
      // Escape authored copy and use story dimensions for the root SVG.
      return `<svg xmlns="http://www.w3.org/2000/svg" width="${story.width}" height="${story.height}" viewBox="0 0 ${story.width} ${story.height}"><rect width="100%" height="100%" fill="#183d35"/></svg>`;
    }
  };
}
```

Keep the entire module self-contained and import-free, including helper functions.
It is loaded as the same data-URL module in Node and the offline player; browser globals, filesystem reads, relative imports, clock access, and unseeded randomness would break that shared contract.
`frame(time)` must be a pure function for `0 <= time < duration`.
No external image, style, or font requests are allowed inside the SVG.
Mark essential pitch and CTA text with `data-check="copy"` so browser checks can flag clipping at scene samples.
The check uses visible glyph bounds and allows intentionally decorative text to remain outside that marked set.

## Commands

Run from any directory using the actual maintained skill location:

```bash
node /path/to/hihi-promo-video/scripts/render.mjs --project /path/to/promo-version --video
node /path/to/hihi-promo-video/scripts/check.mjs --project /path/to/promo-version --video
```

`--out` chooses an output directory; the default is `<project>/output`.
The exporter refuses to replace its existing outputs without `--force`.
Prefer a new version directory when preserving a previous creative variant.
It writes `preview.html`, `poster.png`, `storyboard.png`, scene PNGs under `stills/`, `render-manifest.json`, and, with `--video`, `film.mp4`.
These are renderer outputs. Select the requested delivery files rather than handing over every working preview. Use `--force` only when intentionally replacing this project's previous generated outputs.
The manifest records input hashes and exact generated paths.
The video is encoded to a temporary file and replaces the target only after successful encoding.

The checker samples every second, scene starts, samples, and the last frame of each scene, then rasterizes those frames and checks deterministic output and geometry.
`--all-frames` expands that check to every frame.
`--browser` checks font loading, critical-copy bounds, controls, reduced-motion startup, narrow viewport overflow, and unexpected network requests.
Include `--browser` for a new preview, changed player, fonts or layout. A content edit may reuse unchanged player checks while still inspecting affected text and encoded frames. Use `--all-frames` only for a suspected between-sample defect or a requested full-frame check.
`--video` checks encoded metadata with ffprobe, fully decodes with FFmpeg, and decodes `story.qr` at each configured width.
Encoded QR check frames are saved for visual review.
Results go to `<out>/check-report.json`, including failures and checks that were not requested.
These checks do not judge factual accuracy, originality, reading time, optical balance, or whether a generated product label is faithful; perform those reviews separately.

## Source handoff

Keep generated files out of the editable source authority.
Include the preparation step, story, film, selected assets and licenses, dependency manifest/lockfile, and the exact build commands needed to reproduce the deliverable.
Include the versioned renderer and player files in the source archive or document their exact maintained version and required skill package.
Avoid archiving the entire source application merely to obtain its public images.
Reopen the ZIP and verify its expected members before handing it over.

## Maintainer smoke test

Run `node /path/to/hihi-promo-video/tests/smoke.mjs --dependencies /path/to/project-with-resvg` after changing the helpers.
It uses an isolated temporary film to exercise native export, source-drift detection, overwrite protection, malformed geometry, failed-encoder cleanup, and relocation with a different format and scene count.
It deletes its own fixtures and does not modify the supplied dependency project.
Use a separate real-font/browser/video/QR fixture when changing those conditional paths.
