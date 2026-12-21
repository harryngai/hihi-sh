/* Portable same-computer presentation controller. No fetch, local-file module
   loading, server calls, third-party service, or per-frame screenshot streaming. */
const $=id=>document.getElementById(id), role=CONFIG.role;
let deck=null,pages=[],W=1200,H=675;
const now=()=>performance.timeOrigin+performance.now();
const clone=x=>JSON.parse(JSON.stringify(x)), NS='http://www.w3.org/2000/svg';
const mqDark=matchMedia('(prefers-color-scheme: dark)'),mqReduce=matchMedia('(prefers-reduced-motion: reduce)');
const boot=window.__FS_BOOT__||{}, expectedParent=window.opener;
const hostProfile=connectionProfile(window.origin,location.origin,location.protocol);
const startupTime=now();let handshake='starting',connectionError='',trustedParent=expectedParent,hadDeck=false;
const parentProfile=boot.parentProfile||connectionProfile(boot.parentOrigin,boot.parentOrigin,'blob:');
const peerMap=new Map();let port=null,connected=role!=='audience',lastHostPing=startupTime,seq=0,raf=0,receivedRevision=-1;
let browse=null,noteSlide=null,noteDirty=false,tool='interact',stroke=null;
let audienceChrome=null;
let timerStart=null,timerElapsed=0,lastFrame=null,hiddenAt=null,currentPose=[],localQuality='auto';
let state={page:0,step:0,revision:0,navId:0,transition:null,paused:false,theme:'system',resolvedTheme:mqDark.matches?'dark':'light',motion:'system',blackout:false,pointer:{visible:false},highlight:null,ink:{}};
const notice=t=>{if($('notice'))$('notice').textContent=t;};
const warning=t=>{notice(t);if(role==='audience'){$('connection').textContent=t;document.body.classList.add('disconnected');audienceChrome?.setLinked(false);}};
function fatal(e){const el=$('boot-error');el.hidden=false;el.textContent='Presentation error: '+(e?.message||e)+'. Open the extracted file in a normal browser. See CONNECTION-HELP.md for local-file and localhost troubleshooting.';}
window.addEventListener('error',e=>fatal(e.error||e.message));window.addEventListener('unhandledrejection',e=>fatal(e.reason));
function motion(){return state.motion==='system'?(mqReduce.matches?'gentle':'full'):state.motion;}
function phase(s=state){const t=s.transition;return !t?1:clamp((t.offset+(s.paused?0:Math.max(0,now()-t.started)))/t.duration);}
function target(s=state){return pages[s.page]?.steps[s.step]?.nodes||[];}
function pose(s=state){const p=phase(s),t=s.transition;if(!t||p>=1||motion()==='off')return target(s);return interpolate(t.from,t.to,p);}
function visiblePose(){const t=state.transition,p=phase();return t&&p<1&&motion()==='gentle'?dissolve(t.from,t.to,p):pose();}
function node(tag,attrs){const e=document.createElementNS(NS,tag);for(const[k,v]of Object.entries(attrs))e.setAttribute(k,String(v));return e;}
function overlays(){if(!deck)return;const root=$('overlay');root.replaceChildren();const t=deck.themes[state.resolvedTheme],mark=t.mark||t.threat||t.accent;
 const add=(tag,at)=>{const n=node(tag,at);root.appendChild(n);return n;};
 for(const path of state.ink[pages[state.page].id]||[]){add('polyline',{points:path.map(p=>`${p[0]*W},${p[1]*H}`).join(' '),fill:'none',stroke:mark,'stroke-width':4,'stroke-linecap':'round','stroke-linejoin':'round'});}
 if(stroke?.points.length)add('polyline',{points:stroke.points.map(p=>`${p[0]*W},${p[1]*H}`).join(' '),fill:'none',stroke:mark,'stroke-width':4});
 let rect=state.highlight?.rect;
 if(state.highlight?.objectId){const n=currentPose.find(n=>n.id===state.highlight.objectId);if(n&&(n.opacity??1)>.02){let[x,y,w,h]=actualBounds($('live'),n.id)||bounds(n);rect=[(x-7)/W,(y-7)/H,(w+14)/W,(h+14)/H];}}
 if(rect)add('rect',{x:rect[0]*W,y:rect[1]*H,width:Math.max(0,rect[2]*W),height:Math.max(0,rect[3]*H),rx:4,fill:mark,'fill-opacity':.12,stroke:mark,'stroke-width':3});
 if(state.pointer.visible){add('circle',{cx:state.pointer.x*W,cy:state.pointer.y*H,r:12,fill:'none',stroke:mark,'stroke-width':3});add('circle',{cx:state.pointer.x*W,cy:state.pointer.y*H,r:4,fill:mark});}
}
function requestRender(){if(!raf)raf=requestAnimationFrame(render);}
function render(){raf=0;if(!deck)return;const stamp=now();if(role==='viewer'&&state.transition&&!state.paused&&lastFrame&&stamp-lastFrame>250)state.transition.started+=stamp-lastFrame;lastFrame=stamp;
 currentPose=visiblePose();draw($('live'),currentPose,deck.themes[state.resolvedTheme],deck.assets);overlays();$('blackout').hidden=!state.blackout;
 $('live').dataset.page=String(state.page);$('live').dataset.step=String(state.step);$('live').dataset.phase=String(phase());$('live').setAttribute('aria-label',pages[state.page].title);
 if(phase()<1&&!state.paused&&!document.hidden)requestRender();
}
function status(){if(role!=='presenter')return;
 const open=[...peerMap.values()].filter(p=>!p.win.closed);
 const active=open.filter(p=>p.ready&&now()-p.lastAck<6000).length;
 $('connection').textContent=active?`${active} audience window${active>1?'s':''} connected`:open.length?'Audience connection pending':'No audience window';
 const acknowledged=open.filter(p=>p.ready&&now()-p.lastAck<6000&&p.ackRevision===state.revision).length;
 $('output-status').textContent=active?`${acknowledged}/${active} output(s) acknowledge current state · not a video mirror`:open.length?'Waiting for the audience handshake. Keep this presenter open; use Connection report if it does not connect.':'Open an audience window to present on a second display';}
function postSnapshot(p,pointerOnly=false){if(!deck)return;if(p.port&&p.ready){try{
 if(p.deckKey!==activeKey){p.port.postMessage({type:'DECK',deck:publicRenderDeck(deck),state});p.deckKey=activeKey;}
 else if(pointerOnly&&p.sentRevision===state.revision-1)p.port.postMessage({type:'POINTER',key:activeKey,pointer:state.pointer,revision:state.revision});
 else p.port.postMessage({type:'SNAPSHOT',key:activeKey,state});
 p.sentRevision=state.revision;
 }catch{p.ready=false;}}}
function broadcast(pointerOnly=false){state.revision++;for(const p of peerMap.values())postSnapshot(p,pointerOnly===true);}
function chrome(){updateLiveJump();if(!deck){requestRender();return;}const p=pages[state.page];$('position').textContent=`${state.page+1} / ${pages.length}`+(p.steps.length>1?` · build ${state.step+1}/${p.steps.length}`:'');
 $('pause').textContent=state.paused?'Resume motion':'Pause motion';if($('blank'))$('blank').textContent=state.blackout?'Restore slide':'Blackout';
 document.querySelectorAll('[data-action="previous"]').forEach(b=>b.disabled=state.page===0&&state.step===0);
 document.querySelectorAll('[data-action="next"]').forEach(b=>b.disabled=state.page===pages.length-1&&state.step===p.steps.length-1);
 document.querySelectorAll('[data-action="previous-slide"]').forEach(b=>b.disabled=state.page===0);
 document.querySelectorAll('[data-action="next-slide"]').forEach(b=>b.disabled=state.page===pages.length-1);
 if(role==='presenter'){updatePreviews();showNotes();}else{if($('slide-title'))$('slide-title').textContent=p.title;$('slide-summary').textContent=p.summary||'';const r=$('slide-reading');r.replaceChildren();for(const n of target().filter(n=>n.kind==='text'&&(n.opacity??1)>0)){const para=document.createElement('p');para.textContent=n.text;r.appendChild(para);}}
 if($('live-access-title')){$('live-access-title').textContent=p.title;$('live-access-summary').textContent=p.summary||'';}
 $('audience-theme').value=state.theme;
 if(role!=='presenter')document.body.classList.toggle('light',state.resolvedTheme==='light');requestRender();}
function configureStage(){document.querySelectorAll('svg[viewBox]').forEach(s=>s.setAttribute('viewBox',`0 0 ${W} ${H}`));document.documentElement.style.setProperty('--slide-ratio',`${W}/${H}`);}
function updatePreviews(){if(role!=='presenter')return;
 if(deck){for(const[k,i]of [['previous',state.page-1],['next',state.page+1]]){const svg=$(k+'-preview');svg.setAttribute('viewBox',`0 0 ${W} ${H}`);draw(svg,i<0||i>=pages.length?[]:pages[i].steps.at(-1).nodes,deck.themes[state.resolvedTheme],deck.assets);$(k+'-title').textContent=i<0?'Start':i>=pages.length?'End':`${i+1}. ${pages[i].title}`;}}
 const d=inspected();if(d){const i=inspectIndex(),svg=$('browse-preview');svg.setAttribute('viewBox',`0 0 ${d.width} ${d.height}`);draw(svg,d.pages[i].steps.at(-1).nodes,d.themes[state.resolvedTheme],d.assets);$('browse-title').textContent=`${i+1}. ${d.pages[i].title}`;}
 document.querySelectorAll('#slide-list button').forEach(b=>{b.classList.toggle('live',selectedKey===activeKey&&+b.dataset.page===state.page);b.classList.toggle('selected',+b.dataset.page===browse);});
}
function go(page,step=0,immediate=false){page=Math.max(0,Math.min(pages.length-1,Math.trunc(page)));step=Math.max(0,Math.min(pages[page].steps.length-1,Math.trunc(step)));if(!Number.isFinite(page)||!Number.isFinite(step))return;
 const from=visiblePose();rememberNotes();state.page=page;state.step=step;state.navId++;state.paused=false;state.highlight=null;state.pointer={visible:false};stroke=null;
 const ms=motion()==='gentle'?420:(pages[page].steps[step].duration||1.1)*1000;
 state.transition=immediate||motion()==='off'?null:{from:clone(from),to:clone(target()),started:now(),offset:0,duration:ms};lastFrame=null;chrome();}
const allowedAudience=new Set(['next','previous','next-slide','previous-slide','first','last','replay','pause','blackout','interact']);
function execute(action,args={}){if(!deck&&!['theme','motion'].includes(action))return;try{
 switch(action){
 case 'next':if(state.step+1<pages[state.page].steps.length)go(state.page,state.step+1);else if(state.page+1<pages.length)go(state.page+1);break;
 case 'previous':if(state.step>0)go(state.page,state.step-1);else if(state.page>0)go(state.page-1,pages[state.page-1].steps.length-1);break;
 case 'next-slide':if(state.page+1<pages.length)go(state.page+1);break;
 case 'previous-slide':if(state.page>0)go(state.page-1);break;
 case 'first':go(0);break;case 'last':go(pages.length-1,pages.at(-1).steps.length-1);break;
 case 'goto':go(args.page,args.complete?pages[args.page]?.steps.length-1:args.step||0);break;
 case 'replay':{const to=clone(target()),from=state.step?pages[state.page].steps[state.step-1].nodes:state.page?pages[state.page-1].steps.at(-1).nodes:target().filter(n=>n.id==='bg'||n.id==='background');state.transition=motion()==='off'?null:{from:clone(from),to,started:now(),offset:0,duration:motion()==='gentle'?420:(pages[state.page].steps[state.step].duration||1.1)*1000};state.paused=false;state.navId++;lastFrame=null;break;}
 case 'pause':{const t=state.transition;if(t){t.offset=phase()*t.duration;t.started=now();}state.paused=!state.paused;lastFrame=null;break;}
 case 'blackout':state.blackout=!state.blackout;break;
 case 'theme':if(!['light','dark','system'].includes(args.value))return;state.theme=args.value;state.resolvedTheme=state.theme==='system'?(mqDark.matches?'dark':'light'):state.theme;break;
 case 'motion':if(!['system','full','gentle','off'].includes(args.value))return;state.motion=args.value;if(motion()==='off')state.transition=null;break;
 case 'pointer':state.pointer=args.visible?{visible:true,x:clamp(args.x),y:clamp(args.y)}:{visible:false};break;
 case 'highlight':state.highlight=clone(args);break;
 case 'ink':{if(!Array.isArray(args.points)||args.points.length>1200||!args.points.every(p=>p.length===2&&p.every(Number.isFinite)))return;const k=pages[state.page].id;(state.ink[k]??=[]).push(args.points.map(p=>p.map(v=>clamp(v))));break;}
 case 'undo':state.ink[pages[state.page].id]?.pop();break;
 case 'clear':state.ink[pages[state.page].id]=[];state.highlight=null;state.pointer={visible:false};break;
 case 'interact':{const x=pages[state.page].interactions?.[args.objectId];if(!x){notice('No action is attached to this object.');return;}if(x.pageId){const p=pages.findIndex(p=>p.id===x.pageId);if(p>=0)go(p,x.stepId?pages[p].steps.findIndex(s=>s.id===x.stepId):0);}else if(x.action==='next'){execute('next');return;}else if(x.action==='highlight')state.highlight={objectId:args.objectId};else{notice('This interaction requires an adapter.');return;}break;}
 default:return;
 }
 if(action==='pointer'||action==='highlight'||action==='ink'||action==='undo'||action==='clear')requestRender();else chrome();broadcast(action==='pointer');
 }catch(e){warning(e.message);}}
function dispatch(action,args={}){if(role==='audience'){if(port&&connected&&allowedAudience.has(action))port.postMessage({type:'COMMAND',id:++seq,key:activeKey,action,args});else warning('Presenter disconnected. Reopen the audience from the presenter.');}else execute(action,args);}
function keydown(e){if(e.key==='Escape'){if(document.activeElement instanceof HTMLElement)document.activeElement.blur();$('stage').focus({preventScroll:true});if($('settings'))$('settings').hidden=true;tool='interact';if($('tool'))$('tool').value=tool;$('stage').classList.remove('drawing','pointing');if(role==='presenter')execute('pointer',{visible:false});return;}
 const el=e.target instanceof Element?e.target:null;
 if(e.defaultPrevented||e.isComposing||e.ctrlKey||e.altKey||e.metaKey||el?.closest('input,textarea,select,[role="textbox"]')||el?.isContentEditable)return;
 if(e.repeat)return;
 if((e.key===' '||e.key==='Enter')&&el?.closest('button,a,[role="button"]'))return;
 const a={ArrowRight:'next',ArrowDown:'next',ArrowLeft:'previous',ArrowUp:'previous',PageDown:'next-slide',PageUp:'previous-slide',Home:'first',End:'last',' ':'next',Enter:'next',r:'replay',R:'replay',b:'blackout',B:'blackout'}[e.key];
 if(a){e.preventDefault();dispatch(a);}else if(e.key.toLowerCase()==='f'){e.preventDefault();fullscreen();}else if(e.key.toLowerCase()==='l'&&role==='presenter'){e.preventDefault();$('tool').value='pointer';$('tool').dispatchEvent(new Event('change'));}}
function fullscreen(){try{const p=document.fullscreenElement?document.exitFullscreen?.():document.documentElement.requestFullscreen?.();if(p&&p.catch)p.catch(()=>warning('Fullscreen was refused. Use the browser’s fullscreen control on this window.'));else if(!p)warning('Use the browser’s fullscreen control on this window.');}catch{warning('Use the browser’s fullscreen control on this window.');}}
function setQuality(){localQuality=$('quality')?.value||'auto';const q=localQuality==='auto'?(matchMedia('(max-width:720px)').matches?'light':'rich'):localQuality;document.body.classList.toggle('quality-light',q==='light');document.body.classList.toggle('quality-minimal',q==='minimal');requestRender();}
function connectAudience(peer){if(peer.win.closed)return;peer.attempts=(peer.attempts||0)+1;peer.lastError='';const channel=new MessageChannel();if(peer.port)peer.port.close();peer.port=channel.port1;peer.ready=false;peer.lastOffer=now();peer.lastCommand=0;peer.deckKey=null;
 peer.port.onmessage=event=>{const m=event.data;if(!m||typeof m!=='object')return;
 if(m.type==='READY'){peer.stage='ready';peer.ready=true;peer.lastAck=now();postSnapshot(peer);status();}
 else if(m.type==='ACK'){peer.stage='acknowledged';peer.lastAck=now();peer.ackRevision=m.revision;status();}
 else if(m.type==='COMMAND'&&Number.isSafeInteger(m.id)&&m.id>peer.lastCommand&&m.key===activeKey&&allowedAudience.has(m.action)){peer.lastCommand=m.id;execute(m.action,m.args||{});}
 };peer.port.start();
 peer.stage='offered';
 try{peer.win.postMessage({ns:'hihi-presenter/1.0',type:'CONNECT',key:peer.key},peer.profile.target,[channel.port2]);}
 catch(e){peer.lastError=e.message;peer.stage='send-failed';peer.ready=false;peer.port.close();channel.port2.close();notice('Audience handshake could not be sent: '+e.message+'. Download a Connection report.');}}
function openAudience(){if(!deck){notice('Import a deck and choose Go live first.');return;} // Deliberately synchronous: preserve browser user activation.
 try{const key=Array.from(crypto.getRandomValues(new Uint32Array(4)),x=>x.toString(16).padStart(8,'0')).join('');
 const bootstrap='window.__FS_BOOT__='+JSON.stringify({key,parentProfile:hostProfile}).replace(/</g,'\\u003c')+';';
 const html=CONFIG.audienceHTML.replace('/*BROWSER_BOOT*/',bootstrap);const url=URL.createObjectURL(new Blob([html],{type:'text/html'}));
 const w=window.open(url,'hihi-audience-'+key,'popup,width=1280,height=800');
 if(!w){URL.revokeObjectURL(url);warning('Audience window blocked. Allow pop-ups for this presentation, then click Open audience window again. Your current slide is unchanged.');return;}
 const peer={win:w,key,url,profile:outputProfile(url,hostProfile),port:null,ready:false,lastAck:0,lastOffer:0,stage:'opened',attempts:0,lastError:''};peerMap.set(w,peer);status();notice('Audience window opened. Move it to the second display and use Fullscreen there. Arrow keys work in either window.');
 setTimeout(()=>{if(!peer.ready)connectAudience(peer);},300);
 }catch(e){warning('Cannot open an audience window here: '+e.message+'. Use the saved HTML in a normal browser and allow pop-ups.');}}
window.addEventListener('message',event=>{const m=event.data;if(!m||m.ns!=='hihi-presenter/1.0')return;
 if(role==='presenter'){
  const peer=peerMap.get(event.source);if(!peer||peer.win.closed||m.key!==peer.key)return;
  if(!acceptsMessageOrigin(peer.profile,event.origin)){peer.lastError='Rejected output origin: '+event.origin;return;}
  if(m.type==='HELLO'){peer.stage='hello';connectAudience(peer);}
 } else if(role==='audience'&&['DISCOVER','CONNECT'].includes(m.type)&&m.key===boot.key){
  if(trustedParent&&event.source!==trustedParent)return;
  if(!acceptsMessageOrigin(parentProfile,event.origin)){connectionError='Presenter origin mismatch ('+event.origin+')';handshake='origin-rejected';return;}
  if(!event.source)return;
  trustedParent=event.source;
  if(m.type==='DISCOVER'){if(!connected)sendHello();return;}
  if(event.ports.length!==1)return;
  if(port)port.close();port=event.ports[0];connected=false;handshake='channel-open';lastHostPing=now();seq=0;receivedRevision=-1;
  port.onmessage=e=>{const d=e.data;if(!d||typeof d!=='object')return;lastHostPing=now();
   if(d.type==='DECK'&&Number.isSafeInteger(d.state?.revision)&&d.state.revision>=receivedRevision){try{
    validateDeck(d.deck,{resolved:true});installDeck(d.deck,{isAudience:true});state=d.state;receivedRevision=state.revision;hadDeck=true;markLinked();document.body.classList.add('synchronized');chrome();ack();
   }catch(e){connectionError=e.message;handshake='deck-rejected';warning('Deck rejected: '+e.message);}}
   else if(d.type==='SNAPSHOT'&&d.key===activeKey&&Number.isSafeInteger(d.state?.revision)&&d.state.revision>=receivedRevision){state=d.state;receivedRevision=state.revision;markLinked();document.body.classList.add('synchronized');chrome();ack();}
   else if(d.type==='POINTER'&&d.key===activeKey&&d.revision===receivedRevision+1&&d.pointer&&typeof d.pointer.visible==='boolean'){
    state.pointer=d.pointer;state.revision=receivedRevision=d.revision;requestRender();ack();
   }
   else if(d.type==='PING'){if(hadDeck)markLinked();ack();}
  };
  port.onmessageerror=()=>{connected=false;connectionError='Message could not be decoded';handshake='message-error';warning('Connection interrupted. Click Retry connection.');};
  port.start();port.postMessage({type:'READY'});$('connection').textContent='Connected channel · waiting for slide…';
  // Public audience document only. The trusted parent reference is used for
  // messaging, never for reading the private presenter's DOM or notes.
  try{window.opener=null;}catch{}
 }});
function markLinked(){connected=true;handshake='linked';connectionError='';document.body.classList.remove('disconnected');$('connection').textContent='Linked · arrow keys enabled';audienceChrome?.setLinked(true);}
function sendHello(){
 if(!trustedParent||!boot.key){connectionError='No presenter reference yet';return;}
 try{trustedParent.postMessage({ns:'hihi-presenter/1.0',type:'HELLO',key:boot.key},parentProfile.target);handshake='hello-sent';}
 catch(e){connectionError=e.message;handshake='hello-failed';}
}
function retryConnection(){connected=false;lastHostPing=now();connectionError='';handshake='retrying';$('connection').textContent='Retrying connection… Keep the presenter open.';sendHello();}
function ack(){if(!port)return;port.postMessage({type:'ACK',revision:state.revision,navId:state.navId,phase:phase(),visible:!document.hidden});}
function hit(pt,onlyInteractive=false){const x=pt[0]*W,y=pt[1]*H;return [...currentPose].reverse().find(n=>{if(onlyInteractive&&!pages[state.page].interactions?.[n.id])return false;if(['bg','background','halo'].includes(n.id)||(n.opacity??1)<.25)return false;const[a,b,w,h]=actualBounds($('live'),n.id)||bounds(n);return x>=a&&x<=a+w&&y>=b&&y<=b+h;});}
function point(e){const r=$('stage').getBoundingClientRect();return [clamp((e.clientX-r.left)/r.width),clamp((e.clientY-r.top)/r.height)];}
let pointerAt=0,touchStart=null;
function wireStage(){const stage=$('stage');stage.addEventListener('pointerdown',e=>{if(!deck)return;stage.focus({preventScroll:true});const p=point(e);touchStart={p,time:now()};if(role!=='presenter')return;
 if(['pointer','highlight','pen'].includes(tool)){e.preventDefault();stage.setPointerCapture(e.pointerId);}
 if(tool==='pointer')execute('pointer',{visible:true,x:p[0],y:p[1]});
 if(['highlight','pen'].includes(tool)){if(phase()<1){notice('Wait for the reading hold before drawing.');return;}stroke={points:[p],kind:tool};}
 if(tool==='object'){const n=hit(p);if(n)execute('highlight',{objectId:n.id});}
 if(tool==='interact'){const n=hit(p,true);if(n&&pages[state.page].interactions?.[n.id])execute('interact',{objectId:n.id});}
 });
 stage.addEventListener('pointermove',e=>{if(!deck)return;const p=point(e);if(role==='presenter'&&tool==='pointer'&&(e.pointerType==='mouse'||e.buttons)&&now()-pointerAt>25){pointerAt=now();execute('pointer',{visible:true,x:p[0],y:p[1]});}if(stroke&&stroke.points.length<1200){stroke.points.push(p);requestRender();}});
 stage.addEventListener('pointerup',e=>{if(!deck)return;const p=point(e);if(stroke){const x=stroke;stroke=null;if(x.kind==='pen'&&x.points.length>1)execute('ink',{points:x.points});else if(x.kind==='highlight'){const a=x.points[0];execute('highlight',{rect:[Math.min(a[0],p[0]),Math.min(a[1],p[1]),Math.abs(a[0]-p[0]),Math.abs(a[1]-p[1])]});}return;}
 if(role!=='presenter'&&touchStart){const dx=p[0]-touchStart.p[0],dy=p[1]-touchStart.p[1];if(e.pointerType==='touch'&&Math.abs(dx)>.12&&Math.abs(dx)>Math.abs(dy)*1.5)dispatch(dx<0?'next':'previous');else if(Math.abs(dx)<.01&&Math.abs(dy)<.01){const n=hit(p,true);if(n&&pages[state.page].interactions?.[n.id])dispatch('interact',{objectId:n.id});}}
 touchStart=null;});
 stage.addEventListener('pointercancel',()=>{stroke=null;touchStart=null;if(role==='presenter')execute('pointer',{visible:false});requestRender();});
 stage.addEventListener('pointerleave',e=>{if(role==='presenter'&&tool==='pointer'&&!stroke&&e.pointerType==='mouse')execute('pointer',{visible:false});});}
function updateLiveJump(){
 const select=$('live-jump');if(!select)return;
 if(select._liveDeck!==deck){
  select.replaceChildren();select._liveDeck=deck;
  if(deck){pages.forEach((p,i)=>{const o=document.createElement('option');o.value=String(i);o.textContent=`${i+1} / ${pages.length} — ${p.title}`;select.appendChild(o);});}
  else{const o=document.createElement('option');o.value='';o.textContent='No deck live';select.appendChild(o);}
 }
 select.disabled=!deck;select.value=deck?String(state.page):'';
}
function wireAudienceChrome(){
 // Audience windows, and the public viewer while fullscreen (slideshow), hide their controls when idle.
 if(role!=='audience'&&role!=='viewer')return;
 const panel=role==='audience'?$('audience-controls'):document.querySelector('.viewer-controls');if(!panel)return;
 let keyboardInput=false,lastPoint=null;
 audienceChrome=createAudienceChrome({onChange:visible=>{
  // A mouse-clicked Fullscreen button must not pin the panel forever. Keep
  // true keyboard focus visible; move only stale pointer focus off hidden UI.
  if(!visible&&panel.contains(document.activeElement)&&!keyboardInput)$('stage').focus({preventScroll:true});
  document.body.classList.toggle('output-ui-visible',visible);
  document.body.classList.toggle('output-ui-idle',!visible);
  panel.setAttribute('aria-hidden',String(!visible));
 }});
 const activity=()=>audienceChrome.activity();
 document.addEventListener('pointermove',e=>{
  const point=[e.clientX,e.clientY];
  if(!lastPoint||point[0]!==lastPoint[0]||point[1]!==lastPoint[1])activity();
  lastPoint=point;
 },{passive:true});
 document.addEventListener('pointerdown',()=>{keyboardInput=false;audienceChrome.setKeyboardFocus(false);activity();},{capture:true,passive:true});
 document.addEventListener('keydown',e=>{
  if(e.key==='Tab'){keyboardInput=true;activity();}
  else if(e.key==='Escape'){keyboardInput=false;audienceChrome.dismiss();}
  else if(panel.contains(e.target)){keyboardInput=true;audienceChrome.setKeyboardFocus(true);activity();}
 },true);
 document.addEventListener('focusin',e=>{
  if(keyboardInput){audienceChrome.setKeyboardFocus(panel.contains(e.target));if(panel.contains(e.target))activity();}
 });
 document.addEventListener('focusout',()=>{
  // Focusout happens before the next target is assigned. Evaluate afterwards.
  queueMicrotask(()=>audienceChrome.setKeyboardFocus(keyboardInput&&panel.contains(document.activeElement)));
 });
 document.addEventListener('fullscreenchange',()=>{
  if(role==='viewer'){const on=!!document.fullscreenElement;document.body.classList.toggle('slideshow',on);audienceChrome.setLinked(on);}
  activity();
 });
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)audienceChrome.refresh();});
 addEventListener('pagehide',()=>audienceChrome.dispose());
}
function wirePresenter(){
 wireLibrary();
 const liveJump=$('live-jump');let pointerChoice=false;
 liveJump.addEventListener('pointerdown',()=>{pointerChoice=true;});
 liveJump.addEventListener('keydown',()=>{pointerChoice=false;});
 liveJump.onchange=()=>{
  const page=Number(liveJump.value);
  if(!deck||!Number.isSafeInteger(page)||page<0||page>=pages.length){updateLiveJump();return;}
  const refocus=pointerChoice;pointerChoice=false;
  // This selects within the LIVE deck, not the privately inspected deck.
  // Re-selecting the current complete page should not replay its transition.
  if(page!==state.page||state.step!==pages[page].steps.length-1)dispatch('goto',{page,complete:true});
  notice(`Live output: ${page+1} / ${pages.length} — ${pages[page].title}. Complete state selected. Private inspection unchanged.`);
  if(refocus)$('stage').focus({preventScroll:true});
 };
 liveJump.addEventListener('blur',()=>{pointerChoice=false;});
 $('search').oninput=()=>document.querySelectorAll('#slide-list button').forEach(b=>b.hidden=!b.dataset.search.includes($('search').value.toLowerCase()));
 $('go-live').onclick=goInspectedLive;$('open-audience').onclick=openAudience;
 $('console-theme').onchange=()=>{const x=$('console-theme').value;document.body.classList.toggle('light',x==='light'||x==='system'&&!mqDark.matches);};
 $('tool').onchange=()=>{tool=$('tool').value;stroke=null;$('stage').classList.toggle('drawing',['pen','highlight'].includes(tool));$('stage').classList.toggle('pointing',tool==='pointer');if(tool!=='pointer')execute('pointer',{visible:false});notice('Tool: '+tool+'. Escape returns focus to the slide.');$('stage').focus({preventScroll:true});};
 $('notes').oninput=()=>{rememberNotes();if(inspected())dirtyNotes.add(deckKey(inspected()));noteDirty=dirtyNotes.size>0;$('note-status').textContent='Unsaved edits. Save in browser or download a private backup.';};
 $('save-notes').onclick=()=>{rememberNotes();const d=inspected();if(!d)return;const n={schema:'hihi-notes/1.0',deckId:d.id,revision:d.revision,notes:notesStore.get(deckKey(d))||{}};
 try{localStorage.setItem('hihi-notes/1.0/'+deckKey(d),JSON.stringify(n));dirtyNotes.delete(deckKey(d));noteDirty=dirtyNotes.size>0;$('note-status').textContent='Saved in this browser. Download a portable backup too.';}catch{$('note-status').textContent='Browser storage unavailable. Download notes to keep them; edits remain in this tab.';}};
 $('export-notes').onclick=downloadNotes;$('import-notes').onclick=()=>{if(inspected())$('notes-file').click();};
 $('notes-file').onchange=async()=>{try{const f=$('notes-file').files[0];if(!f)return;if(f.size>2e6)throw Error('Notes file is too large');const n=JSON.parse(await f.text()),d=inspected();validateNotes(n,d);rememberNotes();notesStore.set(deckKey(d),{...(notesStore.get(deckKey(d))||{}),...n.notes});noteSlide=null;showNotes();dirtyNotes.add(deckKey(d));noteDirty=dirtyNotes.size>0;$('note-status').textContent='Notes imported privately. Save or download to retain edits.';}catch(e){$('note-status').textContent=e.message;}finally{$('notes-file').value='';}};
 $('timer-toggle').onclick=()=>{if(timerStart!==null){timerElapsed+=now()-timerStart;timerStart=null;}else timerStart=now();$('timer-toggle').textContent=timerStart===null?'Start timer':'Pause timer';};$('timer-reset').onclick=()=>{timerElapsed=0;if(timerStart!==null)timerStart=now();};
 addEventListener('beforeunload',e=>{if(noteDirty){e.preventDefault();e.returnValue='';}});
}
function printViews(){const r=$('print-root');r.replaceChildren();for(const p of pages){const d=document.createElement('div');d.className='print-page';const svg=node('svg',{viewBox:`0 0 ${W} ${H}`});draw(svg,p.steps.at(-1).nodes,deck.themes[state.resolvedTheme],deck.assets);d.appendChild(svg);r.appendChild(d);}}
function wirePresenterMode(deckJSON){
 // One-file deck: the viewer carries the presenter document and opens it with this deck preloaded.
 const b=$('presenter-mode');b.hidden=false;
 b.onclick=()=>{const json=deckJSON.replace(/</g,'\\u003c').replace(/\u2028/g,'\\u2028').replace(/\u2029/g,'\\u2029');
  location.assign(URL.createObjectURL(new Blob([CONFIG.presenterHTML.replace('"__HIHI_INITIAL_DECK__"',()=>json)],{type:'text/html'})));};
}
function start(){try{
 configureStage();
 if(role==='presenter')wirePresenter();
 if(role==='audience'||role==='viewer')wireAudienceChrome();
 if(CONFIG.initialDeck){const initialJSON=JSON.stringify(CONFIG.initialDeck);validateDeck(CONFIG.initialDeck,{resolved:true});installDeck(CONFIG.initialDeck);
   if(role==='presenter')addToLibrary(CONFIG.initialDeck,true);
   if(role==='viewer'&&CONFIG.presenterHTML)wirePresenterMode(initialJSON);}
 document.addEventListener('keydown',keydown);
 document.querySelectorAll('[data-action]').forEach(b=>b.onclick=()=>dispatch(b.dataset.action));
 $('fullscreen').onclick=fullscreen;if($('output-fullscreen'))$('output-fullscreen').onclick=fullscreen;
 $('audience-theme').onchange=()=>{dispatch('theme',{value:$('audience-theme').value});if(role==='presenter')$('stage').focus({preventScroll:true});};
 $('motion').onchange=()=>{if(role==='audience'){state.motion=$('motion').value;requestRender();}else dispatch('motion',{value:$('motion').value});};$('quality').onchange=setQuality;wireStage();
 if(role==='viewer'){if(!deck)throw Error('Public viewer needs a deck');pages.forEach((p,i)=>{const o=document.createElement('option');o.value=i;o.textContent=`${i+1}. ${p.title}`;$('jump').appendChild(o);});$('jump').onchange=()=>{dispatch('goto',{page:+$('jump').value,complete:true});$('settings').hidden=true;$('stage').focus({preventScroll:true});};$('settings-toggle').onclick=()=>{$('settings').hidden=!$('settings').hidden;if($('settings').hidden)$('stage').focus({preventScroll:true});};$('print').onclick=()=>{printViews();window.print();};addEventListener('beforeprint',printViews);}
 mqDark.addEventListener('change',()=>{if(role!=='audience'&&state.theme==='system')execute('theme',{value:'system'});if(role==='presenter')$('console-theme').onchange();});mqReduce.addEventListener('change',requestRender);
 document.addEventListener('visibilitychange',()=>{if(role==='viewer'){if(document.hidden)hiddenAt=now();else if(hiddenAt){if(state.transition)state.transition.started+=now()-hiddenAt;hiddenAt=null;lastFrame=null;}}if(!document.hidden)requestRender();if(role==='audience')ack();});
 addEventListener('resize',()=>{setQuality();requestRender();});
 if(role==='audience'){connected=false;handshake='waiting';document.body.classList.add('disconnected');sendHello();if($('retry-connection'))$('retry-connection').onclick=retryConnection;}
 if($('connection-report'))$('connection-report').onclick=downloadConnectionReport;
 chrome();setQuality();$('boot-error').hidden=true;$('stage').focus({preventScroll:true});
 setInterval(()=>{
 if(role==='presenter'){for(const[w,p]of peerMap){if(w.closed){p.port?.close();URL.revokeObjectURL(p.url);peerMap.delete(w);continue;}try{w.postMessage({ns:'hihi-presenter/1.0',type:'DISCOVER',key:p.key},p.profile.target);}catch(e){p.lastError=e.message;p.ready=false;}if((!p.ready||now()-p.lastAck>5000)&&now()-p.lastOffer>1500){connectAudience(p);}else if(p.ready){try{p.port.postMessage({type:'PING'});}catch(e){p.lastError=e.message;p.ready=false;}}}status();const t=Math.floor((timerElapsed+(timerStart===null?0:now()-timerStart))/1000);$('timer').textContent=String(Math.floor(t/60)).padStart(2,'0')+':'+String(t%60).padStart(2,'0');}
 else if(role==='audience'&&now()-lastHostPing>8000){connected=false;handshake='timed-out';warning(hadDeck?'Presenter connection interrupted. Keep the presenter open and click Retry connection.':'Audience opened, but the presenter handshake has not completed. Click Retry connection or see Connection report.');}
 },750);
 }catch(e){fatal(e);}}
// Read-only diagnostics: no notes, tokens, port or mutation functions are exposed.
window.hihiSlidesDiagnostics=()=>({version:'2.3.2',contract:'hihi-deck/1.0',role,audienceControls:audienceChrome?.snapshot()||null,activeKey,selectedKey,library:[...library.keys()],page:state.page,step:state.step,count:pages.length,phase:phase(),navId:state.navId,revision:state.revision,paused:state.paused,blackout:state.blackout,theme:state.resolvedTheme,motion:motion(),quality:localQuality,browse,connected,outputs:[...peerMap.values()].filter(p=>p.ready&&!p.win.closed).length,pointer:clone(state.pointer),highlight:clone(state.highlight),inkPaths:(state.ink[pages[state.page]?.id]||[]).length,pose:clone(currentPose)});
// start() is called by the bundled bootstrap after library functions are defined.

// Diagnostic export deliberately contains no deck text, note text, local paths,
// session keys, port objects, private library metadata, or active credentials.
window.hihiConnectionDiagnostics=()=>({version:'2.3.2',role,protocol:location.protocol,urlOrigin:location.origin,globalOrigin:window.origin,messagingProfile:hostProfile,expectedParentProfile:role==='audience'?parentProfile:null,initialOpenerPresent:!!expectedParent,trustedParentPresent:!!trustedParent,connected,handshake,lastMessageAgeMs:role==='audience'?Math.round(now()-lastHostPing):null,error:connectionError,userAgent:navigator.userAgent,outputs:[...peerMap.values()].map(p=>({closed:p.win.closed,stage:p.stage,ready:p.ready,attempts:p.attempts,profile:p.profile,lastAcknowledgmentAgeMs:p.lastAck?Math.round(now()-p.lastAck):null,error:p.lastError||''}))});
function downloadConnectionReport(){const report=JSON.stringify(window.hihiConnectionDiagnostics(),null,2);const url=URL.createObjectURL(new Blob([report],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='hihi-presenter-connection-'+role+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),15000);}
