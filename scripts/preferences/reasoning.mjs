import {readFileSync,writeFileSync,existsSync} from "node:fs";
import {createHash} from "node:crypto";
import {orderReview} from "../../dist/progression.js";
import {reviewFlow} from "../../dist/flow.js";
import {parseText} from "../../dist/text.js";
import {requestAnswers} from "../../dist/preferences.js";
import assert from "node:assert/strict";
const dir="data/reasoning-v1/";
process.umask(0o077);
const all=JSON.parse(readFileSync('data/preferences-v2/isolated.json')).items;
const cases=all.filter(x=>x.id.startsWith("H")&&x.full[x.axis]==="unstable");
assert.equal(cases.length,6);
const checks=all.filter(x=>x.id[0]==="H"&&!cases.includes(x));
const tests=[...cases,...checks,...all.filter(x=>x.id[0]==='N'&&x.axis==='structure'),...all.filter(x=>['C10','C11'].includes(x.id))];
const go=process.argv.includes("--send");
const secret=go?(process.env.GEMINI_API_KEY||readFileSync(0,'utf8').trim()):'';
const submit=async body=>{
 const input=JSON.parse(body.input.split('\n')[1]);
 assert.deepEqual(Object.keys(input),['context','first','second']);
 const file=dir+'answers/'+createHash('sha256').update(JSON.stringify(body)).digest('hex')+'.json';
 if(!existsSync(file)){
  if(!secret)throw Error("Not cached");
  const response=await requestAnswers(body,secret);
  writeFileSync(file,JSON.stringify(response),{flag:'wx'});
 }
 return JSON.parse(readFileSync(file));
};
const report=[];
for(const x of tests){
 const a=x.before,b=x.after;
 const traces=[a,b].map(t=>reviewFlow(parseText(t)).progression);
 const group=cases.includes(x)?"unstable":checks.includes(x)?"other":x.id.startsWith('N')?'synthetic':'identical';
 if(process.argv.includes('--preview')){console.log(x.id,traces.map(t=>t.cues.map(c=>c.kind)));continue}
 const {results,guards,contrast}=await orderReview({a,b,sendToGoogle:true},submit);
 console.log(x.id,Object.values(results).map(v=>v.verdict).join(' '));
 report.push({id:x.id,group,old:x.full[x.axis],contrast,results,guardKinds:guards.changes.map(c=>c.kind),traces});
}
if(report.length)writeFileSync(dir+'results.json',JSON.stringify(report,null,2));
