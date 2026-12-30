# ---
# name: export_test.py
# description: Export-adapter regressions. Run from the app root with Python unittest.
# version: "1.0.0"
# updated: "2026.12.30"
# ---
"""Export-adapter regressions. Run from the app root with Python unittest."""
import base64, copy, importlib.util, io, json, tempfile, unittest
try:
 import cairosvg  # noqa: F401  (path artwork rasterization)
 HAVE_CAIRO=True
except (ImportError,OSError):
 HAVE_CAIRO=False
from pathlib import Path
from pptx import Presentation
from PIL import Image
ROOT=Path(__file__).resolve().parents[1]
spec=importlib.util.spec_from_file_location('export_deck',ROOT/'sdk/export_deck.py')
mod=importlib.util.module_from_spec(spec);spec.loader.exec_module(mod)
@unittest.skipUnless(HAVE_CAIRO,'cairosvg not installed (pip install cairosvg)')
class EffectsExportTests(unittest.TestCase):
 def setUp(self):
  self.d=json.loads((ROOT/'tests/fixture-effects.hihideck').read_text(encoding='utf-8'))
  self.t=tempfile.TemporaryDirectory();self.out=Path(self.t.name)/'fx.pptx'
 def tearDown(self):self.t.cleanup()
 def node(self,id):return next(n for n in self.d['pages'][0]['steps'][-1]['nodes'] if n['id']==id)
 def shapes(self):
  report=mod.make_pptx(self.d,'light',self.out);return {s.name:s for s in Presentation(self.out).slides[0].shapes},report
 def test_gradients_are_native_and_glow_is_reported(self):
  s,r=self.shapes()
  self.assertIn('<a:lin ',s['panel']._element.xml);self.assertIn('<a:path path="circle"',s['orb']._element.xml)
  self.assertTrue(any(x['object']=='orb' and 'glow' in x['reason'] for x in r))
 def test_partly_traced_line_exports_shortened(self):
  full=self.shapes()[0]['link'];full=full.end_x-full.begin_x
  self.node('link')['trace']=.5;half=self.shapes()[0]['link'];self.assertAlmostEqual((half.end_x-half.begin_x)/full,.5,places=2)
 def test_partly_traced_path_in_final_state_needs_adapter(self):
  self.node('wave')['trace']=.5
  with self.assertRaises(ValueError):mod.make_pptx(self.d,'light',self.out)
class ExportTests(unittest.TestCase):
 def setUp(self):
  self.d=json.loads((ROOT/'examples/welcome.hihideck').read_text(encoding='utf-8'));self.d['pages']=self.d['pages'][:1]
  self.d['pages'][0]['steps']=[self.d['pages'][0]['steps'][-1]];self.d['exports']=[]
  self.t=tempfile.TemporaryDirectory();self.out=Path(self.t.name)/'check.pptx'
 def tearDown(self):self.t.cleanup()
 def render(self):
  report=mod.make_pptx(self.d,'light',self.out);return Presentation(self.out),report
 def test_complete_page_and_native_labels(self):
  p,r=self.render();self.assertEqual(len(p.slides),1);self.assertGreater(sum(s.has_text_frame for s in p.slides[0].shapes),5);self.assertEqual(r,[])
 def test_letter_spacing_uses_hundredths_of_point(self):
  p,r=self.render();nodes=self.d['pages'][0]['steps'][0]['nodes'];n=next(x for x in nodes if x['kind']=='text' and x.get('spacing') and not x.get('parent'))
  s=next(s for s in p.slides[0].shapes if s.name==n['id']);vals=s._element.xpath('.//a:defRPr')
  self.assertEqual(int(next(x.get('spc') for x in vals if x.get('spc'))),round(n['spacing']*960/self.d['width']*100))
 def test_partial_final_opacity_rejected(self):
  self.d['pages'][0]['steps'][0]['nodes'][0]['opacity']=.5
  with self.assertRaisesRegex(ValueError,'Partial opacity'):self.render()
 def test_nonuniform_text_group_rejected(self):
  ns=self.d['pages'][0]['steps'][0]['nodes'];g=next(n for n in ns if n['kind']=='group');g['scaleX']=2
  with self.assertRaisesRegex(ValueError,'Nonuniform text'):self.render()
 def test_public_notes_have_source_state_only(self):
  p,r=self.render();s=p.slides[0].notes_slide.notes_text_frame.text
  self.assertIn('Public source state:',s);self.assertNotIn('private-notes',s)
 @unittest.skipUnless(HAVE_CAIRO,'cairosvg not installed (pip install cairosvg)')
 def test_path_is_reported_as_raster_fallback(self):
  self.d['pages'][0]['steps'][0]['nodes'].append({'id':'art','kind':'path','x':100,'y':100,'w':60,'h':60,'d':'M 5 5 L 50 5 L 30 50 Z','fill':'accent'})
  p,r=self.render();self.assertEqual(r[0]['object'],'art');self.assertEqual(next(s for s in p.slides[0].shapes if s.name=='art').shape_type,13)
 def test_image_asset_is_a_picture_not_a_flat_slide(self):
  img=Image.new('RGB',(4,2));b=io.BytesIO();img.save(b,format='PNG')
  self.d['assets']['sample']={'mime':'image/png','data':'data:image/png;base64,'+base64.b64encode(b.getvalue()).decode()}
  self.d['pages'][0]['steps'][0]['nodes'].append({'id':'img','kind':'image','x':100,'y':100,'w':60,'h':60,'asset':'sample','alt':'unit test'})
  p,r=self.render();self.assertEqual(next(s for s in p.slides[0].shapes if s.name=='img').shape_type,13);self.assertGreater(len(p.slides[0].shapes),2)
 def test_theme_change_keeps_geometry(self):
  p,r=self.render();a=[(s.name,s.left,s.top,s.width,s.height) for s in p.slides[0].shapes];mod.make_pptx(self.d,'dark',self.out);p=Presentation(self.out)
  self.assertEqual(a,[(s.name,s.left,s.top,s.width,s.height) for s in p.slides[0].shapes])
class LanguageExportTests(unittest.TestCase):
 def setUp(self):
  self.d=json.loads((ROOT/'examples/welcome.hihideck').read_text(encoding='utf-8'));self.d['pages']=self.d['pages'][:1]
  self.d['pages'][0]['steps']=[self.d['pages'][0]['steps'][-1]];self.d['exports']=[];self.d['language']='zh-HK'
  self.n={'id':'zh','kind':'text','x':40,'y':80,'text':'香港熱帶氣旋警告信號','fontSize':40,'fontFamily':'Noto Sans CJK HK, PingFang HK, sans-serif'}
  self.d['pages'][0]['steps'][0]['nodes'].append(self.n)
  self.t=tempfile.TemporaryDirectory();self.out=Path(self.t.name)/'zh.pptx'
 def tearDown(self):self.t.cleanup()
 def shape(self,warnings=None):
  mod.make_pptx(self.d,'light',self.out,warnings);return next(s for s in Presentation(self.out).slides[0].shapes if s.name=='zh')
 def test_east_asian_typeface_and_language_are_written(self):
  x=self.shape()._element.xml
  self.assertIn('<a:ea typeface="Noto Sans CJK HK"/>',x);self.assertIn('<a:latin typeface="Noto Sans CJK HK"/>',x);self.assertIn('<a:cs typeface="Noto Sans CJK HK"/>',x)
  self.assertIn('lang="zh-HK"',x)
 def test_text_boxes_never_autofit_or_wrap(self):
  x=self.shape()._element.xml;self.assertIn('wrap="none"',x);self.assertIn('<a:noAutofit/>',x);self.assertNotIn('spAutoFit',x)
 def test_cjk_is_measured_at_least_one_em_per_character(self):
  self.assertGreaterEqual(mod.text_width('香港熱帶氣旋','No Such Font, sans-serif',40,400,0,'zh-HK'),6*40)
 def test_missing_requested_font_is_reported(self):
  self.n['fontFamily']='No Such Font Family XYZ, sans-serif';w=[];self.shape(w)
  self.assertTrue(any('No Such Font Family XYZ' in x['missing'] for x in w))
if __name__=='__main__':unittest.main(verbosity=2)
