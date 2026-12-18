import fs from 'node:fs';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {orderReview} from '../../dist/progression.js';
import {requestAnswers} from '../../dist/preferences.js';
import {orderReview as oldReview} from '../../data/lite-01/baseline/progression.js';
import {writingView} from '../../dist/lite.js';
import {WritingAssistant} from '../../dist/writing.js';
import {WritingAssistant as OldAssistant} from '../../data/lite-01/baseline/writing.js';
import {Preferences} from '../../dist/preferences.js';
import {Preferences as OldPreferences} from '../../data/lite-01/baseline/preferences.js';
import DB from 'better-sqlite3';
process.umask(0o077);
const read=f=>JSON.parse(fs.readFileSync(f)),hash=s=>createHash('sha256').update(s).digest('hex');
const key=process.argv.includes('--send')?process.env.GEMINI_API_KEY:undefined;
const root='data/lite-01/';
const db=new DB(':memory:');
db.exec('CREATE TABLE sentences(id TEXT,article TEXT,source_id TEXT,page_pdf INTEGER,text TEXT,frequency_eligible INTEGER);CREATE TABLE jev_labels(sentence_id TEXT,schema_hash TEXT,label TEXT,choice TEXT,choice_probability REAL);');
const app=(A,P)=>new A({db,activeJevSchema:()=>null},Date.now,1800000,32,undefined,undefined,undefined,undefined,new P(read('data/preferences-v2/profile.json')));
const old=app(OldAssistant,OldPreferences),lite=app(WritingAssistant,Preferences);
const output={};
for(const dir of ['data/transfer-02/',root]){
 const cases=read(dir+'results.json'),scores=[];
 assert.equal(hash(fs.readFileSync(dir+'fixtures.txt')),read(dir+'screen.json').hash);
 for(const [version,review,assistant] of [['before',oldReview,old],['lite',orderReview,lite]]){
 let correct=0,wrong=0,falseAlarms=0,calls=0,bytes=0;const rows=[];
 for(const x of cases){
  const submit=async body=>{
   calls++;const name=hash(JSON.stringify(body))+'.json';
   const f=fs.existsSync(dir+'answers/'+name)?dir+'answers/'+name:root+'answers/'+name;
   if(!fs.existsSync(f)){
    if(!key)throw Error('Cache miss '+x.id);
    fs.writeFileSync(f,JSON.stringify(await requestAnswers(body,key)),{flag:'wx'});
   }
   return read(f);
  };
  const res=await review({a:x.a,b:x.b,sendToGoogle:true,verifyDisagreements:true},submit);
  const v=res.combined.verdict;
  if(version==='before')assert.equal(v,x.combined);
  if(v!=='abstain'){
   if(x.expected==='equal')falseAlarms++;
   else if(x.expected===v)correct++;else wrong++;
  }
  const prep=assistant.prepare({text:x.a}),check=assistant.check(prep.snapshotId,x.b);
  assert.deepEqual(check.revision,res.guards);
  for(const r of [prep,check])bytes+=Buffer.byteLength(JSON.stringify(version==='before'?r:writingView(r)));
  rows.push({id:x.id,expected:x.expected,...res.combined});
 }
 const metrics={version,correct,wrong,falseAlarms,calls,bytes};console.log(dir,metrics);
 scores.push({...metrics,rows});
 }
 output[dir]=scores;
}
db.close();
fs.writeFileSync(root+'comparison.json',JSON.stringify(output,null,2));
