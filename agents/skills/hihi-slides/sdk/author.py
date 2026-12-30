#!/usr/bin/env python3
# ---
# name: author.py
# description: Small, dependency-free helper for writing hihi Deck 1.0 manifests.
# version: "1.0.0"
# updated: "2026.12.30"
# ---
"""Small, dependency-free helper for writing hihi Deck 1.0 manifests.

Import it from an authoring script (build/my-topic/source/build.py):

    import sys; sys.path.insert(0, '<skill>/sdk'); from author import Deck
    deck = Deck('my-topic', 'Title', language='zh-HK', themes=THEMES,
                font='Noto Sans CJK HK, PingFang HK, Microsoft JhengHei, sans-serif')
    p = deck.page('cover', 'Cover')
    p.step('cover-a', [deck.text('title', 60, 250, '標題', 56, weight=700, enter='rise')])
    p.step('cover-b', add=deck.paragraph('lead', 60, 320, long_text, 26, max_width=900))
    deck.write('build/my-topic/public-deck/deck.json')

What it does for you:
- every state starts with the full-canvas `bg` rect filled with the `background` role;
- step(..., add=, change=, remove=) inherits the previous state's nodes, so a reveal lists
  only what changes (inherited nodes drop their one-off enter/t0/t1/curve motion);
- entryStep/completeStep follow the declared order;
- paragraph() splits text into single-line nodes (text never wraps in the renderer),
  preferring breaks after punctuation, then between CJK characters, never starting a line
  with closing punctuation.

Command line:
    python3 sdk/author.py build PROJECT --deck my-topic
    python3 sdk/author.py check PROJECT --deck my-topic
    python3 sdk/author.py handoff PROJECT --deck my-topic

The build uses temporary self-contained packing, leaving production files only at the
project root and reports under build/my-topic/; see references/project-layout.md.
The low-level attach-exports command remains available for in-boundary export files.
"""
from __future__ import annotations
import argparse, copy, json, sys, unicodedata
from pathlib import Path

HELD = ('enter', 't0', 't1', 'curve')  # one-off motion fields not inherited by later states
NO_LINE_START = set('，。、；：？！）」』》〉】〕…‥·,.;:?!)]}%')
NO_LINE_END = set('（「『《〈【〔([{')
BREAK_AFTER = set('，。、；：？！ ,;:?!')


def is_wide(ch: str) -> bool:
    return unicodedata.east_asian_width(ch) in ('W', 'F')


def estimate_width(text: str, size: float, spacing: float = 0) -> float:
    """Conservative width: wide (CJK) characters 1em, others 0.55em (the validator lint uses 0.5em)."""
    return sum(size if is_wide(c) else size * .55 for c in text) + max(0, len(text) - 1) * spacing


def wrap(text: str, size: float, max_width: float, spacing: float = 0) -> list[str]:
    """Greedy line breaking for mixed CJK/Latin text; Latin words stay whole."""
    tokens, word = [], ''
    for ch in text:
        if is_wide(ch) or ch.isspace():
            if word:
                tokens.append(word); word = ''
            tokens.append(ch)
        else:
            word += ch
    if word:
        tokens.append(word)
    lines, line = [], ''
    for tok in tokens:
        trial = line + tok
        if line and estimate_width(trial.rstrip(), size, spacing) > max_width and not tok.isspace():
            if tok[0] in NO_LINE_START:            # keep closing punctuation on this line
                line = trial; continue
            # Prefer breaking after punctuation or a space when that keeps at least half a line.
            cut = max((i for i, c in enumerate(line) if c in BREAK_AFTER), default=-1)
            if cut >= 0 and estimate_width(line[:cut + 1], size, spacing) >= max_width / 2:
                lines.append(line[:cut + 1].rstrip()); line = line[cut + 1:].lstrip() + tok
                continue
            carry = ''
            while line and line[-1] in NO_LINE_END:  # move an opening bracket to the next line
                carry = line[-1] + carry; line = line[:-1]
            lines.append(line.rstrip()); line = carry + tok.lstrip()
        else:
            line = trial if line or not tok.isspace() else line
    if line.strip():
        lines.append(line.rstrip())
    return lines


class Page:
    def __init__(self, deck: 'Deck', pid: str, title: str, **extra):
        self.deck, self.data = deck, dict(id=pid, title=title, **extra)
        self.data['steps'] = []

    def step(self, sid: str, nodes=None, *, add=(), change=None, remove=(), duration: float = 1.2):
        """Add a reading state. With `nodes`, it is the complete list; otherwise the previous
        state's nodes are inherited, then `remove` ids are dropped, `change` {id: {field: value}}
        is applied and `add` nodes are appended (a list or a single node)."""
        steps = self.data['steps']
        if nodes is None:
            if not steps:
                raise ValueError(f'{sid}: the first state of a page needs explicit nodes')
            nodes = [{k: v for k, v in n.items() if k not in HELD} for n in copy.deepcopy(steps[-1]['nodes'])]
        else:
            nodes = copy.deepcopy(list(nodes))
        drop = set(remove)
        nodes = [n for n in nodes if n['id'] not in drop]
        for nid, fields in (change or {}).items():
            match = [n for n in nodes if n['id'] == nid]
            if not match:
                raise KeyError(f'{sid}: cannot change {nid}; it is not in the inherited state')
            match[0].update(fields)
        nodes += [add] if isinstance(add, dict) else list(add)
        if self.deck.background and not any(n['id'] == 'bg' for n in nodes):
            nodes.insert(0, self.deck.backdrop())
        steps.append(dict(id=sid, duration=duration, nodes=nodes))
        self.data['entryStep'], self.data['completeStep'] = steps[0]['id'], steps[-1]['id']
        return self


class Deck:
    def __init__(self, id: str, title: str, *, themes: dict, language: str = 'en', width: int = 1200,
                 height: int = 675, requires=('shared-objects', 'timing-windows', 'paired-themes'),
                 font: str | None = None, revision: str = '1.0.0', background: bool = True, **extra):
        self.font, self.background, self.pages = font, background, []
        self.data = dict(schema='hihi-deck/1.0', id=id, revision=revision, title=title, language=language,
                         renderer='svg/1', requires=list(requires), width=width, height=height,
                         themes=themes, assets={}, pages=[], **extra)

    def backdrop(self):
        return dict(id='bg', kind='rect', x=0, y=0, w=self.data['width'], h=self.data['height'], fill='background')

    def page(self, pid: str, title: str, **extra) -> Page:
        p = Page(self, pid, title, **extra); self.pages.append(p); return p

    def text(self, id: str, x: float, y: float, text: str, size: float, **kw):
        node = dict(id=id, kind='text', x=x, y=y, text=text, fontSize=size, **kw)
        if self.font and 'fontFamily' not in kw:
            node['fontFamily'] = self.font
        return node

    def paragraph(self, id: str, x: float, y: float, text: str, size: float, max_width: float,
                  line_height: float = 1.45, **kw):
        """Single-line text nodes id-1, id-2, ... spaced by line_height * size."""
        return [self.text(f'{id}-{i + 1}', x, y + i * size * line_height, line, size, **kw)
                for i, line in enumerate(wrap(text, size, max_width, kw.get('spacing', 0)))]

    @staticmethod
    def node(id: str, kind: str, x: float, y: float, **kw):
        return dict(id=id, kind=kind, x=x, y=y, **kw)

    def build(self) -> dict:
        d = copy.deepcopy(self.data); d['pages'] = [copy.deepcopy(p.data) for p in self.pages]; return d

    def write(self, path) -> Path:
        path = Path(path); path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(self.build(), ensure_ascii=False, indent=1) + '\n', encoding='utf-8')
        return path


MIME = {'pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation', 'pdf': 'application/pdf'}


def attach_exports(deck_json: Path, exports_dir: Path) -> dict:
    deck_json, exports_dir = Path(deck_json), Path(exports_dir)
    d = json.loads(deck_json.read_text(encoding='utf-8'))
    report = json.loads((exports_dir / 'export-report.json').read_text(encoding='utf-8'))
    if report['deckId'] != d['id'] or report['revision'] != d['revision']:
        raise SystemExit(f"export-report is for {report['deckId']}@{report['revision']}, not {d['id']}@{d['revision']}; re-export first")
    if report['pageIds'] != [p['id'] for p in d['pages']] or report['stateIds'] != [p['completeStep'] for p in d['pages']]:
        raise SystemExit('export-report pages/states do not match deck.json; re-export first')
    try:
        rel_dir = exports_dir.resolve().relative_to(deck_json.parent.resolve())
    except ValueError:
        raise SystemExit('exports directory must be inside the deck folder so the packer can embed it')
    d.setdefault('assets', {}); d['exports'] = []
    for name in report['files']:
        stem, fmt = name.rsplit('.', 1); theme = stem.rsplit('-', 1)[1]
        aid = f'{theme}-{fmt}'
        d['assets'][aid] = dict(mime=MIME[fmt], path=(rel_dir / name).as_posix())
        d['exports'].append(dict(theme=theme, format=fmt, asset=aid, pageIds=report['pageIds'], stateIds=report['stateIds']))
    deck_json.write_text(json.dumps(d, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')
    return d


if __name__ == '__main__':
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest='cmd', required=True)
    ae = sub.add_parser('attach-exports', help='add exported PPTX/PDF files to deck.json')
    ae.add_argument('deck_json', type=Path); ae.add_argument('exports_dir', type=Path)
    for command in ('build', 'check', 'handoff'):
        project = sub.add_parser(command, help=f'{command} one declared deck in a project')
        project.add_argument('project', type=Path)
        project.add_argument('--deck', required=True, help='exact deck ID, never a package glob')
        if command == 'build':
            project.add_argument('--formats', nargs='+', choices=('pdf', 'pptx', 'html', 'hihideck', 'notes'))
            project.add_argument('--themes', nargs='+', choices=('light', 'dark'))
            project.add_argument('--update-notes', action='store_true', help='explicitly replace delivered notes from notes-source.json')
    a = ap.parse_args()
    if a.cmd == 'attach-exports':
        d = attach_exports(a.deck_json, a.exports_dir)
        print(f"attached {len(d['exports'])} exports to {a.deck_json}; now repack: node sdk/deck.mjs pack {a.deck_json} --out <topic>.hihideck --overwrite")
    else:
        from build_project import build_project, check_project
        try:
            if a.cmd == 'build':
                result = build_project(a.project, a.deck, a.formats, a.themes, update_notes=a.update_notes)
            else:
                result = check_project(a.project, a.deck)
                if a.cmd == 'handoff':
                    result = {'deckId': a.deck, 'publicFiles': result['publicFiles']}
            print(json.dumps(result, ensure_ascii=False, indent=2))
        except (ValueError, OSError) as error:
            sys.exit(f'Project {a.cmd} failed: {error}')
