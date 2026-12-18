import fs from 'node:fs';
import {planSection,decide} from '../../dist/semantic-flow.js';
import {setTimeout as wait} from 'node:timers/promises';
process.umask(0o077);
const sections=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));
const plans=sections.map(planSection);
console.log(plans.map(p=>[p.body.input.length,Object.keys(p.points).length]));
if(!process.argv.includes('--send'))process.exit();
const key=process.env.GEMINI_API_KEY||fs.readFileSync(0,'utf8').trim();
const results=[];
for(const [i,p] of plans.entries()){
 const path=process.argv[2]+'.'+p.digest+'.json';
 let rows;
 if(fs.existsSync(path))rows=JSON.parse(fs.readFileSync(path));
 else{
  for(let attempt=0;;attempt++){
   try{rows=await decide(p,key);break}
   catch(e){if(attempt>=2||!/HTTP (429|50[0234])/.test(e.message))throw e;await wait(10000*(attempt+1))}
  }
  fs.writeFileSync(path,JSON.stringify(rows),{flag:'wx'});
 }
 console.log(i,rows.length,rows.filter(r=>r.flag).length);
 results.push({section:sections[i].section,digest:p.digest,rows});
}
fs.writeFileSync(process.argv[2]+'.report.json',JSON.stringify(results,null,2));
