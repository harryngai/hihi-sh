#!/usr/bin/env python3
# ---
# name: zh-hk-typhoon-signals.py
# description: Worked example: a 5-page Traditional Chinese (Hong Kong) deck written with sdk/author.py.
# version: "1.0.0"
# updated: "2026.12.30"
# ---
"""Worked example: a 5-page Traditional Chinese (Hong Kong) deck written with sdk/author.py.

    python3 examples/zh-hk-typhoon-signals.py /tmp/typhoon/build/hk-tc-signals/public-deck/deck.json

Facts are copied from Hong Kong Observatory public tables (sources on the last page and in
each page footer); nothing is estimated. It doubles as a CJK regression deck for the exporter:
every exported PDF line must stay on one line in Traditional (HK) glyph forms.
"""
import sys
import json
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'sdk'))
from author import Deck  # noqa: E402

FONT = 'Noto Sans CJK HK, PingFang HK, Microsoft JhengHei, sans-serif'
THEMES = {
    'light': dict(background='#F7F4EE', surface='#FFFFFF', text='#1B2430', muted='#5A6573', border='#B9C0C8', accent='#0B6E99',
                  accentText='#FFFFFF', focus='#C2410C', hazard='#B45309', danger='#B91C1C'),
    'dark': dict(background='#0E1620', surface='#16212D', text='#EEF2F6', muted='#A3AFBD', border='#3A4756', accent='#4CC3F0',
                 accentText='#06202C', focus='#FB923C', hazard='#F59E0B', danger='#F87171')}
deck = Deck('hk-tc-signals', '香港熱帶氣旋警告信號', language='zh-HK', themes=THEMES, font=FONT,
            requires=['shared-objects', 'timing-windows', 'curved-travel', 'groups', 'paired-themes'])
N = Deck.node
SRC = deck.text('src', 60, 645, '資料來源：香港天文台〈熱帶氣旋警告信號〉及《二零二四熱帶氣旋》表1.4', 14, fill='muted')

p = deck.page('cover', '香港熱帶氣旋警告信號', summary='由1號戒備到10號颶風，每個信號代表的風力。')
p.step('cover-a', [deck.text('t1', 60, 250, '香港熱帶氣旋警告信號', 56, weight=700, enter='rise'),
                   N('hk', 'circle', 900, 340, r=10, fill='accent')])
p.step('cover-b', add=[deck.text('t1s', 60, 310, '由1號戒備到10號颶風：每個信號代表甚麼風力？', 26, fill='muted', enter='fade', t0=.3),
                       deck.text('hkl', 920, 346, '香港', 22), SRC])

p = deck.page('signal-1', '1號戒備信號', summary='熱帶氣旋集結於香港約800公里範圍內，可能影響本港。')
base = [deck.text('h2', 60, 90, '1號戒備信號', 40, weight=700), N('hk', 'circle', 760, 380, r=10, fill='accent')]
p.step('s1-a', base + [N('tc', 'circle', 1130, 120, r=26, fill='hazard')])
p.step('s1-b', change={'tc': dict(x=900, y=200, curve=[-60, -40, 40, -20])},
       add=[N('ring', 'circle', 760, 380, r=230, fill='none', stroke='accent', strokeWidth=3, enter='grow'),
            deck.text('rl', 760, 135, '半徑約800公里', 20, align='middle', fill='accent'),
            *deck.paragraph('m1', 60, 160, '熱帶氣旋集結於香港約800公里的範圍內，可能影響本港。', 24, max_width=520, t0=.4), SRC])

X = lambda v: 120 + v * 6.4
p = deck.page('ladder', '持續風速階梯', summary='3號：41至62；8號：63至117；10號：118或以上（持續風速，公里／小時）。')
axis = [N('axis', 'line', X(0), 470, x2=X(150), y2=470, stroke='border', strokeWidth=2)] + \
       [deck.text(f'tick{v}', X(v), 500, str(v), 16, align='middle', fill='muted') for v in (0, 41, 63, 118, 150)]
head = [deck.text('h3', 60, 90, '持續風速階梯（公里／小時）', 40, weight=700), deck.text('unit', X(150), 530, '公里／小時', 16, align='end', fill='muted')]
p.step('l-a', head + axis + [N('b3', 'rect', X(41), 380, w=X(62) - X(41), h=80, fill='accent', enter='grow'),
                             deck.text('l3', X(51.5), 370, '3號 41–62', 20, align='middle')])
p.step('l-b', add=[N('b8', 'rect', X(63), 300, w=X(117) - X(63), h=160, fill='hazard', enter='grow'),
                   deck.text('l8', X(90), 290, '8號 63–117', 20, align='middle')])
p.step('l-c', add=[N('b10', 'rect', X(118), 220, w=X(150) - X(118), h=240, fill='danger', enter='grow'),
                   deck.text('l10', X(134), 210, '10號 ≥118', 20, align='middle'), SRC])

p = deck.page('signal-8-9', '8號與9號信號', summary='8號信號按風向分西北、東北、西南、東南；9號表示烈風或暴風顯著加強。')
quad = [deck.text(f'q{i}', dx, dy, s, 26, parent='compass', align='middle', weight=700)
        for i, (dx, dy, s) in enumerate([(-150, -120, '8號西北'), (150, -120, '8號東北'), (-150, 150, '8號西南'), (150, 150, '8號東南')])]
cross = [N('vx', 'line', 0, -180, x2=0, y2=180, parent='compass', stroke='border'), N('hx', 'line', -260, 0, x2=260, y2=0, parent='compass', stroke='border')]
p.step('e-a', [deck.text('h4', 60, 90, '8號：按風向分四個信號', 40, weight=700), N('compass', 'group', 600, 340, scaleX=.6, scaleY=.6)] + cross + quad)
p.step('e-b', change={'compass': dict(scaleX=1, scaleY=1)},
       add=[deck.text('n9', 60, 600, '9號：烈風或暴風的風力現正或預料會顯著加強。', 24, fill='hazard', enter='rise'), SRC])

p = deck.page('sources', '資料來源')
p.step('z', [deck.text('h5', 60, 90, '資料來源', 40, weight=700),
             deck.text('r1', 60, 180, '香港天文台：熱帶氣旋警告信號（webdocs_2001_c.pdf）', 22),
             deck.text('r2', 60, 230, '香港天文台：二零二四熱帶氣旋，表1.4 熱帶氣旋警告信號的意義', 22),
             deck.text('r3', 60, 280, '香港天文台：發出3號和8號信號的參考指標', 22),
             *deck.paragraph('r4', 60, 360, '本簡報為 hihi-slides 的示範與回歸測試；數值照錄天文台公開資料，未經改動，使用前請以天文台最新資料為準。', 18, max_width=700, fill='muted')])

if __name__ == '__main__':
    output = Path(sys.argv[1] if len(sys.argv) > 1 else 'build/hk-tc-signals/public-deck/deck.json')
    print(deck.write(output))
    notes = output.parent.parent / 'source' / 'notes-source.json'
    if not notes.exists():
        notes.parent.mkdir(parents=True, exist_ok=True)
        notes.write_text(json.dumps(dict(schema='hihi-notes/1.0', deckId=deck.data['id'], revision=deck.data['revision'],
                                         notes={p.data['id']: 'Review the cited public HKO sources before presenting.' for p in deck.pages}),
                                    ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
