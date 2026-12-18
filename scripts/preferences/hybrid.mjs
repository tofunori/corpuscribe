import fs from 'node:fs';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import DB from 'better-sqlite3';
import {orderReview} from '../../dist/progression.js';
import {requestAnswers} from '../../dist/preferences.js';
import {setTimeout as wait} from 'node:timers/promises';
process.umask(0o077);
const dir='data/transfer-02/',read=f=>fs.readFileSync(f,'utf8'),hash=t=>createHash('sha256').update(t).digest('hex');
const source=read(dir+'fixtures.txt');
assert.equal(hash(source),'4b9d19674beb00b29738f13a6898d6fa1e66d70b18e17f5008c263baa81db78c');
assert.equal(hash(read('src/progression.ts')),'a9d0c32b68824d4b3445abb0d25be6f6a84f2b059907f68fb22277f29e23fc50');
assert.equal(hash(read('src/arbitration.ts')),'4252aa6e79402ebee2bf97fd1e05a9edae9519c1729e3b1ab3390373462f0ba8');
const cases=source.trim().split('\n').map(line=>{
 let [id,axis,note,a,b]=line.split('|');
 if(id[0]==='O'){
  const sentences=b.split(/(?<=\.) /);
  assert.equal(sentences.length,a.length);
  a=[...a].map(i=>sentences[+i-1]).join(' ');
 }
 const reverse=Number(id.slice(1))%2===0;
 if(reverse)[a,b]=[b,a];
 return {id,axis,note,a,b,expected:id.startsWith('T')?'equal':reverse?'A':'B'};
});
assert.equal(new Set(cases.map(c=>c.id)).size,30);
const write=(f,x)=>fs.writeFileSync(dir+f+'.json',JSON.stringify(x,null,2));
if(process.argv.includes('--screen')){
 const grams=t=>{let w=t.toLowerCase().match(/[a-z0-9]+/g)||[];return w.slice(7).map((_,i)=>w.slice(i,i+8).join(' '))};
 const index=new Set(cases.flatMap(({a,b})=>grams(a).concat(grams(b))));
 const db=new DB('data/linguistic.sqlite',{readonly:true});
 let n=0;const matches=new Set();
 function check(t){for(let g of grams(t))if(index.has(g))matches.add(g)}
 for(let {text} of db.prepare('SELECT text FROM sentences').iterate()){check(text);n++}
 db.close();
 const files=['data/transfer-01/results.json','data/draft17/sections.json','data/validation-ch1/cases.json',...['profile','fresh','stress','hold'].map(k=>'data/preferences-v1/'+k+'.json')];
 for(let f of files)check(read(f));
 console.log(n,'rows',matches.size,'matches',[...matches].slice(0,6));
 write('screen',{rows:n,files,matches:[...matches],hash:hash(source),code:hash(read('src/progression.ts'))});process.exit();
}
assert.equal(JSON.parse(read(dir+'screen.json')).hash,hash(source));
const go=process.argv.includes('--send');
const key=go?(process.env.GEMINI_API_KEY||fs.readFileSync(0,'utf8').trim()):'';
const submit=async body=>{
 const file=dir+'answers/'+hash(JSON.stringify(body))+'.json';
 if(!fs.existsSync(file)){
  if(!key)throw Error('Missing cached request');
  for(let i=0;;i++)try{
   const data=await requestAnswers(body,key);
   fs.writeFileSync(file,JSON.stringify(data),{flag:'wx'});break;
  }catch(e){if(i===3||!/HTTP (429|50[0234])/.test(e.message))throw e;await wait(5000*(i+1))}
 }
 return JSON.parse(read(file));
};
for(const x of cases.toSorted((a,b)=>hash(a.id).localeCompare(hash(b.id)))){
 const {a,b}=x;
 const response=await orderReview({a,b,sendToGoogle:true,verifyDisagreements:true},submit);
 const d=x.cues=response.contrast.differences;
 const sign=[...new Set(d.map(q=>Math.sign(q.a.length-q.b.length)))];
 x.local=sign.length===0?'silent':sign.length>1?'conflict':sign[0]===1?'B':'A';
 x.audit=response.combined;x.combined=x.audit.verdict;console.log(x.id,x.audit.reason,x.combined);
 x.details=response.results;
 x.gemini=response.results.progression.verdict;
}
write('results',cases);
