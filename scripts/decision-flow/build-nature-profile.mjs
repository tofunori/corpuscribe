import {readFileSync,readdirSync,writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import DB from 'better-sqlite3';
import {sections,NatureProfile,natureVersion,describeSection} from '../../dist/nature-profile.js';
process.umask(0o077);
const dir=fileURLToPath(new URL('../../data/ngeo100/',import.meta.url));
const db=new DB(dir+'flow.sqlite',{readonly:true,fileMustExist:true});
const docs=db.prepare("select article,pid,metadata from passages where json_extract(metadata,'$.kind')='nature_html' order by article,json_extract(metadata,'$.order')").all().map(({article,pid,metadata})=>({article,pid,...JSON.parse(metadata)}));
db.close();
assert.equal(docs.length,3244);
assert.equal(new Set(docs.map(p=>p.article)).size,100);
const scores=new Map();
for(const file of readdirSync(dir+'answers').filter(f=>f.endsWith('.json'))){
 const r=JSON.parse(readFileSync(dir+'answers/'+file));
 if(r.tag!=='main')continue;
 for(const row of r.records){
  assert(!scores.has(row.pid));
  scores.set(row.pid,r.data.answers[row.key+'_role']);
 }
}
assert.equal(scores.size,docs.length);
// Last introductory paragraph by source order, after inspecting mixed Main sections.
const lastIntro={'023-01218-y':2,'026-01926-1':3,'023-01319-8':4,'022-01018-w':3,
 '026-02122-x':2,'024-01466-6':4,'024-01592-1':4,'024-01580-5':2,'022-01114-x':4};
function classify(p,threshold){
 const h=p.section.toLowerCase();
 if(sections.includes(h))return [h,'heading'];
 if(h==='main'&&p.order<=(lastIntro[p.article.slice(-11)]??7))return ['introduction','opening'];
 const r=scores.get(p.pid);
 const discussion=r.probabilities.explanation+r.probabilities.implication+r.probabilities.limitation;
 if(r.probabilities.result>=threshold)return ['results','role'];
 if(discussion>=threshold&&['explanation','implication','limitation'].includes(r.choice))return ['discussion','role'];
 return ['excluded','ambiguous'];
}
const audit=[['doi','pid','url','heading','source_order','section','basis','decision_role','role_confidence','result_probability','discussion_sum']];
const passages=[];
for(const p of docs){
 const r=scores.get(p.pid);assert.equal(p.role,r.choice);
 const [section,basis]=classify(p,.65);
 audit.push([p.article.slice(4),p.pid,p.url,p.section,p.order,section,basis,p.role,r.confidence,r.probabilities.result,r.probabilities.explanation+r.probabilities.implication+r.probabilities.limitation]);
 if(section==='excluded')continue;
 const {article,src,pid,url,sentences,ids,previous}=p;
 passages.push({article,src,pid,url,sentences,ids,section,basis,heading:p.section,
  transitions:p.transitions.map(t=>t.relation),previous,incoming:p.boundary?.relation});
}
const path=dir+'nature-profile.json';
writeFileSync(path,JSON.stringify({version:natureVersion,excluded:docs.length-passages.length,passages}));
writeFileSync(dir+'section-audit.csv',audit.map(row=>row.map(x=>'"'+String(x).replaceAll('"','""')+'"').join(',')).join('\n')+'\n');
const nature=new NatureProfile(path);
const reports=sections.map(section=>nature.report(section));
const sensitivity=[.55,.65,.75].flatMap(threshold=>['results','discussion'].map(section=>{
 const ps=docs.filter(p=>classify(p,threshold)[0]===section).map(p=>({...p,transitions:p.transitions.map(t=>t.relation),incoming:p.boundary?.relation}));
 const {articles,paragraphs,wordsPerSentence,sentencesPerParagraph}=describeSection(ps);
 return {threshold,section,articles,paragraphs,wordsPerSentence,sentencesPerParagraph};
}));
writeFileSync(dir+'section-statistics.json',JSON.stringify({reports,sensitivity},null,2));
for(const r of reports)console.log(r.section,r.style.articles,r.style.paragraphs,r.style.sentences,r.style.wordsPerSentence,r.style.sentencesPerParagraph,r.style.wordsPerParagraph,r.style.sentenceRates,r.style.bases);
console.log('excluded',docs.length-passages.length);
