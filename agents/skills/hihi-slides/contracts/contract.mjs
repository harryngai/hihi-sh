/* hihi Deck Contract 1.0.0. Public data only. This module has no browser dependencies. */
export const CONTRACT='hihi-deck/1.0';
export const RENDERER='svg/1';
export const CAPABILITIES=new Set(['shared-objects','timing-windows','curved-travel','groups','paths','raster-images','interactions','paired-themes','gradients','glow','trace']);
const ID=/^[A-Za-z0-9][A-Za-z0-9_.-]*$/;
const HEX=/^#[0-9a-fA-F]{6}$/;
const IMAGE=/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=\r\n]+$/;
const MIMES=new Set(['image/png','image/jpeg','image/webp','application/pdf','application/vnd.openxmlformats-officedocument.presentationml.presentation']);
const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const num=x=>typeof x==='number'&&Number.isFinite(x);
const str=(x)=>typeof x==='string'&&x.length>0;
class ContractError extends Error{}
const fail=(at,message)=>{throw new ContractError(at+': '+message)};
// Collect every independent problem instead of stopping at the first one.
// Envelope problems stop validation before pages, because page checks depend on the envelope.
const collector=()=>{const errors=[];const guard=(fn,at='deck')=>{try{fn()}catch(e){errors.push(e instanceof ContractError?e.message:at+': malformed ('+e.message+')')}};return{errors,guard}};
const MAX_REPORTED=50;
function finish(errors){
 if(!errors.length)return;
 const shown=errors.slice(0,MAX_REPORTED);if(errors.length>MAX_REPORTED)shown.push('… and '+(errors.length-MAX_REPORTED)+' more');
 const e=new Error(errors.length===1?errors[0]:errors.length+' problems:\n- '+shown.join('\n- '));e.errors=errors;throw e;
}
const keys=(x,allowed,at)=>{if(!obj(x))fail(at,'expected object');for(const k of Object.keys(x))if(!allowed.includes(k))fail(at,'unsupported field '+k)};
const arr=(x,at,nonempty=false)=>{if(!Array.isArray(x)||(nonempty&&!x.length))fail(at,'expected '+(nonempty?'nonempty ':'')+'array')};
export function safePath(s){
 return typeof s==='string'&&s.length>0&&!/[\\\x00-\x1f:%?#]/.test(s)&&!s.startsWith('/')&&s.split('/').every(p=>p&&p!=='.'&&p!=='..');
}
export function deckKey(d){return d.id+'@'+d.revision}
export function validateDeck(d,{resolved=false}={}){
 const{errors,guard}=collector();
 guard(()=>keys(d,['schema','id','revision','title','language','renderer','requires','width','height','themes','assets','pages','exports','description'], 'deck'));
 if(!obj(d))finish(errors);
 guard(()=>{if(d.schema!==CONTRACT)fail('deck.schema','supported contract is '+CONTRACT)});
 for(const k of ['id','title','revision'])guard(()=>{if(!str(d[k]))fail('deck.'+k,'required string')});
 guard(()=>{if(!ID.test(d.id))fail('deck.id','use letters, digits, dot, dash or underscore')});
 guard(()=>{if(!/^\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?$/.test(d.revision))fail('deck.revision','use a semantic version such as 1.0.0')});
 guard(()=>{if(d.renderer!==RENDERER)fail('deck.renderer','unsupported renderer '+d.renderer+'; supported: '+RENDERER)});
 guard(()=>{if(d.language!==undefined&&!str(d.language))fail('deck.language','expected language code')});
 guard(()=>{if(d.description!==undefined&&typeof d.description!=='string')fail('deck.description','expected text')});
 for(const k of ['width','height'])guard(()=>{if(!num(d[k])||d[k]<=0||d[k]>16384)fail('deck.'+k,'positive finite design size up to 16384')});
 guard(()=>{arr(d.requires,'deck.requires');if(new Set(d.requires).size!==d.requires.length)fail('deck.requires','duplicate capability');
  for(const c of d.requires)if(!CAPABILITIES.has(c))fail('deck.requires','unsupported required capability '+c)});
 guard(()=>keys(d.themes,['light','dark'],'deck.themes'));
 for(const mode of ['light','dark'])guard(()=>{
  const t=d.themes?.[mode];if(!obj(t))fail('themes.'+mode,'required theme');
  const absent=['background','surface','text','muted','border','accent','accentText','focus'].filter(k=>!own(t,k));if(absent.length)fail('themes.'+mode,'missing role '+absent.join(', '));
  for(const[k,v]of Object.entries(t))if(!ID.test(k)||!HEX.test(v))fail('themes.'+mode+'.'+k,'roles must have #RRGGBB values');
 });
 guard(()=>{if(Object.keys(d.themes.light).sort().join()!=Object.keys(d.themes.dark).sort().join())fail('themes','light and dark role names must match')});
 const assets=d.assets||{};guard(()=>{if(!obj(assets))fail('assets','expected object')});
 if(errors.length)finish(errors);
 for(const[id,a]of Object.entries(assets))guard(()=>{
  if(!ID.test(id))fail('assets','invalid asset ID');
  keys(a,['mime','path','data','alt'],'assets.'+id);
  if(!MIMES.has(a.mime))fail('assets.'+id,'unsupported MIME type');
  if(a.alt!==undefined&&typeof a.alt!=='string')fail('assets.'+id,'alt must be text');
  if((own(a,'path')?1:0)+(own(a,'data')?1:0)!==1)fail('assets.'+id,'exactly one path or data required');
  if(own(a,'path')&&(!safePath(a.path)||resolved))fail('assets.'+id,'unsafe or unresolved path; select the complete folder or a packed .hihideck');
  if(own(a,'data')){
   const prefix='data:'+a.mime+';base64,';
   if(typeof a.data!=='string'||!a.data.startsWith(prefix)||!/^[A-Za-z0-9+/=\r\n]+$/.test(a.data.slice(prefix.length)))fail('assets.'+id,'invalid base64 data URI');
  }
 },'assets.'+id);
 guard(()=>arr(d.pages,'pages',true));if(errors.length)finish(errors);const pageIds=new Set(),stepIds=new Set(),nodeKinds=new Map(),parents=new Map();
 const nodeFields=['id','kind','x','y','x2','y2','w','h','r','rx','ry','fill','stroke','strokeWidth','opacity','text','fontSize','fontFamily','weight','align','spacing','rotate','scaleX','scaleY','parent','t0','t1','enter','curve','d','asset','alt','gradient','glow','trace'];
 const kinds=new Set(['text','rect','circle','ellipse','line','path','image','group']);
 const color=(v,at)=>{if(typeof v!=='string'||!(v==='none'||HEX.test(v)||own(d.themes.light,v)))fail(at,'use a known theme role, none, or #RRGGBB')};
 for(const[pindex,p]of d.pages.entries()){
  const at='pages['+pindex+']'+(typeof p?.id==='string'?' ('+p.id+')':'');
  guard(()=>{keys(p,['id','title','chapter','summary','entryStep','completeStep','steps','interactions'],at);
  if(!str(p.id)||!ID.test(p.id)||pageIds.has(p.id))fail(at,'unique valid page ID required');pageIds.add(p.id);
  if(!str(p.title))fail(at,'page title required');for(const k of ['chapter','summary'])if(p[k]!==undefined&&typeof p[k]!=='string')fail(at,k+' must be text');
  arr(p.steps,at+'.steps',true)},at);
  if(!obj(p)||!Array.isArray(p.steps))continue;const local=new Set();
  for(const[sindex,s]of p.steps.entries()){
   const sa=at+'.steps['+sindex+']';let seen=new Map();
   guard(()=>{keys(s,['id','duration','nodes'],sa);
   if(!str(s.id)||!ID.test(s.id)||stepIds.has(s.id))fail(at,'unique valid step IDs required across deck'+(str(s.id)?' (duplicate or invalid: '+s.id+')':''));local.add(s.id);stepIds.add(s.id);
   if(!num(s.duration)||s.duration<=0||s.duration>60)fail(s.id,'duration must be >0 and <=60 seconds');
   arr(s.nodes,s.id+'.nodes',true)},sa);
   if(!obj(s)||!Array.isArray(s.nodes))continue;
   for(const n of s.nodes){
    const na=s.id+'.'+(n?.id||'?');guard(()=>{keys(n,nodeFields,na);
    if(!str(n.id)||!ID.test(n.id)||seen.has(n.id))fail(na,'unique valid object ID required in each state');
    if(!kinds.has(n.kind))fail(na,'unsupported node kind');seen.set(n.id,n);
    if(nodeKinds.has(n.id)&&nodeKinds.get(n.id)!==n.kind)fail(na,'persistent ID changes kind; use a new identity');nodeKinds.set(n.id,n.kind);
    if(parents.has(n.id)&&parents.get(n.id)!==(n.parent||null))fail(na,'persistent object cannot change parent; author an explicit new-identity handoff');parents.set(n.id,n.parent||null);
    for(const k of ['x','y'])if(!num(n[k]))fail(na,k+' must be finite');
    for(const k of ['x2','y2','w','h','r','rx','ry','fontSize','weight','spacing','strokeWidth','opacity','rotate','scaleX','scaleY','t0','t1'])if(own(n,k)&&!num(n[k]))fail(na,k+' must be finite');
    for(const k of ['w','h','r','rx','ry','strokeWidth'])if(own(n,k)&&n[k]<0)fail(na,k+' must be nonnegative');
    for(const k of ['scaleX','scaleY'])if(own(n,k)&&n[k]<=0)fail(na,k+' must be positive');
    if(own(n,'opacity')&&(n.opacity<0||n.opacity>1))fail(na,'opacity must be 0..1');
    if((n.t0??0)<0||(n.t1??1)>1||(n.t0??0)>=(n.t1??1))fail(na,'timing window needs 0 <= t0 < t1 <= 1');
    if(n.enter!==undefined&&!['fade','grow','draw','pop','rise','trace'].includes(n.enter))fail(na,'unsupported entry style');
    const need=(on,cap,what)=>{if(on&&!d.requires.includes(cap))fail(na,what+' needs "'+cap+'" in deck.requires');};
    need(own(n,'gradient'),'gradients','gradient');need(own(n,'glow'),'glow','glow');need(own(n,'trace')||n.enter==='trace','trace','trace');
    if(own(n,'glow')&&(!num(n.glow)||n.glow<0||n.glow>64))fail(na,'glow must be 0..64');
    if((own(n,'trace')||n.enter==='trace')&&!['line','path','rect','circle','ellipse'].includes(n.kind))fail(na,'trace needs a line, path, rect, circle or ellipse');
    if(own(n,'trace')&&(!num(n.trace)||n.trace<0||n.trace>1))fail(na,'trace must be 0..1');
    if(own(n,'gradient')){const g=n.gradient;
     if(!['rect','circle','ellipse','path'].includes(n.kind))fail(na,'gradient needs a rect, circle, ellipse or path');
     if(!obj(g))fail(na,'gradient must be an object');keys(g,['type','angle','stops'],na+'.gradient');
     if(!['linear','radial'].includes(g.type))fail(na,'gradient type must be linear or radial');
     if(g.angle!==undefined&&(!num(g.angle)||g.type!=='linear'))fail(na,'gradient angle must be finite and only on linear gradients');
     if(!Array.isArray(g.stops)||g.stops.length!==2||!g.stops.every(s=>Array.isArray(s)&&s.length===2&&num(s[0])&&s[0]>=0&&s[0]<=1)||g.stops[0][0]>g.stops[1][0])fail(na,'gradient needs two [offset 0..1, colour] stops in order');
     g.stops.forEach((s,i)=>color(s[1],na+'.gradient.stops['+i+']'));}
    if(n.curve!==undefined&&(!Array.isArray(n.curve)||n.curve.length!==4||!n.curve.every(num)))fail(na,'curve must contain 4 finite control-point offsets');
    for(const k of ['fill','stroke'])if(own(n,k))color(n[k],na+'.'+k);
    if(n.kind==='text'){
     if(typeof n.text!=='string'||!num(n.fontSize)||n.fontSize<=0)fail(na,'text and positive fontSize required');
     if(n.align!==undefined&&!['start','middle','end'].includes(n.align))fail(na,'invalid text alignment');
     if(n.fontFamily!==undefined&&(!str(n.fontFamily)||/[<>\r\n]/.test(n.fontFamily)))fail(na,'invalid font family');
    }
    if(['rect','image','path'].includes(n.kind)&&!['w','h'].every(k=>num(n[k])&&n[k]>=0))fail(na,'w/h required');
    if(n.kind==='circle'&&!num(n.r))fail(na,'radius required');
    if(n.kind==='ellipse'&&!['rx','ry'].every(k=>num(n[k])))fail(na,'rx/ry required');
    if(n.kind==='line'&&!['x2','y2'].every(k=>num(n[k])))fail(na,'x2/y2 required');
    if(n.kind==='path'&&(!str(n.d)||!/^[MmLlHhVvCcSsQqTtAaZz0-9eE+.,\s-]+$/.test(n.d)))fail(na,'path needs SVG numeric d geometry only');
    if(n.kind==='image'){
     if(!own(assets,n.asset)||!assets[n.asset].mime.startsWith('image/'))fail(na,'image asset missing');
     if(typeof n.alt!=='string')fail(na,'alt text required (empty only for decoration)');
    }
    },na);
   }
   for(const n of s.nodes)guard(()=>{
    const visited=new Set([n.id]);let p=n.parent;
    while(p){if(!seen.has(p)||seen.get(p).kind!=='group')fail(s.id+'.'+n.id,'parent must name a group in the same state (missing or not a group: '+p+')');if(visited.has(p))fail(s.id+'.'+n.id,'parent cycle');visited.add(p);p=seen.get(p).parent;}
   },s.id);
  }
  guard(()=>{
  if(!local.has(p.entryStep)||p.entryStep!==p.steps[0].id)fail(at,'entryStep must be first declared step');
  if(!local.has(p.completeStep)||p.completeStep!==p.steps.at(-1).id)fail(at,'completeStep must be last declared step');
  },at);
  if(p.interactions!==undefined)guard(()=>{if(!obj(p.interactions))fail(at,'interactions must be object');for(const[id,a]of Object.entries(p.interactions)){
   if(!p.steps.some(s=>Array.isArray(s?.nodes)&&s.nodes.some(n=>n?.id===id)))fail(at,'interaction object not present: '+id);
   keys(a,['action','pageId','stepId'],at+'.interaction');
   if(!['goto','next','highlight'].includes(a.action))fail(at,'unsupported interaction');
   if(a.action==='goto'&&!str(a.pageId))fail(at,'goto needs pageId');
  }},at);
 }
 for(const p of d.pages)for(const[id,a]of Object.entries(obj(p?.interactions)?p.interactions:{}))if(a?.action==='goto')guard(()=>{
  const dest=d.pages.find(p=>p?.id===a.pageId);if(!dest||a.stepId&&!dest.steps.some(s=>s.id===a.stepId))fail('interaction '+p.id+'.'+id,'missing destination '+a.pageId+(a.stepId?'/'+a.stepId:''));
 });
 if(d.exports!==undefined)guard(()=>{arr(d.exports,'exports');const types=new Set();for(const e of d.exports){
  keys(e,['theme','format','asset','pageIds','stateIds'],'exports');
  if(!['light','dark'].includes(e.theme)||!['pptx','pdf'].includes(e.format))fail('exports','explicit theme and pptx/pdf required');
  const type=e.theme+'.'+e.format;if(types.has(type))fail('exports','duplicate themed output');types.add(type);
  if(!own(assets,e.asset))fail('exports','missing file asset');
  const mime=e.format==='pdf'?'application/pdf':'application/vnd.openxmlformats-officedocument.presentationml.presentation';if(assets[e.asset].mime!==mime)fail('exports','format and MIME disagree');
  if(!Array.isArray(e.pageIds)||JSON.stringify(e.pageIds)!==JSON.stringify(d.pages.map(p=>p.id)))fail('exports','page coverage/order mismatch');
  if(!Array.isArray(e.stateIds)||JSON.stringify(e.stateIds)!==JSON.stringify(d.pages.map(p=>p.completeStep)))fail('exports','complete-state coverage/order mismatch');
 }});
 finish(errors);
 return {valid:true,key:deckKey(d),pages:d.pages.length,states:stepIds.size,exports:(d.exports||[]).length};
}
export function publicRenderDeck(d){
 validateDeck(d,{resolved:true});const assets={};
 for(const p of d.pages)for(const s of p.steps)for(const n of s.nodes)if(n.kind==='image')assets[n.asset]=d.assets[n.asset];
 // Whitelist rather than spreading arbitrary fields. Notes are never accepted in this format.
 return {schema:d.schema,id:d.id,revision:d.revision,title:d.title,language:d.language||'en',renderer:d.renderer,requires:d.requires,width:d.width,height:d.height,themes:d.themes,assets,pages:d.pages};
}
export function validateNotes(n,d){
 keys(n,['schema','deckId','revision','notes'],'notes');
 if(n.schema!=='hihi-notes/1.0'||n.deckId!==d.id||n.revision!==d.revision)fail('notes','deck ID and revision must match the inspected deck');
 if(!obj(n.notes))fail('notes','expected note mapping');const ids=new Set(d.pages.map(p=>p.id));
 for(const[id,text]of Object.entries(n.notes))if(!ids.has(id)||typeof text!=='string')fail('notes','unknown page or non-text note');return true;
}
/* Advisory checks for a deck that already validates. They never block import, so decks that were
   valid stay valid; `node sdk/deck.mjs validate --strict` turns them into failures. */
const LANG=/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/;
const wideChar=c=>/[\u1100-\u115F\u2E80-\u303E\u3041-\u33FF\u3400-\u4DBF\u4E00-\u9FFF\uA960-\uA97F\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFF60\uFFE0-\uFFE6]|[\u{20000}-\u{3FFFD}]/u.test(c);
const textExtent=(t,size,spacing=0)=>{let w=0;for(const c of t)w+=wideChar(c)?size:size*.5;return w+Math.max(0,[...t].length-1)*spacing;};
const mulM=(m,n)=>[m[0]*n[0]+m[2]*n[1],m[1]*n[0]+m[3]*n[1],m[0]*n[2]+m[2]*n[3],m[1]*n[2]+m[3]*n[3],m[0]*n[4]+m[2]*n[5]+m[4],m[1]*n[4]+m[3]*n[5]+m[5]];
const groupM=n=>{const a=(n.rotate||0)*Math.PI/180,c=Math.cos(a),s=Math.sin(a),sx=n.scaleX??1,sy=n.scaleY??1;return[c*sx,s*sx,-s*sy,c*sy,n.x,n.y]};
const apply=(m,x,y)=>[m[0]*x+m[2]*y+m[4],m[1]*x+m[3]*y+m[5]];
export function lintDeck(d){
 const warnings=[],req=new Set(d.requires),warn=(at,message)=>warnings.push(at+': '+message);
 if(d.language!==undefined&&!LANG.test(d.language))warn('deck.language','"'+d.language+'" is not a BCP 47 tag such as en, zh-HK or zh-Hant-HK');
 const used=new Map(),mark=(cap,where)=>{if(!used.has(cap))used.set(cap,where)};
 const firstPage=new Map();
 for(const p of d.pages){
  if(p.interactions&&Object.keys(p.interactions).length)mark('interactions',p.id);
  for(const s of p.steps)for(const n of s.nodes){
   if(n.kind==='group'||n.parent)mark('groups',s.id+'.'+n.id);
   if(n.kind==='path')mark('paths',s.id+'.'+n.id);
   if(n.kind==='image')mark('raster-images',s.id+'.'+n.id);
   if(n.curve)mark('curved-travel',s.id+'.'+n.id);
   if(own(n,'t0')||own(n,'t1'))mark('timing-windows',s.id+'.'+n.id);
   if(!firstPage.has(n.id))firstPage.set(n.id,p.id);else if(firstPage.get(n.id)!==p.id)mark('shared-objects',s.id+'.'+n.id);
  }
 }
 for(const[cap,where]of used)if(!req.has(cap))warn('deck.requires','uses "'+cap+'" (first at '+where+') without declaring it');
 for(const p of d.pages){
  const s=p.steps.at(-1),by=new Map(s.nodes.map(n=>[n.id,n])),at=p.id+'/'+s.id;
  const opacity=n=>(n.opacity??1)*(n.parent&&by.has(n.parent)?opacity(by.get(n.parent)):1);
  const world=n=>n.parent&&by.has(n.parent)?mulM(world(by.get(n.parent)),groupM(by.get(n.parent))):[1,0,0,1,0,0];
  for(const n of s.nodes){
   if(n.kind==='group')continue;const op=opacity(n);
   if(op>0&&op<.999)warn(at+'.'+n.id,'partial opacity ('+op.toFixed(2)+') in the complete state; export_deck.py rejects it. Use a blended solid colour or opacity 1.');
   if(own(n,'trace')&&n.trace<1&&n.kind!=='line')warn(at+'.'+n.id,'partly traced '+n.kind+' in the complete state; export_deck.py rejects it.');
   if(n.kind==='text'&&op>0){
    const w=own(n,'w')?n.w:textExtent(n.text,n.fontSize,n.spacing||0),x0=n.x-(n.align==='end'?w:n.align==='middle'?w/2:0);
    const m=world(n),pts=[[x0,n.y-n.fontSize*.9],[x0+w,n.y-n.fontSize*.9],[x0,n.y+n.fontSize*.25],[x0+w,n.y+n.fontSize*.25]].map(([x,y])=>apply(m,x,y));
    const xs=pts.map(q=>q[0]),ys=pts.map(q=>q[1]),tol=2;
    if(Math.max(...xs)<0||Math.min(...xs)>d.width||Math.max(...ys)<0||Math.min(...ys)>d.height)warn(at+'.'+n.id,'text is entirely off the canvas in the complete state');
    else if(Math.min(...xs)<-tol||Math.max(...xs)>d.width+tol||Math.min(...ys)<-tol||Math.max(...ys)>d.height+tol)warn(at+'.'+n.id,'text may extend beyond the '+d.width+'x'+d.height+' canvas (estimated width '+Math.round(w)+'); text never wraps, so split or shorten it');
   }
  }
 }
 return warnings;
}
