import fs from 'node:fs';
import assert from 'node:assert/strict';
process.umask(0o077);
const dir=process.argv[2]+'/', read=n=>JSON.parse(fs.readFileSync(dir+n+'.json'));
const cases=read('cases'),m=read('manifest');
const rows=[];
for(const {map,key} of m.batches){
 const {answers}=read(key);
 for(const [k,p] of Object.entries(map)){
  const {choice,probabilities:q}=answers[k],trip=p.kind==='triplet';
  const risk=trip?q.incoming+q.outgoing+q.intrusion+q.redundant+q.reference:q.gap;
  assert(Number.isFinite(risk));
  rows.push({...p,choice,risk,flag:trip?!['coherent','uncertain'].includes(choice):choice==='gap',mode:trip?'trio':'duo'});
 }
}
const avg=a=>a.reduce((s,v)=>s+v,0)/a.length;
const stats=cases.map(({id,group,control,parts})=>{
 if(m.excluded[id])return {id,group,excluded:m.excluded[id]};
 const result={id,group,control,source:parts.map(p=>p.source).join(', ')};
 for(const mode of ['duo','trio']){
  const get=(side,pass)=>rows.filter(r=>r.id===id&&r.mode===mode&&r.side===side&&r.pass===pass);
  const risk=(side,pass)=>avg(get(side,pass).map(r=>r.risk));
  const delta=[0,1].map(k=>risk('before',k)-risk('after',k));
  result[mode]={delta,gain:avg(delta),stable:Math.sign(delta[0])===Math.sign(delta[1]),n:['before','after'].map(s=>get(s,0).length),
   alerts:['before','after'].map(s=>[0,1].map(pass=>get(s,pass).filter(r=>r.flag).length))};
 }
 return result;
});
const active=stats.filter(t=>!t.excluded&&!t.control);
const summary={};
for(const mode of ['duo','trio']){
 const labels=Object.values(Object.groupBy(rows.filter(x=>x.mode===mode&&!cases.find(c=>c.id===x.id).control),x=>[x.id,x.side,x.part,x.paragraph,x.sentence].join('/')));
 assert(labels.every(a=>a.length===2&&a[0].pass!==a[1].pass));
 const stable=labels.filter(([a,b])=>a.choice===b.choice).length;
 const union=labels.filter(([a,b])=>a.flag||b.flag).length;
 const common=labels.filter(([a,b])=>a.flag&&b.flag).length;
 const counts=xs=>({total:xs.length,preferred:xs.filter(t=>t[mode].gain>0).length,
   sameDirection:xs.filter(t=>t[mode].stable).length,
   twice:xs.filter(t=>t[mode].delta.every(d=>d>0)).length,
   opposite:xs.filter(t=>t[mode].delta.every(d=>d<0)).length,
   strong:xs.filter(t=>t[mode].gain>0.05).length,reverse:xs.filter(t=>t[mode].gain< -0.05).length,
   flaggedBefore:xs.filter(t=>t[mode].alerts[0].every(n=>n>0)).length,
   flaggedAfter:xs.filter(t=>t[mode].alerts[1].every(n=>n>0)).length});
 summary[mode]={locations:labels.length,stable,union,common,all:counts(active),initial:counts(active.filter(t=>t.id.startsWith('H'))),recent:counts(active.filter(t=>!t.id.startsWith('H'))),sameLength:counts(active.filter(t=>t.trio.n[0]===t.trio.n[1]))};
}
summary.control=stats.filter(t=>t.control);
console.log(JSON.stringify(summary));
console.log(active.slice(-2));
fs.writeFileSync(dir+'scores.json',JSON.stringify({summary,stats,rows},null,2));
