#!/usr/bin/env python3
# ---
# name: effects_browser.py
# description: Renderer 1.1 effects in a real browser: gradients, glow filter and stroke tracing, start to finish.
# version: "1.0.0"
# updated: "2026.12.30"
# ---
"""Renderer 1.1 effects in a real browser: gradients, glow filter and stroke tracing, start to finish."""
from pathlib import Path
import json, subprocess, sys, tempfile
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
import os as _os,shutil as _shutil
# Browser: $CHROMIUM_EXECUTABLE, else chromium/chromium-browser on PATH, else Playwright's bundled Chromium.
CHROMIUM=_os.environ.get('CHROMIUM_EXECUTABLE') or _shutil.which('chromium') or _shutil.which('chromium-browser') or None
OUT = ROOT / 'validation'
OUT.mkdir(parents=True, exist_ok=True)
checks, errors = [], []


def check(name, ok):
    checks.append({'name': name, 'ok': bool(ok)})
    print(('PASS ' if ok else 'FAIL ') + name)


def attr(p, node, name):
    return p.evaluate(f'document.querySelector(\'#live [data-node-id="{node}"]\')?.getAttribute("{name}")')


with tempfile.TemporaryDirectory() as tmp:
    page = Path(tmp) / 'effects.html'
    subprocess.run([sys.executable, str(ROOT / 'sdk/build_app.py'), '--viewer', str(ROOT / 'tests/fixture-effects.hihideck'),
                    '--out', str(page)], check=True, stdout=subprocess.DEVNULL)
    with sync_playwright() as pw:
        b = pw.chromium.launch(executable_path=CHROMIUM, headless=True, args=['--no-sandbox','--disable-dev-shm-usage'])
        p = b.new_page(viewport={'width': 1280, 'height': 800})
        p.on('pageerror', lambda e: errors.append(str(e)))
        p.goto(page.as_uri())
        p.wait_for_function('window.hihiSlidesDiagnostics && hihiSlidesDiagnostics().count===1')
        check('Linear gradient fills the panel', (attr(p, 'panel', 'fill') or '').startswith('url(#'))
        check('Radial gradient fills the orb', p.locator('#live defs radialGradient').count() == 1)
        check('Glow filter is attached', (attr(p, 'orb', 'filter') or '').startswith('url(#'))
        check('Line starts untraced', attr(p, 'link', 'stroke-dashoffset') == '1')
        p.locator('#stage').click()
        p.keyboard.press('ArrowRight')
        p.wait_for_timeout(2200)
        check('Line is fully traced in the complete state', float(attr(p, 'link', 'stroke-dashoffset')) == 0)
        check('Traced-in path ends fully drawn, with no dash left', attr(p, 'wave', 'stroke-dasharray') is None)
        check('Glow grows to its complete radius', p.evaluate('document.querySelector("#live filter feGaussianBlur").getAttribute("stdDeviation")') == '7')
        check('Gradient IDs are unique per SVG', p.evaluate('new Set([...document.querySelectorAll("defs > *")].map(e=>e.id)).size===document.querySelectorAll("defs > *").length'))
        p.screenshot(path=str(OUT / 'proof' / 'effects-complete.png'))
        check('No page errors', not errors)
        b.close()

result = {'passed': sum(c['ok'] for c in checks), 'failed': sum(not c['ok'] for c in checks), 'checks': checks, 'errors': errors}
(OUT / 'effects-browser.json').write_text(json.dumps(result, indent=2) + '\n',encoding='utf-8')
print(json.dumps({'passed': result['passed'], 'failed': result['failed']}))
sys.exit(0 if checks and not result['failed'] else 1)
