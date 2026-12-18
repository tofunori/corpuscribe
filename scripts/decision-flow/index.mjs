import {docs,jevHash,results,tokens,files} from './read.mjs';
import DB from 'better-sqlite3';
import fs from 'node:fs';
import assert from 'node:assert/strict';
process.umask(0o077);
const by=tag=>results.filter(r=>r.tag===tag);
const published=[...by('main'),...by('extra')],main=published.filter(p=>!p.exclusion),extra=published.filter(p=>p.exclusion),rep=by('repeat'),intr=by('intrusion');
const expected=docs.flatMap(d=>d.paras);
assert.equal(new Set(published.map(r=>r.pid)).size,expected.length);
assert.equal(published.length,expected.length);
assert.equal(docs.length,292);assert.equal(new Set(main.map(r=>r.article)).size,292);
assert.equal(rep.length,intr.length);assert(intr.length>200);
const sum=xs=>xs.reduce((a,b)=>a+b,0),mean=xs=>sum(xs)/xs.length;
const tests=intr.filter(i=>!i.exclusion).map(i=>({i,p:main.find(r=>r.pid===i.pid),r:rep.find(r=>r.pid===i.pid)}));
const counts=rs=>({passages:rs.length,articles:new Set(rs.map(r=>r.article)).size,sentences:sum(rs.map(r=>r.sentences.length)),transitions:sum(rs.map(r=>r.transitions.length)),gaps:rs.flatMap(r=>r.transitions).filter(t=>t.relation==='gap').length,orphanFlags:rs.filter(r=>r.orphan!=='none').length,orphanHigh:rs.filter(r=>r.orphan!=='none'&&r.confidence>=.8).length,meanFlow:mean(rs.map(r=>r.flow)),anchors:new Set(rs.flatMap(r=>r.ids)).size});
const links=tests.flatMap(({p,r})=>p.transitions.map((t,j)=>[t,r.transitions[j]]));
const atGap=(p,i)=>Math.max(...p.transitions.slice(i.at-1,i.at+1).map(t=>t.gap));
const validation={paired:tests.length,articles:new Set(tests.map(x=>x.p.article)).size,
 higher:tests.filter(({p,i})=>p.flow>i.flow).length,tie:tests.filter(({p,i})=>p.flow===i.flow).length,
 meanClean:mean(tests.map(x=>x.p.flow)),meanAltered:mean(tests.map(x=>x.i.flow)),
 exact:tests.map(t=>t.i).filter(i=>i.orphan==='S'+(i.at+1)).length,flagged:tests.map(t=>t.i).filter(i=>i.orphan!=='none').length,
 cleanFlags:tests.filter(({p})=>p.orphan!=='none').length,
 moreGap:tests.filter(({p,i})=>atGap(i,i)>atGap(p,i)).length,
 change:mean(tests.map(({p,r})=>Math.abs(p.flow-r.flow))),sameLinks:links.filter(([a,b])=>a.relation===b.relation).length,links:links.length,
 sameOrphan:tests.filter(({p,r})=>p.orphan===r.orphan).length,
 cleanAny:tests.filter(({p,r})=>p.orphan!=='none'||r.orphan!=='none').length,
 cleanSamePositive:tests.filter(({p,r})=>p.orphan===r.orphan&&p.orphan!=='none').length};
const summary={model:'gemini-decision-2',version:1,main:counts(main),fragments:counts(extra),validation,jevHash,tokens,requests:files.length};
console.log(summary);
const next='flow.'+process.pid+'.tmp';
const db=new DB(next);
db.transaction(()=>{
db.exec(`CREATE TABLE summary(version INTEGER PRIMARY KEY,json TEXT);
CREATE TABLE passages(pid TEXT PRIMARY KEY,article TEXT,passage TEXT,metadata TEXT,flow REAL,orphan TEXT,confidence REAL,fragment INTEGER);
CREATE TABLE anchors(pid TEXT,sid TEXT);
CREATE TABLE links(pid TEXT,relation TEXT);
CREATE INDEX aid ON anchors(sid);
CREATE INDEX rel ON links(relation);
CREATE INDEX article ON passages(article);`);
db.prepare("INSERT INTO summary VALUES(1,?)").run(JSON.stringify(summary));
const insert=db.prepare('INSERT INTO passages VALUES(?,?,?,?,?,?,?,?)'),anchor=db.prepare('INSERT INTO anchors VALUES(?,?)'),link=db.prepare('INSERT INTO links VALUES(?,?)');
for(const p of published){
const {pid,article,flow,orphan,confidence,tag,...metadata}=p;
insert.run(pid,article,p.sentences.join(' '),JSON.stringify(metadata),flow,orphan,confidence,Number(Boolean(p.exclusion)));
for(const sid of p.ids)anchor.run(pid,sid);
for(const rel of new Set(p.transitions.map(t=>t.relation)))link.run(pid,rel)
}
})();
assert.equal(db.pragma('integrity_check',{simple:true}),'ok');db.close();
fs.linkSync(next,'flow.sqlite');fs.unlinkSync(next);
fs.writeFileSync('summary.json',JSON.stringify(summary,null,2));
const csv=(name,lines)=>fs.writeFileSync(name,lines.map(line=>line.map(t=>'"'+String(t).replaceAll('"','""')+'"').join(',')).join('\n')+'\n');
const grouped=Object.groupBy(main,p=>p.article);
csv('articles.csv',[['article','titre','source','passages','phrases','transitions','ruptures','alertes_orphelines','fluidite_moyenne','extraits_separes'],...docs.map(d=>{const c=counts(grouped[d.article]);return [d.article,d.title,d.src,c.passages,c.sentences,c.transitions,c.gaps,c.orphanFlags,c.meanFlow,d.paras.length-c.passages]})]);
csv('controles.csv',[['article','pid','intrus','donneur','original','repetition','perturbe','choix_original','choix_repetition','choix_perturbe'],...tests.map(({p,i,r})=>[p.article,p.pid,i.at+1,i.donor,p.flow,r.flow,i.flow,p.orphan,r.orphan,i.orphan])]);
csv('passages.csv',[['article','pid','page','source','extrait','phrases','fluidite','orpheline','confiance_choix','relations'],...published.map(p=>[p.article,p.pid,p.page,p.kind,Boolean(p.exclusion),p.sentences.length,p.flow,p.orphan,p.confidence,p.transitions.map(t=>t.relation).join(' ')])]);
