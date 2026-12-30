#!/usr/bin/env python3
# ---
# name: project_test.py
# description: Real two-deck project regressions; run from the skill directory.
# version: "1.0.0"
# updated: "2026.12.30"
# ---
"""Real two-deck project regressions; run from the skill directory.

Browserless HTML and ownership tests need only Node and Python. Export tests
also use the dependencies listed in references/project-layout.md.
Optional HIHI_SLIDES_TEST_EVIDENCE keeps sanitized renders and a fixture inventory.
"""
import base64
import copy
import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
import zipfile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'sdk'))
import build_project as project_build  # noqa: E402

IDS = ('exercise', 'exercise-answers')
PRIVATE_CUE = 'PRIVATE_FIXTURE_INSTRUCTOR_CUE_72691'
THEMES = json.loads((ROOT / 'assets' / 'minimal-deck.json').read_text(encoding='utf-8'))['themes']
EVIDENCE = os.environ.get('HIHI_SLIDES_TEST_EVIDENCE')
DEPENDENCIES = all(shutil.which(name) for name in ('node', 'libreoffice', 'fc-match', 'pdfinfo', 'pdftotext', 'pdftoppm'))
DEPENDENCIES = DEPENDENCIES and all(importlib.util.find_spec(name) for name in ('pptx', 'PIL', 'cairosvg'))


def cli(project, deck_id, command='build', *options):
    return subprocess.run([sys.executable, str(ROOT / 'sdk' / 'author.py'), command, str(project),
                           '--deck', deck_id, *options], capture_output=True, text=True, encoding='utf-8')


def author(project, deck_id):
    work = project / 'build' / deck_id
    source = work / 'source'
    source.mkdir(parents=True)
    script = source / 'build.py'
    script.write_text('''import base64, json
from pathlib import Path
from author import Deck
work = Path(__file__).resolve().parents[1]
deck_id = ''' + repr(deck_id) + '''
themes = ''' + repr(THEMES) + '''
deck = Deck(deck_id, deck_id, themes=themes, language='zh-HK', font='Noto Sans CJK HK, sans-serif')
deck.data['requires'] += ['raster-images', 'paths']
media = work / 'public-deck' / 'assets'
media.mkdir(parents=True, exist_ok=True)
(media / 'dot.png').write_bytes(base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII='))
deck.data['assets']['dot'] = dict(mime='image/png', path='assets/dot.png')
for index in range(2):
    page = deck.page(f'p{index}', f'Page {index}')
    page.step(f'p{index}-a', [deck.text(f't{index}', 60, 120, '香港課堂：機制與證據', 36),
                            deck.node(f'circle{index}', 'circle', 200, 300, r=30, fill='accent'),
                            deck.node(f'img{index}', 'image', 60, 200, w=20, h=20, asset='dot', alt='Fixture image'),
                            deck.node(f'path{index}', 'path', 100, 200, w=60, h=60, d='M 0 0 L 60 0 L 30 60 Z', fill='accent')])
    page.step(f'p{index}-b', change={f'circle{index}': {'x': 800}},
              add=[deck.text(f'end{index}', 60, 500, 'Complete public reading state', 24)])
deck.write(work / 'public-deck' / 'deck.json')
notes = work / 'source' / 'notes-source.json'
if not notes.exists():
    notes.write_text(json.dumps({'schema': 'hihi-notes/1.0', 'deckId': deck_id, 'revision': '1.0.0',
                                 'notes': {'p0': ''' + repr(PRIVATE_CUE + '-' + deck_id) + '''}}, ensure_ascii=False), encoding='utf-8')
''', encoding='utf-8')
    environment = dict(os.environ, PYTHONPATH=str(ROOT / 'sdk'))
    result = subprocess.run([sys.executable, str(script)], env=environment, capture_output=True, text=True, encoding='utf-8')
    if result.returncode:
        raise AssertionError(result.stderr)


requires_export = unittest.skipUnless(DEPENDENCIES, 'NOT TESTED: complete slide export dependencies are unavailable')


@unittest.skipUnless(shutil.which('node'), 'Node is required for deck validation')
class ProjectTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.fixture_temp = tempfile.TemporaryDirectory(prefix='hihi-two-deck-')
        cls.fixture = Path(cls.fixture_temp.name) / 'project with spaces'
        try:
            for deck_id in IDS:
                author(cls.fixture, deck_id)
                selection = () if DEPENDENCIES else ('--formats', 'html', 'hihideck', 'notes')
                result = cli(cls.fixture, deck_id, 'build', *selection)
                if result.returncode:
                    raise AssertionError(result.stdout + result.stderr)
        except BaseException:
            cls.fixture_temp.cleanup()
            raise

    @classmethod
    def tearDownClass(cls):
        cls.fixture_temp.cleanup()

    def setUp(self):
        self.scratch = tempfile.TemporaryDirectory(prefix='hihi-layout-check-')
        self.addCleanup(self.scratch.cleanup)
        self.project = Path(self.scratch.name) / 'project with spaces'
        shutil.copytree(self.fixture, self.project)

    def successful(self, result):
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        return json.loads(result.stdout)

    def no_staging(self):
        self.assertEqual(list((self.project / 'build').glob('*/.stage-*')), [])
        self.assertEqual(list((self.project / 'build').glob('*/.check-*')), [])

    @requires_export
    def test_two_decks_actual_exports_private_notes_and_clean_inventory(self):
        from pptx import Presentation
        expected = {'build', 'START.html'}
        for deck_id in IDS:
            result = self.successful(cli(self.project, deck_id, 'check'))
            self.assertEqual(result['status'], 'PASS')
            expected.update(result['publicFiles'] + result['privateFiles'])
            for extension in ('pdf', 'pptx'):
                for theme in ('light', 'dark'):
                    path = self.project / f'{deck_id}-{theme}.{extension}'
                    if extension == 'pptx':
                        slides = Presentation(path).slides
                        self.assertEqual(len(slides), 2)
                        self.assertTrue(any(shape.has_text_frame for shape in slides[0].shapes))
                        with zipfile.ZipFile(path) as archive:
                            content = b''.join(archive.read(name) for name in archive.namelist() if name.endswith('.xml'))
                    else:
                        info = subprocess.check_output(['pdfinfo', str(path)], text=True)
                        self.assertRegex(info, r'Pages:\s+2\b')
                        content = subprocess.check_output(['pdftotext', str(path), '-'])
                        self.assertIn('香港課堂'.encode(), content)
                    self.assertNotIn(PRIVATE_CUE.encode(), content)
            for name in (f'{deck_id}.html', f'{deck_id}.hihideck'):
                self.assertNotIn(PRIVATE_CUE.encode(), (self.project / name).read_bytes())
            self.assertNotIn(PRIVATE_CUE.encode(), (self.project / 'build' / deck_id / 'public-deck' / 'deck.json').read_bytes())
            self.assertIn(PRIVATE_CUE, (self.project / f'{deck_id}.private-notes.json').read_text())
            self.assertEqual(list((self.project / 'build' / deck_id / 'exports').iterdir()),
                             [self.project / 'build' / deck_id / 'exports' / 'export-report.json'])
        self.assertEqual({path.name for path in self.project.iterdir()}, expected)
        self.assertFalse((self.project / 'out').exists())
        self.no_staging()
        if EVIDENCE:
            evidence = Path(EVIDENCE)
            evidence.mkdir(parents=True, exist_ok=True)
            (evidence / 'fixture-inventory.json').write_text(json.dumps(sorted(expected), indent=2) + '\n')
            for deck_id in IDS:
                for theme in ('light', 'dark'):
                    subprocess.run(['pdftoppm', '-png', '-scale-to', '900',
                                    str(self.project / f'{deck_id}-{theme}.pdf'), str(evidence / f'{deck_id}-{theme}')], check=True)

    def test_reauthor_rebuild_and_freshness(self):
        deck_id = IDS[0]
        author_script = self.project / 'build' / deck_id / 'source' / 'build.py'
        environment = dict(os.environ, PYTHONPATH=str(ROOT / 'sdk'))
        subprocess.run([sys.executable, str(author_script)], env=environment, check=True)
        self.successful(cli(self.project, deck_id))
        manifest = self.project / 'build' / deck_id / 'public-deck' / 'deck.json'
        data = project_build.read_json(manifest)
        data['pages'][0]['steps'][-1]['nodes'][-1]['text'] = 'Rebuilt public content'
        project_build.write_json(manifest, data)
        self.assertNotEqual(cli(self.project, deck_id, 'check').returncode, 0)
        self.successful(cli(self.project, deck_id))
        self.assertIn('Rebuilt public content', (self.project / f'{deck_id}.html').read_text())
        self.no_staging()

    @requires_export
    def test_local_asset_freshness_and_unique_deck_identity(self):
        from PIL import Image
        asset = self.project / 'build' / IDS[0] / 'public-deck' / 'assets' / 'dot.png'
        Image.new('RGB', (2, 2), 'red').save(asset)
        self.assertNotEqual(cli(self.project, IDS[0], 'check').returncode, 0)
        self.successful(cli(self.project, IDS[0]))
        result = cli(self.project, IDS[1], 'build', '--formats', 'pdf')
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('earlier deliverable', result.stderr)
        self.assertNotEqual(cli(self.project, 'START').returncode, 0)
        self.assertNotEqual(cli(self.project, '../exercise').returncode, 0)
        self.no_staging()

    def test_explicit_handoff_selects_requested_deck(self):
        handoff = self.successful(cli(self.project, IDS[1], 'handoff'))
        self.assertEqual(handoff['deckId'], IDS[1])
        self.assertEqual(len(handoff['publicFiles']), 7 if DEPENDENCIES else 3)
        self.assertTrue(all(name == 'START.html' or name.startswith(IDS[1] + '-') or name.startswith(IDS[1] + '.')
                            for name in handoff['publicFiles']))
        self.assertFalse(any('private-notes' in name or name.startswith('build/') for name in handoff['publicFiles']))
        self.assertNotEqual(cli(self.project, 'missing', 'handoff').returncode, 0)

    def test_notes_edits_survive_until_explicit_reconciliation(self):
        deck_id = IDS[0]
        delivered = self.project / f'{deck_id}.private-notes.json'
        notes = project_build.read_json(delivered)
        notes['notes']['p0'] += ' edited in presenter'
        project_build.write_json(delivered, notes)
        result = cli(self.project, deck_id)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('notes-source.json', result.stderr)
        self.assertEqual(project_build.read_json(delivered), notes)
        project_build.write_json(self.project / 'build' / deck_id / 'source' / 'notes-source.json', notes)
        self.successful(cli(self.project, deck_id))
        notes['notes']['p0'] += ' author reconciliation'
        project_build.write_json(self.project / 'build' / deck_id / 'source' / 'notes-source.json', notes)
        self.successful(cli(self.project, deck_id, 'build', '--update-notes'))
        self.assertEqual(project_build.read_json(delivered), notes)

    def test_conflicting_runtime_is_rejected_without_replacement(self):
        start = self.project / 'START.html'
        start.write_text('Unrelated runtime', encoding='utf-8')
        result = cli(self.project, IDS[1])
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('Conflicting START.html', result.stderr)
        self.assertEqual(start.read_text(), 'Unrelated runtime')
        self.no_staging()

    def test_failure_during_export_cleans_stage_and_keeps_previous_outputs(self):
        before = {path.name: path.read_bytes() for path in self.project.iterdir() if path.is_file()}
        original_run = project_build.run

        def fail_export(*args, **kwargs):
            if str(args[1]).endswith('export_deck.py'):
                self.assertEqual(kwargs['env']['TMPDIR'], str(Path(args[2]).parent))
                (Path(args[2]).parent / 'partial.pptx').write_bytes(b'partial scratch')
                raise ValueError('Injected export failure')
            return original_run(*args, **kwargs)

        with patch.object(project_build, 'run', side_effect=fail_export):
            with self.assertRaisesRegex(ValueError, 'Injected export failure'):
                formats = None if DEPENDENCIES else ['html', 'hihideck', 'notes', 'pptx']
                project_build.build_project(self.project, IDS[0], formats=formats)
        self.assertEqual(before, {path.name: path.read_bytes() for path in self.project.iterdir() if path.is_file()})
        self.no_staging()

    def test_replacement_failure_rolls_back_declared_files_only(self):
        before = {path.name: path.read_bytes() for path in self.project.iterdir() if path.is_file()}
        original_replace = project_build.os.replace
        calls = 0

        def fail_once(source, target):
            nonlocal calls
            calls += 1
            if calls == 2:
                raise OSError('Injected replacement failure')
            return original_replace(source, target)

        with patch.object(project_build.os, 'replace', side_effect=fail_once):
            with self.assertRaisesRegex(OSError, 'Injected replacement failure'):
                project_build.build_project(self.project, IDS[0])
        self.assertEqual(before, {path.name: path.read_bytes() for path in self.project.iterdir() if path.is_file()})
        self.no_staging()

    def test_traversal_and_escaping_symlink_still_fail(self):
        deck_id = IDS[0]
        manifest = self.project / 'build' / deck_id / 'public-deck' / 'deck.json'
        original = project_build.read_json(manifest)
        outside = self.project / 'external.png'
        outside.write_bytes(base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII='))
        (manifest.parent / 'escape.png').symlink_to(outside)
        for path in ('../../../external.png', 'escape.png'):
            with self.subTest(path=path):
                data = copy.deepcopy(original)
                data['assets']['escape'] = dict(mime='image/png', path=path)
                project_build.write_json(manifest, data)
                result = cli(self.project, deck_id)
                self.assertNotEqual(result.returncode, 0)
                self.assertTrue(any(word in result.stderr.lower() for word in ('unsafe', 'escapes')),
                                result.stderr)
                self.no_staging()

    @requires_export
    def test_duplicate_and_tampered_companions_are_rejected(self):
        deck_id = IDS[0]
        companion = self.project / f'{deck_id}-light.pdf'
        duplicate = self.project / 'build' / deck_id / 'exports' / companion.name
        shutil.copyfile(companion, duplicate)
        self.assertNotEqual(cli(self.project, deck_id, 'check').returncode, 0)
        duplicate.unlink()
        companion.write_bytes(companion.read_bytes() + b'changed')
        self.assertNotEqual(cli(self.project, deck_id, 'check').returncode, 0)
        self.assertNotEqual(cli(self.project, deck_id).returncode, 0)

    def test_requested_formats_themes_and_saved_selection(self):
        for formats in (('pptx',), ('pdf',), ('html', 'notes')):
            with self.subTest(formats=formats):
                if any(fmt in ('pdf', 'pptx') for fmt in formats) and not DEPENDENCIES:
                    self.skipTest('NOT TESTED: selected export dependencies are unavailable')
                project = Path(self.scratch.name) / ('selected-' + '-'.join(formats))
                author(project, 'selected')
                self.successful(cli(project, 'selected', 'build', '--formats', *formats, '--themes', 'light'))
                result = self.successful(cli(project, 'selected'))
                expected = {'build', *result['publicFiles'], *result['privateFiles']}
                self.assertEqual({path.name for path in project.iterdir()}, expected)
                self.assertFalse(any('dark.' in name for name in expected))
                if formats == ('pptx',):
                    self.assertEqual(expected, {'build', 'selected-light.pptx'})

    def test_historical_submissions_and_unrelated_files_survive(self):
        record = self.project / 'submissions' / 'earlier.pdf'
        record.parent.mkdir()
        record.write_bytes(b'historical submission')
        other = self.project / 'README.md'
        other.write_text('Existing project record\n')
        self.successful(cli(self.project, IDS[0]))
        self.assertEqual(record.read_bytes(), b'historical submission')
        self.assertEqual(other.read_text(), 'Existing project record\n')


if __name__ == '__main__':
    unittest.main(verbosity=2)
