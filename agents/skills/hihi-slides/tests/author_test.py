#!/usr/bin/env python3
# ---
# name: author_test.py
# description: Tests for sdk/author.py and the skill-level sync check. Run from the skill directory:.
# version: "1.0.0"
# updated: "2026.12.30"
# ---
"""Tests for sdk/author.py and the skill-level sync check. Run from the skill directory:

    python3 tests/author_test.py
"""
import json, shutil, subprocess, sys, tempfile, unittest
from pathlib import Path

SKILL = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SKILL / 'sdk'))
from author import Deck, wrap, attach_exports  # noqa: E402

THEMES = json.loads((SKILL / 'assets/minimal-deck.json').read_text(encoding='utf-8'))['themes']


def validate(path):
    return subprocess.run(['node', str(SKILL / 'sdk/deck.mjs'), 'validate', str(path), '--strict'],
                          capture_output=True, text=True, encoding='utf-8')


class WrapTests(unittest.TestCase):
    def test_latin_words_stay_whole(self):
        lines = wrap('Shared objects keep their identity between pages', 20, 200)
        self.assertGreater(len(lines), 1)
        self.assertEqual(' '.join(lines), 'Shared objects keep their identity between pages')

    def test_cjk_breaks_after_punctuation_and_never_starts_with_closing_punctuation(self):
        text = '熱帶氣旋集結於香港約800公里的範圍內，可能影響本港。'
        lines = wrap(text, 26, 520)
        self.assertEqual(''.join(lines), text)
        self.assertEqual(lines[0][-1], '，')
        for line in lines[1:]:
            self.assertNotIn(line[0], '，。、；：？！）」』》')

    def test_opening_bracket_moves_to_next_line(self):
        lines = wrap('一二三四五六七八「九十」', 10, 90)
        self.assertFalse(any(l.endswith('「') for l in lines))


class DeckTests(unittest.TestCase):
    def build(self, **kw):
        d = Deck('t-deck', 'Test', themes=THEMES, language='zh-HK', font='Noto Sans CJK HK, sans-serif', **kw)
        p = d.page('p1', 'One')
        p.step('p1-a', [d.text('t', 60, 120, '標題', 48, enter='rise')])
        p.step('p1-b', add=d.paragraph('body', 60, 200, '第一句。第二句很長很長很長很長很長很長很長很長。', 26, 400),
               change={'t': {'fill': 'accent'}})
        return d

    def test_inheritance_background_and_endpoints(self):
        data = self.build().build()
        page = data['pages'][0]
        self.assertEqual((page['entryStep'], page['completeStep']), ('p1-a', 'p1-b'))
        first, last = page['steps']
        self.assertEqual(first['nodes'][0]['id'], 'bg')
        title = next(n for n in last['nodes'] if n['id'] == 't')
        self.assertNotIn('enter', title)          # one-off motion is not inherited
        self.assertEqual(title['fill'], 'accent')
        self.assertTrue(all(n.get('fontFamily') for n in last['nodes'] if n['kind'] == 'text'))
        self.assertGreater(sum(n['id'].startswith('body-') for n in last['nodes']), 1)

    def test_change_unknown_id_fails(self):
        d = Deck('x', 'X', themes=THEMES)
        p = d.page('p', 'P'); p.step('a', [])
        with self.assertRaises(KeyError):
            p.step('b', change={'nope': {'x': 1}})

    def test_written_deck_validates(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = self.build().write(Path(tmp) / 'deck.json')
            r = validate(path)
            self.assertEqual(r.returncode, 0, r.stderr)

    def test_minimal_deck_asset_validates(self):
        r = validate(SKILL / 'assets/minimal-deck.json')
        self.assertEqual(r.returncode, 0, r.stderr)


class AttachExportsTests(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.deck = Deck('t-deck', 'Test', themes=THEMES)
        self.deck.page('p1', 'One').step('p1-a', [self.deck.text('t', 60, 120, 'Hi', 48)])
        self.json = self.deck.write(self.tmp / 'deck.json')
        ex = self.tmp / 'exports'; ex.mkdir()
        files = [f'test-{t}.{f}' for t in ('light', 'dark') for f in ('pptx', 'pdf')]
        for f in files:
            (ex / f).write_bytes(b'x')
        self.report = dict(deckId='t-deck', revision='1.0.0', pageIds=['p1'], stateIds=['p1-a'], files=files)
        (ex / 'export-report.json').write_text(json.dumps(self.report), encoding='utf-8')

    def tearDown(self):
        shutil.rmtree(self.tmp)

    def test_attaches_four_assets(self):
        d = attach_exports(self.json, self.tmp / 'exports')
        self.assertEqual(sorted(d['assets']), ['dark-pdf', 'dark-pptx', 'light-pdf', 'light-pptx'])
        self.assertEqual(d['assets']['light-pdf']['path'], 'exports/test-light.pdf')
        self.assertEqual(len(d['exports']), 4)

    def test_rejects_stale_report(self):
        self.report['revision'] = '0.9.0'
        (self.tmp / 'exports/export-report.json').write_text(json.dumps(self.report), encoding='utf-8')
        with self.assertRaises(SystemExit):
            attach_exports(self.json, self.tmp / 'exports')


class SyncTests(unittest.TestCase):
    def test_check_runtime_passes(self):
        r = subprocess.run([sys.executable, str(SKILL / 'sdk/check_runtime.py'), str(SKILL / 'hihi-presenter'),
                            '--start', str(SKILL / 'hihi-presenter/START.html')],
                           capture_output=True, text=True, encoding='utf-8')
        self.assertEqual(r.returncode, 0, r.stdout)


if __name__ == '__main__':
    unittest.main()
