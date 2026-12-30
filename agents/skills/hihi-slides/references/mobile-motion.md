---
name: mobile-motion.md
description: "hihi-slides: Mobile motion: what the deck author controls."
version: "1.0.0"
updated: "2026.12.30"
---

# Mobile motion: what the deck author controls

The presenter owns playback. Its **Motion** setting (System / Full / Gentle / Off) and **Quality** setting (Auto / Rich / Light / Minimal) are independent, and the deck never overrides them. System follows the operating system's reduced-motion preference. A small screen, touch input or a slow device never selects Gentle or Off. Light quality drops optional effects such as glow; the information stays. This file covers what deck data can do so that phones keep the explanation.

## Keep the choreography

Mobile is a presentation target, not a static fallback. Keep meaningful object travel, construction and sequencing between adjacent states. Do not replace a whole deck's motion with fades. Use fades only for a deliberate chapter cut or where the presenter's Gentle mode applies.

For each significant transition, decide:
- **Full:** the authored handoff.
- **Light quality:** the same operation without optional glow or decorative extras. Never let essential meaning depend on glow, a gradient or a thin trace.
- **Gentle / Off:** what the viewer sees when there is no spatial motion. The complete state must be understandable on its own.

What must survive every setting: node IDs, measured values, units, labels, denominators, reading order, complete stops and the fact that a handoff happened. Decorative elements may be thinned; measured points may not.

## Make phone screens readable

- The stage scales the 16:9 (or authored) canvas to the viewport. Keep essential labels at least about 18 px on a 1200-wide canvas, source lines about 14 px, and do not crowd the edges.
- Text nodes are single-line. Prefer short lines and a few strong labels over dense paragraphs. Put long explanation in the page `summary`, which gives a readable alternative outside the stage.
- Group labels with their objects (group `parent`) so that they move and scale together.
- Avoid essential detail that only works at desktop size (thin hairlines, tiny tick labels). Recompose instead of shrinking.
- Colour is never the only cue, and contrast must hold in both themes.

## Long decks

A 60+ page deck keeps the same motion policy. The presenter renders only the active page; keep shared-object identity local to the pages that use it, and do not cut a handoff just because a distant page is involved.

## Testing and reporting

- Check at least desktop, a phone portrait and a phone landscape viewport with motion Full: capture several intermediate frames of key transitions, not only endpoints.
- Check Gentle and Off, and switch theme and quality mid-deck: no restart, no lost state.
- Rotate or resize during a transition.
- Report emulated mobile separately from physical devices. Chromium emulation is not iPhone Safari. Mark checks you did not run as NOT TESTED; never promise "no dropped frames".

Sources: WebKit, Responsive Design for Motion (https://webkit.org/blog/7551/responsive-design-for-motion/); MDN, prefers-reduced-motion (https://developer.mozilla.org/en-US/docs/Web/CSS/@media/prefers-reduced-motion); Playwright, Emulation (https://playwright.dev/docs/emulation).
