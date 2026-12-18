import { it, expect } from "vitest";
import { reviewFlow, compareFlow } from "../src/flow.js";
import { parseText } from "../src/text.js";
const flow = (s: string) => reviewFlow(parseText(s));
const kinds = (s: string) => flow(s).cues.map(c => c.kind);

it("finds a changed logical relation even with identical sentence counts", () => {
  const before = flow("Snowfall increased. Ice, however, darkened.");
  const after = flow("Snowfall increased. Ice therefore darkened.");
  expect(compareFlow(before,after).changes).toEqual([{from:1,to:2,before:"contrast",after:"inference"}]);
  expect(compareFlow(before,flow("Snowfall increased and ice darkened.")).comparablePositions).toBe(false);
});
it("distinguishes detours, isolated endings and short runs", () => {
  expect(kinds("Snow persisted. Winds changed direction. Snow melted.")).toContain("possible_digression");
  expect(kinds("Snow persisted. Snow melted. Sensors require calibration.")).toContain("detached_ending");
  expect(kinds("Snow persisted. Snow melted. Ice appeared.")).toContain("short_sequence");
  expect(kinds("The ice melted.\n\nThis matters.")).toContain("single_sentence_paragraph");
  expect(kinds("The ice melted.")).toEqual([]);
});
it("keeps section boundaries and excludes isolated headings", () => {
  const report = reviewFlow(parseText("Snow persisted.\n\\section{Results}\nIce melted.", "latex"));
  expect(report.links).toEqual([]);
  expect(report.cues).toEqual([]);
});
it("looks both ways without touching adjacent paragraphs", () => {
  const report = reviewFlow(parseText("However, ice melted. However, snow persisted."), {
    previousParagraph:"Temperatures fell.", nextParagraph:"Thus, snow accumulated."
  });
  expect(report.links.map(l=>l.from)).toEqual(["previous",1,2]);
  expect(report.links.map(l=>l.to)).toEqual([1,2,"next"]);
  expect(report.cues.map(c=>c.kind)).toEqual(["repeated_connector","logical_scope"]);
});
it("ignores setup commands and avoids detour cues for related forms", () => {
  const report = reviewFlow(parseText("\\def\\Load{\\input{main}}\n\nSnow melted.", "latex"));
  expect(report.cues).toEqual([]);
  expect(report.links).toEqual([]);
  expect(kinds("Snow accumulated. Fires darken glaciers. Snow darkening continued.")).not.toContain("possible_digression");
});
it("does not call a display equation or its definition an orphan paragraph", () => {
  const text = "Snow melts.\n\n\\begin{equation} T = 2 \\end{equation}\n\nwhere T denotes temperature.\n\nWater drains. Ice remains.";
  expect(reviewFlow(parseText(text,"latex")).cues).toEqual([]);
});

it("flags independent operations in either clause order and respects paragraph boundaries",()=>{
 const filter="Images with blurred edges are excluded";
 const sum="rainfall is summed over six days";
 for(const s of [filter+" because "+sum+".",sum+", so "+filter+".",filter+". "+sum+"."])
   expect(kinds(s)).toContain("mixed_focus");
 expect(kinds(filter+".\n\n"+sum+".")).not.toContain("mixed_focus");
 expect(kinds(filter+" because the sensor failed.")).not.toContain("mixed_focus");
 const slope="The fire slopes differ in the transition zone.";
 const melt="Additional melt represents a percentage of annual mass loss.";
 expect(kinds(slope+" "+melt)).toContain("mixed_focus");
 expect(kinds(melt+"\n\n"+slope)).not.toContain("mixed_focus");
});

it("uses neighbours on both sides without creating artificial edges",()=>{
 const t=reviewFlow(parseText("Rainfall increased."),{previousParagraph:"The ice melted.",nextParagraph:"Ice melt continued."});
 expect(t.triplets).toMatchObject([{from:"previous",center:1,to:"next",boundary:true,lexicalDetour:true}]);
 expect(flow("Ice melted. Rain stopped.").triplets).toEqual([]);
 expect(reviewFlow(parseText("Ice melted.\n\\section{Weather}\nRain stopped. Snow fell.","latex")).triplets).toEqual([]);
});
