#!/usr/bin/env python3
# ---
# name: one_file_browser.py
# description: One-file deck: viewer slideshow (fullscreen with idle-hidden controls) and presenter mode from the same file.
# version: "1.0.0"
# updated: "2026.12.30"
# ---
"""One-file deck: viewer slideshow (fullscreen with idle-hidden controls) and presenter mode from the same file."""
from pathlib import Path
import json, subprocess, sys, tempfile
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
import os as _os,shutil as _shutil
# Browser: $CHROMIUM_EXECUTABLE, else chromium/chromium-browser on PATH, else Playwright's bundled Chromium.
CHROMIUM=_os.environ.get('CHROMIUM_EXECUTABLE') or _shutil.which('chromium') or _shutil.which('chromium-browser') or None
OUT = ROOT / 'validation'
OUT.mkdir(parents=True, exist_ok=True)
KEY = 'welcome-to-hihi@1.0.0'
checks, errors = [], []


def check(name, ok):
    checks.append({'name': name, 'ok': bool(ok)})
    print(('PASS ' if ok else 'FAIL ') + name)


def st(p):
    return p.evaluate('hihiSlidesDiagnostics()')


with tempfile.TemporaryDirectory() as tmp:
    page = Path(tmp) / 'welcome.html'
    subprocess.run([sys.executable, str(ROOT / 'sdk/build_app.py'), '--viewer', str(ROOT / 'examples/welcome.hihideck'),
                    '--out', str(page)], check=True, stdout=subprocess.DEVNULL)
    with sync_playwright() as pw:
        b = pw.chromium.launch(executable_path=CHROMIUM, headless=True, args=['--no-sandbox','--disable-dev-shm-usage'])
        p = b.new_page(viewport={'width': 1280, 'height': 800})
        p.on('pageerror', lambda e: errors.append(str(e)))
        p.goto(page.as_uri())
        p.wait_for_function('window.hihiSlidesDiagnostics && hihiSlidesDiagnostics().count===10')
        check('Page title is the deck title', p.title() == 'One system. Many stories.')
        check('Viewer shows the presenter-mode button', p.locator('#presenter-mode').is_visible())

        p.locator('#fullscreen').click()
        p.wait_for_function("document.body.classList.contains('slideshow')", timeout=5000)
        check('Slideshow stage fills the screen width', abs(p.locator('#stage').bounding_box()['width'] - 1280) < 2)
        p.wait_for_timeout(2700)
        check('Slideshow controls hide when idle',
              p.evaluate("document.body.classList.contains('output-ui-idle')") and not p.locator('.viewer-controls').is_visible())
        p.mouse.move(400, 300)
        p.mouse.move(420, 320)
        p.wait_for_timeout(250)
        check('Pointer movement shows the controls', p.locator('.viewer-controls').is_visible())
        p.evaluate('document.exitFullscreen()')
        p.wait_for_function("!document.body.classList.contains('slideshow')", timeout=5000)
        check('Leaving fullscreen restores the page layout', p.locator('.viewer-controls').is_visible())

        p.locator('#presenter-mode').click()
        p.wait_for_function("window.hihiSlidesDiagnostics && hihiSlidesDiagnostics().role==='presenter'", timeout=8000)
        check('Presenter mode opens with this deck live', st(p)['activeKey'] == KEY)
        check('The deck is already in the presenter library', p.locator(f'#deck-list button[data-deck="{KEY}"]').count() == 1)
        with p.expect_popup() as pop:
            p.locator('#open-audience').click()
        a = pop.value
        a.wait_for_function('window.hihiSlidesDiagnostics && hihiSlidesDiagnostics().connected && hihiSlidesDiagnostics().count===10',
                            timeout=8000)
        check('Audience window connects from presenter mode', st(a)['activeKey'] == KEY)
        before = st(a)['page']
        p.locator('#stage').click()
        p.keyboard.press('PageDown')
        a.wait_for_function(f'hihiSlidesDiagnostics().page!=={before}', timeout=5000)
        check('Presenter navigation drives the audience', st(a)['page'] == before + 1)
        check('No page errors', not errors)
        b.close()

result = {'passed': sum(c['ok'] for c in checks), 'failed': sum(not c['ok'] for c in checks), 'checks': checks, 'errors': errors}
OUT.mkdir(parents=True,exist_ok=True)
(OUT / 'one-file-browser.json').write_text(json.dumps(result, indent=2) + '\n',encoding='utf-8')
print(json.dumps({'passed': result['passed'], 'failed': result['failed']}))
sys.exit(0 if checks and not result['failed'] else 1)
