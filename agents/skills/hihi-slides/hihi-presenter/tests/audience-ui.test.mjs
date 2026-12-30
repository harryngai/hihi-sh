// ---
// name: audience-ui.test.mjs
// description: Script audience-ui.test.mjs for hihi-slides.
// version: "1.0.0"
// updated: "2026.12.30"
// ---
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createAudienceChrome} from '../app/audience-ui.mjs';
function fixture(){
 let time=0,seq=0;const tasks=new Map(),changes=[];
 const ui=createAudienceChrome({idleMs:2200,clock:()=>time,
  schedule:(fn,delay)=>{const id=++seq;tasks.set(id,{fn,at:time+delay});return id},
  cancel:id=>tasks.delete(id),onChange:v=>changes.push(v)});
 function advance(ms){const end=time+ms;for(;;){const job=[...tasks].filter(([,t])=>t.at<=end).sort((a,b)=>a[1].at-b[1].at)[0];if(!job)break;time=job[1].at;tasks.delete(job[0]);job[1].fn();}time=end;}
 return {ui,advance,tasks,changes};
}
test('Audience starts with visible connection controls',()=>{const {ui}=fixture();assert.equal(ui.snapshot().visible,true)});
test('Waiting or disconnected controls never expire',()=>{const {ui,advance}=fixture();advance(50000);assert.equal(ui.snapshot().visible,true)});
test('Linked controls hide after 2.2 seconds',()=>{const {ui,advance}=fixture();ui.setLinked(true);advance(2199);assert.equal(ui.snapshot().visible,true);advance(1);assert.equal(ui.snapshot().visible,false)});
test('Repeated linked heartbeats do not reset the deadline',()=>{const {ui,advance}=fixture();ui.setLinked(true);for(let i=0;i<8;i++){advance(750);ui.setLinked(true);}assert.equal(ui.snapshot().visible,false)});
test('Pointer activity starts a fresh idle interval',()=>{const {ui,advance}=fixture();ui.setLinked(true);advance(2100);ui.activity();advance(2100);assert.equal(ui.snapshot().visible,true);advance(100);assert.equal(ui.snapshot().visible,false)});
test('An idle panel wakes on activity',()=>{const {ui,advance}=fixture();ui.setLinked(true);advance(3000);ui.activity();assert.equal(ui.snapshot().visible,true)});
test('Keyboard focus keeps controls visible',()=>{const {ui,advance}=fixture();ui.setLinked(true);ui.setKeyboardFocus(true);advance(20000);assert.equal(ui.snapshot().visible,true)});
test('Leaving keyboard focus restarts expiry',()=>{const {ui,advance}=fixture();ui.setLinked(true);ui.setKeyboardFocus(true);advance(3000);ui.setKeyboardFocus(false);advance(2200);assert.equal(ui.snapshot().visible,false)});
test('Focus outside controls cannot keep resetting an idle timer',()=>{const {ui,advance}=fixture();ui.setLinked(true);advance(2000);ui.setKeyboardFocus(false);advance(200);assert.equal(ui.snapshot().visible,false)});
test('Disconnect immediately restores hidden controls',()=>{const {ui,advance}=fixture();ui.setLinked(true);advance(3000);ui.setLinked(false);assert.equal(ui.snapshot().visible,true);advance(10000);assert.equal(ui.snapshot().visible,true)});
test('Reconnect gives a fresh bounded visibility window',()=>{const {ui,advance}=fixture();ui.setLinked(true);advance(3000);ui.setLinked(false);advance(4000);ui.setLinked(true);advance(2199);assert.equal(ui.snapshot().visible,true);advance(1);assert.equal(ui.snapshot().visible,false)});
test('Escape dismisses a linked panel',()=>{const {ui}=fixture();ui.setLinked(true);ui.setKeyboardFocus(true);ui.dismiss();assert.equal(ui.snapshot().visible,false)});
test('Escape cannot hide a disconnection error',()=>{const {ui}=fixture();ui.dismiss();assert.equal(ui.snapshot().visible,true)});
test('Refresh after idle does not wake controls',()=>{const {ui,advance}=fixture();ui.setLinked(true);advance(5000);ui.refresh();assert.equal(ui.snapshot().visible,false)});
test('Dispose clears timers and ignores subsequent activity',()=>{const {ui,tasks,changes,advance}=fixture();ui.setLinked(true);ui.dispose();assert.equal(tasks.size,0);const size=changes.length;advance(5000);ui.activity();ui.setLinked(false);assert.equal(changes.length,size)});
test('Invalid idle intervals are rejected',()=>{for(const idleMs of [0,-1,NaN,Infinity])assert.throws(()=>createAudienceChrome({idleMs}),RangeError)});
