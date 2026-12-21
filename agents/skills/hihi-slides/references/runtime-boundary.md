# Implemented modular architecture

## Three independently versioned components

`hihi-slides` writes public deck packages and private notes. `hihi-deck/1.0` describes data plus operational meaning. `hihi-presenter 2.3.0` imports many packages and controls presentation windows. The skill bundles this release unchanged at `hihi-presenter/`; topic authors never edit it.

App source is intentionally separated:

```
app/controller.js       authoritative live state, keyboard, audience lifecycle
app/library.js          explicit import, deck selection, notes and downloads
app/engine.mjs          trusted SVG renderer and deterministic interpolation
app/*.body.html         reusable operator/audience markup
app/style.css           reusable console/viewer appearance
contracts/contract.mjs  shared browser/CLI semantic validator
contracts/*.schema.json machine-readable structural schemas
sdk/                    packing, migration, static export and reproducible builds
START.html              compiled, self-contained app; no deck-specific constants
```

Selection and live state are different. Importing or selecting another deck affects only private inspection. `Go live` installs that deck, resets per-deck live overlays, and sends the validated public render projection to already-open audience windows. Thumbnails are static snapshots; the whole library is not animated. The library is in memory for this session, not a persisted filesystem mirror.

## Same-computer transport

An explicit click creates a Blob-backed public audience document. A random per-output nonce plus expected window/origin checks binds the handshake. A transferred MessagePort carries ordered commands, public DECK messages, SNAPSHOT states and acknowledgments. No screenshot streaming, cloud service, HTTP APIs or local server are involved. The port is scoped and the output detaches its DOM opener after connecting.

File/opaque origins require an explicit wildcard target during the initial handshake; window identity and a random key are also verified. This is a same-computer trusted-runtime design, not a formal security certification. It does not execute imported deck scripts or include a cross-device network service.

An audience reload reconnects using the generated document's boot identity; the host sends current public deck and accepted state, not an old queue of Next commands. Changing deck invalidates commands bearing the previous deck key. Multiple opened outputs follow the same state. A visible audience is not stopped just because the private presenter is hidden. A closed presenter cannot continue accepting commands; the output displays a disconnected warning.

## Privacy and external effects

Private note schema is distinct. Import rejects unsupported public note/script fields. Public render payloads whitelist supported data and include only image assets needed for drawing, not downloadable PDFs/PPTXs or the presenter library. Notes never enter the output transport. A user may deliberately share an entire private project directory; this is not access-control protection against that action.

Every asset is local selected data. No fonts are redistributed. Build tooling may need installation; the shipped app makes no HTTP(S) requests while presenting. There is no automatic update, telemetry, publication, filesystem scan or remote-control listener.

## Non-goals for this first modular release

No phone/LAN transport, persistent multi-session library, directory watching, arbitrary HTML importer, executable renderer plugin loader, WebGL/video/audio engine, path topology morphing, full desktop sandbox, or native PowerPoint choreography. These are independently scoped future capabilities, not hidden requirements of the local app. Built-in capabilities still permit varied authored 2D diagrams, typography, images, grouped motion and curved paths.

## Testing boundaries

Runtime regressions cover operating behavior; deck checks cover conformance and complete exports; content/design review covers meaning, accuracy, layout and motion quality. None substitutes for the others. Direct file launch, popup loading, browser security, physical second monitor and physical Safari must be reported distinctly. Do not reuse a previous release's test count as new evidence.
