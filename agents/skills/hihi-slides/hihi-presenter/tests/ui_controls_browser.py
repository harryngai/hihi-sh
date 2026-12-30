# ---
# name: ui_controls_browser.py
# description: Targeted audience auto-hide and live-page selector regression checks.
# version: "1.0.0"
# updated: "2026.12.30"
# ---
"""Targeted audience auto-hide and live-page selector regression checks.
The launcher is injected into a blank Chromium document due the environment's
file navigation policy. Audience windows and message channels are native Blob
windows. Keyboard, mouse, selection and touch actions use Playwright input.
A requested fullscreen operation is headless only, never a physical display test.
"""
from pathlib import Path
import json,sys
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parents[1];OUT=ROOT/'validation';PROOF=OUT/'proof';PROOF.mkdir(parents=True,exist_ok=True)
import os as _os,shutil as _shutil
# Browser: $CHROMIUM_EXECUTABLE, else chromium/chromium-browser on PATH, else Playwright's bundled Chromium.
CHROMIUM=_os.environ.get('CHROMIUM_EXECUTABLE') or _shutil.which('chromium') or _shutil.which('chromium-browser') or None
checks=[];errors=[]
def check(name,value,detail=None):
 checks.append({'name':name,'pass':bool(value),'detail':detail});print(('PASS ' if value else 'FAIL ')+name,flush=True)
def st(p):return p.evaluate('hihiSlidesDiagnostics()')
def hidden(p):return p.locator('#audience-controls').evaluate("e=>getComputedStyle(e).visibility==='hidden'&&Number(getComputedStyle(e).opacity)===0&&getComputedStyle(e).pointerEvents==='none'")
def wait_hidden(p):p.wait_for_function("getComputedStyle(document.getElementById('audience-controls')).visibility==='hidden'",timeout=5000)
def choose(p,key):p.locator(f'#deck-list button[data-deck="{key}"]').click()
def open_audience(p):
 with p.expect_popup() as pop:p.locator('#open-audience').click()
 a=pop.value;a.wait_for_function('window.hihiSlidesDiagnostics && hihiSlidesDiagnostics().connected && hihiSlidesDiagnostics().count>0',timeout=7000);return a
welcome='welcome-to-hihi@1.0.0';cyber='cyber-risk-board@1.0.0';length='length-proof-64@1.0.0'
with sync_playwright() as pw:
 browser=pw.chromium.launch(executable_path=CHROMIUM,headless=True,args=['--no-sandbox','--disable-dev-shm-usage'])
 c=browser.new_context(viewport={'width':1600,'height':1000},has_touch=True)
 c.on('page',lambda p:p.on('pageerror',lambda e:errors.append(str(e))))
 c.set_default_timeout(7000)
 p=c.new_page();p.set_content((ROOT/'START.html').read_text(encoding='utf-8'))
 check('Live slide selector is disabled before a deck goes live',p.locator('#live-jump').is_disabled())
 p.locator('#deck-files').set_input_files([str(ROOT/'examples/welcome.hihideck'),str(ROOT/'examples/cyber-risk.hihideck'),str(ROOT/'tests/fixture-64.hihideck')])
 check('Private import alone does not enable or populate live selection',p.locator('#live-jump').is_disabled() and p.locator('#live-jump option').count()==1)
 p.locator('#go-live').click()
 check('Live selector lists all numbered pages and titles',p.locator('#live-jump option').count()==10 and '1 / 10' in p.locator('#live-jump option').first.inner_text() and not p.locator('#live-jump').is_disabled())
 check('Selector sits in the live transport bar',p.locator('#transport #live-jump').count()==1)
 a=open_audience(p)
 check('Connected audience initially exposes its controls',a.locator('#audience-controls').is_visible())
 a.mouse.move(500,450);wait_hidden(a)
 check('Stationary pointer over the slide no longer pins the banner',hidden(a) and a.evaluate("document.body.matches(':hover')"))
 check('Idle controls cannot intercept clicks and the cursor is hidden',a.locator('#stage').evaluate("e=>getComputedStyle(e).cursor==='none'") and a.locator('#audience-controls').get_attribute('aria-hidden')=='true')
 a.mouse.move(502,452)
 check('Pointer movement restores the controls',a.locator('#audience-controls').is_visible() and st(a)['audienceControls']['visible'])
 a.mouse.move(508,455);a.wait_for_timeout(1400);a.mouse.move(512,458);a.wait_for_timeout(1400)
 check('Continued movement restarts the idle countdown',a.locator('#audience-controls').is_visible())
 wait_hidden(a);a.screenshot(path=str(PROOF/'audience-clean.png'))
 a.wait_for_timeout(1800)
 check('Repeated link heartbeats do not wake hidden controls',hidden(a) and st(a)['connected'])
 # Pointer can rest over a button without creating an indefinite hover pin.
 a.mouse.move(515,459);box=a.locator('#output-fullscreen').bounding_box();a.mouse.move(box['x']+box['width']/2,box['y']+box['height']/2);wait_hidden(a)
 check('A stationary pointer over Fullscreen also expires',hidden(a))
 a.mouse.move(520,460);a.locator('#output-fullscreen').click();a.wait_for_timeout(400)
 headless_fullscreen=a.evaluate('!!document.fullscreenElement')
 wait_hidden(a)
 check('Clicking Fullscreen does not leave pointer focus pinning the toolbar',hidden(a),{'headlessFullscreenAccepted':headless_fullscreen})
 if headless_fullscreen:a.evaluate('document.exitFullscreen()');wait_hidden(a)
 # Hidden controls remain accessible to keyboard users.
 a.locator('#stage').focus();a.keyboard.press('Tab');a.wait_for_timeout(100)
 check('Tab reveals controls and focuses Fullscreen',a.locator('#output-fullscreen').evaluate('e=>e===document.activeElement') and not hidden(a))
 a.wait_for_timeout(2800)
 check('Controls stay visible while their keyboard focus is active',a.locator('#audience-controls').is_visible() and st(a)['audienceControls']['keyboardFocus'])
 a.keyboard.press('Escape');a.wait_for_timeout(250)
 check('Escape clears controls and returns focus to the slide',hidden(a) and a.locator('#stage').evaluate('e=>e===document.activeElement'))
 before=st(p)['navId'];a.keyboard.press('ArrowRight');p.wait_for_timeout(160)
 check('Audience arrows still work while controls are hidden',st(p)['navId']==before+1 and hidden(a))
 a.touchscreen.tap(160,180);a.wait_for_timeout(100)
 check('Touch wakes the controls without relying on sticky hover',a.locator('#audience-controls').is_visible());wait_hidden(a)
 check('Controls hide again after touch stops',hidden(a))
 # A reduced-motion UI does not animate its own fade, without disabling slides.
 a.emulate_media(reduced_motion='reduce');a.mouse.move(550,490);a.wait_for_timeout(30)
 check('Reduced-motion preference removes the toolbar fade',a.locator('#audience-controls').evaluate("e=>getComputedStyle(e).transitionDuration==='0s'"));wait_hidden(a);a.emulate_media(reduced_motion='no-preference')
 # Use the live picker while another deck is being inspected.
 choose(p,cyber);p.locator('#slide-list button[data-page="3"]').click();before=st(p)
 check('Inspecting another deck leaves the live picker on the active deck',p.locator('#live-jump option').count()==10 and st(p)['activeKey']==welcome)
 p.locator('#live-jump').select_option('2');a.wait_for_function('hihiSlidesDiagnostics().page===2 && hihiSlidesDiagnostics().step===1')
 after=st(p)
 check('Live selection jumps directly to the complete page on every output',after['page']==2 and after['step']==1 and after['navId']==before['navId']+1 and st(a)['activeKey']==welcome)
 check('Live jump preserves privately selected deck, page, and notes context',after['selectedKey']==before['selectedKey'] and after['browse']==before['browse'] and 'Private preview' in p.locator('#note-context').inner_text())
 # Arrow navigation keeps the selector current, including reveals.
 p.locator('#stage').focus();p.keyboard.press('ArrowLeft');p.wait_for_timeout(90)
 check('Previous reveal leaves the logical slide selection unchanged',st(p)['page']==2 and st(p)['step']==0 and p.locator('#live-jump').input_value()=='2')
 p.keyboard.press('ArrowLeft');p.wait_for_timeout(90)
 check('Cross-page arrow navigation updates the selector',st(p)['page']==1 and p.locator('#live-jump').input_value()=='1')
 a.keyboard.press('PageDown');p.wait_for_timeout(90)
 check('Audience-originated navigation updates the live selector too',st(p)['page']==2 and p.locator('#live-jump').input_value()=='2')
 # Keyboard arrows belong to the select while it owns focus (no double advance).
 p.locator('#live-jump').focus();n=st(p)['navId'];p.keyboard.press('ArrowDown');p.wait_for_timeout(100)
 check('Arrow within selector changes at most one destination, not an extra reveal',st(p)['navId']==n+1 and st(p)['page']==3 and p.locator('#live-jump').evaluate('e=>e===document.activeElement'))
 p.keyboard.press('Escape');p.keyboard.press('ArrowRight');p.wait_for_timeout(90)
 check('Escape from selector restores ordinary slide-arrow navigation',st(p)['page']==4 and p.locator('#stage').evaluate('e=>e===document.activeElement'))
 # Preserve native mouse selection behavior (change is the public DOM event).
 p.locator('#live-jump').dispatch_event('pointerdown',{'pointerType':'mouse'});p.locator('#live-jump').select_option('0')
 check('Pointer selection returns focus to live slide',p.locator('#stage').evaluate('e=>e===document.activeElement'))
 # New live deck rebuilds its own choices; selection alone never activates it.
 p.locator('#go-live').click();a.wait_for_function("hihiSlidesDiagnostics().activeKey==='cyber-risk-board@1.0.0'")
 check('Switching live deck replaces options with that deck\'s five pages',p.locator('#live-jump option').count()==5 and p.locator('#live-jump').input_value()=='3')
 choose(p,length);p.locator('#go-live').click();a.wait_for_function('hihiSlidesDiagnostics().count===64')
 p.locator('#live-jump').select_option('63');a.wait_for_function('hihiSlidesDiagnostics().page===63')
 check('No short-deck cap: selector reaches page 64',p.locator('#live-jump option').count()==64 and st(a)['page']==63 and st(p)['page']==63)
 p.locator('#live-jump').select_option('56');a.wait_for_function('hihiSlidesDiagnostics().page===56')
 check('A late-page jump remains synchronized',st(p)['page']==56 and p.locator('#live-jump').input_value()=='56')
 # Roundtrip back to normal five-page content; long title and phone-sized layout.
 choose(p,cyber);p.locator('#go-live').click();p.locator('#live-jump').select_option('1');a.wait_for_timeout(1500)
 p.set_viewport_size({'width':1600,'height':1000});p.screenshot(path=str(PROOF/'presenter-live-selector.png'),full_page=True)
 p.locator('#transport').screenshot(path=str(PROOF/'live-transport-detail.png'))
 for width in [390,800,1250,1600]:
  p.set_viewport_size({'width':width,'height':1000});p.wait_for_timeout(60)
  ok=p.locator('#live-jump').evaluate('e=>{const r=e.getBoundingClientRect();return r.width>100&&r.left>=0&&r.right<=innerWidth+1}')
  check(f'Live selector remains within viewport at {width}px',ok)
 p.set_viewport_size({'width':390,'height':844});p.screenshot(path=str(PROOF/'presenter-mobile-selector.png'),full_page=True)
 # Repeated navigation does not keep the audience banner alive.
 a.mouse.move(20,20);wait_hidden(a);p.locator('#live-jump').select_option('4');a.wait_for_timeout(200)
 check('Presenter selection does not unnecessarily reveal audience chrome',hidden(a) and st(a)['page']==4)
 # Reload uses the actual connection handshake, then idle policy starts anew.
 a.reload();a.wait_for_function('window.hihiSlidesDiagnostics && hihiSlidesDiagnostics().connected && hihiSlidesDiagnostics().count===5',timeout=8000);wait_hidden(a)
 check('A reloaded audience reconnects and returns to normal auto-hide',hidden(a) and st(a)['page']==4)
 # Closing the real host is safer than monkeypatching all MessagePorts in an
 # instrumentation context. This exercises an actual disconnected output.
 print('TRACE closing presenter',flush=True)
 p.close(run_before_unload=False)
 print('TRACE bringing audience front',flush=True)
 a.bring_to_front()
 print('TRACE waiting disconnect',flush=True)
 a.wait_for_function('!hihiSlidesDiagnostics().connected',polling=200,timeout=16000)
 print('TRACE disconnected',flush=True)
 a.wait_for_timeout(2600)
 check('A connection-loss warning and Retry never auto-hide',a.locator('#retry-connection').is_visible() and a.locator('#audience-controls').is_visible())
 check('No unhandled UI exceptions',not errors,errors)
 print('TRACE close browser',flush=True)
 browser.close()
 print('TRACE browser closed',flush=True)
result={'passed':sum(t['pass'] for t in checks),'failed':sum(not t['pass'] for t in checks),'checks':checks,'errors':errors,'scope':'Injected unchanged Chromium launcher; real Blob audience, MessageChannel and browser input; actual audience reload and presenter closure. Headless fullscreen, not macOS or a physical display. Not direct file launch or Safari.'}
(OUT/'ui-controls-results.json').write_text(json.dumps(result,indent=2),encoding='utf-8');print(json.dumps({'passed':result['passed'],'failed':result['failed']}));sys.exit(bool(result['failed']))
