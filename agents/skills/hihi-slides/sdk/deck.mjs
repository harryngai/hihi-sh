#!/usr/bin/env node
/** CLI: validate | pack | migrate. No npm dependencies. This CLI never changes the app. */
import fs from 'node:fs/promises';
import {constants} from 'node:fs';
import path from 'node:path';
import {validateDeck,lintDeck,safePath} from '../contracts/contract.mjs';
const [command,input,...rest]=process.argv.slice(2);
const get=(key)=>{const i=rest.indexOf(key);return i<0?null:rest[i+1]};
const MIB=1024*1024, MAX_ASSET=64*MIB, MAX_PACKAGE=128*MIB;
async function readBounded(file, limit){
 const handle=await fs.open(file,constants.O_RDONLY|(constants.O_NOFOLLOW||0)|(constants.O_NONBLOCK||0));
 try{
  const stat=await handle.stat(), {size}=stat;
  if(!stat.isFile()||size>limit)throw Error(`Input exceeds its byte budget or is not a regular file: ${file}`);
  const data=Buffer.allocUnsafe(size);
  for(let offset=0;offset<size;){const {bytesRead}=await handle.read(data,offset,size-offset,null);if(!bytesRead)throw Error('Input changed during read: '+file);offset+=bytesRead;}
  if((await handle.read(Buffer.alloc(1),0,1,null)).bytesRead)throw Error('Input grew during read: '+file);
  return data;
 }finally{await handle.close();}
}
async function write(file,data){if(!file)throw Error('Specify --out');await fs.mkdir(path.dirname(path.resolve(file)),{recursive:true});await fs.writeFile(file,JSON.stringify(data,null,2)+'\n',{flag:rest.includes('--overwrite')?'w':'wx'});}
try{
 if(!['validate','pack','migrate'].includes(command)||!input)throw Error('Usage: node sdk/deck.mjs validate|pack|migrate INPUT [--out OUTPUT] [--id ID] [--resolved] [--strict] [--overwrite]\n  validate/pack print advisory warnings (export blockers, undeclared capabilities, off-canvas text) to stderr; --strict makes them fail.');
 let d=JSON.parse((await readBounded(await fs.realpath(input),MAX_PACKAGE)).toString('utf8'));
 if(command==='migrate'){
  if(d.version!=='fancy-presenter-deck/1')throw Error('Only the prior flat-SVG fancy-presenter-deck/1 format is supported. This is not an HTML importer.');
  const id=get('--id');if(!id)throw Error('Migration requires --id');
  d={schema:'hihi-deck/1.0',id,revision:'1.0.0',title:d.title,language:'en',renderer:'svg/1',requires:['shared-objects','timing-windows','paired-themes'],width:d.width,height:d.height,themes:d.themes,assets:{},pages:d.pages.map(p=>{
   const result={...p,entryStep:p.steps[0].id,completeStep:p.steps.at(-1).id};
   if(result.interactions)result.interactions=Object.fromEntries(Object.entries(result.interactions).map(([id,a])=>[id,a.pageId?{action:'goto',pageId:a.pageId,stepId:d.pages.find(p=>p.id===a.pageId).steps[a.step||0].id}:a]));
   return result;
  })};
  if(rest.includes('--normalize-timing')){let count=0;for(const p of d.pages)for(const s of p.steps)for(const n of s.nodes){if((n.t1??1)>1){n.t1=1;count++;}}console.error('Migration: clipped '+count+' timing-window ends to 1; other pose/content fields unchanged.');}
  validateDeck(d);await write(get('--out'),d);
 }else{
  validateDeck(d,{resolved:rest.includes('--resolved')});
  const warnings=lintDeck(d);
  for(const w of warnings)console.error('Warning: '+w);
  if(warnings.length&&rest.includes('--strict'))throw Error(warnings.length+' warning(s) with --strict');
  if(command==='pack'){
   const root=await fs.realpath(path.dirname(path.resolve(input)));
   const assets=Object.values(d.assets||{});
   let budget=MAX_PACKAGE-Buffer.byteLength(JSON.stringify(d,null,2));
   for(const a of assets)if(a.path){
    if(!safePath(a.path))throw Error('Unsafe asset path '+a.path);
    const real=await fs.realpath(path.resolve(root,a.path));if(!real.startsWith(root+path.sep))throw Error('Asset escapes the selected deck directory (including symlinks)');
    const prefix='data:'+a.mime+';base64,';
    if(budget<prefix.length)throw Error('Packed deck exceeds the aggregate byte budget');
    const buffer=await readBounded(real,Math.min(MAX_ASSET,Math.floor((budget-prefix.length)/4)*3));
    budget-=prefix.length+4*Math.ceil(buffer.length/3);
    a.data=prefix+buffer.toString('base64');delete a.path;
   }
   validateDeck(d,{resolved:true});await write(get('--out'),d);
  }
  console.log(JSON.stringify({...validateDeck(d,{resolved:command==='pack'||rest.includes('--resolved')}),warnings:warnings.length,command},null,2));
 }
 if(command==='migrate')console.log(JSON.stringify({...validateDeck(d),command},null,2));
}catch(e){console.error('Deck failed: '+e.message);process.exitCode=1;}
