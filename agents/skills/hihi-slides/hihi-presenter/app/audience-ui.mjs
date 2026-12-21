/* Audience chrome policy. No deck, note, network or rendering state is touched.
   Only a real activity or link-state change resets the idle deadline. */
export function createAudienceChrome({idleMs=2200,clock=()=>Date.now(),
 schedule=(fn,ms)=>setTimeout(fn,ms),cancel=id=>clearTimeout(id),onChange=()=>{}}={}){
 if(!Number.isFinite(idleMs)||idleMs<=0)throw new RangeError('idleMs must be positive');
 let linked=false,keyboardFocus=false,visible=true,timer=null,deadline=clock()+idleMs,disposed=false;
 const clear=()=>{if(timer!==null){cancel(timer);timer=null;}};
 const show=value=>{if(visible!==value){visible=value;onChange(value);}};
 function reconcile(){
  clear();if(disposed)return;
  if(!linked||keyboardFocus){show(true);return;}
  const remaining=deadline-clock();
  if(remaining<=0){show(false);return;}
  show(true);timer=schedule(()=>{timer=null;reconcile();},remaining);
 }
 onChange(true);
 return {
  activity(){if(disposed)return;deadline=clock()+idleMs;reconcile();},
  setLinked(value){if(disposed||linked===!!value)return;linked=!!value;deadline=clock()+idleMs;reconcile();},
  setKeyboardFocus(value){if(disposed||keyboardFocus===!!value)return;keyboardFocus=!!value;deadline=clock()+idleMs;reconcile();},
  dismiss(){if(disposed)return;keyboardFocus=false;deadline=clock();reconcile();},
  refresh(){reconcile();},
  snapshot(){return {visible,linked,keyboardFocus,idleMs};},
  dispose(){clear();disposed=true;}
 };
}
