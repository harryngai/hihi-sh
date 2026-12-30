# ---
# name: inspect_exports.py
# description: Inspect actual artifacts and render every delivered example PDF page.
# version: "1.0.0"
# updated: "2026.12.30"
# ---
"""Inspect actual artifacts and render every delivered example PDF page."""
from pathlib import Path
import json,hashlib
import fitz
from pptx import Presentation
from PIL import Image,ImageOps,ImageDraw
ROOT=Path(__file__).resolve().parents[1];OUT=ROOT/'validation';PROOF=OUT/'proof';PROOF.mkdir(parents=True,exist_ok=True)
results=[]
for name in ['welcome','cyber-risk']:
 d=json.loads((ROOT/'examples'/name/'deck.json').read_text(encoding='utf-8'));n=len(d['pages'])
 for theme in ['light','dark']:
  ep=next(e for e in d['exports'] if e['theme']==theme and e['format']=='pptx');ef=next(e for e in d['exports'] if e['theme']==theme and e['format']=='pdf')
  pptx=ROOT/'examples'/name/d['assets'][ep['asset']]['path'];pdf=ROOT/'examples'/name/d['assets'][ef['asset']]['path']
  prs=Presentation(pptx);doc=fitz.open(pdf);images=[];text='\n'.join(p.get_text() for p in doc)
  assert len(prs.slides)==len(doc)==n
  for i,p in enumerate(doc):
   assert p.rect.width/p.rect.height>1.77 and p.rect.width/p.rect.height<1.79
   pix=p.get_pixmap(matrix=fitz.Matrix(1,1),alpha=False);dest=PROOF/f'{name}-{theme}-{i+1:02d}.png';pix.save(dest);images.append(dest)
  thumb_w,thumb_h=480,300;rows=(len(images)+1)//2;sheet=Image.new('RGB',(thumb_w*2,thumb_h*rows),(238,238,238));dr=ImageDraw.Draw(sheet)
  for i,img in enumerate(images):
   im=Image.open(img);im.thumbnail((thumb_w-16,thumb_h-28));x=(i%2)*thumb_w+8;y=(i//2)*thumb_h+22;sheet.paste(im,(x,y));dr.text((x,y-17),f'{name} / {theme} / {i+1:02d}',fill=(25,25,25))
  sheet.save(PROOF/f'{name}-{theme}-contact.jpg',quality=90)
  native=sum(len(s.shapes) for s in prs.slides);txt=sum(1 for s in prs.slides for o in s.shapes if o.has_text_frame and o.text.strip())
  notes='\n'.join(s.notes_slide.notes_text_frame.text for s in prs.slides)
  results.append({'example':name,'theme':theme,'pptx_pages':len(prs.slides),'pdf_pages':len(doc),'rendered_pages':len(images),'native_objects':native,'nonempty_text_objects':txt,'pdf_text_characters':len(text),'private_test_sentinels_absent':'PRIVATE_SENTINEL' not in text+notes,'pptx_sha256':hashlib.sha256(pptx.read_bytes()).hexdigest(),'pdf_sha256':hashlib.sha256(pdf.read_bytes()).hexdigest()})
(OUT/'exports.json').write_text(json.dumps(results,indent=2),encoding='utf-8');print(json.dumps(results,indent=2))
