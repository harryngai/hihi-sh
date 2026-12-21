#!/usr/bin/env python3
"""Create static light/dark PPTX/PDF from hihi Deck 1.0 complete states.
Node.js runs the canonical validator. Python-pptx builds editable text/shapes.
LibreOffice converts PDFs. Pillow measures text. Optional cairosvg rasterizes path
artwork only; labels remain native. This is not browser-to-PowerPoint animation.

Text runs carry the deck language and the requested family as Latin, East Asian and
complex-script typeface, so CJK text keeps the requested (e.g. Traditional Chinese)
glyph forms. Text boxes never auto-wrap; requested fonts missing on this machine are
reported in export-report.json under "warnings".
"""
from __future__ import annotations
import argparse,base64,copy,io,json,math,shutil,subprocess,sys,tempfile,unicodedata
from pathlib import Path
from functools import lru_cache
ROOT=Path(__file__).resolve().parents[1]
IDENT=(1.,0.,0.,1.,0.,0.)
def mul(m,n):
 a,b,c,d,e,f=m;g,h,i,j,k,l=n
 return(a*g+c*h,b*g+d*h,a*i+c*j,b*i+d*j,a*k+c*l+e,b*k+d*l+f)
def transform(m,x,y):return(m[0]*x+m[2]*y+m[4],m[1]*x+m[3]*y+m[5])
def affine(n,group=False):
 a=math.radians(n.get('rotate',0));co,si=math.cos(a),math.sin(a);x,y=n['x'],n['y'];sx,sy=n.get('scaleX',1),n.get('scaleY',1)
 if group:return(co*sx,si*sx,-si*sy,co*sy,x,y)
 return(co,si,-si,co,x-co*x+si*y,y-si*x-co*y)
GENERIC={'serif','sans-serif','monospace','cursive','fantasy','system-ui','ui-serif','ui-sans-serif','ui-monospace','ui-rounded','emoji','math','fangsong'}
def families(stack):
 """CSS font-family stack -> list of family names without quotes."""
 return [f.strip().strip("'\"").strip() for f in (stack or '').split(',') if f.strip().strip("'\"").strip()]
def primary_family(stack):
 return (families(stack) or ['Arial'])[0]
@lru_cache(None)
def _fc(pattern,fmt):
 try:return subprocess.check_output(['fc-match','-f',fmt,pattern],text=True,encoding='utf-8',stderr=subprocess.DEVNULL).strip()
 except (OSError,subprocess.CalledProcessError):return ''
@lru_cache(None)
def installed(family):
 """True when fontconfig resolves the family to itself rather than to a substitute."""
 got=_fc(family,'%{family}')
 return bool(got) and family.lower() in [x.strip().lower() for x in got.split(',')]
@lru_cache(None)
def resolve_font(stack,lang,weight):
 """Return (font file, family used, requested families skipped because they are not installed).
 Only families before the first installed one count as missing: later ones are never used."""
 style=':style=Bold' if weight>=600 else ''
 named=[f for f in families(stack) if f.lower() not in GENERIC]
 missing=[]
 for f in named:
  if installed(f):return _fc(f+style,'%{file}'),f,tuple(missing)
  missing.append(f)
 missing=tuple(missing)
 generic=next((f for f in families(stack) if f.lower() in GENERIC),'sans-serif')
 fallback=generic+(':lang='+lang if lang else '')+style
 return _fc(fallback,'%{file}'),_fc(fallback,'%{family}').split(',')[0],missing
def wide(ch):return unicodedata.east_asian_width(ch) in ('W','F')
def text_width(text,family,size,weight,spacing=0,lang=''):
 """Measured advance in slide units. CJK (wide) characters never measure below 1em, so a
 Latin-only fallback font cannot under-measure them; mixed CJK/Latin runs get room for
 the CJK/Latin autospacing that LibreOffice and PowerPoint insert."""
 from PIL import ImageFont
 path=resolve_font(family,lang,weight)[0];extra=max(0,len(text)-1)*spacing
 try:f=ImageFont.truetype(path,size=round(size*4));adv=[f.getlength(c)/4 for c in text]
 except (OSError,ValueError):adv=[size*.57]*len(text)
 width=sum(max(a,size) if wide(c) else a for a,c in zip(adv,text))
 switches=sum(1 for a,b in zip(text,text[1:]) if wide(a)!=wide(b) and (a.isalnum() or b.isalnum()))
 return width+switches*size*.25+extra
def set_text_language(paragraph,family,lang):
 """Write latin/ea/cs typefaces and the language on the paragraph defaults and runs.
 python-pptx's font.name writes only <a:latin>, which leaves CJK to the viewer's default
 East Asian font (often Simplified Chinese forms)."""
 from pptx.oxml.ns import qn
 targets=[paragraph._p.get_or_add_pPr().get_or_add_defRPr()]+[r._r.get_or_add_rPr() for r in paragraph.runs]
 for rpr in targets:
  if lang:rpr.set('lang',lang)
  for tag in ('a:latin','a:ea','a:cs'):
   el=rpr.find(qn(tag))
   if el is None:
    el=rpr.makeelement(qn(tag),{})
    # Schema order inside rPr: ln, fills, effects, highlight, uLnTx.., latin, ea, cs, sym, hlink...
    after=[c for c in rpr if c.tag in (qn('a:latin'),qn('a:ea'))]
    if after:after[-1].addnext(el)
    else:
     before=next((c for c in rpr if c.tag in (qn('a:sym'),qn('a:hlinkClick'),qn('a:hlinkMouseOver'),qn('a:rtl'),qn('a:extLst'))),None)
     if before is not None:before.addprevious(el)
     else:rpr.append(el)
   el.set('typeface',family)

def native_gradient(shape,g,col):
 # Two-stop DrawingML gradient. SVG angles turn clockwise and python-pptx angles counter-clockwise; radial uses a centred circle path.
 from pptx.oxml.ns import qn
 from lxml import etree
 shape.fill.gradient();stops=shape.fill.gradient_stops
 # A DrawingML circle path reaches its last stop at the bounding-box corners; SVG reaches it at the inscribed circle (1/sqrt 2).
 reach=math.sqrt(.5) if g['type']=='radial' else 1
 for stop,(offset,colour) in zip(stops,g['stops']):stop.position=offset*reach;stop.color.rgb=col(colour)
 if g['type']=='radial':
  gf=shape._element.spPr.find(qn('a:gradFill'));lin=gf.find(qn('a:lin'))
  if lin is not None:gf.remove(lin)
  path=etree.SubElement(gf,qn('a:path'),path='circle');etree.SubElement(path,qn('a:fillToRect'),l='50000',t='50000',r='50000',b='50000')
 else:shape.fill.gradient_angle=(360-g.get('angle',0))%360

def make_pptx(d,mode,dest,warnings=None):
 from pptx import Presentation
 from pptx.util import Inches,Pt
 from pptx.enum.shapes import MSO_SHAPE,MSO_CONNECTOR
 from pptx.enum.text import MSO_ANCHOR,MSO_AUTO_SIZE,PP_ALIGN
 from pptx.dml.color import RGBColor
 prs=Presentation();width=d['width'];height=d['height'];scale=13.333333333/width;pointscale=scale*72
 prs.slide_width=Inches(width*scale);prs.slide_height=Inches(height*scale)
 prs.core_properties.title=d['title'];prs.core_properties.subject=f'{mode}; complete reading states; static companion'
 tokens=d['themes'][mode];fallbacks=[];lang=d.get('language','');reported=set()
 def col(role):return RGBColor.from_string(tokens.get(role,role)[1:])
 def inch(x):return Inches(x*scale)
 for page in d['pages']:
  step=page['steps'][-1];nodes=step['nodes'];by={n['id']:n for n in nodes};cache={}
  def world(n):
   if n['id'] in cache:return cache[n['id']]
   parent=world(by[n['parent']]) if n.get('parent') else IDENT
   cache[n['id']]=mul(parent,affine(n,True)) if n['kind']=='group' else parent
   return cache[n['id']]
  def opacity(n):return n.get('opacity',1)*(opacity(by[n['parent']]) if n.get('parent') else 1)
  slide=prs.slides.add_slide(prs.slide_layouts[6]);slide.background.fill.solid();slide.background.fill.fore_color.rgb=col('background')
  for n in nodes:
   kind=n['kind'];op=opacity(n)
   if kind=='group' or op<=0:continue
   if op<.999:raise ValueError('Partial opacity in final state requires an explicit compositing adapter: '+n['id'])
   if n.get('glow',0)>0:fallbacks.append({'page':page['id'],'object':n['id'],'reason':'decorative glow omitted in the static export'})
   trace=n.get('trace',1)
   if trace<1 and kind!='line':raise ValueError('A partly traced stroke in a final state needs an export adapter: '+n['id'])
   m=mul(world(n),affine(n));a,b,c,e,_,_=m;sx,sy=math.hypot(a,b),math.hypot(c,e)
   if abs(a*c+b*e)>1e-7:raise ValueError('Skewed group requires an export adapter: '+n['id'])
   angle=math.degrees(math.atan2(b,a));shape=None
   if kind=='line':
    x1,y1=transform(m,n['x'],n['y']);x2,y2=transform(m,n['x']+(n['x2']-n['x'])*trace,n['y']+(n['y2']-n['y'])*trace);shape=slide.shapes.add_connector(MSO_CONNECTOR.STRAIGHT,inch(x1),inch(y1),inch(x2),inch(y2))
   else:
    if kind=='text':
     size=n['fontSize'];family=n.get('fontFamily','Arial');w=n['w'] if 'w' in n else text_width(n['text'],family,size,n.get('weight',400),n.get('spacing',0),lang)+10;h=size*1.25
     if warnings is not None and family not in reported:
      reported.add(family);_,used,missing=resolve_font(family,lang,n.get('weight',400))
      if missing:warnings.append({'fontFamily':family,'missing':list(missing),'measuredWith':used,'reason':'requested font not installed on the export machine; text boxes are measured and the PDF is rendered with a substitute. Install the font or check the PDF.'})
     x=n['x']-(w if n.get('align')=='end' else w/2 if n.get('align')=='middle' else 0);y=n['y']-size*.95
    elif kind=='circle':x,y,w,h=n['x']-n['r'],n['y']-n['r'],n['r']*2,n['r']*2
    elif kind=='ellipse':x,y,w,h=n['x']-n['rx'],n['y']-n['ry'],n['rx']*2,n['ry']*2
    else:x,y,w,h=n['x'],n['y'],n['w'],n['h']
    if w<=0 or h<=0:continue
    cx,cy=transform(m,x+w/2,y+h/2);left,top=cx-w*sx/2,cy-h*sy/2
    if kind=='text':
     if abs(sx-sy)>1e-7:raise ValueError('Nonuniform text scaling needs an explicit export adapter')
     shape=slide.shapes.add_textbox(inch(left),inch(top),inch(w*sx),inch(h*sy));tf=shape.text_frame;tf.clear();tf.word_wrap=False;tf.auto_size=MSO_AUTO_SIZE.NONE
     tf.margin_left=tf.margin_right=tf.margin_top=tf.margin_bottom=0;tf.vertical_anchor=MSO_ANCHOR.TOP
     p=tf.paragraphs[0];p.text=n['text'];p.font.name=primary_family(family);p.font.size=Pt(size*pointscale*sx);p.font.bold=n.get('weight',400)>=600;p.font.color.rgb=col(n.get('fill','text'))
     set_text_language(p,primary_family(family),lang)
     p.space_before=p.space_after=Pt(0);p.alignment={'start':PP_ALIGN.LEFT,'middle':PP_ALIGN.CENTER,'end':PP_ALIGN.RIGHT}[n.get('align','start')]
     # Font spacing is in 1/100 point; preserve the authored letter-spacing.
     if n.get('spacing'):
      p._p.get_or_add_pPr().get_or_add_defRPr().set('spc',str(round(n['spacing']*pointscale*sx*100)))
    elif kind=='image':
     asset=d['assets'][n['asset']];raw=base64.b64decode(asset['data'].split(',')[1]);from PIL import Image
     image=Image.open(io.BytesIO(raw));iw,ih=image.size;factor=min(w/iw,h/ih);iw*=factor;ih*=factor
     cx,cy=transform(m,x+w/2,y+h/2);shape=slide.shapes.add_picture(io.BytesIO(raw),inch(cx-iw*sx/2),inch(cy-ih*sy/2),width=inch(iw*sx),height=inch(ih*sy))
    elif kind=='path':
     import cairosvg
     from xml.sax.saxutils import escape
     fill=tokens.get(n.get('fill','none'),n.get('fill','none'));stroke=tokens.get(n.get('stroke','none'),n.get('stroke','none'));sw=n.get('strokeWidth',2)
     defs=''
     if n.get('gradient'):
      g=n['gradient'];stops=''.join(f'<stop offset="{o}" stop-color="{tokens.get(c,c)}"/>' for o,c in g['stops'])
      defs=f'<defs><radialGradient id="g">{stops}</radialGradient></defs>' if g['type']=='radial' else f'<defs><linearGradient id="g" gradientTransform="rotate({g.get("angle",0)} .5 .5)">{stops}</linearGradient></defs>';fill='url(#g)'
     svg=f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {w} {h}">{defs}<path d="{escape(n["d"])}" fill="{fill}" stroke="{stroke}" stroke-width="{sw}"/></svg>'
     raw=cairosvg.svg2png(bytestring=svg.encode(),scale=3);shape=slide.shapes.add_picture(io.BytesIO(raw),inch(left),inch(top),width=inch(w*sx),height=inch(h*sy));fallbacks.append({'page':page['id'],'object':n['id'],'reason':'SVG path artwork rasterized; native text retained'})
    else:
     typ=MSO_SHAPE.OVAL if kind in ('circle','ellipse') else MSO_SHAPE.ROUNDED_RECTANGLE if n.get('r',0)>0 else MSO_SHAPE.RECTANGLE
     shape=slide.shapes.add_shape(typ,inch(left),inch(top),inch(w*sx),inch(h*sy))
     if typ==MSO_SHAPE.ROUNDED_RECTANGLE:shape.adjustments[0]=min(.5,n['r']/min(w,h))
    shape.rotation=angle
   if kind!='text' and kind not in ('image','path'):
    if kind!='line':
     if n.get('gradient'):native_gradient(shape,n['gradient'],col)
     elif n.get('fill','none')!='none':shape.fill.solid();shape.fill.fore_color.rgb=col(n['fill'])
     else:shape.fill.background()
    if n.get('stroke','none')!='none':shape.line.color.rgb=col(n['stroke']);shape.line.width=Pt(n.get('strokeWidth',2)*pointscale*(sx+sy)/2)
    else:shape.line.fill.background()
   shape.name=n['id']
   for effect in shape._element.xpath('.//a:effectRef'):effect.set('idx','0')
  slide.notes_slide.notes_text_frame.text=f'Public source state: {step["id"]}\nPage ID: {page["id"]}\nStatic {mode} companion; private notes excluded.'
 prs.save(dest);return fallbacks

def main():
 p=argparse.ArgumentParser(description=__doc__);p.add_argument('deck',type=Path);p.add_argument('--out',type=Path,required=True);p.add_argument('--pptx-only',action='store_true');p.add_argument('--theme',choices=('light','dark'),action='append',help='Render the selected theme only (repeat to select both)');p.add_argument('--overwrite',action='store_true');p.add_argument('--timeout',type=int,default=0,help='LibreOffice timeout in seconds per theme (default: max(120, 3 x pages))');a=p.parse_args()
 if subprocess.run(['node',str(ROOT/'sdk/deck.mjs'),'validate',str(a.deck),'--resolved'],stdout=subprocess.DEVNULL).returncode:sys.exit('Export stopped: the deck did not validate (see the messages above).')
 d=json.loads(a.deck.read_text(encoding='utf-8'))
 themes=[t for t in ('light','dark') if not a.theme or t in a.theme]
 names=[f'{d["id"]}-{t}.{f}' for t in themes for f in (['pptx'] if a.pptx_only else ['pptx','pdf'])]
 if not a.overwrite and any((a.out/n).exists() for n in names):sys.exit('Export stopped: output files exist. Use a new output directory or explicit --overwrite.')
 report={'deckId':d['id'],'revision':d['revision'],'pages':len(d['pages']),'pageIds':[p['id'] for p in d['pages']],'stateIds':[p['completeStep'] for p in d['pages']],'static':True,'fallbacks':{},'warnings':[]}
 with tempfile.TemporaryDirectory(prefix='hihi-export-') as tmp:
  temp=Path(tmp)
  for theme in themes:
   pptx=temp/f'{d["id"]}-{theme}.pptx'
   try:report['fallbacks'][theme]=make_pptx(d,theme,pptx,report['warnings'] if theme==themes[0] else None)
   except ValueError as e:sys.exit(f'Export stopped ({theme}): {e}')
   if not a.pptx_only:
    office=shutil.which('libreoffice') or shutil.which('soffice')
    if not office:raise RuntimeError('LibreOffice required for PDF. Use --pptx-only when unavailable.')
    profile=(temp/f'profile-{theme}').as_uri();r=subprocess.run([office,f'-env:UserInstallation={profile}','--headless','--convert-to','pdf:impress_pdf_Export','--outdir',str(temp),str(pptx)],capture_output=True,text=True,encoding='utf-8',errors='replace',timeout=a.timeout or max(120,len(d['pages'])*3))
    pdf=pptx.with_suffix('.pdf')
    if r.returncode or not pdf.exists() or pdf.read_bytes()[:5]!=b'%PDF-':raise RuntimeError('PDF conversion failed: '+r.stdout+r.stderr)
  a.out.mkdir(parents=True,exist_ok=True)
  for n in names:shutil.copy2(temp/n,a.out/n)
 report['files']=names;(a.out/'export-report.json').write_text(json.dumps(report,indent=2,ensure_ascii=False)+'\n',encoding='utf-8');print(json.dumps(report,indent=2))
 for w in report['warnings']:print('WARNING: font '+', '.join(w['missing'])+' not installed; measured and rendered with '+w['measuredWith'],file=sys.stderr)
if __name__=='__main__':main()
