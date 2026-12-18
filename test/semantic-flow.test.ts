import {expect,it,vi,afterEach} from "vitest";
import {auditSection,planSection,decode,decide} from "../src/semantic-flow.js";
const input={section:"Discussion",paragraphs:[
 {id:"p1",text:"Snow persisted. Ice, however, melted."},
 {id:"p2",heading:"Regional trends",text:"Thus, the mean changed."},
 {id:"p3",text:"Albedo declined."}]};
const plan=planSection(input);
afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs()});
it("provides both neighbours, directions and section structure",()=>{
 expect(plan.body.input).toContain("P2 [Regional trends]");
 expect(Object.values(plan.points).filter(x=>x.kind==="boundary").map(x=>x.from)).toEqual(["P1S2","P2S1"]);
 expect(Object.values(plan.points).filter(x=>x.kind==="connector").map(x=>x.marker)).toEqual(["however","Thus"]);
 expect(Object.values(plan.points).filter(x=>x.kind==="position")).toHaveLength(3);
 expect(planSection({...input,paragraphs:[...input.paragraphs].reverse()}).digest).not.toBe(plan.digest);
});
it("rejects ambiguous ids and incomplete decisions",()=>{
 expect(()=>planSection({...input,paragraphs:input.paragraphs.concat(input.paragraphs)})).toThrow();
 expect(()=>decode(plan,{answers:{}})).toThrow();
});
it("does not send by default or with missing credentials",async()=>{
 const f=vi.fn();vi.stubGlobal("fetch",f);
 expect((await auditSection(input)).sent).toBe(false);
 await expect(decide(plan,"")).rejects.toThrow();
 expect(f).not.toHaveBeenCalled();
});
it("maps a misplaced sentence, a misleading marker and a broken progression",async()=>{
 const answers=Object.fromEntries(Object.entries(plan.points).map(([k,p])=>[k,{
 choice:p.kind==="triplet"?"coherent":p.kind==="orphan"?"S1":p.kind==="connector"?"mismatch":p.kind==="position"?"return":p.kind==="section"?"drift":"detail",confidence:0.8}]));
 vi.stubEnv("GEMINI_API_KEY","test");
 vi.stubGlobal("fetch",vi.fn(async()=>Response.json({answers})));
 const res=await auditSection({...input,sendToGoogle:true});
 expect(res.results?.map(r=>r.kind)).toContain("connector");
 expect(res.results).toHaveLength(9);
 expect(res.results?.some(r=>r.kind==="boundary")).toBe(false);
 answers.Q1.choice="invented";
 expect(()=>decode(plan,{answers})).toThrow();
});

it("visits each interior sentence exactly once, including both sides of a paragraph break",()=>{
 const triples=Object.values(plan.points).filter(x=>x.kind==="triplet");
 expect(triples.map(x=>[x.from,x.center,x.to,x.paragraph,x.sentence])).toEqual([
   ["P1S1","P1S2","P2S1","p1",2],["P1S2","P2S1","P3S1","p2",1]
 ]);
 for(const [key,p] of Object.entries(plan.points))if(p.kind==="triplet"){
   for(const ref of [p.from,p.center,p.to])expect(plan.body.questions[key].instructions).toContain(ref);
 }
});
it("never invents missing neighbours and previews without a network call",async()=>{
 expect((await auditSection({...input,paragraphs:[input.paragraphs[0]]})).triplets).toBe(0);
 expect((await auditSection(input)).triplets).toBe(2);
});
it("reports the affected side or a detour, preserving the center location",()=>{
 const answers=Object.fromEntries(Object.entries(plan.points).map(([k,p])=>[k,{
  choice:p.kind==="triplet"?(p.paragraph==="p1"?"coherent":"intrusion"):Object.keys(plan.body.questions[k].criteria)[0],confidence:0.88}]));
 const t=decode(plan,{answers}).filter(r=>r.kind==="triplet");
 expect(t[0].flag).toBe(false);
 expect(t[1]).toMatchObject({center:"P2S1",flag:true,choice:"intrusion",review:expect.stringContaining("outer")});
});
