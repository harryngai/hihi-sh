/* hihi SVG renderer API 1.1: adds two-stop gradients, glow and stroke tracing. Pure time-addressable poses; no controls or network. */
export const clamp=(v,a=0,b=1)=>Math.max(a,Math.min(b,v));
export const ease=p=>{p=clamp(p);return p*p*(3-2*p)};
// Per-object timing, named entry styles and shared identities belong to deck data:
// per-node timing windows (t0..t1 of the transition) and entry styles
// (fade | grow | draw | pop | rise | trace). Exiting nodes fade during EXIT.
export const EXIT=[0,0.35];
export const TRACEABLE=new Set(['line','path','rect','circle','ellipse']);
const FIXED=new Set(['id','kind','parent','t0','t1','enter','curve']);
export function entering(y){
 const n={...y,opacity:0},o=y.opacity??1;
 if(y.enter==='grow'&&y.kind==='rect'){n.w=0;n.opacity=o}
 else if(y.enter==='draw'&&y.kind==='line'){n.x2=y.x;n.y2=y.y;n.opacity=o}
 else if(y.enter==='pop'&&y.kind==='circle'){n.r=0;n.opacity=o}
 else if(y.enter==='rise'&&y.kind==='text'){n.y=y.y+14}
 else if(y.enter==='trace'&&TRACEABLE.has(y.kind)){n.trace=0;n.opacity=o}
 return n;
}
export function windowed(p,w0,w1){return w1>w0?clamp((p-w0)/(w1-w0)):(p>=w0?1:0)}
export function interpolate(a,b,p){
 p=clamp(p);if(p<=0)return a.map(n=>({...n}));if(p>=1)return b.map(n=>({...n}));const aa=new Map(a.map(n=>[n.id,n])), bb=new Map(b.map(n=>[n.id,n]));
 return [...[...aa.keys()].filter(id=>!bb.has(id)),...bb.keys()].map(id=>{
  let x=aa.get(id),y=bb.get(id),w;
  if(!x){x=entering(y);w=[y.t0??0,y.t1??1]}
  else if(!y){y={...x,opacity:0};w=EXIT}
  else w=[y.t0??0,y.t1??1];
  const q=windowed(p,w[0],w[1]),e=ease(q),n={...(q>=.5?y:x)};
  for(const k of new Set([...Object.keys(x),...Object.keys(y)])){
   if(FIXED.has(k))continue;
   if(typeof x[k]==='number'&&typeof y[k]==='number')n[k]=x[k]+(y[k]-x[k])*e;
  }
  if(Array.isArray(y.curve)&&typeof x.x==='number'&&typeof y.x==='number'){
   const [cx,cy,dx,dy]=y.curve,k=1-e;
   n.x=k*k*k*x.x+3*k*k*e*(x.x+cx)+3*k*e*e*(y.x+dx)+e*e*e*y.x;
   n.y=k*k*k*x.y+3*k*k*e*(x.y+cy)+3*k*e*e*(y.y+dy)+e*e*e*y.y;
  }
  n.opacity=(x.opacity??1)+((y.opacity??1)-(x.opacity??1))*e;return n;
 });
}
export function evaluated(snapshot,seconds){
 const t=snapshot.transition;if(!t)return snapshot.target;
 const p=clamp(t.phase+(snapshot.paused?0:seconds/t.duration));
 return p>=1?snapshot.target:interpolate(t.from,t.to,p);
}
export function toSlidePoint(rect,clientX,clientY){
 // Stage CSS enforces 16:9. Coordinates are inside that stage, not its parent.
 return [clamp((clientX-rect.left)/rect.width),clamp((clientY-rect.top)/rect.height)];
}
export function phaseAt(snapshot,seconds){
 return snapshot.transition?clamp(snapshot.transition.phase+(snapshot.paused?0:seconds/snapshot.transition.duration)):1;
}
const NS='http://www.w3.org/2000/svg';
const HEXCOLOR=/^#[0-9a-fA-F]{6}$/;
export function draw(svg,nodes,tokens,assets={}){
 // The deck's background role paints the slide even when the deck draws no full-canvas rect (2.3.0).
 svg.style.backgroundColor=tokens&&HEXCOLOR.test(tokens.background??'')?tokens.background:'';
 if(!svg._cache)svg._cache=new Map();const keep=new Set(),byId=new Map(nodes.map(n=>[n.id,n])),lastByParent=new Map();
 // Gradients and glow filters live in one <defs> per SVG; IDs carry a per-SVG prefix because previews share the document.
 if(!svg._defs||svg._defs.parentNode!==svg){svg._defs=document.createElementNS(NS,'defs');svg.insertBefore(svg._defs,svg.firstChild);svg._defsCache=new Map();}
 svg._uid??='h'+Math.random().toString(36).slice(2,8);const usedDefs=new Set();
 const def=(key,tag)=>{let d=svg._defsCache.get(key);if(!d||d.tagName!==tag){d?.remove();d=document.createElementNS(NS,tag);d.id=svg._uid+'-'+key;svg._defsCache.set(key,d);svg._defs.appendChild(d);}usedDefs.add(key);return d;};
 const color=v=>Object.prototype.hasOwnProperty.call(tokens,v)?tokens[v]:v??'none';
 const ensure=n=>{
  if(keep.has(n.id))return svg._cache.get(n.id);
  const parent=n.parent&&byId.has(n.parent)?ensure(byId.get(n.parent)):svg;
  let el=svg._cache.get(n.id);const tag=n.kind==='group'?'g':n.kind==='image'?'image':n.kind;
  if(el&&el.tagName.toLowerCase()!==tag){el.remove();svg._cache.delete(n.id);el=null}
  if(!el){el=document.createElementNS(NS,tag);el.dataset.nodeId=n.id;svg._cache.set(n.id,el)}
  const previous=lastByParent.get(parent)||(parent===svg?svg._defs:null);
  const next=previous?previous.nextSibling:parent.firstChild;
  if(next!==el)parent.insertBefore(el,next);
  lastByParent.set(parent,el);keep.add(n.id);
  const at=(k,v)=>el.setAttribute(k,String(v));
  at('opacity',n.opacity??1);at('fill',color(n.fill??(n.kind==='text'?'text':'none')));
  at('stroke',color(n.stroke??'none'));at('stroke-width',n.strokeWidth??2);
  if(n.gradient){const g=n.gradient,stops=g.stops.map(([o,c])=>[o,color(c)]),sig=JSON.stringify([g.type,g.angle??0,stops]);
   const d=def('g-'+n.id,g.type==='radial'?'radialGradient':'linearGradient');
   if(d._sig!==sig){d._sig=sig;if(g.type!=='radial')d.setAttribute('gradientTransform',`rotate(${g.angle??0} .5 .5)`);
    d.replaceChildren(...stops.map(([o,c])=>{const s=document.createElementNS(NS,'stop');s.setAttribute('offset',String(o));s.setAttribute('stop-color',c);return s;}));}
   at('fill',`url(#${d.id})`);}
  if(n.glow>0){const f=def('f-'+n.id,'filter');
   if(!f.firstChild){for(const[k,v]of[['x','-50%'],['y','-50%'],['width','200%'],['height','200%']])f.setAttribute(k,v);
    f.innerHTML='<feGaussianBlur in="SourceGraphic" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge>';}
   f.firstChild.setAttribute('stdDeviation',String(n.glow/2));at('filter',`url(#${f.id})`);}
  else el.removeAttribute('filter');
  if(typeof n.trace==='number'){at('pathLength',1);at('stroke-dasharray','1 1');at('stroke-dashoffset',1-clamp(n.trace));}
  else for(const k of ['pathLength','stroke-dasharray','stroke-dashoffset'])el.removeAttribute(k);
  if(n.kind==='group')at('transform',`translate(${n.x} ${n.y}) rotate(${n.rotate||0}) scale(${n.scaleX??1} ${n.scaleY??1})`);
  else {
   if(n.kind==='circle'){at('cx',n.x);at('cy',n.y);at('r',n.r)}
   else if(n.kind==='ellipse'){at('cx',n.x);at('cy',n.y);at('rx',n.rx);at('ry',n.ry)}
   else if(n.kind==='line'){at('x1',n.x);at('y1',n.y);at('x2',n.x2);at('y2',n.y2)}
   else if(n.kind==='path'){at('d',n.d);}
   else {at('x',n.x);at('y',n.y);
    if(n.kind==='rect'||n.kind==='image'){at('width',n.w);at('height',n.h);
     if(n.kind==='rect')at('rx',n.r??0);
     else {at('href',assets[n.asset]?.data||'');at('preserveAspectRatio','xMidYMid meet');at('role','img');at('aria-label',n.alt||'');}
    }else if(n.kind==='text'){
     at('font-size',n.fontSize??24);at('font-weight',n.weight??400);at('text-anchor',n.align??'start');
     at('font-family',n.fontFamily||'Arial, Helvetica, sans-serif');at('letter-spacing',n.spacing??0);
     if(el.textContent!==n.text)el.textContent=n.text??'';
    }
   }
   const base=n.kind==='path'?`translate(${n.x} ${n.y}) `:'';
   const ox=n.kind==='path'?0:n.x,oy=n.kind==='path'?0:n.y;
   if(base||n.rotate)at('transform',base+`rotate(${n.rotate||0} ${ox} ${oy})`);else el.removeAttribute('transform');
  }
  return el;
 };
 for(const n of nodes)ensure(n);
 for(const [id,el]of svg._cache)if(!keep.has(id)){el.remove();svg._cache.delete(id)}
 for(const [key,d]of svg._defsCache)if(!usedDefs.has(key)){d.remove();svg._defsCache.delete(key)}
}
export function bounds(n){
 if(n.kind==='circle')return[n.x-n.r,n.y-n.r,n.r*2,n.r*2];
 if(n.kind==='ellipse')return[n.x-n.rx,n.y-n.ry,n.rx*2,n.ry*2];
 if(['rect','image','path'].includes(n.kind))return[n.x,n.y,n.w,n.h];
 if(n.kind==='text'){const w=(n.text??'').length*(n.fontSize??24)*.56;return[n.x-(n.align==='end'?w:n.align==='middle'?w/2:0),n.y-(n.fontSize??24),w,(n.fontSize??24)*1.2];}
 if(n.kind==='group')return[n.x,n.y,0,0];
 return[Math.min(n.x,n.x2),Math.min(n.y,n.y2),Math.abs(n.x2-n.x),Math.abs(n.y2-n.y)];
}
export function actualBounds(svg,id){
 const el=svg._cache?.get(id);if(!el)return null;
 try{const b=el.getBBox(),m=svg.getScreenCTM().inverse().multiply(el.getScreenCTM());
 const points=[[b.x,b.y],[b.x+b.width,b.y],[b.x,b.y+b.height],[b.x+b.width,b.y+b.height]].map(([x,y])=>new DOMPoint(x,y).matrixTransform(m));
 const xs=points.map(p=>p.x),ys=points.map(p=>p.y);return[Math.min(...xs),Math.min(...ys),Math.max(...xs)-Math.min(...xs),Math.max(...ys)-Math.min(...ys)];
 }catch{return null}
}
// Gentle transitions retain grouping but replace spatial travel with opacity changes.
export function dissolve(a,b,p){
 const e=ease(p);const side=(ns,weight,prefix)=>ns.map(n=>({...n,id:prefix+n.id,parent:n.parent?prefix+n.parent:undefined,opacity:(n.opacity??1)*(n.parent?1:weight)}));
 return [...side(a,1-e,'out-'),...side(b,e,'in-')];
}
