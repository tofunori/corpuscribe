import {it,expect} from "vitest";
import Database from "better-sqlite3";
import {mkdtempSync,rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {DecisionFlow, flowFilters, inspectJunctions} from "../src/decision-flow.js";

it("keeps fragments opt-in and combines literal text, DOI, transitions, flags and sentence anchors",()=>{
  const dir=mkdtempSync(join(tmpdir(),"flow-")), file=join(dir,"dummy.sqlite");
  const db=new Database(file);
  db.exec(`CREATE TABLE summary(version,json); INSERT INTO summary VALUES(1,'{}');
    CREATE TABLE passages(pid,article,passage,metadata,flow,orphan,confidence,fragment);
    INSERT INTO passages VALUES('p','doi:abc','Snow melts. Ice remains.','{}',0.7,'none',0.9,0),
    ('q','doi:abc','Snow fell. Ice melted.','{}',0.3,'S2',0.8,1);
    CREATE TABLE anchors(pid,sid); INSERT INTO anchors VALUES('p','s1');
    CREATE TABLE links(pid,relation); INSERT INTO links VALUES('p','contrast');`);
  db.close();
  const flow=new DecisionFlow(file);
  try{
    const search=(input:unknown)=>flow.search(flowFilters.parse(input));
    expect(search({}).examples).toHaveLength(1);
    expect(search({query:"SNOW",article:"abc",relation:"contrast",sentenceId:"s1",orphan:false}).examples[0].pid).toBe("p");
    expect(search({orphan:true}).examples).toHaveLength(0);
    expect(search({includeFragments:true,orphan:true}).examples[0].pid).toBe("q");
    expect(search({query:"%"}).examples).toHaveLength(0);
    expect(()=>search({limit:100})).toThrow();
  }finally{flow.close();rmSync(dir,{recursive:true,force:true})}
});

it("only ranks interior sentences with two adjacent links",()=>{
  expect(inspectJunctions([{gap:0.8}])).toBeNull();
  expect(inspectJunctions([{gap:0.01},{gap:0.7},{gap:0.9}])).toMatchObject({sentence:3,meanAdjacentGap:0.8});
});

it("separates publisher sections, paragraph role and incoming transitions from legacy passages",()=>{
  const dir=mkdtempSync(join(tmpdir(),"flow-html-")),file=join(dir,"flow.sqlite");
  const writer=new Database(file);
  writer.exec(`CREATE TABLE summary(version,json); INSERT INTO summary VALUES(1,'{}');
    CREATE TABLE passages(pid,article,passage,metadata,flow,orphan,confidence,fragment);
    INSERT INTO passages VALUES('p','doi:a','Text','{"kind":"nature_html","section":"Methods","role":"method","boundary":{"relation":"contrast"}}',0.8,'none',0.9,0),
    ('q','doi:b','Text','{}',0.5,'none',0.6,0);`);
  writer.close();
  const flow=new DecisionFlow(file);
  try{
    const search=(args:unknown)=>flow.search(flowFilters.parse(args)).examples.map(p=>p.pid);
    expect(search({collection:"nature100",role:"method",sectionTitle:"methods",incoming:"contrast"})).toEqual(["p"]);
    expect(search({collection:"legacy"})).toEqual(["q"]);
    expect(search({collection:"nature100",incoming:"gap"})).toEqual([]);
  }finally{flow.close();rmSync(dir,{recursive:true,force:true})}
});
