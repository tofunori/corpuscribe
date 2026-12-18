import {expect,it,vi} from "vitest";
import {arbitrate} from "../src/arbitration.js";
function votes(main:string,axis="equal"){
 const v=(verdict:string)=>({verdict,forward:verdict,reverse:verdict});
 return {progression:v(main),logic:v(axis),framing:v("equal"),grouping:v("equal")};
}
const diff=[{kind:"lateCondition",a:[1],b:[],question:"Scope?"}];
const reply=(choice:string)=>({dependency:{choice}});
it("escalates opposite directions without another vote",async()=>{
 const send=vi.fn();
 expect(await arbitrate(diff,votes("A"),"a","b","",send)).toMatchObject({reason:"opposed",verdict:"abstain"});
 expect(send).not.toHaveBeenCalled();
});
it("requires explicit verification for an isolated signal",async()=>{
 expect((await arbitrate(diff,votes("equal"),"a","b","")).verdict).toBe("abstain");
});
it.each([["first","B"],["second","abstain"],["unknown","abstain"]])("checks the reversed reading %s",async(reverse,expected)=>{
 const send=vi.fn().mockResolvedValueOnce(reply("second")).mockResolvedValueOnce(reply(reverse));
 expect((await arbitrate(diff,votes("equal"),"a","b","",send)).verdict).toBe(expected);
 expect(send).toHaveBeenCalledTimes(2);
 expect(send.mock.calls[1][0].input).toContain('"first":"b"');
});
it("keeps a supported semantic preference despite local silence",async()=>{
 expect((await arbitrate([],votes("A","A"),"a","b","")).verdict).toBe("A");
});
