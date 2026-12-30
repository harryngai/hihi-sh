# ---
# name: browser_test.py
# description: Native browser controls/window/message-channel tests. File URL attempt recorded separately.
# version: "1.0.0"
# updated: "2026.12.30"
# ---
"""Native browser controls/window/message-channel tests. File URL attempt recorded separately.
Launcher injection is a documented environment fallback, never called a double-click pass.
"""
from pathlib import Path
import json,copy,sys,shutil,os
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parents[1];OUT=ROOT/'validation';PROOF=OUT/'proof';PROOF.mkdir(parents=True,exist_ok=True)
import os as _os,shutil as _shutil
# Browser: $CHROMIUM_EXECUTABLE, else chromium/chromium-browser on PATH, else Playwright's bundled Chromium.
CHROMIUM=_os.environ.get('CHROMIUM_EXECUTABLE') or _shutil.which('chromium') or _shutil.which('chromium-browser') or None
checks=[];errors=[];requests=[]
def check(name,condition,detail=''):
 checks.append({'name':name,'pass':bool(condition),'detail':detail});print(('PASS ' if condition else 'FAIL ')+name,flush=True)
def st(p):return p.evaluate('hihiSlidesDiagnostics()')
def loc(p):s=st(p);return s['activeKey'],s['page'],s['step']
def settle(p):p.wait_for_function('hihiSlidesDiagnostics().phase>=1',timeout=7000)
def key(p,k):p.keyboard.press(k);p.wait_for_timeout(70)
def browse(p,n,complete=True):
 p.locator(f'#slide-list button[data-page="{n}"]').click();p.locator('#go-complete').set_checked(complete);p.locator('#go-live').click();settle(p)
def choose(p,name):p.locator(f'#deck-list button[data-deck="{name}"]').click()
def import_file(p,path):p.locator('#deck-files').set_input_files(str(path));p.wait_for_timeout(160)
def inject(p):p.set_content((ROOT/'START.html').read_text(encoding='utf-8'));p.wait_for_timeout(70)
def observe(p):p.on('pageerror',lambda e:errors.append(str(e)));p.on('request',lambda r:requests.append(r.url))
welcome='welcome-to-hihi@1.0.0';cyber='cyber-risk-board@1.0.0';proof='length-proof-64@1.0.0'
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path=CHROMIUM,headless=True,args=['--no-sandbox','--disable-dev-shm-usage']);c=b.new_context(viewport={'width':1600,'height':1080},color_scheme='light');c.on('page',observe)
 p=c.new_page();launch=''
 try:p.goto((ROOT/'START.html').as_uri(),timeout=10000);p.wait_for_function('window.hihiSlidesDiagnostics');launch='NATIVE FILE LAUNCH PASS'
 except Exception as e:launch='FILE LAUNCH BLOCKED: '+str(e).split('\n')[0];p.close();p=c.new_page();inject(p)
 (OUT/'native-file-launch.txt').write_text(launch,encoding='utf-8')
 check('Empty reusable app boots without a fixed deck',st(p)['count']==0 and not p.locator('#open-audience').is_enabled())
 check('Runtime version and contract are independently declared',st(p)['version']=='2.3.0' and st(p)['contract']=='hihi-deck/1.0')
 import_file(p,ROOT/'examples/welcome.hihideck');check('Packed file imported privately',len(st(p)['library'])==1 and st(p)['activeKey'] is None)
 p.locator('#go-complete').uncheck();p.locator('#go-live').click();check('Explicit Go live activates deck',st(p)['activeKey']==welcome and st(p)['page']==0)
 key(p,'ArrowRight');check('Right arrow advances through real intermediate poses',st(p)['page']==1 and 0<st(p)['phase']<1)
 key(p,'ArrowDown');check('Down arrow enters next slide',st(p)['page']==2 and st(p)['step']==0)
 key(p,'ArrowRight');check('Next reveal stays within the logical page',st(p)['page']==2 and st(p)['step']==1)
 key(p,'ArrowUp');check('Up arrow reverses reveal',st(p)['page']==2 and st(p)['step']==0)
 key(p,'ArrowLeft');check('Left arrow returns to preceding slide',st(p)['page']==1)
 p.locator('[data-action=next]').click();key(p,'ArrowRight');check('Arrows work after a navigation-button click',st(p)['page']==2 and st(p)['step']==1)
 key(p,'PageDown');check('PageDown advances logical slide',st(p)['page']==3);key(p,'PageUp');check('PageUp reverses logical slide',st(p)['page']==2)
 key(p,'End');check('End reaches final complete page',st(p)['page']==9);key(p,'Home');check('Home returns to entry page',st(p)['page']==0)
 # Notes input and focus recovery.
 p.locator('#notes').fill('PRIVATE_SENTINEL_v5_DO_NOT_PUBLISH');prior=loc(p);key(p,'ArrowRight');check('Arrows in notes move caret, not slides',loc(p)==prior)
 key(p,'Escape');key(p,'ArrowRight');check('Escape restores slide keyboard focus',st(p)['page']==1)
 p.locator('#search').fill('p');prior=loc(p);key(p,'ArrowRight');check('Search field owns its arrow behavior',loc(p)==prior);p.locator('#search').fill('');key(p,'Escape')
 prior=loc(p);p.locator('#slide-list button[data-page="8"]').click();check('Private slide browse leaves output unchanged',loc(p)==prior and st(p)['browse']==8)
 p.locator('#go-live').click();check('Go live commits privately browsed page',st(p)['page']==8)
 # Native popup and MessageChannel transport. No mocked window.open in this main suite.
 with p.expect_popup() as popup:p.locator('#open-audience').click()
 a=popup.value;a.wait_for_function('window.hihiSlidesDiagnostics && hihiSlidesDiagnostics().count===10',timeout=8000)
 check('Actual audience popup loads public deck and state',st(a)['activeKey']==welcome and st(a)['page']==8 and st(a)['connected'])
 check('Audience DOM excludes private controls and note strings',a.locator('#notes').count()==0 and 'PRIVATE_SENTINEL_v5' not in a.content())
 a.locator('#stage').click();key(a,'ArrowLeft');p.wait_for_timeout(70);check('Focused audience arrow controls authoritative presenter',st(p)['page']==7 and st(a)['page']==7)
 a.locator('#stage').click();key(a,'PageUp');check('Audience PageUp works',st(p)['page']==6)
 prior=loc(p);import_file(p,ROOT/'examples/cyber-risk.hihideck');check('Second deck import does not replace live deck',len(st(p)['library'])==2 and loc(p)==prior)
 choose(p,cyber);check('Cross-deck private inspection does not switch output',st(p)['selectedKey']==cyber and st(a)['activeKey']==welcome)
 p.locator('#go-live').click();a.wait_for_function("hihiSlidesDiagnostics().activeKey==='cyber-risk-board@1.0.0'");check('Same audience window switches to a different deck',st(a)['count']==5 and st(p)['activeKey']==cyber)
 key(a,'ArrowRight');check('Audience arrows remain active after deck switch',st(p)['page']==1 and st(a)['page']==1)
 # Foreign notes do not attach to the wrong deck.
 p.locator('#notes-file').set_input_files(str(ROOT/'private/welcome.private-notes.json'));p.wait_for_timeout(70);check('Mismatched notes are rejected with explanation','must match' in p.locator('#note-status').inner_text())
 p.locator('#notes-file').set_input_files(str(ROOT/'private/cyber.private-notes.json'));p.wait_for_timeout(100);check('Explicit private note import succeeds','Notes imported privately' in p.locator('#note-status').inner_text())
 # Pack export is a real public download.
 with p.expect_download() as downloaded:p.locator('#download-deck').click()
 f=downloaded.value;out=PROOF/'roundtrip.hihideck';f.save_as(out);check('Export deck downloads valid JSON without notes',json.loads(out.read_text(encoding='utf-8'))['schema']=='hihi-deck/1.0' and 'PRIVATE_SENTINEL_v5' not in out.read_text(encoding='utf-8'))
 with p.expect_download() as downloaded:p.locator('#export-links button').filter(has_text='light PDF').click()
 pdf=downloaded.value;pdfout=PROOF/'downloaded-cyber.pdf';pdf.save_as(pdfout);check('Attached PDF button downloads actual PDF bytes',pdfout.read_bytes().startswith(b'%PDF-'))
 # Malformed and conflicting imports leave the live application usable.
 bad=json.loads((ROOT/'examples/welcome.hihideck').read_text(encoding='utf-8'));bad['renderer']='webgl/99'
 p.locator('#deck-files').set_input_files({'name':'bad.hihideck','mimeType':'application/json','buffer':json.dumps(bad).encode()});p.wait_for_timeout(100)
 check('Unsupported required renderer is rejected visibly','unsupported renderer' in p.locator('#import-status').inner_text() and st(p)['activeKey']==cyber)
 bad=json.loads((ROOT/'examples/welcome.hihideck').read_text(encoding='utf-8'));bad['title']='Conflicting same revision'
 p.locator('#deck-files').set_input_files({'name':'conflict.hihideck','mimeType':'application/json','buffer':json.dumps(bad).encode()});p.wait_for_timeout(100)
 check('Same identity/revision conflict is not silently overwritten','Increment revision' in p.locator('#import-status').inner_text() and len(st(p)['library'])==2)
 key(p,'Escape');key(p,'ArrowRight');check('Keyboard remains usable after rejected import',st(p)['page']==1 and st(p)['step']==1)
 # Alternate deck, animation, independent themes, labels attached to moving groups.
 choose(p,welcome);p.locator('#go-complete').uncheck();p.locator('#go-live').click();settle(p);key(p,'ArrowRight')
 phase=st(p)['phase'];p.locator('#audience-theme').select_option('dark');check('Theme switch retains active transition',st(p)['page']==1 and st(p)['phase']>=phase and st(p)['phase']<1)
 p.locator('#console-theme').select_option('light');check('Console appearance independent of audience appearance',p.locator('body.light').count()==1 and st(a)['theme']=='dark')
 settle(p);browse(p,4);p.locator('#tool').select_option('object');p.locator('#stage').click(position={'x':.79*p.locator('#stage').bounding_box()['width'],'y':.27*p.locator('#stage').bounding_box()['height']});check('Object highlight tool produces semantic selection',st(p)['highlight'] is not None)
 p.locator('#tool').select_option('pointer');bb=p.locator('#stage').bounding_box();p.mouse.move(bb['x']+bb['width']*.5,bb['y']+bb['height']*.5);p.wait_for_timeout(100)
 check('Pointer coordinates reach audience output',st(a)['pointer']['visible'] and abs(st(a)['pointer']['x']-.5)<.02)
 p.locator('#tool').select_option('pen');p.mouse.move(bb['x']+bb['width']*.25,bb['y']+bb['height']*.75);p.mouse.down();p.mouse.move(bb['x']+bb['width']*.7,bb['y']+bb['height']*.78,steps=9);p.mouse.up();p.wait_for_timeout(100)
 check('Ink is added as a slide-scoped overlay',st(p)['inkPaths']==1 and st(a)['inkPaths']==1);p.locator('[data-action=undo]').click();check('Undo ink works',st(p)['inkPaths']==0)
 p.locator('#tool').select_option('highlight');p.mouse.move(bb['x']+bb['width']*.2,bb['y']+bb['height']*.65);p.mouse.down();p.mouse.move(bb['x']+bb['width']*.7,bb['y']+bb['height']*.8,steps=5);p.mouse.up();check('Area highlight creates a rectangle','rect' in (st(p)['highlight'] or {}));p.locator('[data-action=clear]').click();check('Clear removes live markings',st(p)['highlight'] is None and not st(p)['pointer']['visible'])
 p.locator('#tool').select_option('interact');key(p,'ArrowRight');p.locator('#pause').click();phase=st(p)['phase'];p.wait_for_timeout(200);check('Pause holds motion phase',st(p)['paused'] and abs(st(p)['phase']-phase)<.001);p.locator('#pause').click();settle(p);check('Resume reaches exact destination',st(p)['phase']==1)
 p.locator('#blank').click();a.wait_for_function('hihiSlidesDiagnostics().blackout');check('Blackout synchronized',st(a)['blackout']);p.locator('#blank').click();a.wait_for_function('!hihiSlidesDiagnostics().blackout');check('Restore output synchronized',not st(a)['blackout'])
 # Audience reload recovers its current live deck through native Blob reload.
 a.reload();a.wait_for_function("window.hihiSlidesDiagnostics && hihiSlidesDiagnostics().connected && hihiSlidesDiagnostics().activeKey==='welcome-to-hihi@1.0.0'",timeout=10000);check('Audience reload restores current accepted state',st(a)['page']==st(p)['page'])
 # Two distinct audience outputs share authority.
 with p.expect_popup() as popup:p.locator('#open-audience').click()
 a2=popup.value;a2.wait_for_function('window.hihiSlidesDiagnostics && hihiSlidesDiagnostics().count===10');key(a2,'PageDown');p.wait_for_timeout(100);check('Two native outputs remain on same logical state',loc(a)==loc(a2)==loc(p));a2.close();p.wait_for_timeout(900);check('Closing one output leaves other output connected',st(p)['outputs']==1)
 # Long-deck import and end navigation.
 import_file(p,ROOT/'tests/fixture-64.hihideck');choose(p,proof);p.locator('#go-live').click();key(p,'End');a.wait_for_function('hihiSlidesDiagnostics().page===63',timeout=3000);check('64-page deck reaches final page without truncation',st(p)['count']==64 and st(p)['page']==63 and st(a)['page']==63)
 p.locator('#search').fill('Page 57');check('Late-page search is not capped',p.locator('#slide-list button:visible').count()==1);p.locator('#slide-list button:visible').click();prior=st(p)['page'];p.locator('#go-live').click();check('Direct late-page Go live does not play earlier pages',prior==63 and st(p)['page']==56)
 choose(p,welcome);p.locator('#go-live').click();choose(p,proof);p.locator('#remove-deck').click();check('Remove a nonlive deck without altering live output',proof not in st(p)['library'] and st(p)['activeKey']==welcome)
 choose(p,welcome);p.locator('#remove-deck').click();check('Removing a live deck requires deliberate switch first','This deck is live' in p.locator('#notice').inner_text())
 # Native directory picker path on an independent blank app; resolves relative PDF assets.
 f=c.new_page();inject(f);f.locator('#folder-files').set_input_files(str(ROOT/'examples/welcome'));f.wait_for_timeout(200);check('Folder import resolves local assets without fetch',len(st(f)['library'])==1 and 'Imported 1 deck' in f.locator('#import-status').inner_text());f.locator('#go-live').click();check('Imported-folder deck presents normally',st(f)['count']==10)
 # Unsupported private fields rejected before rendering.
 bad=json.loads((ROOT/'examples/welcome.hihideck').read_text(encoding='utf-8'));bad['notes']={'p01':'secret'};f.locator('#deck-files').set_input_files({'name':'private.hihideck','mimeType':'application/json','buffer':json.dumps(bad).encode()});f.wait_for_timeout(80);check('Public deck importer rejects private note fields','unsupported field notes' in f.locator('#import-status').inner_text())
 # User gestures and storage refusal: explicit fault injection, separate from native tests.
 f.evaluate('window.open=()=>null');f.locator('#open-audience').click();check('Injected popup blocker yields retry guidance','blocked' in f.locator('#notice').inner_text().lower())
 f.evaluate("()=>{document.documentElement.requestFullscreen=()=>Promise.reject(new Error('denied'));return true;}");f.locator('#fullscreen').click();f.wait_for_timeout(70);check('Injected fullscreen refusal yields fallback','refused' in f.locator('#notice').inner_text().lower())
 f.evaluate("Object.defineProperty(window,'localStorage',{get(){throw Error('denied')}})");f.locator('#notes').fill('unsaved');f.locator('#save-notes').click();check('Storage refusal preserves note-download fallback','storage unavailable' in f.locator('#note-status').inner_text().lower())
 # Actual note download keeps correct deck identity.
 choose(p,welcome)
 with p.expect_download() as dl:p.locator('#export-notes').click()
 nout=PROOF/'notes.json';dl.value.save_as(nout);nd=json.loads(nout.read_text(encoding='utf-8'));check('Private note backup remains deck/revision-scoped',nd['schema']=='hihi-notes/1.0' and nd['deckId']=='welcome-to-hihi')
 # Mobile-sized self-paced player retains motion and controls. No physical phone claim.
 v=c.new_page(viewport={'width':390,'height':844}) if False else c.new_page();v.set_viewport_size({'width':390,'height':844});v.set_content((ROOT/'examples/WELCOME-VIEWER.html').read_text(encoding='utf-8'));v.wait_for_timeout(90)
 key(v,'ArrowRight');check('Mobile-sized viewer keeps intermediate motion',st(v)['page']==1 and 0<st(v)['phase']<1);check('Mobile viewer has no horizontal page overflow',v.evaluate('document.documentElement.scrollWidth<=innerWidth+1'))
 v.emulate_media(reduced_motion='reduce');key(v,'ArrowRight');check('System reduced motion selects nonspatial dissolve',st(v)['motion']=='gentle' and v.locator('[data-node-id^="out-"]').count()>0)
 v.locator('#settings-toggle').click();v.locator('#quality').select_option('minimal');v.locator('#motion').select_option('full');v.locator('#settings-toggle').click();key(v,'ArrowRight');check('Minimal rendering does not disable explicit full motion',st(v)['motion']=='full' and st(v)['quality']=='minimal' and st(v)['phase']<1)
 # Keyboard button activation should not also perform global Next.
 browse(p,0);p.locator('[data-action=next]').focus();key(p,'Enter');check('Enter on a navigation button advances once, not twice',st(p)['page']==1)
 p.locator('#console-theme').select_option('dark');p.locator('#audience-theme').select_option('light');browse(p,4);settle(a)
 p.screenshot(path=str(PROOF/'presenter-library.png'),full_page=True);a.screenshot(path=str(PROOF/'audience.png'));v.screenshot(path=str(PROOF/'mobile-viewer.png'),full_page=True)
 # Check group/label attachment in actual SVG at mid-transition.
 key(p,'PageDown');p.wait_for_timeout(100)
 check('Nested label stays parented during motion',p.locator('#live [data-node-id="anchor-caption"]').evaluate('(el)=>el.parentElement.dataset.nodeId')=='anchor')
 check('No HTTP(S) requests made by offline app',not any(u.startswith(('http://','https://')) for u in requests),str([u for u in requests if u.startswith('http')]))
 check('No unhandled application errors',not errors,str(errors))
 for win in [p,f]:win.on('dialog',lambda d:d.accept())
 b.close()
report={'passed':sum(x['pass'] for x in checks),'failed':sum(not x['pass'] for x in checks),'checks':checks,'errors':errors,'requests':requests,'launch':launch,'scope':'Launcher was injected only when native file navigation was blocked. Actual popup, Blob load/reload, MessageChannel, key events, file/folder inputs, and downloads used native Chromium APIs. Popup/fullscreen/storage refusal cases explicitly injected. Not physical Safari/iPhone or actual second display.'}
(OUT/'browser-results.json').write_text(json.dumps(report,indent=2),encoding='utf-8');print(json.dumps({'passed':report['passed'],'failed':report['failed']}));sys.exit(bool(report['failed']))
