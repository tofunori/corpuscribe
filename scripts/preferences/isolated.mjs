import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {Preferences,requestAnswers} from '../../dist/preferences.js';
import {isolated} from '../../dist/isolated-review.js';
process.umask(0o077);
const dir='data/preferences-v2/',profile=Preferences.load(dir+'profile.json');
const report=JSON.parse(fs.readFileSync(dir+'results.json'));
const key=process.argv.includes('--send')?(process.env.GEMINI_API_KEY||fs.readFileSync(0,'utf8').trim()):'';
for(const x of report.items){
 x.isolated=await isolated(profile,{a:x.before,b:x.after,context:x.context??''},x.full,async body=>{
  const file=dir+'answers/'+createHash('sha256').update(JSON.stringify(body)).digest('hex')+'.json';
  if(!fs.existsSync(file)){
   if(!key)throw Error("Not cached");
   fs.writeFileSync(file,JSON.stringify(await requestAnswers(body,key)),{flag:'wx'});
  }
  return JSON.parse(fs.readFileSync(file));
 });
 if(x.isolated[x.axis])console.log(x.id,x.isolated[x.axis]);
}
fs.writeFileSync(dir+'isolated.json',JSON.stringify(report,null,2));
