import fs from 'node:fs';
import {dirname,resolve} from 'node:path';
import {createHash} from 'node:crypto';
import DB from 'better-sqlite3';
import {parseText} from '../../dist/text.js';
process.umask(0o077);
const db=new DB('../linguistic.sqlite',{readonly:true});
const sha=x=>createHash('sha256').update(x).digest('hex');
const jev=createHash('sha256');
for(const r of db.prepare('select * from jev_labels order by rowid').raw().iterate())jev.update(JSON.stringify(r)+'\n');
const jevHash=jev.digest('hex');
console.log('Jev',jevHash);
if(process.argv.includes('--verify')){if(JSON.parse(fs.readFileSync('plan.json')).jevHash!==jevHash)throw Error('Jev changed');process.exit()}
const sources=db.prepare('select article,source_id src,title,count(*) n from sentences where frequency_eligible=1 group by article,source_id order by n desc,src').all();
const query=db.prepare('select id,text,provenance_json p from sentences where source_id=? and article=? and frequency_eligible=1');
const clean=t=>t.normalize('NFKC').replace(/([a-z])-\s*\n\s*([a-z])/g,'$1$2').replace(/\s+/g,' ').trim();
const norm=t=>clean(t).toLowerCase().replace(/[^a-z0-9]/g,'');
const ok=t=>t.length>90&&t.length<4200&&/^(?:\[\d+\]\s*)?[A-Z]/.test(t)&&/[.!?]["’”)]?$/.test(t)&&!/(?:^Fig(?:ure)?[. ]|^Table |^References|^Copyright|^Received |Creative Commons|all rights reserved|https?:|@|\bdoi:|downloaded from|this article is|^Author contributions|^Acknowledg)/i.test(t)&&t.split(' ').length>=20;
let docs=[];
for(const [article,choices] of Object.entries(Object.groupBy(sources,r=>r.article))){
 const {src,title,n}=choices[0];
 const rows=query.all(src,article).map(r=>{const p=JSON.parse(r.p),[start,end]=p.span_in_block??p.span_in_source??[];return {id:r.id,p,text:r.text,start,end,page:p.page_pdf,block:p.block}}).sort((a,b)=>a.page-b.page||a.block-b.block||a.start-b.start);
 const p=rows[0].p,paras=[],seen=new Set();
 function add(raw,kind,anchors){
  const text=clean(raw).replace(/^\[\d+\]\s*/,'');
  if(!ok(text)||seen.has(norm(text)))return false;
  const sentences=parseText(text).sentences.map(s=>s.text.trim());
  if(sentences.length<2||sentences.length>22||sentences.some(t=>t.length<9||t.length>1000))return false;
  const ids=anchors.filter(a=>norm(a.text).length>=15&&norm(text).includes(norm(a.text))).map(a=>a.id);
  if(!ids.length)return false;
  seen.add(norm(text));paras.push({pid:sha(src+'|'+text).slice(0,20),article,src,page:anchors[0].page,block:anchors[0].block,kind,ids,sentences});return true;
 }
 let blocks=new Map();
 if(p.block_artifact?.startsWith(resolve('../imports')+'/')&&fs.existsSync(p.block_artifact)){
 const a=JSON.parse(fs.readFileSync(p.block_artifact));if((a.pdf_sha256??a.sha256)!==src)throw Error(article);
 for(const b of a.blocks)blocks.set(b.page+':'+b.block,b.text)
 }
 const cache=p.pdf?.startsWith(process.env.HOME+'/Zotero/storage/')?dirname(p.pdf)+'/.zotero-ft-cache':'';
 const lines=cache&&fs.existsSync(cache)?fs.readFileSync(cache,'utf8').split(/[\n\f]+/).map(clean).filter(ok).map(t=>[norm(t),t]):[];
 if(fs.existsSync(src+'.json')){
  const pdf=JSON.parse(fs.readFileSync(src+'.json'));
  const byPage=Object.groupBy(rows,x=>x.page);
  for(const [pg,parts] of Object.entries(Object.groupBy(pdf,b=>b[0]))){
   const anchors=byPage[pg];if(!anchors)continue;
   let acc='';
   for(let [,x,y,r,z,t] of parts){
    if(y<50||y>745||x<10)continue;
    t=t.replace(/\n\d+\s*$/,'').trim();
    if(!t||t.length<12)continue;
    if(add(t,'bloc_pdf',anchors)){acc='';continue}
    if(!acc&&/^[A-Z]/.test(t))acc=t;
    else if(acc)acc+='\n'+t;
    if(acc.length>4100||/[.!?]$/.test(t)&&(r<470||z-y>32)){add(acc,'lignes_pdf',anchors);acc=''}
   }
   if(acc)add(acc,'lignes_pdf',anchors);
  }
  const matched=new Set(paras.flatMap(p=>p.ids));for(let a of rows)if(matched.has(a.id))a.used=true;
 }
 const groups=Object.groupBy(rows,r=>r.page+':'+r.block);
 for(const [k,g] of Object.entries(groups)){
  let raw=blocks.get(k);
  if(k==='1:4'&&article.endsWith('ngeo1403'))raw=raw.split('\nGlaciers and ice sheets combined')[0];
  if(k==='1:4'&&article.endsWith('ngeo3027'))raw=raw.split('\nG\n')[0];
  if(k==='1:14'&&article.endsWith('2015.0178'))raw=raw.split('\nThis article is part')[0];
  if(k==='1:4'&&article.endsWith('04480-y'))raw=raw.replace(/^Abstract\s+/,'')+' '+blocks.get('1:5');
  if(g.every(a=>a.used))continue;
  if(raw&&add(raw,'bloc_source',g))continue;
  const used=new Set();
  for(const a of g){
   if(a.used) continue;const sample=norm(a.text);if(sample.length<36)continue;
   const line=lines.find(([key])=>key.includes(sample));
   if(line&&(used.has(line)||add(line[1],'ligne_zotero',g))){used.add(line);for(const x of g)if(line[0].includes(norm(x.text)))x.used=true}
  }
  let run=[];
  const flush=()=>{if(run.length>=2)add(run.map(x=>x.text).join(' '),p.source==='ragdoc'?'suite_markdown':run[0].start===0?'bloc_reconstitue':'extrait_contigu',run);run=[]};
  for(let a of g){if(a.used||run.length&&a.start-run.at(-1).end!==1)flush();if(!a.used)run.push(a)}flush();
 }
 docs.push({article,src,title,n,paras})
}
const all=docs.flatMap(d=>d.paras);
console.log('paragraphs',all.length,'sentences',all.reduce((s,p)=>s+p.sentences.length,0),'anchors',new Set(all.flatMap(p=>p.ids)).size);
for(let [k,g] of Object.entries(Object.groupBy(all,p=>p.kind)))console.log(k,g.length);
for(let d of docs.filter(d=>d.paras.length<2))console.log(d.article,d.n,d.paras.length);
fs.writeFileSync('plan.json',JSON.stringify({jevHash,docs}))
