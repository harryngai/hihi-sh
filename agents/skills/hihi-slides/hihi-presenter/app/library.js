/* Explicit file/folder importer. Never evaluates deck code or fetches sibling files. */
const FILE_BUDGET=64*1024*1024, BATCH_BUDGET=256*1024*1024;
const library=new Map(),notesStore=new Map(),dirtyNotes=new Set();let selectedKey=null,activeKey=null,noteOwnerKey=null;
function inspected(){return library.get(selectedKey)?.deck||deck;}
function inspectIndex(){const d=inspected();return browse??(selectedKey===activeKey?state.page:0);}
function rememberNotes(){if(role==='presenter'&&noteOwnerKey&&noteSlide){if(!notesStore.has(noteOwnerKey))notesStore.set(noteOwnerKey,{});notesStore.get(noteOwnerKey)[noteSlide]=$('notes').value;}}
function showNotes(){if(role!=='presenter'||!inspected())return;const d=inspected(),key=deckKey(d),i=inspectIndex(),id=d.pages[i].id;
 if(noteOwnerKey!==key||noteSlide!==id){rememberNotes();noteOwnerKey=key;noteSlide=id;$('notes').value=(notesStore.get(key)||{})[id]||'';}
 $('note-context').textContent=`${selectedKey===activeKey&&browse===null?'Live slide':'Private preview'} · ${d.title} · ${i+1}/${d.pages.length}`;
}
function showLibrary(){if(role!=='presenter')return;const root=$('deck-list');root.replaceChildren();const term=$('library-search').value.toLowerCase();
 for(const[key,{deck:d}]of library){if(!`${d.title} ${d.id}`.toLowerCase().includes(term))continue;
  const b=document.createElement('button');b.className='deck-card';b.dataset.deck=key;b.classList.toggle('selected',key===selectedKey);b.classList.toggle('live',key===activeKey);
  const title=document.createElement('strong'),small=document.createElement('small'),tag=document.createElement('span');title.textContent=d.title;small.textContent=`${d.pages.length} pages · ${d.revision}`;tag.textContent=key===activeKey?'LIVE':key===selectedKey?'INSPECTING':'DECK';tag.className='deck-tag';b.append(tag,title,small);b.onclick=()=>inspectDeck(key);root.appendChild(b);
 }
 $('library-count').textContent=`${library.size} deck${library.size===1?'':'s'}`;
 ['remove-deck','download-deck','go-live','notes','save-notes','export-notes','import-notes'].forEach(id=>$(id).disabled=!selectedKey);
 $('open-audience').disabled=!deck;renderDownloads();
}
function inspectDeck(key){if(!library.has(key))return;rememberNotes();selectedKey=key;browse=key===activeKey?null:0;noteSlide=null;noteOwnerKey=null;
 const d=inspected();$('selected-deck-title').textContent=d.title;$('selected-deck-meta').textContent=`${d.pages.length} pages · ${d.renderer} · ${d.revision}`;
 $('empty-library').hidden=true;$('private-inspection').hidden=false;buildNavigator();showLibrary();updatePreviews();showNotes();
 notice(`Inspecting “${d.title}” privately. Choose Go live to change the audience.`);
}
function buildNavigator(){const d=inspected(),root=$('slide-list');root.replaceChildren();$('search').value='';$('page-total').textContent=d?d.pages.length+' PAGES':'NO DECK';if(!d)return;
 d.pages.forEach((p,i)=>{const b=document.createElement('button');b.dataset.page=i;b.dataset.search=`${i+1} ${p.title} ${p.chapter||''}`.toLowerCase();
  const n=document.createElement('span'),t=document.createElement('span'),title=document.createElement('b'),c=document.createElement('small');n.className='num';n.textContent=String(i+1).padStart(2,'0');title.textContent=p.title;c.textContent=p.chapter||'';t.append(title,c);b.append(n,t);
  b.onclick=()=>{rememberNotes();browse=i;updatePreviews();showNotes();notice(`Private preview: ${i+1}. Audience unchanged. Choose Go live when ready.`);};root.appendChild(b);
 });
}
// Tag slide content with the deck language so browsers choose the right CJK glyph forms (2.3.0).
function applyDeckLanguage(d){const lang=typeof d.language==='string'&&/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(d.language)?d.language:'en';
 if(CONFIG.role!=='presenter'){document.documentElement.lang=lang;return;}
 for(const e of document.querySelectorAll('.stage, .preview-row, #print-root'))e.setAttribute('lang',lang);}
function installDeck(d,{isAudience=false}={}){
 rememberNotes();deck=d;pages=d.pages;W=d.width;H=d.height;applyDeckLanguage(d);activeKey=deckKey(d);state.page=0;state.step=0;state.transition=null;state.navId++;state.paused=false;state.pointer={visible:false};state.highlight=null;state.ink={};stroke=null;currentPose=[];
 configureStage();$('empty-stage')&&($('empty-stage').hidden=true);
 if(role==='presenter'){$('deck-name').textContent=d.title;$('open-audience').disabled=false;document.body.classList.add('has-deck');}
 if(!isAudience){chrome();broadcast();}else requestRender();
}
function goInspectedLive(){if(!selectedKey)return;rememberNotes();const d=inspected(),p=inspectIndex(),complete=$('go-complete').checked;
 const switching=activeKey!==selectedKey;if(switching)installDeck(d);browse=null;go(p,complete?d.pages[p].steps.length-1:0,switching);broadcast();showLibrary();$('stage').focus({preventScroll:true});
}
function addToLibrary(d,inspect=false){const key=deckKey(d);library.set(key,{deck:d});
 // Notes saved in this browser are a convenience; unreadable or mismatched ones are ignored.
 try{const n=JSON.parse(localStorage.getItem('hihi-notes/1.0/'+key)||'null');if(n){validateNotes(n,d);notesStore.set(key,n.notes);}}catch{}
 if(inspect)inspectDeck(key);
}
async function readFiles(files){
 const list=Array.from(files);let total=0;for(const f of list){total+=f.size;if(f.size>FILE_BUDGET)throw Error('File exceeds the 64 MiB import budget: '+f.name);}if(total>BATCH_BUDGET)throw Error('Batch exceeds the 256 MiB memory budget; import smaller groups. This is not a slide-count limit.');
 const paths=new Map(list.map(f=>[f.webkitRelativePath||f.name,f]));
 const candidates=list.filter(f=>/\.hihideck$/i.test(f.name)||f.name==='deck.json'||(!f.webkitRelativePath&&/\.json$/i.test(f.name)&&!/(?:notes|manifest|report)/i.test(f.name)));
 if(!candidates.length)throw Error('Select a .hihideck file, deck.json, or a folder containing deck.json files. Extract ZIP archives first.');
 let count=0;const failures=[];
 for(const f of candidates){try{
  const d=JSON.parse(await f.text());validateDeck(d);const full=f.webkitRelativePath||f.name,base=full.includes('/')?full.slice(0,full.lastIndexOf('/')+1):'';
  for(const a of Object.values(d.assets||{}))if(a.path){
   const file=paths.get(base+a.path);if(!file)throw Error('Missing asset '+a.path+'. Select the complete folder or pack it as .hihideck.');
   a.data=await new Promise((resolve,reject)=>{const r=new FileReader();r.onerror=()=>reject(Error('Asset read failed'));r.onload=()=>resolve('data:'+a.mime+';base64,'+String(r.result).split(',')[1]);r.readAsDataURL(file);});delete a.path;
  }
  validateDeck(d,{resolved:true});const key=deckKey(d);
  if(library.has(key)){if(JSON.stringify(library.get(key).deck)!==JSON.stringify(d))throw Error('Conflicting content for '+key+'. Increment revision before replacing a deck.');continue;}
  addToLibrary(d);count++;
  if(!selectedKey)selectedKey=key;
 }catch(e){failures.push(f.name+': '+e.message);}}
 if(selectedKey)inspectDeck(selectedKey);else showLibrary();
 $('import-status').textContent=`Imported ${count} deck${count===1?'':'s'}. `+(failures.length?failures.join(' | '):'Nothing goes live until you choose Go live.');
 if(failures.length)$('import-status').classList.add('error');else $('import-status').classList.remove('error');
 return {imported:count,errors:failures};
}
function blobDownload(data,name,mime='application/json'){
 const url=URL.createObjectURL(new Blob([data],{type:mime})),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),4000);
}
function downloadAsset(a,name){const raw=atob(a.data.split(',')[1]),bytes=Uint8Array.from(raw,c=>c.charCodeAt(0));blobDownload(bytes,name,a.mime);}
function renderDownloads(){if(role!=='presenter')return;const root=$('export-links');root.replaceChildren();const d=inspected();if(!d)return;
 for(const e of d.exports||[]){const b=document.createElement('button');b.textContent=`${e.theme} ${e.format.toUpperCase()}`;b.onclick=()=>downloadAsset(d.assets[e.asset],`${d.id}-${e.theme}.${e.format}`);root.appendChild(b);}
 if(!(d.exports||[]).length){const p=document.createElement('p');p.className='hint';p.textContent='No pre-generated PPTX/PDF files are attached to this deck. The SDK can build static companions; the app does not fake conversion.';root.appendChild(p);}
}
function downloadNotes(){rememberNotes();const d=inspected();if(!d)return;const n={schema:'hihi-notes/1.0',deckId:d.id,revision:d.revision,notes:notesStore.get(deckKey(d))||{}};
 blobDownload(JSON.stringify(n,null,2),d.id+'.private-notes.json');dirtyNotes.delete(deckKey(d));noteDirty=dirtyNotes.size>0;$('note-status').textContent='Private notes download requested. Keep this file separate from public decks.';
}
function wireLibrary(){
 $('import-decks').onclick=()=>$('deck-files').click();$('import-folder').onclick=()=>$('folder-files').click();
 for(const id of ['deck-files','folder-files'])$(id).onchange=async()=>{try{await readFiles($(id).files);}catch(e){$('import-status').textContent=e.message;$('import-status').classList.add('error');}finally{$(id).value='';}};
 $('library-search').oninput=showLibrary;
 $('remove-deck').onclick=()=>{if(!selectedKey)return;if(selectedKey===activeKey){notice('This deck is live. Present another deck before removing it from the library.');return;}
  rememberNotes();const k=selectedKey;library.delete(k);selectedKey=library.keys().next().value||null;browse=null;noteSlide=null;noteOwnerKey=null;if(selectedKey)inspectDeck(selectedKey);else showLibrary();notice('Removed from this tab’s library. Original files and notes are unchanged.');};
 $('download-deck').onclick=()=>{const d=inspected();if(d)blobDownload(JSON.stringify(d),`${d.id}-${d.revision}.hihideck`);};
 document.addEventListener('dragover',e=>{if(e.dataTransfer?.types.includes('Files')){e.preventDefault();e.dataTransfer.dropEffect='copy';}});
 document.addEventListener('drop',async e=>{if(!e.dataTransfer?.files.length)return;e.preventDefault();try{await readFiles(e.dataTransfer.files);}catch(err){$('import-status').textContent=err.message;}});
 showLibrary();
}
