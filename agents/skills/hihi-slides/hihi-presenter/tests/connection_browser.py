# ---
# name: connection_browser.py
# description: Targeted connection regression. This simulates a file URL serializer only;.
# version: "1.0.0"
# updated: "2026.12.30"
# ---
"""Targeted connection regression. This simulates a file URL serializer only;
actual Window.origin, popup creation, MessageChannel, and navigation stay native.
This is NOT a physical file-launch or Safari test.
Use --baseline ../path/to/v1.0.0/START.html to record the old failure too.
"""
from pathlib import Path
import argparse,json
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parents[1]
import os as _os,shutil as _shutil
# Browser: $CHROMIUM_EXECUTABLE, else chromium/chromium-browser on PATH, else Playwright's bundled Chromium.
CHROMIUM=_os.environ.get('CHROMIUM_EXECUTABLE') or _shutil.which('chromium') or _shutil.which('chromium-browser') or None
OUT=ROOT/'validation';OUT.mkdir(parents=True,exist_ok=True);checks=[];errors=[]
p=argparse.ArgumentParser();p.add_argument('--baseline',type=Path);args=p.parse_args()
def check(name,value,detail=None):
 checks.append({'name':name,'pass':bool(value),'detail':detail});print(('PASS ' if value else 'FAIL ')+name,flush=True)
def simulated_file(html):
 # Test-only lexical replacement. Native browser Window.origin remains "null".
 return html.replace('(()=>{"use strict";\n','(()=>{"use strict";\nconst location={origin:"file://",protocol:"file:"};\n',1)
def st(p):return p.evaluate('hihiSlidesDiagnostics()')
def load(c,html):
 p=c.new_page();p.set_content(html);p.locator('#deck-files').set_input_files(str(ROOT/'examples/welcome.hihideck'));p.locator('#go-live').click();return p
with sync_playwright() as pw:
 browser=pw.chromium.launch(executable_path=CHROMIUM,headless=True,args=['--no-sandbox','--disable-dev-shm-usage'])
 if args.baseline:
  c=browser.new_context();old=load(c,simulated_file(args.baseline.read_text(encoding='utf-8')));
  with old.expect_popup() as pop:old.locator('#open-audience').click()
  a=pop.value;a.wait_for_timeout(1600)
  check('Baseline reproduces zero-slide output for file:// URL versus null messaging origin',st(a)['count']==0 and not st(a)['connected'],{'audience':st(a)['count'],'status':a.locator('#connection').inner_text()})
  c.close()
 c=browser.new_context(viewport={'width':1500,'height':1000});c.on('page',lambda p:p.on('pageerror',lambda e:errors.append(str(e))))
 c.add_init_script("window.addEventListener('message',e=>{if(window.__testBlockHost&&e.data?.ns==='hihi-presenter/1.0')e.stopImmediatePropagation()},true);")
 host=load(c,simulated_file((ROOT/'START.html').read_text(encoding='utf-8')))
 check('Fixture keeps URL origin file:// and real global origin null',host.evaluate('hihiConnectionDiagnostics().urlOrigin')=='file://' and host.evaluate('window.origin')=='null')
 with host.expect_popup() as pop:host.locator('#open-audience').click()
 audience=pop.value;audience.wait_for_function('window.hihiSlidesDiagnostics && hihiSlidesDiagnostics().connected && hihiSlidesDiagnostics().count===10',timeout=7000)
 check('Patched output establishes channel and receives actual deck',st(audience)['count']==10 and st(host)['outputs']==1)
 audience.locator('#stage').click();audience.keyboard.press('ArrowRight');host.wait_for_timeout(120)
 check('Audience arrow keys command presenter in mismatch fixture',st(host)['page']==1 and st(audience)['page']==1)
 host.locator('#stage').click();host.keyboard.press('ArrowRight');audience.wait_for_timeout(120)
 check('Presenter arrow keys still drive output with motion',st(audience)['page']==2 and st(audience)['phase']<1)
 audience.reload();audience.wait_for_function('window.hihiSlidesDiagnostics && hihiSlidesDiagnostics().connected && hihiSlidesDiagnostics().count===10',timeout=7000)
 check('Reload reconnects using authenticated DISCOVER when opener was severed',st(audience)['page']==2)
 # Known key with wrong source must not replace an established channel.
 before=audience.evaluate('hihiConnectionDiagnostics()')
 audience.evaluate("""()=>{const mc=new MessageChannel();window.dispatchEvent(new MessageEvent('message',{source:window,origin:'null',ports:[mc.port2],data:{ns:'hihi-presenter/1.0',type:'CONNECT',key:window.__FS_BOOT__.key}}));mc.port1.close();}""")
 audience.wait_for_timeout(100)
 check('Matching bootstrap key with wrong window source is rejected',audience.evaluate('hihiConnectionDiagnostics().handshake')==before['handshake'] and st(audience)['connected'])
 # Intentionally suppress host port sends. This is a fault injection, not OS throttling.
 host.evaluate("""()=>{window.__testDrop=true;const send=MessagePort.prototype.postMessage;MessagePort.prototype.postMessage=function(...args){if(!window.__testDrop)return send.apply(this,args);window.__drops=(window.__drops||0)+1};}""")
 audience.evaluate('window.__testBlockHost=true')
 audience.wait_for_function("!hihiSlidesDiagnostics().connected && hihiConnectionDiagnostics().handshake==='timed-out'",timeout=16000)
 check('Missing heartbeat yields visible retry controls, not a blank reset',audience.locator('#retry-connection').is_visible() and st(audience)['count']==10)
 host.evaluate('window.__testDrop=false')
 audience.evaluate('window.__testBlockHost=false')
 audience.locator('#retry-connection').click();audience.wait_for_function('hihiSlidesDiagnostics().connected',timeout=7000)
 check('Retry reconnects without reopening or losing current page',st(audience)['page']==st(host)['page'])
 # Exercise new diagnostic button as an actual browser download.
 with host.expect_download() as d:host.locator('#connection-report').click()
 report=OUT/'connection-diagnostic-example.json';d.value.save_as(report);data=json.loads(report.read_text(encoding='utf-8'))
 check('Download captures relevant origins and connection state',data['version']=='2.3.0' and data['urlOrigin']=='file://' and data['globalOrigin']=='null')
 check('Diagnostics contain no deck content or credential fields',all(x not in report.read_text(encoding='utf-8') for x in ['"key":','"notes":','"deck":','PRIVATE_SENTINEL']))
 # A fresh audience without any parent should not instantly claim a disconnect.
 import importlib.util
 spec=importlib.util.spec_from_file_location('builder',ROOT/'sdk/build_app.py');build=importlib.util.module_from_spec(spec);spec.loader.exec_module(build)
 packed=build.build();marker='const CONFIG=';cfg=json.JSONDecoder().raw_decode(packed[packed.index(marker)+len(marker):])[0]
 boot={'key':'TEST-ONLY','parentProfile':{'mode':'opaque','origin':'null','target':'*','accepted':['null']}}
 waiting=c.new_page();waiting.set_content(cfg['audienceHTML'].replace('/*BROWSER_BOOT*/','window.__FS_BOOT__='+json.dumps(boot)+';'))
 waiting.wait_for_timeout(1100)
 check('New unlinked audience receives a real handshake grace period','Connecting' in waiting.locator('#connection').inner_text() and waiting.evaluate('hihiConnectionDiagnostics().handshake')!='timed-out')
 check('No unhandled errors in corrected connection tests',not errors,errors)
 host.screenshot(path=str(OUT/'proof/connection-presenter.png'),full_page=True)
 audience.screenshot(path=str(OUT/'proof/connection-audience.png'))
 browser.close()
result={'passed':sum(x['pass'] for x in checks),'failed':sum(not x['pass'] for x in checks),'checks':checks,'errors':errors,'scope':'Injected Chromium launcher; file URL origin serialization explicitly simulated. Actual generated Blob popups, MessageChannels, reload, arrows and downloads. Not native file launch, Safari or macOS.'}
(OUT/'connection-browser.json').write_text(json.dumps(result,indent=2),encoding='utf-8');print(json.dumps({'passed':result['passed'],'failed':result['failed']}));raise SystemExit(bool(result['failed']))
