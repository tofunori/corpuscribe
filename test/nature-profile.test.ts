import {it,expect} from "vitest";
import {mkdtempSync,writeFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {NatureProfile, describeSection, draftMeasures, natureVersion, quantiles, sections, selectNature, type Passage} from "../src/nature-profile.js";
import {parseText} from "../src/text.js";

function para(pid:string,article:string,words:string,previous?:string): Passage {
  return {pid,article,section:"results",heading:"Observed changes",basis:"role",url:"https://www.nature.com/",src:"source",
    sentences:[words],ids:[pid+"-1"],transitions:[],previous,incoming:previous?"detail":undefined};
}

it("weights articles equally and counts only adjacent links inside the selected function",()=>{
  expect(quantiles([[2],[30,31,32,33,34]])).toEqual({p25:2,p50:2,p75:32});
  const stats=describeSection([para("a","A","We observed snow."),para("b","A","We observed ice.","a"),
    para("c","A","We observed water.","other"),para("d","B","Ice melted.")]);
  expect(stats.sentenceRates.startsWe).toBe(.5);
  expect(stats.between.count).toBe(1);
  expect(stats.within.count).toBe(0);
  expect(stats.selectedSentenceStarts[0].articles).toBe(1);
});
it("keeps citation numbers out of lexical indicators and does not score a heading",()=>{
  expect(draftMeasures(parseText("Snow melted[3,4]."))?.sentenceRates.containsDigit).toBe(0);
  expect(draftMeasures(parseText("\\section{Snow}","latex"))).toBeNull();
});
it("resolves five distinct references, preserves source headings, legacy access and explicit failure",()=>{
  const dir=mkdtempSync(join(tmpdir(),"nature-"));
  try {
    const path=join(dir,"reference.json");
    const passages=sections.map(section=>({...para(section,"A","Here we describe "+section+"."),section}));
    writeFileSync(path,JSON.stringify({version:natureVersion,passages,excluded:0}));
    const profile=new NatureProfile(path);
    expect(selectNature("auto","intro",profile)).toBe(profile);
    expect(selectNature("legacy","intro",profile)).toBeUndefined();
    expect(selectNature("auto","unknown",profile)).toBeUndefined();
    expect(()=>selectNature("nature-geoscience","intro")).toThrow();
    expect(()=>selectNature("nature-geoscience","results_discussion",profile)).toThrow();
    expect(new Set(sections.map(s=>profile.report(s).fingerprint)).size).toBe(5);
    expect(profile.search("introduction","intro").examples[0]).toMatchObject({heading:"Observed changes",section:"introduction",basis:"role"});
    expect(profile.search("discussion","results").occurrences).toBe(0);
    expect(profile.search("results","results",0).examples).toHaveLength(0);
    writeFileSync(path,JSON.stringify({version:natureVersion,passages:[...passages,passages[0]],excluded:0}));
    expect(()=>new NatureProfile(path)).toThrow(/Duplicate/);
  }finally{rmSync(dir,{recursive:true,force:true})}
});
