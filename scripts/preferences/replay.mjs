import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {setTimeout as wait} from 'node:timers/promises';
import assert from 'node:assert/strict';
import {Preferences,sendComparison,consensus} from '../../dist/preferences.js';
process.umask(0o077);
const old='data/preferences-v1/',dir='data/preferences-v2/',read=f=>JSON.parse(fs.readFileSync(f+'.json'));
const sha=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const v1=Preferences.load(old+'profile.json'),profile=read(dir+'profile'),v2=new Preferences(profile);
const items=[...read(old+'results').items,...read(old+'stress-results').items];
const requests=new Map();
function plan(p,x,invert){
 return p.plan({a:invert?x.after:x.before,b:invert?x.before:x.after,context:x.context??''});
}
for(const x of items){
 const split={...profile,lessons:profile.lessons.filter(t=>t.id!==x.id)};
 assert(!split.entries.some(t=>t.id===x.id));
 const held=new Preferences(split);
 x.queries={original:[],held:[],full:[]};
 for(const reverse of [false,true]){
  x.queries.original.push(read(old+'answers/'+sha(plan(v1,x,reverse))));
  for(const [name,prof] of [['held',held],['full',v2]]){
   const body=plan(prof,x,reverse),key=sha(body);
   assert(!/Thierry|\/Users\/|approved.json|@gmail|AQ\./i.test(body.input));
   if(name==='held')assert(!profile.lessons.some(t=>t.id===x.id&&JSON.stringify(body).includes(t.principle)));
   requests.set(key,body);x.queries[name].push(key);
  }
 }
 assert.deepEqual(consensus(...x.queries.original),x.profile);
}
console.log(requests.size,'requests');
if(process.argv.includes('--send')){
 const secret=process.env.GEMINI_API_KEY||fs.readFileSync(0,'utf8').trim();assert(secret);
 let done=0;
 for(const [key,body] of [...requests].sort(([a],[b])=>a.localeCompare(b))){
  const file=dir+'answers/'+key+'.json';
  if(!fs.existsSync(file)){
   for(let i=0;;i++){
    try{const data=await sendComparison(body,secret);fs.writeFileSync(file,JSON.stringify(data),{flag:'wx'});break}
    catch(e){if(i>=3||!/HTTP (429|50[0234])/.test(e.message))throw e;await wait(5000*(i+1))}
   }
  }
  if(++done%25===0)console.log(done)
 }
}
if(![...requests.keys()].every(k=>fs.existsSync(dir+'answers/'+k+'.json')))process.exit();
for(const x of items){
 for(const key of ['held','full'])x[key]=consensus(...x.queries[key].map(k=>read(dir+'answers/'+k)));
 x.raw=x.queries.original.map(r=>r[x.axis].choice);
 x.retrieval=[v1,v2].map(p=>p.profile(x.before,x.after).find(t=>t.axis===x.axis).precedent?.id??null);
 if(x.id.startsWith('H'))console.log(x.id,x.profile[x.axis],x.held[x.axis],x.full[x.axis],x.retrieval);
}
for(const sub of ['N','C','H'])console.log(sub,['profile','held','full'].map(k=>items.filter(x=>x.id.startsWith(sub)&&x[k][x.axis]===(x.expected||'B')).length))
fs.writeFileSync(dir+'results.json',JSON.stringify({fingerprint:v2.fingerprint,items},null,2));
