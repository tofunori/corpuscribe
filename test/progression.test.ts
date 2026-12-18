import {it,expect,vi} from "vitest";
import {orderReview,orderContrast,progression} from "../src/progression.js";
import {parseText} from "../src/text.js";
const trace=(t:string)=>progression(parseText(t));
const cues=(t:string)=>trace(t).cues.map(c=>c.kind);

it.each([
 ["Depths were 8 and 10 m, both above 6 m.","lateCriterion"],
 ["The survey omits nocturnal visits and cannot describe the full daily cycle.","implicitDependency"],
 ["Sediment delivered by rivers to the eastern side of the coastal shelf can travel far in years with strong winds.","lateCondition"],
 ["The calibration uses five parameters. Salinity has a single coefficient.","possibleException"],
 ["Three teams worked with Delta. Delta also inspected the samples.","repeatedAgent"],
 ["We recorded grain size; moisture; slope; wind direction.","longEnumeration"],
 ["We measured density to quantify the change.","latePurpose"],
 ["Thus, accumulation rose because snowfall increased.","inferenceBeforeReason"]
])("provides an inspectable cue for %s",(t,k)=>expect(cues(t)).toContain(k));
it("does not conflate a single result and a criterion, or an explicit explanation and a missing one",()=>{
 expect(cues("Among 40 sites, the largest value was 3, below the threshold of 5.")).toEqual([]);
 expect(cues("Because the survey omits nights, it cannot describe the entire cycle.")).toEqual([]);
});
it("keeps the actual positions in each version",()=>{
 const x=trace("Ice grew. Depths were 8 and 10 m, both above 6 m."),y=trace("Both depths exceeded the benchmark.");
 expect(orderContrast(x,y).differences[0].a).toEqual([2]);
 expect(orderContrast(y,x).differences[0].b).toEqual([2]);
 expect(orderContrast(x,x).differences).toEqual([]);
});
const p={a:"The lake froze.",b:"Ice formed."};
it("sends nothing by default",async()=>{
 const submit=vi.fn();
 expect((await orderReview(p,submit)).sent).toBe(false);
 expect(submit).not.toHaveBeenCalled();
});
it("detects position bias and handles reversed choices",async()=>{
 const reply=(logic:string)=>({framing:{choice:"first"},logic:{choice:logic},grouping:{choice:"unknown"},progression:{choice:"equal"}});
 const submit=vi.fn().mockResolvedValueOnce(reply("first")).mockResolvedValueOnce(reply("second"));
 const r=await orderReview({...p,sendToGoogle:true},submit);
 expect(r).toMatchObject({results:{framing:{verdict:"unstable"},logic:{verdict:"A"},grouping:{verdict:"unknown"},progression:{verdict:"equal"}}});
 expect(submit).toHaveBeenCalledTimes(2);
});
it("rejects missing judgements",async()=>{
 await expect(orderReview({...p,sendToGoogle:true},async()=>({}))).rejects.toThrow();
});
