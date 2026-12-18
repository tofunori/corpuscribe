import {it,expect,vi,afterEach} from "vitest";
import {principles,reviewArguments} from "../src/princeton.js";
import {auditSection} from "../src/semantic-flow.js";
import {orderReview} from "../src/progression.js";
import {Preferences,axes} from "../src/preferences.js";
const input={section:"Discussion",paragraphs:[{id:"M1",text:"Two gauges failed. All gauges failed."}]};
const pair={a:"Rain fell.",b:"It rained.",princeton:true};
const replies=(keys:string[],choice:string)=>Object.fromEntries(keys.map(k=>[k,{choice}]));
const all=(choice:string)=>replies(Object.keys(principles),choice);
afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs()});
it("previews all five rules privately",async()=>{
 const send=vi.fn();vi.stubGlobal("fetch",send);
 expect(await auditSection({...input,princeton:true})).toMatchObject({sent:false,argumentPreview:{checks:5}});
 await orderReview(pair,send);
 expect(send).not.toHaveBeenCalled();
});
it("checks only targeted sentences and keeps unknown separate",async()=>{
 const send=vi.fn().mockResolvedValueOnce({Q1:{choice:"none"},Q2:{choice:"unknown"},Q3:{choice:"S2"},Q4:{choice:"none"},Q5:{choice:"S1"}}).mockResolvedValueOnce({Q3:{choice:"review"},Q5:{choice:"resolved"}});
 const r=await reviewArguments(input,send);
 expect(Object.keys(send.mock.calls[1][0].questions)).toEqual(["Q3","Q5"]);
 expect(r.unresolved).toBe(1);
 expect(r.results.filter(x=>x.advisory)).toEqual([{paragraph:"M1",sentence:2,rule:"G4",advisory:true,status:"review",sourceCheck:true}]);
});
it("rejects missing or invalid judgements",async()=>{
 await expect(reviewArguments(input,async()=>({Q1:{choice:"S3"}}))).rejects.toThrow();
});
it.each([true,false])("keeps the primary choice on conflict or failure, available=%s",async(ok)=>{
 const keys=["framing","logic","grouping","progression"];
 const send=vi.fn().mockResolvedValueOnce(replies(keys,"first")).mockResolvedValueOnce(replies(keys,"second")).mockResolvedValueOnce(ok?all("second"):{}).mockResolvedValueOnce(all("first"));
 const r=await orderReview({...pair,sendToGoogle:true},send);
 expect(r).toMatchObject({combined:{verdict:"A"},princeton:ok?{signals:expect.arrayContaining([{rule:"G4",signal:"B"}])}:{status:"unavailable"}});
});
it("leaves personal judgements intact and sends no precedent on the advisory passes",async()=>{
 const profile=new Preferences({version:1,entries:axes.map(axis=>({axis,id:axis,before:"Private precedent.",after:"Private correction."}))});
 const queue=[replies([...axes],"A"),replies([...axes],"B"),all("second"),all("first")];
 const fetch=vi.fn(async(..._args:unknown[])=>Response.json({answers:queue.shift()}));
 vi.stubGlobal("fetch",fetch);vi.stubEnv("GEMINI_API_KEY","test");
 const r=await profile.compare({...pair,sendToGoogle:true});
 expect(r).toMatchObject({verdict:{structure:"A",flow:"A",precision:"A",vocabulary:"A"},princeton:{signals:expect.arrayContaining([{rule:"G1",signal:"B"}])}});
 expect(JSON.stringify(fetch.mock.calls.slice(2))).not.toContain("Private");
});
