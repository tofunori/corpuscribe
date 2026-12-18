import {expect,it,vi} from "vitest";
import {editorialScan} from "../src/editorial-rules.js";
import {parseText} from "../src/text.js";
import {localReview,compareLocal} from "../src/local-review.js";
import {sectionView,writingView} from "../src/lite.js";
import {auditSection} from "../src/semantic-flow.js";
import {arbitrate} from "../src/arbitration.js";
import {WritingAssistant} from "../src/writing.js";
import {Preferences,axes} from "../src/preferences.js";
import {checkRevision} from "../src/revision.js";
import Database from "better-sqlite3";
import type {CorpusDatabase} from "../src/database.js";

function alerts(s:string){
 return editorialScan(parseText(s,"latex")).alerts.map(a=>s.slice(a.start,a.end));
}
it("distinguishes nouns, institutional names, geographical extent and verbs",()=>{
 expect(alerts(String.raw`\section{Sensitivity analyses}
Both glaciers share a ridge. Ice extends across the valley. Global Modeling and Assimilation Office.`)).toEqual([]);
 expect(alerts("She analyses the share of runoff across regions. Modeling is useful.")).toEqual(["analyses","share","across","Modeling"]);
});
it("recognizes only prior context within the same paragraph",()=>{
 const tail="The peaks were 22 and 23 knots, both above 19 knots.";
 const cues=(s:string)=>localReview(s,"plain").flow.progression.cues.map(x=>x.kind);
 expect(cues("The limit was 19 knots. "+tail)).toEqual([]);
 expect(cues("The limit was 10 knots. "+tail)).toContain("lateCriterion");
 expect(cues("The limit was 19 metres. "+tail)).toContain("lateCriterion");
 expect(cues("The limit was 19 knots.\n\n"+tail)).toContain("lateCriterion");
 expect(cues("Our goal was to locate springs. We sampled water to identify springs.")).toEqual([]);
 expect(cues("Our goal was to locate springs. We sampled water to identify contaminants.")).toContain("latePurpose");
});
it("reuses the same precision findings in local comparison and preferences",()=>{
 const a="Snow increased by 10% in June.",b="Snow decreased by 15% in July.";
 const pair=compareLocal(localReview(a,"plain"),localReview(b,"plain"));
 expect(pair.revision).toEqual(checkRevision(a,b,"plain"));
 const profile=new Preferences({version:2,entries:axes.map(axis=>({axis,id:axis,before:a,after:b}))});
 const result=profile.fromReview(pair);
 expect(result).toEqual(profile.local(a,b,"plain"));
 expect(result.localContrast?.precision).toContain("quantity");
 expect(result.localContrast?.flow.before).toBe(pair.before.flow.cues);
});
it("folds non-independent openings, hides weak hints, preserves source review",()=>{
 const db=new Database(":memory:");
 try{
  db.exec("CREATE TABLE sentences(id TEXT,article TEXT,source_id TEXT,page_pdf INTEGER,text TEXT,frequency_eligible INTEGER); CREATE TABLE jev_labels(sentence_id TEXT,label TEXT,choice TEXT,choice_probability REAL)");
  const app=new WritingAssistant({db,activeJevSchema:()=>null} as unknown as CorpusDatabase);
  const s=app.prepare({text:"We sampled ice. We analysed water. We measured depth."});
  expect(s.analysis.alerts.filter(x=>x.kind==="repeated_opening")).toHaveLength(1);
  const p=app.prepare({text:"Snow persisted. Winds changed direction. Snow melted."});
  expect(writingView(p)).toMatchObject({summary:{status:"keep"},flow:{cues:[]}});
  expect(writingView(p,true).flow.cues.some(c=>c.kind==="possible_digression")).toBe(true);
  expect(writingView(app.check(p.snapshotId,"Snow persisted for 25 days."))).toMatchObject({summary:{reviewSource:true},revision:{semanticEquivalence:"not_established"}});
 }finally{ db.close(); }
});
it("groups advisory and semantic evidence and preserves detailed results",()=>{
 const report={sent:true,order:["a"],results:[
  {kind:"orphan",paragraph:"a",choice:"S2",flag:true},
  {kind:"triplet",sentence:2,paragraph:"a",choice:"intrusion",flag:true}
 ],princeton:{results:[{paragraph:"a",sentence:3,rule:"G4",sourceCheck:true,advisory:true}]}};
 const r=report as unknown as Awaited<ReturnType<typeof auditSection>>;
 expect(sectionView(r)).toMatchObject({groups:[{paragraph:"a",sourceCheck:true,sentences:[2,3]}]});
 expect(sectionView(r,true)).toBe(r);
});
it("keeps deep review offline until explicitly enabled",async()=>{
 const p={section:"Methods",paragraphs:[{id:"x",text:"Salt dissolved."}]};
 expect(await auditSection(p)).not.toHaveProperty("argumentPreview");
 expect(await auditSection({...p,mode:"presubmission"})).toMatchObject({sent:false,argumentPreview:{checks:5}});
});
it("avoids rechecking a position bias with no stable evidence",async()=>{
 const send=vi.fn(),eq={verdict:"equal",forward:"equal",reverse:"equal"};
 expect(await arbitrate([],{framing:eq,logic:eq,grouping:eq,progression:{verdict:"unstable",forward:"A",reverse:"B"}},"a","b","",send)).toMatchObject({checked:false,verdict:"abstain"});
 expect(send).not.toHaveBeenCalled();
});
