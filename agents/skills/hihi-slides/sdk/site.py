#!/usr/bin/env python3
# ---
# name: site.py
# description: Create or update a static hihi-slides site: the unchanged presenter, public decks,.
# version: "1.0.0"
# updated: "2026.12.30"
# ---
"""Create or update a static hihi-slides site: the unchanged presenter, public decks,
their public viewers and an index page, ready for `npx wrangler dev` or `npx wrangler deploy`.

  python3 sdk/site.py SITE_DIR [DECK.hihideck ...] [--remove DECK_ID ...]

Managed outputs are recorded in .hihi-slides-site.json. An existing site
without a manifest may contain unowned files. Use a new root rather than
replacing them. Use --dry-run to preview replacements and removals.
Only validated public decks are copied; private notes are never accepted.
"""
from pathlib import Path
import argparse, datetime, hashlib, html, json, os, re, shutil, subprocess, sys, tempfile

from build_project import commit_files, safe_target

ROOT = Path(__file__).resolve().parents[1]
APP = ROOT / 'hihi-presenter'


def run(*cmd):
    r = subprocess.run(cmd, capture_output=True, text=True, encoding='utf-8', errors='replace')
    if r.returncode:
        sys.exit(f'{" ".join(cmd)} failed:\n{r.stdout}{r.stderr}')


def write_once(path, text):
    # Created only when missing, so the user's later edits (worker name, routes, headers) survive re-runs.
    try:
        with path.open('x', encoding='utf-8') as out:
            out.write(text)
    except FileExistsError:
        pass


def scaffold(site):
    name = re.sub(r'[^a-z0-9-]+', '-', site.resolve().name.lower()).strip('-')[:63] or 'hihi-slides'
    write_once(site / 'wrangler.jsonc', json.dumps({
        'name': name,
        'compatibility_date': datetime.date.today().isoformat(),
        'assets': {'directory': './public'},
    }, indent=2) + '\n')
    write_once(site / '.gitignore', '.wrangler/\nnode_modules/\n')
    write_once(site / 'public' / '_headers',
               '/*\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: no-referrer\n  X-Robots-Tag: noindex, nofollow\n')


def read_deck(src):
    data = json.loads(src.read_text(encoding='utf-8'))
    if data.get('schema') != 'hihi-deck/1.0':
        sys.exit(f'{src}: schema {data.get("schema")!r} is not hihi-deck/1.0; only public decks are published, never notes')
    run('node', str(ROOT / 'sdk' / 'deck.mjs'), 'validate', str(src), '--resolved')
    return data['id']


IDENT = r'[A-Za-z0-9][A-Za-z0-9_.-]*'
MANIFEST = '.hihi-slides-site.json'


def digest(file):
    with file.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest() if hasattr(hashlib, 'file_digest') else hashlib.sha256(stream.read()).hexdigest()


def owned_name(name):
    return name in ('public/index.html', 'public/presenter/index.html') or re.fullmatch(
        rf'(public/decks/{IDENT}\.hihideck|public/view/{IDENT}\.html)', name)


def refresh(site, sources, removals, dry_run=False):
    site = Path(os.path.abspath(site))
    for part in (site, *site.parents):
        if part.is_symlink():
            raise ValueError(f'Refusing symlinked site path: {part}')
    lock = ROOT / 'runtime.lock.json'
    runtime = digest(lock)
    run(sys.executable, str(ROOT / 'sdk' / 'check_runtime.py'), str(APP))
    manifest = safe_target(site, site / MANIFEST)
    old_digest = digest(manifest) if manifest.exists() else None
    old = json.loads(manifest.read_text(encoding='utf-8')) if old_digest else {'files': {}}
    known = old['files']
    if not isinstance(known, dict) or any(not owned_name(name) or not re.fullmatch(r'[0-9a-f]{64}', value)
                                         for name, value in known.items()):
        raise ValueError('Unrecognized site ownership manifest')
    deck_names = {Path(name).stem: safe_target(site, site / name) for name in known if name.startswith('public/decks/')}
    for ident in removals:
        if not re.fullmatch(IDENT, ident):
            raise ValueError(f'Invalid deck ID: {ident}')
        if ident not in deck_names:
            raise ValueError(f'Cannot remove a deck not owned by this site: {ident}')
        del deck_names[ident]
    requested = {}
    for source in sources:
        ident = read_deck(source)
        if ident in requested or ident in removals:
            raise ValueError(f'Conflicting request for deck {ident}')
        requested[ident] = source
    deck_names.update(requested)
    # Reject aliases on case-insensitive filesystems too.
    if len({name.casefold() for name in deck_names}) != len(deck_names):
        raise ValueError('Deck IDs differ only in letter case')

    wanted = {'public/index.html', 'public/presenter/index.html'}
    for ident in deck_names:
        wanted.update((f'public/decks/{ident}.hihideck', f'public/view/{ident}.html'))
    def verify_output(name):
        dest = safe_target(site, site / name)
        if dest.exists() and (not dest.is_file() or name not in known or digest(dest) != known[name]):
            raise ValueError(f'Existing site output was edited or is unowned: {name}')
        return dest

    for name in wanted | known.keys():
        verify_output(name)
    if dry_run:
        for name in sorted(known.keys() - wanted):
            print(f'Remove {name}')
        for name in sorted(wanted - known.keys()):
            print(f'Create {name}')
        for ident in sorted(requested):
            if f'public/decks/{ident}.hihideck' in known:
                print(f'Check {ident} for replacement')
        return

    site.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='.slides-stage-', dir=site) as workspace:
        stage = Path(workspace)
        generated = {}
        for ident, source in sorted(deck_names.items()):
            deck_key = f'public/decks/{ident}.hihideck'
            view_key = f'public/view/{ident}.html'
            if digest(source) != known.get(deck_key) or not (site / deck_key).is_file():
                generated[deck_key] = stage / f'{ident}.hihideck'
                shutil.copyfile(source, generated[deck_key])
                read_deck(generated[deck_key])
            if deck_key in generated or old.get('runtime') != runtime or not (site / view_key).is_file():
                generated[view_key] = stage / f'view-{ident}.html'
                run(sys.executable, str(APP / 'sdk' / 'build_app.py'), '--viewer', str(generated.get(deck_key, source)),
                    '--out', str(generated[view_key]))
        generated['public/presenter/index.html'] = stage / 'presenter.html'
        shutil.copyfile(APP / 'START.html', generated['public/presenter/index.html'])
        generated['public/index.html'] = stage / 'site-index.html'
        generated['public/index.html'].write_text(index_page(
            generated.get(f'public/decks/{ident}.hihideck', source) for ident, source in sorted(deck_names.items())
        ), encoding='utf-8')
        new_hashes = {name: digest(generated[name]) if name in generated else known[name] for name in sorted(wanted)}
        changed = [(generated[name], verify_output(name)) for name in generated
                   if new_hashes[name] != known.get(name) or not (site / name).exists()]
        removed = [(None, verify_output(name)) for name in sorted(known.keys() - wanted) if (site / name).exists()]
        plan = {'runtime': runtime, 'files': new_hashes}
        if plan != old:
            staged_manifest = stage / 'manifest.json'
            staged_manifest.write_text(json.dumps(plan, indent=2) + '\n', encoding='utf-8')
            safe_target(site, manifest)
            if (digest(manifest) if manifest.exists() else None) != old_digest:
                raise ValueError('Site was changed during this build')
            changed.append((staged_manifest, manifest))
        (site / 'public').mkdir(exist_ok=True)
        for rel in ('wrangler.jsonc', '.gitignore', 'public/_headers'):
            safe_target(site, site / rel)
        commit_files(site, removed + changed, stage)
        scaffold(site)
    print(f'{site}: {len(deck_names)} deck(s) · {len(generated) - 2} deck/view rebuild(s)')


def index_page(decks):
    rows = []
    for deck in decks:
        d = json.loads(deck.read_text(encoding='utf-8'))
        e = lambda s: html.escape(str(s), quote=True)
        rows.append(
            f'<li><h2>{e(d["title"])}</h2><p>{len(d["pages"])} pages · revision {e(d["revision"])}</p>'
            f'<p><a href="view/{e(deck.stem)}">Open</a> · <a href="decks/{e(deck.name)}" download>Download deck</a></p></li>')
    items = '\n'.join(rows) or '<li><p>No decks published yet.</p></li>'
    return f'''<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer"><title>hihi-slides</title>
<style>
:root{{color-scheme:light dark;--bg:#f7f5f0;--fg:#1d1d1b;--muted:#5f5d57;--line:#d9d5cc;--link:#1f5fa8}}
@media (prefers-color-scheme:dark){{:root{{--bg:#111315;--fg:#ecebe7;--muted:#a3a19b;--line:#2c2f33;--link:#8cb8ee}}}}
body{{margin:0;background:var(--bg);color:var(--fg);font:16px/1.5 system-ui,sans-serif}}
main{{max-width:44rem;margin:0 auto;padding:2.5rem 1rem}}
h1{{margin:0 0 .25rem;font-size:1.6rem}}h2{{margin:0;font-size:1.1rem}}
p{{margin:.25rem 0;color:var(--muted)}}a{{color:var(--link)}}
ul{{list-style:none;padding:0;margin:1.5rem 0 0}}li{{border-top:1px solid var(--line);padding:1rem 0}}
</style></head><body><main>
<h1>hihi-slides</h1>
<p>Open a deck to read it, press <b>Fullscreen</b> for a slideshow, or choose <b>Presenter mode</b>. <a href="presenter/">The presenter library</a> imports downloaded decks.</p>
<ul>
{items}
</ul>
</main></body></html>
'''


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument('site', type=Path)
    p.add_argument('decks', type=Path, nargs='*')
    p.add_argument('--remove', action='append', default=[], metavar='DECK_ID')
    p.add_argument('--dry-run', action='store_true', help='Preview changes without touching site files')
    a = p.parse_args()
    try:
        refresh(a.site, a.decks, a.remove, a.dry_run)
    except (ValueError, TypeError, KeyError, OSError) as error:
        sys.exit(str(error))


if __name__ == '__main__':
    main()
