#!/usr/bin/env python3
"""Build the separately versioned HTML app. Python builds; browsers PRESENT offline.
Use --viewer <packed-deck> --out <topic.html> to create the one-file deck: a viewer with slideshow and presenter mode.
App source is not modified when authoring a deck. Do not put private notes in viewer data.
"""
from pathlib import Path
import argparse, html, json, re, subprocess
ROOT=Path(__file__).resolve().parents[1]
def literal(v):
 return json.dumps(v,ensure_ascii=False,separators=(',',':')).replace('<','\\u003c').replace('\u2028','\\u2028').replace('\u2029','\\u2029')
def module(name,returns):
 s=(ROOT/name).read_text(encoding='utf-8');s=re.sub(r'\bexport\s+(?=(?:const|function|class|let)\b)','',s)
 return 'const {'+','.join(returns)+'}=(()=>{\n'+s+'\nreturn {'+','.join(returns)+'};})();\n'
def build(viewer=None):
 engine=module('app/engine.mjs',['draw','clamp','ease','interpolate','bounds','actualBounds','dissolve'])
 contract=module('contracts/contract.mjs',['validateDeck','publicRenderDeck','validateNotes','deckKey','safePath'])
 connection=module('app/connection.mjs',['connectionProfile','outputProfile','acceptsMessageOrigin'])
 audience_ui=module('app/audience-ui.mjs',['createAudienceChrome'])
 code=(ROOT/'app/controller.js').read_text(encoding='utf-8')+'\n'+(ROOT/'app/library.js').read_text(encoding='utf-8')+'\nstart();'
 css=(ROOT/'app/style.css').read_text(encoding='utf-8')
 def document(role,initial=None,audience='',presenter=''):
  cfg={'role':role,'initialDeck':initial,'audienceHTML':audience,'presenterHTML':presenter}
  js='const CONFIG='+literal(cfg)+';\n'+engine+contract+connection+audience_ui+code
  if re.search(r'</script',js,re.I):raise ValueError('Unsafe inline script terminator')
  body=(ROOT/'app'/('presenter.body.html' if role=='presenter' else 'public.body.html')).read_text(encoding='utf-8')
  # A viewer is the deck's own page, so it carries the deck language; the app chrome stays English.
  lang=initial.get('language','en') if role=='viewer' and isinstance(initial,dict) else 'en'
  if not re.fullmatch(r'[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*',str(lang)):lang='en'
  return '<!doctype html>\n<html lang="'+lang+'"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="referrer" content="no-referrer"><title>'+(html.escape(initial['title']) if role=='viewer' else 'hihi Presenter '+('Library' if role=='presenter' else 'Audience'))+'</title><style>'+css+'</style></head><body class="'+role+'"><div id="boot-error" role="alert">Starting… If this remains, open the extracted file in a browser with JavaScript enabled.</div><noscript>JavaScript required. This is an app, not a static preview.</noscript>'+body+'<script>\n/*BROWSER_BOOT*/\n(()=>{"use strict";\n'+js+'\n})();\n</script></body></html>'
 # The one-file deck: a viewer that also carries the presenter, whose deck placeholder it fills at runtime.
 if viewer:return document('viewer',viewer,presenter=document('presenter','__HIHI_INITIAL_DECK__',audience=document('audience')))
 return document('presenter',audience=document('audience'))
if __name__=='__main__':
 p=argparse.ArgumentParser(description=__doc__);p.add_argument('--viewer',type=Path);p.add_argument('--out',type=Path);a=p.parse_args()
 data=None
 if a.viewer:
  if subprocess.run(['node',str(ROOT/'sdk/deck.mjs'),'validate',str(a.viewer),'--resolved'],stdout=subprocess.DEVNULL).returncode:raise SystemExit('Viewer not built: the deck did not validate (see the messages above).')
  data=json.loads(a.viewer.read_text(encoding='utf-8'))
 out=a.out or ROOT/'START.html';out.parent.mkdir(parents=True,exist_ok=True);out.write_text(build(data),encoding='utf-8');print(out)
