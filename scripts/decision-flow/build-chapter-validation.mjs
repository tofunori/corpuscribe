import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
process.umask(0o077);
const [root,out]=process.argv.slice(2);
const text=p=>fs.readFileSync(path.resolve(root,'build',p),'utf8');
const read=p=>JSON.parse(text(p+'.json'));
const hash=x=>createHash('sha256').update(x).digest('hex');
const cases=[];
function add(id,group,parts){
 for(const p of parts){assert(p.before&&p.after);p.hash=hash(JSON.stringify([p.before,p.after]))}
 cases.push({id,group,parts,control:parts.every(x=>x.before===x.after)});
}
const ar=text('sync97/archive').trim();
for(const x of read('sync97/approved')){
 const t=text(path.join(ar,path.basename(x.file))).split('\n').slice(x.a-1,x.b).join('\n');
 assert.equal(t,x.old);
 add('H'+x.num,'historique',[{before:x.old,after:x.new,source:x.file+':'+x.a,section:x.sc}]);
}
const m='sync9_20261217_102530/',changes=read(m+'changes'),source=read(m+'source'),cand=read(m+'cand');
function apply(idx,edits){
 let t=source[idx].text;
 for(const e of edits.toSorted((a,b)=>b.a-a.a)){
  assert.equal(t.slice(e.a,e.b),e.original);
  t=t.slice(0,e.a)+e.candidate+t.slice(e.b);
 }
 return t;
}
for(const idx of new Set(changes.map(x=>x.idx)))assert.equal(apply(idx,changes.filter(x=>x.idx===idx)),cand[idx].text);
for(let i=1;i<=9;i++){
 const edits=changes.filter(x=>x.no===i);
 add('M'+i,'manuscrit',[...new Set(edits.map(x=>x.idx))].map(idx=>({
   before:source[idx].text,after:apply(idx,edits.filter(x=>x.idx===idx)),section:source[idx].section,
   source:source[idx].file+':'+source[idx].start})));
}
const si='si9_20261217_1105/',fn='supplementary_v2.tex';
const pre=text(path.join(text(si+'archive').trim(),fn)).split('\n'),post=text(si+'stage/'+fn).split('\n');
const batches=[[89,111],[308],[441],[590],[207],[373],[455],[541,544],[573]];
const diffs=[...text(si+'approved.diff').matchAll(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm)].map(([,a,n,b,k])=>({a:+a,n:+(n??1),b:+b,k:+(k??1)}));
const v=pre.slice();
for(const {a,n,b,k} of diffs.toReversed())v.splice(a-(n?1:0),n,...post.slice(b-1,b-1+k));
assert.deepEqual(v,post);
function paragraph(lines,n){
 let i=n-1,j=i;
 while(i>0&&lines[i-1].trim())i--;
 while(j+1<lines.length&&lines[j+1].trim())j++;
 return lines.slice(i,j+1).join('\n');
}
const covered=new Set();
batches.forEach((batch,j)=>add('S'+(j+1),'supplément',batch.map(a=>{
 const shift=diffs.filter(d=>d.a<a).reduce((n,d)=>n+d.k-d.n,0);
 const before=paragraph(pre,a),after=paragraph(post,a+shift-(pre[a-1].trim()&&!post[a+shift-1].trim()?1:0));
 assert(!after.includes("\n\n")&&!before.includes("\n\n"));
 for(const d of diffs)if(paragraph(pre,d.a+(d.n===0&&!pre[d.a-1].trim()?1:0))===before)covered.add(d.a);
 assert.notEqual(before,after);
 return {before,after,source:fn+':'+a,section:'supplement'};
})));
assert.equal(covered.size,diffs.length);
function focus(i){
 const {text:before,candidate:after}=read('sync_focus_20261217_1158/'+i);
 const file=i?fn:'sections/methods_en.tex';
 assert(text('sync_focus_20261217_1158/stage/'+file).includes(after));
 return {before,after,section:i?'supplement':'methods',source:file+'#'+i};
}
add('F1','final',[focus(0)]);add('F2','final',[focus(7),focus(10)]);
assert.equal(cases.length,117);
fs.writeFileSync(out,JSON.stringify(cases,null,2));
console.log(cases.length,cases.filter(x=>x.control).map(x=>x.id));
