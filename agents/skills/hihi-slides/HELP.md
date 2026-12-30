---
name: HELP.md
description: "hihi-slides: hihi-slides help."
version: "1.0.0"
updated: "2026.12.30"
---

# hihi-slides help

Prompts and tips for commissioning a hihi Deck presentation.
Show this guide with `/hihi-slides help` in Claude Code or `$hihi-slides help` in Codex.

## Quick start

For a new deck without a requested format:

- **One file per deck**: `<topic>.html` lands in your project folder.
  Open it on your computer to read it, press **Fullscreen** for a slideshow, or choose **Presenter mode** for a private console (current/next previews, speaker notes, timer, highlights, ink) while **Open audience window** shows clean slides on the second screen.
- The builder also includes unchanged `START.html`. Request a public `.hihideck` for library use, PowerPoint/PDF exports or private notes when needed. Editable source is retained.
- Ten pages unless you give a count.

Try one of these:

```
/hihi-slides Create a presentation about [TOPIC] for [AUDIENCE].
/hihi-slides Create exactly 20 pages from the attached documents for [AUDIENCE]; use only those documents.
/hihi-slides Create a 24-page workshop on [TOPIC] with question and answer reveals and facilitation notes.
/hihi-slides Create exactly [N] pages about [TOPIC], delivering only light/dark PowerPoint and PDF.
/hihi-slides Put my decks in a slides site and publish it online.
```

More prompts, presenting steps, and tips: `/hihi-slides help`.

## Start

Give the topic, the audience, and what they should take away.
Add a page count, sources, brand, language, or format limits only when they matter; the skill chooses the story, graphics, and motion.
Start the prompt with `/hihi-slides` in Claude Code or `$hihi-slides` in Codex; these are agent prompts, not terminal commands.

## Defaults you do not need to repeat

| Area | Default |
|---|---|
| Length | Exactly 10 total pages when no count is given |
| Explicit length | Exact counts and ranges, including 60+, with no skill-imposed maximum |
| Counting | Cover, dividers, references, appendix, and closing count; in-page reveals do not |
| Editing | Retain page count, design direction and selected outputs unless the scope changes. Check affected pages and handoffs |
| Design | A topic-specific story and graphics, vivid by default. Motion explains sequence, structure or relationships where useful |
| Mobile | Keeps explanatory motion; reduced-motion settings get Gentle or Off |
| Themes | Light and dark |
| Delivery | New deck: one theme-switching `<deck-id>.html` plus unchanged `START.html`. Add PDF, PPTX, `.hihideck` or private notes when needed. Editable source and build report stay under `build/<deck-id>/`. Existing decks retain their selected formats |
| Presenting | The bundled hihi Presenter, unchanged, on one computer; no server or phone control |
| Privacy | Private notes never appear in public files |

"10 content pages plus a cover" means 11 total.
"Exactly 64 pages" means 64 in every export, not 64 plus cover and sources.
"60+" makes the agent commit to a concrete count of at least 60.
A talk duration alone does not change the 10-page default.

## Prompts

Replace the brackets and delete lines you do not need.

### Start with just a topic

```
/hihi-slides
Create a presentation about [TOPIC] for [AUDIENCE].
```

### Full brief

```
/hihi-slides
Create a presentation about [TOPIC] for [AUDIENCE].
The audience should leave understanding [MAIN TAKEAWAY].
Use [ATTACHED MATERIALS OR RESEARCH SCOPE] as the evidence.
Optional: exactly [N] pages; [LANGUAGE OR BRAND CONSTRAINTS].
Create a visual language specific to this subject, not a recoloured demo.
Let each view develop the previous idea through meaningful continuity and stable reading holds.
```

### Build from attached documents

```
/hihi-slides
Create exactly 20 pages from the attached documents for [AUDIENCE].
Use only those documents; do not browse, and do not invent missing figures.
Preserve units, dates, denominators, caveats, and traceable citations.
Write private speaker notes for each page and its reveals.
```

### Researched technical explanation

```
/hihi-slides
Create a 15-page explanation of [TECHNICAL TOPIC] for [AUDIENCE].
Research primary documentation, date version-sensitive claims, and cite the sources.
Do not invent measurements, and avoid a generic neon technology look.
```

### Long deck

```
/hihi-slides
Create exactly 64 pages explaining [TOPIC] to [AUDIENCE].
Plan the chapter budget first, then finish every page without filler.
Check that page 64 opens directly and that every export has exactly 64 pages.
```

### Workshop with reveals

```
/hihi-slides
Create a 24-page workshop on [TOPIC] for [AUDIENCE].
Move from examples to principles to practice, with question, evidence, and answer reveals.
Keep answers hidden until their reveal, and put facilitation cues in the private notes.
```

### Set the language

```
/hihi-slides
Create exactly 12 pages about [TOPIC] for [AUDIENCE].
Write slides and notes in Traditional Chinese with Hong Kong vocabulary; keep key English terms in brackets on first use.
Check Chinese line breaks, punctuation, and fonts in the HTML, PowerPoint, and PDF.
```

### Revise part of a deck

```
/hihi-slides
Revise slides [START]–[END] in the attached deck. Change [SPECIFIC FEEDBACK].
Keep the page count, facts, and object identities, and check both neighbouring handoffs.
Increment the revision, regenerate the affected exports, and migrate my private notes.
```

### Redesign an existing presentation

```
/hihi-slides
Redesign the attached presentation with a more distinctive direction and coherent motion.
Keep its page count, facts, figures, sources, and caveats, and save it separately.
Report unsupported features before choosing a faithful treatment.
```

### Only PowerPoint and PDF

```
/hihi-slides
Create exactly [N] pages about [TOPIC], delivering only light/dark editable PowerPoint and static PDF.
Make every page a complete reading state, and keep private notes out of the files.
```

### Private notes and safe public copies

```
/hihi-slides
Write private speaker notes for the attached deck: key explanation, reveal cues, likely questions, and one transition sentence per page.
Also deliver a PRIVATE presenter PowerPoint and notes handout, clearly named.
Check that no note text appears in the public files.
```

### Portable bundle

```
/hihi-slides
Create [TOPIC] for [AUDIENCE] and deliver a portable bundle with the unchanged hihi Presenter beside the deck.
Select public production files explicitly, deliver private notes separately, and include import steps.
```

### Final check before presenting

```
/hihi-slides
Audit the attached deck for delivery; do not redesign it unless a defect needs fixing.
Compare the planned count with every export, import it into the presenter, and check page jumps, reveals, highlights, themes, and notes privacy.
Give me a rehearsal checklist and a PASS / FAIL / NOT TESTED report.
```

## Add-on lines

| Goal | Add this line |
|---|---|
| More continuity | "Keep a recognisable object or relationship across each related handoff; no unrelated effects between slides." |
| More motion | "Add one or two topic-justified signature transformations; keep reading holds still." |
| Only supplied evidence | "Use only the attached sources; mark gaps instead of inventing facts." |
| Fresh research | "Verify time-sensitive claims with primary sources and state their dates." |
| Calm instead of vivid | "Keep it calm: one accent, quiet reveals, no signature transitions." |
| Use a theme or palette | "Use the neon palette." or "Use the 35 palette with pixel UI." (selected parts from the sibling `hihi-theme` skill when installed; otherwise provide the missing design values. A dark-only palette gets a matching light theme when both modes are required.) |
| One theme | "Provide [LIGHT OR DARK] only." |
| Restrained design | "Use editorial hierarchy and precise diagrams; keep movement for structural handoffs, not numbers." |
| Approval first | "Show the storyboard and two style frames for approval before building the full deck." |

## Present a deck

1. On your computer, open the project folder and double-click `<deck-id>.html`; it runs in your browser with no server, Python, or internet.
2. For a slideshow, press **Fullscreen** (or F); the controls hide after two seconds and return when you move the pointer.
3. For presenter mode, choose **Presenter mode**, then **Open audience window**, move it to the audience display, and make it fullscreen; share only that window.
4. If private notes were supplied, import `<deck-id>.private-notes.json` in presenter mode, and download edited notes as a private backup.
5. If public packages were supplied, open `START.html`, choose **Import deck**, and pick each `.hihideck` to present several decks from one place.

Page Up and Page Down change pages, the arrow keys step through reveals, and Home and End jump to the first and last page.
The library lasts for the browser tab; import the deck again next time.

Each deck has a unique ID used in its filenames and `build/<deck-id>/` working directory.
For example, `exercise.html` and `exercise-answers.html` can share the same unchanged `START.html`.
There is one viewer per deck, with light/dark theme switching.
Import presenter note edits into `build/<deck-id>/source/notes-source.json` before rebuilding; the build stops on differences unless replacement is explicitly requested.
See [production layout and build commands](references/project-layout.md) for dependencies and format selection.

## Preview in a browser or share online

```
/hihi-slides Put my decks in a slides site and preview it.
/hihi-slides Publish the slides site online.
```

- The agent keeps a `slides-site/` folder in your project with the presenter, your public decks, their viewers, and an index page; private notes are never copied there.
- To preview, the agent runs a local server and gives you the address, usually `http://localhost:8787/`.
  In the hihi sandbox, start the session with a published port first, for example `hihi cli --port 8787`.
- Publishing deploys to your own Cloudflare account, and only when you ask.
  The hihi sandbox uses the token in `hihi.conf`; elsewhere use `wrangler login` or provide a `CLOUDFLARE_API_TOKEN`.
  Anyone with the link can open the site unless you protect it with Cloudflare Access.
- On the site, open a deck to read it, press **Fullscreen** for a slideshow, or choose **Presenter mode**; no download or import needed.

## What to share

| File | Use | Privacy |
|---|---|---|
| `.hihideck` | Import into hihi Presenter | Public |
| `<topic>.html` | Reading, slideshow, presenter mode | Public, no notes |
| Light/dark PPTX | Edit or present static pages | Public, no notes; HTML motion is not PowerPoint animation |
| Light/dark PDF | Share or print complete pages | Public, static |
| `*.private-notes.json` and PRIVATE copies | Speaker preparation | Private |

Student handoffs include only the explicitly selected public production files.
Exclude the private-notes JSON and the whole `build/` directory, which contains editable sources, instructor records and validation evidence.
Never share the project folder wholesale.
Historical submission snapshots and explicitly requested site/bundle destinations remain independent delivery records.

## Give specific feedback

- Instead of "make it nicer": "Give the mechanism diagram more space, replace the repeated card layout, and let the overview expand into its detail view."
- Instead of "more animation": "Keep the same process node visible as it becomes the next diagram, then settle before the explanation."
- Instead of "mobile should work": "Show intermediate motion on a phone-sized view and test rotation during a transition."
- Instead of "export everything": "Regenerate the public light/dark PPTX and PDF from complete states; keep notes only in the private files."

Change one thing at a time when you can, and ask for every affected export after each change.

## Limits

- The renderer draws text, rectangles, circles, ellipses, lines, path artwork, PNG/JPEG/WebP images, and groups, with two-colour gradients, glow, and line tracing; video, audio, WebGL, and arbitrary HTML are not supported.
- Glow is left out of PowerPoint and PDF copies, and phones on Light quality skip it.
- The presenter has no phone or network control.
- PDFs are static, and HTML motion does not become native PowerPoint animation.
- Physical iPhone, native multi-monitor, and real PowerPoint playback are reported as NOT TESTED unless actually checked.
- Older Fancy `.fancydeck` files do not import; to convert one, change its `schema` to `hihi-deck/1.0` and its extension to `.hihideck`, and change a notes file's `schema` to `hihi-notes/1.0`.
