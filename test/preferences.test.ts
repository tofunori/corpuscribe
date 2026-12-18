import {it,expect,vi,afterEach} from "vitest";
import {Preferences,axes,consensus} from "../src/preferences.js";
const entries=axes.map(axis=>({axis,id:axis,before:"Ice melted.",after:"The ice melted."}));
const pref=new Preferences({version:1,entries});
afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs()});
it("requires four distinct types of precedent",()=>{
 expect(()=>new Preferences({version:1,entries:entries.slice(1)})).toThrow();
 expect(()=>new Preferences({version:1,entries:[...entries,entries[0]]})).toThrow();
});
it("preserves the guard on numbers even when wording improves",()=>{
 const x=pref.local("We computed 12 mm.","We calculated 15 mm.","plain");
 expect(x.dimensions.map(d=>d.axis)).toEqual([...axes]);
 expect(x.dimensions[1].signals).toContain("quantity");
 expect(pref.local("We computed 12 mm.",undefined,"plain").dimensions[2].signals.length).toBeGreaterThan(0);
});
it("does not send by default and fails closed if the key is absent",async()=>{
 const f=vi.fn();vi.stubGlobal("fetch",f);vi.stubEnv("GEMINI_API_KEY","");
 const p={a:"The glacier thinned.",b:"Ice thinned."};
 expect((await pref.compare(p)).sent).toBe(false);
 await expect(pref.compare({...p,sendToGoogle:true})).rejects.toThrow();
 expect(f).not.toHaveBeenCalled();
});
it("checks both orders independently for every axis",()=>{
 const a={flow:{choice:"A"},precision:{choice:"B"},vocabulary:{choice:"tie"},structure:{choice:"uncertain"}} as const;
 expect(consensus(a,{...a,flow:{choice:"B"}})).toEqual({flow:"A",precision:"unstable",vocabulary:"tie",structure:"uncertain"});
});
it("keeps retrieval invariant when drafts swap",()=>{
 const p=new Preferences({version:1,entries:[...entries,{id:"ice",axis:"flow",before:"Storm surge.",after:"Storm surge fell."}]});
 expect(p.profile("Storm","surge")).toEqual(p.profile("surge","Storm"));
 expect(p.profile("Storm","surge")[0].precedent.id).toBe("ice");
});
it("requires human verification when style conflicts with evidence",async()=>{
 const r=(flow:string,precision:string)=>Response.json({answers:{flow:{choice:flow},precision:{choice:precision},vocabulary:{choice:"tie"},structure:{choice:"tie"}}});
 vi.stubEnv("GEMINI_API_KEY","test");
 vi.stubGlobal("fetch",vi.fn().mockResolvedValueOnce(r("A","B")).mockResolvedValueOnce(r("B","A")));
 const v=await pref.compare({a:"The ice melted.",b:"The ice may have melted.",sendToGoogle:true});
 expect(v).toMatchObject({styleConflict:true,requiresSourceCheck:true,verdict:{precision:"B",flow:"A"}});
});

const lessons=[{id:"sample",axis:"precision",principle:"Match the effect to its time window."}];
it("v2 attaches only the matching rule, without changing the frozen v1 input",()=>{
 const profile=new Preferences({version:2,entries,lessons});
 const pair={a:"Snow fell.",b:"Snow fell in April.",context:""};
 const q=profile.plan(pair);
 expect(JSON.stringify(q.questions.precision)).toContain(lessons[0].principle);
 expect(JSON.stringify(q.questions.structure)).not.toContain(lessons[0].principle);
 expect(pref.plan(pair).input).not.toContain("changedContext");
 expect(profile.fingerprint).not.toEqual(pref.fingerprint);
});
it("declines precedents unrelated to attribution and author responsibility",()=>{
 const profile=new Preferences({version:2,entries,lessons});
 const pair={a:"The authors checked the outputs.",b:"All authors checked the outputs.",context:""};
 expect(profile.profile(pair.a,pair.b).every(x=>x.precedent===null)).toBe(true);
 expect(profile.plan(pair).input).not.toContain("Ice melted");
});
it("preserves the changed passage when reversing the two drafts",()=>{
 const p=new Preferences({version:2,entries,lessons});
 const start="Snow fell in the valley. ".repeat(12);
 const pair={a:start+"The value is uncertain.",b:start+"The value is variable.",context:""};
 const excerpt=(p:string)=>JSON.parse(p.split("\n")[1]).changedContext;
 const one=excerpt(p.plan(pair).input),two=excerpt(p.plan({...pair,a:pair.b,b:pair.a}).input);
 expect(one.A).toEqual(two.B);
 expect(one.B).toEqual(two.A);
 expect(one.A).toContain("uncertain");
 expect(one.B).not.toContain("uncertain");
});
it("isolates only unstable axes and never overwrites the original disagreement",async()=>{
 const r=()=>Response.json({answers:{flow:{choice:"B"},precision:{choice:"tie"},vocabulary:{choice:"tie"},structure:{choice:"tie"}}});
 const single=(choice:string)=>Response.json({answers:{flow:{choice}}});
 const mock=vi.fn().mockResolvedValueOnce(r()).mockResolvedValueOnce(r()).mockResolvedValueOnce(single("minor")).mockResolvedValueOnce(single("sound"));
 vi.stubEnv("GEMINI_API_KEY","test");vi.stubGlobal("fetch",mock);
 const result=await pref.compare({a:"Snow accumulated.",b:"Snow settled.",sendToGoogle:true,isolateUnstable:true});
 expect(result).toMatchObject({verdict:{flow:"unstable"},isolatedReview:{flow:{signal:"B"}}});
 expect(mock).toHaveBeenCalledTimes(4);
 const req=JSON.parse(mock.mock.calls[2][1].body);
 expect(Object.keys(req.questions)).toEqual(["flow"]);
 expect(req.input).not.toContain("Snow settled.");
});
it("shows the spelling signal on the relevant side in both orders",()=>{
 const p=new Preferences({version:2,entries,lessons});
 const a="Cells are colored.",b="Cells are coloured.";
 const result=p.local(a,b,"plain").localContrast!;
 expect(result.vocabulary.before).toHaveLength(1);
 expect(result.vocabulary.after).toHaveLength(0);
 expect(p.local(b,a,"plain").localContrast!.vocabulary.after).toEqual(result.vocabulary.before);
});
