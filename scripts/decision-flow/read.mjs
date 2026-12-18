import fs from 'node:fs';
export const {docs,jevHash}=JSON.parse(fs.readFileSync('plan.json'));
const byId=new Map(docs.flatMap(d=>d.paras.map(p=>[p.pid,p])));
export const results=[],files=fs.readdirSync('answers').filter(f=>f.endsWith('.json'));
export let tokens=0;
for(let file of files){
 const {records,tag,data,digest}=JSON.parse(fs.readFileSync('answers/'+file));tokens+=data.usage.total_tokens;
 for(const {pid,at,donor,key} of records){
  const p=byId.get(pid),a=data.answers,o=a[key+'_o'];
  const transitions=p.sentences.slice(1).map((_,i)=>{
    const t=a[key+'_t'+(i+1)];return {from:i+1,to:i+2,relation:t.choice,confidence:t.confidence,gap:t.probabilities.gap}
  });
  results.push({...p,tag,at,donor,digest,flow:a[key+'_f'].noul,orphan:o.choice,confidence:o.confidence,none:o.probabilities.none,transitions})
 }
}
// Keep extraction defects out of the default reference, including manually checked boundaries.
const exclusions=new Map([['945e234d35b70084126e','new indented paragraph in PDF'],['ec26d762405531aa079f','clipped sentence'],['9b761299fadcab3f2a22','truncated reference']]);
for(const p of results){
 const text=p.sentences.join(' ');
 p.exclusion=exclusions.get(p.pid)??(p.kind==='extrait_contigu'?'no start boundary':
 /\bet al\.$|\b(?:Fig|Dr|Eq|e\.g|i\.e)\.$/.test(text)||['(', '['].some((a,i)=>text.split(a).length!==text.split(')]'[i]).length)?'possible truncation':null);
}
