---
name: MIGRATION.md
description: "hihi-slides: Move from v4 skill / repaired per-deck player to the modular app."
version: "1.0.0"
updated: "2026.12.30"
---

# Move from v4 skill / repaired per-deck player to the modular app

Keep your old files as backups. Installing a skill does not modify an existing deck automatically.

1. Use the `hihi-slides` skill whose folder bundles this presenter; do not keep conflicting same-name copies.
2. Do not put topics inside app source or edit START.html for each presentation.
3. New tasks produce `deck.json` and a packed `.hihideck`, private notes, validated public exports and optional viewer. Import the deck into the existing app.
4. Existing `fancy-presenter-deck/1` JSON can use the explicit migration CLI. Unsupported HTML/Canvas/WebGL requires a real conversion or renderer release; renaming a file is not conversion.
5. The old phone/server transport is not copied into this release. Same-computer presentation now runs entirely in HTML/JS. Keep v4 separately only when deliberately using its previously qualified phone workflow; do not combine its endpoints with this app.

## Example prompt

```
$hihi-slides

Create exactly 5 pages about [TOPIC] for [AUDIENCE].
Target hihi Deck 1.0 and hihi Presenter 2.3.0.
Author the story, topic-specific art direction and continuous motion.
Do not modify or recreate the presenter application.
Deliver the importable deck, private notes, public viewer,
and light/dark editable PowerPoints and static PDFs.
Validate the contract, load it in the unchanged presenter,
and check arrows, audience output, complete page count and both themes.
```

The path to your app is an optional location you can add to the prompt. When it is not available to the authoring agent, the skill still packs/validates the deck and states that integration tests could not be executed. It must not silently fabricate a replacement player.
