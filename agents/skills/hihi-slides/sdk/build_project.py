#!/usr/bin/env python3
# ---
# name: build_project.py
# description: Authoring-side project layout; the released SDK and presenter stay unchanged.
# version: "1.0.0"
# updated: "2026.12.30"
# ---
"""Authoring-side project layout; the released SDK and presenter stay unchanged.

Invoke through sdk/author.py build|check|handoff PROJECT --deck ID.
"""
from __future__ import annotations

import base64
import copy
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
FORMATS = ('pdf', 'pptx', 'html', 'hihideck', 'notes')
THEMES = ('light', 'dark')


def read_json(path):
    return json.loads(Path(path).read_text(encoding='utf-8'))


def write_json(path, value):
    Path(path).write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')


def digest(data):
    return hashlib.sha256(data).hexdigest()


def run(*args, env=None):
    result = subprocess.run([str(x) for x in args], capture_output=True, text=True, encoding='utf-8', env=env)
    if result.stderr:
        print(result.stderr, end='', file=sys.stderr)
    if result.returncode:
        raise ValueError(f'{Path(str(args[0])).name} failed ({result.returncode}): {result.stdout}{result.stderr}')
    return result.stdout


def selected(values, allowed):
    if not values or any(value not in allowed for value in values):
        raise ValueError(f'Expected a nonempty selection from {allowed}')
    return [value for value in allowed if value in values]


def project_paths(project, deck_id):
    if not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_.-]*', deck_id):
        raise ValueError('Invalid deck ID')
    if deck_id.casefold() == 'start':
        raise ValueError('Deck ID START is reserved for the shared library runtime')
    project = Path(project).resolve()
    work = project / 'build' / deck_id
    return project, work, work / 'public-deck' / 'deck.json', work / 'validation' / 'build-report.json'


def safe_target(project, path):
    """Never follow a user-created output symlink, including a symlinked parent."""
    path = Path(path)
    for part in (path, *path.parents):
        if part == project:
            return path
        if part.is_symlink():
            raise ValueError(f'Refusing symlinked project path: {part}')
    raise ValueError(f'Path is outside the project: {path}')


def production_names(deck_id, formats, themes):
    public = [f'{deck_id}-{theme}.{fmt}' for fmt in ('pdf', 'pptx') if fmt in formats for theme in themes]
    public += [f'{deck_id}.{fmt}' for fmt in ('html', 'hihideck') if fmt in formats]
    if 'html' in formats or 'hihideck' in formats:
        public.append('START.html')
    private = [f'{deck_id}.private-notes.json'] if 'notes' in formats else []
    return public, private


def without_exports(deck):
    deck = copy.deepcopy(deck)
    for item in deck.pop('exports', []):
        deck.get('assets', {}).pop(item['asset'], None)
    return deck


def source_digest(deck):
    return digest(json.dumps(without_exports(deck), sort_keys=True, ensure_ascii=False).encode('utf-8'))


def validate_notes(notes_path, deck_path):
    run('node', '--input-type=module', '-e',
        "import fs from 'node:fs';import {validateNotes} from "
        + json.dumps((ROOT / 'contracts' / 'contract.mjs').as_uri())
        + ";validateNotes(JSON.parse(fs.readFileSync(process.argv[1],'utf8')),"
        "JSON.parse(fs.readFileSync(process.argv[2],'utf8')));", notes_path, deck_path)


def commit_files(project, pairs, staging):
    """Replace declared files only; restore the previous set if a replacement fails."""
    backups = staging / 'rollback'
    backups.mkdir()
    changed = []
    try:
        for index, (source, target) in enumerate(pairs):
            safe_target(project, target)
            target.parent.mkdir(parents=True, exist_ok=True)
            backup = backups / str(index)
            existed = target.exists()
            if existed:
                shutil.copyfile(target, backup)
            if source is None:
                target.unlink()
            else:
                os.replace(source, target)
            changed.append((target, backup, existed))
    except BaseException:
        for target, backup, existed in reversed(changed):
            if existed:
                os.replace(backup, target)
            else:
                target.unlink()
        raise


def build_project(project, deck_id, formats=None, themes=None, *, update_notes=False):
    from author import attach_exports

    project, work, manifest, report_path = project_paths(project, deck_id)
    safe_target(project, report_path)
    previous = read_json(report_path) if report_path.exists() else {}
    if previous and previous.get('deckId') != deck_id:
        raise ValueError('Build report belongs to another deck')
    formats = selected(formats if formats is not None else previous.get('formats', FORMATS), FORMATS)
    themes = selected(themes if themes is not None else previous.get('themes', THEMES), THEMES)
    public, private = production_names(deck_id, formats, themes)
    for name in previous.get('publicFiles', []) + previous.get('privateFiles', []):
        if name not in public + private and (project / name).exists():
            raise ValueError(f'Format change leaves an earlier deliverable: {name}; archive it separately before changing the set')
    runtime = ROOT / 'hihi-presenter' / 'START.html'
    run(sys.executable, ROOT / 'sdk' / 'check_runtime.py', ROOT / 'hihi-presenter')
    for name in public + private:
        target = safe_target(project, project / name)
        if not target.exists():
            continue
        if name == 'START.html':
            if target.read_bytes() != runtime.read_bytes():
                raise ValueError('Conflicting START.html runtime; existing file was preserved')
        elif name not in private:
            if previous.get('sha256', {}).get(name) != digest(target.read_bytes()):
                raise ValueError(f'Existing output is unowned or changed: {name}; preserve or archive it separately')
    safe_target(project, manifest)
    original = read_json(manifest)
    if original['id'] != deck_id:
        raise ValueError(f'Manifest ID {original["id"]!r} does not match --deck {deck_id!r}')
    for folder in ('source', 'design', 'public-deck', 'exports', 'private', 'validation'):
        safe_target(project, work / folder).mkdir(parents=True, exist_ok=True)
    notes_source = safe_target(project, work / 'source' / 'notes-source.json')
    if private:
        validate_notes(notes_source, manifest)
        delivered_notes = project / private[0]
        if delivered_notes.exists() and read_json(delivered_notes) != read_json(notes_source) and not update_notes:
            raise ValueError('Delivered notes differ from notes-source.json; import the edited notes into the source, or explicitly use --update-notes')
    with tempfile.TemporaryDirectory(prefix='.stage-', dir=work) as temporary:
        stage = Path(temporary)
        base = stage / 'deck.json'
        # The maintained packer enforces traversal and escaping-symlink checks here.
        run('node', ROOT / 'sdk' / 'deck.mjs', 'pack', manifest, '--out', base, '--strict')
        resolved = without_exports(read_json(base))
        write_json(base, resolved)
        export_report = None
        if 'pdf' in formats or 'pptx' in formats:
            exports = stage / 'exports'
            command = [sys.executable, ROOT / 'sdk' / 'export_deck.py', base, '--out', exports]
            for theme in themes:
                command.extend(('--theme', theme))
            if 'pdf' not in formats:
                command.append('--pptx-only')
            run(*command, env=dict(os.environ, TMPDIR=str(stage)))
            export_report = read_json(exports / 'export-report.json')
            export_report['files'] = [name for name in export_report['files']
                                      if name.rsplit('.', 1)[1] in formats]
            write_json(exports / 'export-report.json', export_report)
            # All files are inside this temporary package boundary; no ../ or symlinks.
            attach_exports(base, exports)
        package = stage / f'{deck_id}.hihideck'
        run('node', ROOT / 'sdk' / 'deck.mjs', 'pack', base, '--out', package, '--strict')
        packed = read_json(package)
        run('node', ROOT / 'sdk' / 'deck.mjs', 'validate', package, '--resolved', '--strict')
        if 'html' in formats:
            run(sys.executable, ROOT / 'hihi-presenter' / 'sdk' / 'build_app.py',
                '--viewer', package, '--out', stage / f'{deck_id}.html')
        if private:
            shutil.copyfile(notes_source, stage / private[0])
        if 'START.html' in public:
            shutil.copyfile(runtime, stage / 'START.html')
        pairs = []
        for name in public + private:
            source = stage / name
            if not source.exists():
                source = stage / 'exports' / name
            pairs.append((source, project / name))
        report = dict(deckId=deck_id, revision=packed['revision'], formats=formats, themes=themes,
                      manifest=manifest.relative_to(project).as_posix(), sourceSha256=source_digest(resolved),
                      publicFiles=public, privateFiles=private,
                      sha256={target.name: digest(source.read_bytes()) for source, target in pairs})
        if export_report is not None:
            export_report['sourceSha256'] = report['sourceSha256']
            export_report['sha256'] = {name: report['sha256'][name] for name in export_report['files']}
            export_report['canonicalDirectory'] = '.'
            write_json(stage / 'export-report.json', export_report)
            pairs.append((stage / 'export-report.json', work / 'exports' / 'export-report.json'))
        generated = without_exports(original)
        if 'exports' in packed:
            generated['exports'] = packed['exports']
        for item in packed.get('exports', []):
            generated['assets'][item['asset']] = packed['assets'][item['asset']]
        write_json(stage / 'generated.json', generated)
        pairs.append((stage / 'generated.json', manifest))
        write_json(stage / 'build-report.json', report)
        pairs.append((stage / 'build-report.json', report_path))
        commit_files(project, pairs, stage)
    return check_project(project, deck_id)


def check_project(project, deck_id):
    project, work, manifest, report_path = project_paths(project, deck_id)
    safe_target(project, report_path)
    report = read_json(report_path)
    formats = selected(report['formats'], FORMATS)
    themes = selected(report['themes'], THEMES)
    public, private = production_names(deck_id, formats, themes)
    if (report['deckId'] != deck_id or report['publicFiles'] != public or report['privateFiles'] != private
            or report['manifest'] != manifest.relative_to(project).as_posix()):
        raise ValueError('Build report does not match the declared deck layout')
    for name in public + private:
        target = safe_target(project, project / name)
        if digest(target.read_bytes()) != report['sha256'][name]:
            raise ValueError(f'Production file changed after build: {name}')
    runtime_command = [sys.executable, ROOT / 'sdk' / 'check_runtime.py', ROOT / 'hihi-presenter']
    if 'START.html' in public:
        runtime_command += ['--start', project / 'START.html']
    run(*runtime_command)
    with tempfile.TemporaryDirectory(prefix='.check-', dir=work) as temporary:
        packed_path = Path(temporary) / 'resolved.hihideck'
        run('node', ROOT / 'sdk' / 'deck.mjs', 'pack', safe_target(project, manifest), '--out', packed_path, '--strict')
        packed = read_json(packed_path)
        if packed['id'] != deck_id or packed['revision'] != report['revision'] or source_digest(packed) != report['sourceSha256']:
            raise ValueError('Manifest or local assets changed; rebuild before handoff')
        if 'hihideck' in formats and read_json(project / f'{deck_id}.hihideck') != packed:
            raise ValueError('Production package differs from the generated manifest')
        if 'html' in formats:
            viewer = (project / f'{deck_id}.html').read_text(encoding='utf-8')
            marker = 'const CONFIG='
            if marker not in viewer:
                raise ValueError('Viewer CONFIG is missing')
            config, _ = json.JSONDecoder().raw_decode(viewer.split(marker, 1)[1])
            if config.get('initialDeck') != packed:
                raise ValueError('Viewer embeds a different deck')
        expected = {f'{theme}-{fmt}' for fmt in ('pdf', 'pptx') if fmt in formats for theme in themes}
        actual = {f'{entry["theme"]}-{entry["format"]}' for entry in packed.get('exports', [])}
        if actual != expected:
            raise ValueError('Embedded export set differs from the requested formats/themes')
        if expected:
            export_report = read_json(safe_target(project, work / 'exports' / 'export-report.json'))
            names = {f'{deck_id}-{entry["theme"]}.{entry["format"]}' for entry in packed['exports']}
            if (export_report['deckId'] != deck_id or export_report['revision'] != packed['revision']
                    or export_report.get('sourceSha256') != report['sourceSha256']
                    or set(export_report['files']) != names
                    or export_report.get('sha256') != {name: report['sha256'][name] for name in names}):
                raise ValueError('Export report differs from the canonical production set')
        for entry in packed.get('exports', []):
            name = f'{deck_id}-{entry["theme"]}.{entry["format"]}'
            embedded = base64.b64decode(packed['assets'][entry['asset']]['data'].split(',', 1)[1], validate=True)
            if embedded != (project / name).read_bytes():
                raise ValueError(f'Embedded companion differs from canonical file: {name}')
        if private:
            validate_notes(project / private[0], packed_path)
            if read_json(project / private[0]) != read_json(work / 'source' / 'notes-source.json'):
                raise ValueError('Delivered notes and notes-source.json differ; reconcile before handoff')
    for path in work.rglob('*'):
        if path.relative_to(work).parts[0] in ('source', 'design'):
            continue  # Supplied input documents are preserved sources, not extra production locations.
        if path.is_file() and path.suffix in ('.pdf', '.pptx', '.html', '.hihideck'):
            if digest(path.read_bytes()) in report['sha256'].values():
                raise ValueError(f'Duplicate standalone production file under build/: {path}')
    return dict(status='PASS', deckId=deck_id, publicFiles=public, privateFiles=private,
                report=report_path.relative_to(project).as_posix(),
                checked=['runtime lock', 'asset boundary', 'source freshness', 'canonical file hashes',
                         'embedded companions', 'viewer deck' if 'html' in formats else 'selected formats',
                         'notes identity', 'standalone duplicates'])
