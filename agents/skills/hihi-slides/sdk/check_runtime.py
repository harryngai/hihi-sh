#!/usr/bin/env python3
# ---
# name: check_runtime.py
# description: Check the exact released app against the skill's pinned runtime.lock.json.
# version: "1.0.0"
# updated: "2026.12.30"
# ---
"""Check the exact released app against the skill's pinned runtime.lock.json.

  python3 sdk/check_runtime.py hihi-presenter [--start /path/to/project/START.html ...]

Read-only. Does not install, patch, update or execute the presenter. Also checks that the
skill's own copies of the contract, SDK and contract reference are identical to the
presenter's (they are duplicated so commands work from either folder), and that each
--start file is an unchanged copy of the pinned START.html.
"""
import argparse,hashlib,json,sys
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
# Skill-level copy -> file inside the presenter release. Both sides must be byte-identical.
SYNCED={'runtime.lock.json':'runtime.lock.json','contracts/contract.mjs':'contracts/contract.mjs',
 'contracts/deck.schema.json':'contracts/deck.schema.json','contracts/notes.schema.json':'contracts/notes.schema.json',
 'sdk/deck.mjs':'sdk/deck.mjs','sdk/export_deck.py':'sdk/export_deck.py','references/deck-contract.md':'docs/CONTRACT.md',
 'references/runtime-boundary.md':'docs/ARCHITECTURE.md'}
sha=lambda f:hashlib.sha256(f.read_bytes()).hexdigest()
p=argparse.ArgumentParser(description=__doc__,formatter_class=argparse.RawDescriptionHelpFormatter)
p.add_argument('presenter',type=Path);p.add_argument('--start',type=Path,action='append',default=[],help='a copied START.html to compare with the lock')
a=p.parse_args()
lock=json.loads((ROOT/'runtime.lock.json').read_text(encoding='utf-8'));errors=[]
for rel,expected in lock['sha256'].items():
 file=a.presenter/rel
 if not file.is_file():errors.append('missing: '+rel)
 elif sha(file)!=expected:errors.append('different release or modified file: '+rel)
for mine,theirs in SYNCED.items():
 if not (ROOT/mine).is_file():errors.append(f'missing skill copy: {mine}')
 elif (a.presenter/theirs).is_file() and sha(ROOT/mine)!=sha(a.presenter/theirs):
  errors.append(f'skill copy {mine} differs from presenter {theirs}; copy the presenter file over it')
for start in a.start:
 if not start.is_file():errors.append(f'missing: {start}')
 elif sha(start)!=lock['sha256']['START.html']:errors.append(f'{start} is not the pinned START.html; copy hihi-presenter/START.html unchanged')
print(json.dumps({'app':lock['app'],'version':lock['version'],'compatible_contract':lock['contract'],'passed':not errors,'checked_files':len(lock['sha256']),'synced_copies':len(SYNCED),'start_copies':len(a.start),'errors':errors},indent=2));sys.exit(bool(errors))
