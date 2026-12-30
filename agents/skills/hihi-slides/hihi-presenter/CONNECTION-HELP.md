---
name: CONNECTION-HELP.md
description: "hihi-slides: hihi Presenter — connection repair (since 1.0.1)."
version: "1.0.0"
updated: "2026.12.30"
---

# hihi Presenter — connection repair (since 1.0.1)

## What the black audience window means

The audience runtime has loaded, but it has not received the current public deck
and live state from the presenter. “Presenter disconnected” alone does not show
that a server is missing. An opened popup also rules out a total popup-opening
failure for that attempt, though it does not establish a working handshake.

The 1.0.0 build incorrectly assumed that `location.origin` is the origin used by
cross-window messages. For a locally opened file, browsers can serialize the URL
origin as `file://` while the window's actual security origin is `null`. The old
build could therefore send to the wrong target origin and reject legitimate
messages. It also initialized its last-heartbeat time to zero, causing a premature
“disconnected” label instead of a real initial connection grace period.

These defects were reproduced under an explicit file-origin simulation in
Chromium. They are a plausible explanation for the supplied screenshot, not a
claim that a remote inspection of that user's browser was performed.

## Try the repaired browser-only app first

1. Download private note backups before closing an older presenter.
2. Close older audience windows. Extract this app into a separate folder.
3. Open this folder's START.html in a normal desktop browser.
4. Import your existing .hihideck, select a slide, and click Go live.
5. Leave the presenter open and click Open audience window. Do not reopen a copied
   blob:null address or reuse an audience window created by the older build.

The audience should change from Connecting to “Linked · arrow keys enabled” after
it receives the actual slide data. Click the slide to focus, then use the arrows.
The disconnected view has Retry connection and Connection report buttons. The
presenter also has Connection report. The report records origins, browser/version,
handshake stage and output acknowledgments; it excludes deck text, notes, file
paths, session keys and ports. Review it before sharing.

## Optional localhost workaround (no internet)

A static server is a compatibility fallback, not the presentation's architecture.
It gives the page a conventional HTTP origin. It does not run cloud services or
reintroduce the earlier phone server/API. Actual browser behavior still needs to
be tested on your machine.

Make an empty folder containing a COPY of START.html only. Do not put private
notes or other sensitive files in a directory served by a general file server.
With Python 3 already installed, open Terminal in that folder and run:

```bash
python3 -m http.server 8000 --bind 127.0.0.1
```

Then open this address in the same browser:

```text
http://127.0.0.1:8000/START.html
```

Import the deck from its original location using Import deck, choose Go live, and
open a new audience window. Leave Terminal running. Ctrl+C stops the server.
Binding to 127.0.0.1 keeps this service on the same computer; no Wi-Fi, internet,
account, public publishing, or firewall-security disabling is needed. This is not
a public hosting setup. Python installation is a prerequisite for this optional
fallback, not for browser-only presenting.

## Compatibility and maintenance

This package is app 2.3.0 and retains the 1.0.1 connection fix; the public deck contract remains hihi-deck/1.0 and the
renderer svg/1. Existing compatible decks do not need regeneration. Examples and
all PPTX/PDF files are unchanged. The two public viewers are rebuilt with the
corrected shared runtime. The authoring skill is versioned in ../SKILL.md, not a per-topic app
fork; when an authoring project pins app 1.0.0 explicitly, approve/pin this 2.3.0
release and its runtime.lock.json as a separate runtime upgrade.

Do not disable browser origin checks or change '*' handling indiscriminately.
The repair preserves exact origin checks for HTTP(S), verifies the owned audience
window and per-output bootstrap key, and uses a scoped MessageChannel. For local
files, only the expected opaque/file origin serializations are accepted in
addition to those window/key checks. An opaque “null” origin is not an identity.

## Scope

Native file navigation is blocked by the creation environment. macOS Safari,
physical double-click startup and the supplied user's machine were NOT tested.
The repaired origin condition, actual Blob popups and reload, MessageChannels,
keyboard routing, loss/retry behavior and diagnostic downloads were exercised in
Chromium with documented injection/fault fixtures. Rerun `tests/connection_browser.py` for current evidence.

## Primary technical references, checked 2026-10-01

- Location.origin describes a URL and is browser-dependent for file URLs:
  https://developer.mozilla.org/en-US/docs/Web/API/Location/origin
- Window.origin describes the global security origin:
  https://developer.mozilla.org/en-US/docs/Web/API/Window/origin
- Cross-window messaging; file targets and origin/source validation:
  https://developer.mozilla.org/en-US/docs/Web/API/Window/postMessage
- Blob URLs, opaque creator origins and popup privacy constraints:
  https://developer.mozilla.org/en-US/docs/Web/URI/Reference/Schemes/blob
- Python local file server and --bind:
  https://docs.python.org/3/library/http.server.html
