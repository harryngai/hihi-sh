---
name: QUICKSTART.md
description: "hihi-slides: hihi-slides + hihi Presenter — start here."
version: "1.0.0"
updated: "2026.12.30"
---

> **App 2.3.0:** slides paint the deck `background` role and carry the deck `language` tag; exports tag East Asian text; the validator lists every problem plus advisory warnings.
> **App 2.2.0:** renderer 1.1 adds two-stop gradients, glow and stroke tracing (`gradients`, `glow`, `trace` in `requires`).
> **App 2.1.0:** each one-file deck (`<topic>.html`) opens as a viewer, **Fullscreen** runs a slideshow, and **Presenter mode** opens the presenter with the deck loaded.
> **App 2.0.0:** renamed from Fancy Presenter; files use `hihi-deck/1.0`, `hihi-notes/1.0` and `.hihideck`, and older Fancy files no longer import. Audience controls auto-hide and the live transport includes a slide selector (since 1.0.2). See [connection troubleshooting](../CONNECTION-HELP.md). The skill version is in ../../SKILL.md.

# hihi-slides + hihi Presenter — start here

## Present an existing deck — no server

1. Extract this complete kit. Open `START.html` in a normal desktop browser, not inside the ZIP or an attachment preview.
2. Click **Import deck**. Select `examples/welcome.hihideck` and `examples/cyber-risk.hihideck` from the app folder. The two topics become entries in the same library. Alternatively choose a folder containing `deck.json` and all its referenced files.
3. Select a deck and inspect its pages privately. Choose **Go live** to put it on the live output. Opening/importing/inspecting never automatically changes a deck already on screen.
4. Click **Open audience window**. Move it to your audience display and enter fullscreen there. Allow the popup when the browser asks. Use the presenter or focused audience arrow keys. PageUp/PageDown change pages; arrows walk reveals; Home/End go to the first/last page. Press Escape after editing to focus the slide.
5. Import private notes separately from `hihi-presenter/private/` while inspecting the matching deck. Download your edited notes as a private backup. Keep private files off audience handouts.

Presenting does not require Python, Node, a terminal, Wi-Fi or internet. The imported library lasts for this tab session; reimport next time. `.hihideck` is JSON, not ZIP. Folder access is explicit, not automatic scanning. Phone control is not included in this same-computer release.

## Create a new presentation

The `hihi-slides` skill bundles this presenter in its `hihi-presenter/` folder.

Use your agent's skill invocation mechanism. A typical prompt is:

```text
$hihi-slides

Create exactly 5 total pages about [TOPIC] for [AUDIENCE].
Use hihi Deck 1.0 and my unchanged hihi Presenter 2.3.0.
The presenter app is at [ACTUAL PATH].
Choose a distinctive graphic direction and coherent motion for the topic.
Deliver the importable deck, source, separate private notes,
public viewer and light/dark editable PowerPoint and static PDF.
Do not modify or regenerate the presenter application.
Validate the deck and test arrows, audience control and exports in the app.
```

Replace the actual path or attach the app package; do not invent a path. In a conversation, attach the complete skill and app ZIPs and ask the agent to apply the skill. These are prompts, not terminal commands. See `hihi-slides/HELP.md` for example prompts and tips. No count means **10 total pages**; explicit counts including 60+ override it.

## Responsibility boundary

- **Skill:** story, evidence, art direction, scene data, motion, private notes and public exports.
- **Contract/SDK:** machine-readable format, semantic checks, packing, known migration and export tooling.
- **Presenter:** library, keys, windows, preview, live state, highlights, annotations and input routing.

A new topic adds a deck, not new player code. The skill checks `runtime.lock.json` before/after integration. Unsupported essential renderer features require a deliberate separately tested app release, not a silent per-deck patch.

## Evidence and limits

Run the developer tests listed in the presenter README; they write fresh evidence to `hihi-presenter/validation/`. Do not quote earlier test counts as current evidence. Actual file-URL launch was blocked by the build environment; the loaded launcher was injected, while real Blob audience popups/reload, MessageChannels, import, downloads and keys were exercised. Physical double-click launch, Safari/iPhone and a second display are not certified. The supplied Cyber deck is a migration, not newly fact-checked cybersecurity guidance.

## Live navigation

Use **Live slide** beside the step buttons for an immediate complete-state jump
within the active deck. This differs from private slide browsing. Normal audience
controls hide after 2.2 seconds idle; move, tap or press Tab to show them. Keyboard
focus and connection errors keep controls available. Escape returns slide focus.
