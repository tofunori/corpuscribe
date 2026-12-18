import fs from 'node:fs';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {setTimeout as wait} from 'node:timers/promises';
import {Preferences,sendComparison,consensus,axes} from '../../dist/preferences.js';
process.umask(0o077);
const dir='data/preferences-v1/',json=f=>JSON.parse(fs.readFileSync(dir+f+'.json')),sha=t=>createHash('sha256').update(t).digest('hex');
const prof=Preferences.load(dir+'profile.json');
const stress=process.argv.includes("--stress"); const items=stress?json("stress"):[...json('fresh'),...json('hold')];
const tasks=[];
for(const item of items){
 for(const personalized of [true,false]){
  for(const reverse of [false,true]){
   const pair={a:reverse?item.after:item.before,b:reverse?item.before:item.after,context:item.context||''};
   const body=prof.plan(pair,personalized);
   assert(!/Thierry|\/Users\/|approved.json|@gmail|AQ\./i.test(body.input),item.id);
   const key=sha(JSON.stringify(body));
   tasks.push({id:item.id,personalized,reverse,key,body});
  }
 }
}
tasks.sort((a,b)=>a.key.localeCompare(b.key));
console.log(tasks.length,'blind requests');
fs.mkdirSync(dir+'answers',{recursive:true});
if(process.argv.includes('--send')){
 const key=process.env.GEMINI_API_KEY||fs.readFileSync(0,'utf8').trim();assert(key);
 let done=0;
 for(const t of tasks){
  const path=dir+'answers/'+t.key+'.json';
  if(!fs.existsSync(path)){
   for(let i=0;;i++){
    try{let r=await sendComparison(t.body,key);fs.writeFileSync(path,JSON.stringify(r),{flag:'wx'});break}
    catch(e){if(i>=3||!/HTTP (429|50[0234])/.test(e.message))throw e;await wait(5000*(i+1))}
   }
  }
  if(++done%20===0)console.log(done);
 }
}
if(!tasks.every(t=>fs.existsSync(dir+'answers/'+t.key+'.json')))process.exit();
for(const x of items){
 for(const p of [true,false]){
  const get=r=>json('answers/'+tasks.find(t=>t.id===x.id&&t.personalized===p&&t.reverse===r).key);
  x[p?'profile':'generic']=consensus(get(false),get(true));
 }
}
const report={fingerprint:prof.fingerprint,items};
fs.writeFileSync(dir+(stress?'stress-results.json':'results.json'),JSON.stringify(report,null,2));
for(let subset of [items.slice(0,24),items.slice(24)])for(let a of [...axes,'all']){
 const set=subset.filter(x=>x.axis===a||a==='all');
 console.log(a,...['generic','profile'].map(k=>Object.fromEntries(Object.entries(Object.groupBy(set,x=>x[k][x.axis])).map(([k,v])=>[k,v.length]))));
}
