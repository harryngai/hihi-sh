# ---
# name: site_test.py
# description: Site ownership and incremental builds without browser or Office dependencies.
# version: "1.0.0"
# updated: "2026.12.30"
# ---
"""Site ownership and incremental builds without browser or Office dependencies."""
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
DECK = ROOT / 'hihi-presenter' / 'examples' / 'welcome.hihideck'


@unittest.skipUnless(shutil.which('node'), 'Node is required for deck validation')
class SiteTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve() / 'published'
        self.deck_id = json.loads(DECK.read_text(encoding='utf-8'))['id']

    def run_site(self, *args, ok=True):
        completed = subprocess.run([sys.executable, '-B', ROOT / 'sdk' / 'site.py', self.root, *args],
                                   capture_output=True, text=True)
        self.assertEqual(completed.returncode == 0, ok, completed.stdout + completed.stderr)
        return completed

    def test_unchanged_rebuild_and_scoped_removal(self):
        self.run_site(DECK)
        view = self.root / 'public' / 'view' / f'{self.deck_id}.html'
        neighbor = view.with_name('handwritten.html')
        neighbor.write_text('Manual content', encoding='utf-8')
        before = (view.stat().st_mtime_ns, view.read_bytes())
        result = self.run_site()
        self.assertIn('0 deck/view rebuild(s)', result.stdout)
        self.assertEqual((view.stat().st_mtime_ns, view.read_bytes()), before)
        result = self.run_site('--remove', self.deck_id, '--dry-run')
        self.assertIn(f'Remove public/view/{self.deck_id}.html', result.stdout)
        self.assertTrue(view.exists())
        self.run_site('--remove', self.deck_id)
        self.assertFalse(view.exists())
        self.assertEqual(neighbor.read_text(encoding='utf-8'), 'Manual content')

    def test_unowned_or_edited_output_is_preserved(self):
        index = self.root / 'public' / 'index.html'
        index.parent.mkdir(parents=True)
        index.write_text('Manual site', encoding='utf-8')
        self.assertIn('unowned', self.run_site(DECK, ok=False).stderr)
        self.assertEqual(index.read_text(encoding='utf-8'), 'Manual site')
        index.unlink()
        self.run_site(DECK)
        index.write_text('Edited index', encoding='utf-8')
        self.run_site('--remove', self.deck_id, ok=False)
        self.assertEqual(index.read_text(encoding='utf-8'), 'Edited index')
        self.assertTrue((self.root / 'public' / 'decks' / f'{self.deck_id}.hihideck').exists())

    def test_broken_input_leaves_the_previous_site(self):
        self.run_site(DECK)
        old_manifest = (self.root / '.hihi-slides-site.json').read_bytes()
        bad_deck = self.root.parent / 'bad.hihideck'
        bad_deck.write_text('{"schema":"hihi-deck/1.0","id":"incomplete"}', encoding='utf-8')
        self.run_site(bad_deck, ok=False)
        self.assertEqual((self.root / '.hihi-slides-site.json').read_bytes(), old_manifest)
        self.assertIsNotNone(next((self.root / 'public' / 'view').glob('*.html'), None))

    def test_packer_rejects_an_over_budget_asset_before_replacing_existing_output(self):
        source_dir = self.root.parent
        source = source_dir / 'source.json'
        deck = json.loads((ROOT / 'assets' / 'minimal-deck.json').read_text(encoding='utf-8'))
        deck['assets']['large'] = {'mime': 'image/png', 'path': 'asset.png'}
        source.write_text(json.dumps(deck), encoding='utf-8')
        with (source_dir / 'asset.png').open('wb') as stream:
            stream.truncate(64 * 1024 * 1024 + 1)
        out = source_dir / 'existing.hihideck'
        out.write_text('keep', encoding='utf-8')
        result = subprocess.run(['node', ROOT / 'sdk' / 'deck.mjs', 'pack', source, '--out', out, '--overwrite'],
                                capture_output=True, text=True)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('byte budget', result.stderr)
        self.assertEqual(out.read_text(encoding='utf-8'), 'keep')

    def test_symlinked_view_directory_is_rejected(self):
        public = self.root / 'public'
        public.mkdir(parents=True)
        outside = self.root.parent / 'outside'
        outside.mkdir()
        (public / 'view').symlink_to(outside, target_is_directory=True)
        self.assertIn('symlinked', self.run_site(DECK, ok=False).stderr)
        self.assertEqual(list(outside.iterdir()), [])
