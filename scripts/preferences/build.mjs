import fs from "node:fs";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
process.umask(0o077);
const dir='data/preferences-v1/',read=f=>JSON.parse(fs.readFileSync(f));
const src=read('data/validation-ch1/cases.json');
const digest=s=>createHash('sha256').update(s).digest('hex');
const axes=['flow','precision','vocabulary','structure'];
const tags=[
'F S S S S P P S S F','F S P V S P F F S P','V P F S F S S F F P','P X F S F P P F F P','V S V S P S S S X F','P S P S F S P P S F','P S F P S P F F P S','F P F S F S P V P S','P F F S P F F P P S','F F S F F S S'
].join('').replaceAll(' ','')+'PFSVSSSSP'+'SFSFSFPSP'+'SS';
assert.equal(tags.length,src.length);
const strip=t=>t.replace(/(?<!\\)%[^\n]*/g,'').replace(/\\(?:section|paragraph|label|cite\w*|ref|eqref)\{[^}]*\}/g,'').replace(/\\[a-zA-Z]+/g,' ').replace(/[{}~$]/g,' ').replace(/\s+/g,' ').trim();
const cases=src.flatMap(({id,parts,control},i)=>{
 if(control){assert.equal(tags[i],'X');return []}
 const get=k=>parts.map(p=>p[k].split(/\n\s*\n/).map(strip).join('\n\n')).join('\n\n');
 return [{id,axis:axes['FPVS'.indexOf(tags[i])],before:get('before'),after:get('after')}];
});
const terms=read('data/chapter1-corrections.json').map(({before,after,note},i)=>({id:'L'+i,axis:axes['FPVS'.indexOf('FVVVPPPPVPSPVV'[i])],before,after,note}));
const words=t=>t.toLowerCase().match(/[a-z0-9]+/g)||[];
const shingles=(item,n)=>new Set([item.before,item.after].flatMap(t=>{let a=words(t);return a.slice(n-1).map((_,i)=>a.slice(i,i+n).join(' '))}));
function overlap(a,b){
 const A=shingles(a,8),B=shingles(b,8);
 if([...A].some(s=>B.has(s)))return true;
 const x=shingles(a,3),y=shingles(b,3);
 return x.size&&y.size&&[...x].filter(t=>y.has(t)).length/Math.min(x.size,y.size)>.32;
}
const pool=cases.filter(x=>/^H/.test(x.id)&&!src.find(s=>s.id===x.id).parts.some(p=>p.before.includes('\\begin{'))&&![...cases,...terms].some(y=>x!==y&&overlap(x,y)));
const hold=axes.flatMap(axis=>pool.filter(x=>x.axis===axis).sort((a,b)=>digest(a.id).localeCompare(digest(b.id))).slice(0,5));
const train=[...cases.filter(x=>!hold.includes(x)),...terms.filter(x=>x.id!=='L6')];
const facts=['Only a correlation was measured.','Thickness was simulated, with no field data.','The baseline is the 1986 lake area. The loss by 2010 was 12%.','Both 95% credible intervals span zero.','The reported value is the median of 14 basin means.','Each of four monthly means was weighted equally.'];
const tsv=fs.readFileSync(dir+'new.tsv','utf8');
assert.equal(digest(tsv),'197d208fbb8c12e132f072614f62959d2138e86803e46ccbed5f26712ad42247');
const fresh=tsv.trim().split('\n').map((row,i)=>{
 const [axis,before,after]=row.replaceAll('||','\n\n').split('\t');
 return {id:'N'+(i+1),axis,before,after,context:axis==='precision'?facts[i-6]:undefined};
});
for(const x of [...fresh,...hold])assert(!train.some(y=>overlap(x,y)),x.id);
assert(fresh.every(x=>!hold.some(y=>overlap(x,y))));
const profile={version:1,entries:train};
for(const [name,data] of Object.entries({profile,hold,fresh})) {
 console.log(name,data.entries instanceof Array?data.entries.length:data.length,Object.entries(Object.groupBy(Array.isArray(data)?data:train,x=>x.axis)).map(([k,v])=>[k,v.length]));
 fs.writeFileSync(dir+name+'.json',JSON.stringify(data,null,2));
}
console.log(hold.map(x=>x.id));
