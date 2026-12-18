import { it, expect } from "vitest";
import Database from "better-sqlite3";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { QuebecoisCorpus } from "../src/quebecois.js";

function fixture(path: string) {
  const db = new Database(path);
  db.exec(`CREATE TABLE pilot_metadata(key TEXT,value TEXT);
    INSERT INTO pilot_metadata VALUES('language','"fr-QC"');
    CREATE TABLE documents(id TEXT,title TEXT,genre TEXT,year INTEGER,reference_group TEXT,
      institution TEXT,source_url TEXT,study_family TEXT,provenance_level TEXT);
    CREATE TABLE sentences(id TEXT,article TEXT,title TEXT,source_id TEXT,page_pdf INTEGER,
      frequency_eligible INTEGER,canonical_verified INTEGER,text TEXT,word_count INTEGER,section TEXT);
    CREATE TABLE sentence_provenance(sentence_id TEXT,source_path TEXT,source_line INTEGER,source_sha256 TEXT);
    CREATE TABLE jev_labels(sentence_id TEXT,label TEXT,choice TEXT,choice_probability REAL,schema_hash TEXT);
    CREATE TABLE pilot_jev_annotations(target_id TEXT PRIMARY KEY,plan_key TEXT,model TEXT,target_json TEXT,answers_json TEXT);
    CREATE TABLE candidates(id TEXT,metadata_json TEXT);
    CREATE TABLE source_blocks(id TEXT,candidate_id TEXT,page_pdf INTEGER,bbox_json TEXT,text TEXT,
      pdf_sha256 TEXT,extraction_sha256 TEXT,review_status TEXT,has_replacement INTEGER);
    INSERT INTO documents VALUES('a','Étude A','article',2010,'historical','INRS','https://example.org/a','a','legacy_jsonl_no_page');
    INSERT INTO documents VALUES('b','Étude B','these',2011,'historical','Laval','https://example.org/b','b','legacy_jsonl_no_page');
    INSERT INTO sentences VALUES('a1','a','Étude A','a',NULL,1,0,'La neige diminue; les débits augmentent.',6,'results');
    INSERT INTO sentences VALUES('a2','a','Étude A','a',NULL,1,0,'Ces résultats restent incertains.',4,'discussion');
    INSERT INTO sentences VALUES('b1','b','Étude B','b',NULL,1,0,'La neige persiste.',3,'results');
    INSERT INTO sentence_provenance VALUES('a1','/fixture/phrases.jsonl',1,'fixture-hash');
    INSERT INTO sentence_provenance VALUES('a2','/fixture/phrases.jsonl',2,'fixture-hash');
    INSERT INTO sentence_provenance VALUES('b1','/fixture/phrases.jsonl',3,'fixture-hash');
    INSERT INTO candidates VALUES('new','{"id":"new","title":"New article","genre":"article","group":"recent","pdf_url":"https://example.org/new.pdf","status":"pending_pdf_review","selectionStatus":"selected_pending_sentence_review","documentarySupported":true,"selectedPdfSource":{"pdf_path":"/fixture/excerpt.pdf","record":{"original_pdf_file":"/fixture/issue.pdf","source_page_pdf_start":11,"source_url":"https://example.org/issue.pdf"}}}');
    INSERT INTO source_blocks VALUES('new:p2:b1','new',2,'{"xMin":12,"yMin":20,"xMax":40,"yMax":70}',
      'Un extrait non contrôlé.','pdf-hash','extraction-hash','pending',0);
    INSERT INTO source_blocks VALUES('new:p2:foreign','new',2,'{"xMin":12,"yMin":80,"xMax":40,"yMax":90}',
      'Un extrait appartenant à une autre note.','pdf-hash','extraction-hash','excluded_nonarticle_region',0);
    INSERT INTO pilot_jev_annotations VALUES('new:p2:b1:0:24','pilot-key','typesafe/jev-1.13',
      '{"id":"new:p2:b1:0:24","article":"new","TARGET":"Un extrait non contrôlé.","section":"unknown","source":{"kind":"pending_pdf_block_span","block_id":"new:p2:b1","start":0,"end":24,"offset_unit":"unicode_codepoints","extraction_review":"pending","pdf_path":"/fixture/excerpt.pdf","pdf_sha256":"pdf-hash","extraction_sha256":"extraction-hash","page_pdf":2,"bbox":{"xMin":12,"yMin":20,"xMax":40,"yMax":70}}}',
      '{"qualite":{"type":"choice","choice":"fragment","probabilities":{"fragment":0.9,"prose":0.1}}}');`);
  db.close();
}

it("keeps French counts, filters, quotations and candidate provenance separate", () => {
  const directory = mkdtempSync(join(tmpdir(), "fr-qc-")), path = join(directory,"pilot.sqlite");
  fixture(path);
  const corpus = new QuebecoisCorpus(path);
  try {
    expect(corpus.status()).toMatchObject({ sentences: 3, documents: 2, articles: 1, jevSentences: 0, candidateDocuments: 1, unreviewedPdfBlocks: 1 });
    expect(corpus.search("débits", { genre: "article", section: "results" })).toMatchObject({
      reference: { sentences: 1, documents: 1 }, matches: { sentences: 1, documents: 1 },
      examples: [{ text: "La neige diminue; les débits augmentent.", sourceLine: 1, provenanceLevel: "legacy_jsonl_no_page" }],
    });
    expect(corpus.search("débit").matches.sentences).toBe(0);
    expect(corpus.search("debits").matches.sentences).toBe(0);
    expect(corpus.search("neige", { genre: "article" }).reference.documents).toBe(1);
    expect(corpus.search("neige", { group: "recent" }).reference.sentences).toBe(0);
    expect(corpus.compare(["débits", "incertains"], { genre: "article", section: "results" }, 0).map(r => r.matches.sentences)).toEqual([1,0]);
    expect(corpus.source("a1")).toMatchObject({ sourceLine: 1, sourceSha256: "fixture-hash", pagePdf: null, paragraphVerified: false });
    expect(corpus.source("new:p2:b1")).toMatchObject({ referenceEligible: false, reviewStatus: "pending", pagePdf: 2, pdfSha256: "pdf-hash" });
    expect(corpus.candidates()[0].referenceEligible).toBe(false);
    expect(corpus.pendingSearch("extrait",{genre:"article",group:"recent"})).toMatchObject({
      referenceEligible: false, matches: {blocks:1,documents:1},
      examples:[{pagePdf:2,originalIssuePagePdf:12,pagePdfUnit:"physical_page_in_saved_source_pdf",sourcePath:"/fixture/excerpt.pdf"}],
    });
    expect(corpus.pendingSearch("extrait",{group:"historical"}).matches.blocks).toBe(0);
    expect(corpus.source("new:p2:foreign")).toMatchObject({kind:"excluded_pdf_layout_block",referenceEligible:false});
    expect(corpus.search("extrait").matches.sentences).toBe(0);
    expect(corpus.jevGet("new:p2:b1:0:24")).toMatchObject({referenceEligible:false,confidenceCalibrated:false,
      scientificTruthValidated:false,target:{section:"unknown"},source:{pagePdf:2,referenceEligible:false},
      estimatedLabels:{qualite:{choice:"fragment"}}});
    expect(corpus.status().jevSentences).toBe(0);
    expect(corpus.jevSearch("extrait",{qualite:"fragment",minimumProbability:0.8})).toMatchObject({
      referenceEligible:false,matches:{targets:1,documents:1},examples:[{target:{TARGET:"Un extrait non contrôlé."}}],
    });
    expect(corpus.jevSearch("extrait",{qualite:"fragment",minimumProbability:0.95}).matches.targets).toBe(0);
    expect(corpus.jevSearch("absent",{qualite:"fragment"}).matches.targets).toBe(0);
    expect(() => corpus.pendingSearch("extrait",{section:"results"})).toThrow("verified sections");
    expect(() => corpus.source("missing")).toThrow("Unknown source identifier");
    expect(() => corpus.corpus.db.prepare("DELETE FROM sentences").run()).toThrow();
  } finally { corpus.close(); rmSync(directory,{recursive:true,force:true}); }
});

it("retrieves Unicode code-point spans and rejects an annotation whose source changed", () => {
  const directory = mkdtempSync(join(tmpdir(), "fr-qc-span-")), path = join(directory,"pilot.sqlite");
  fixture(path);
  const db = new Database(path);
  db.prepare("UPDATE source_blocks SET text=? WHERE id='new:p2:b1'").run("🌨 La neige fond.");
  db.prepare("UPDATE pilot_jev_annotations SET target_json=?").run(JSON.stringify({
    id:"new:p2:b1:0:24",article:"new",section:"unknown",TARGET:"La neige fond.",source:{
      kind:"pending_pdf_block_span",block_id:"new:p2:b1",start:2,end:16,offset_unit:"unicode_codepoints",
      extraction_review:"pending",pdf_path:"/fixture/excerpt.pdf",pdf_sha256:"pdf-hash",
      extraction_sha256:"extraction-hash",page_pdf:2,bbox:{xMin:12,yMin:20,xMax:40,yMax:70},
    },
  }));
  db.close();
  const corpus = new QuebecoisCorpus(path);
  try {
    expect(corpus.jevGet("new:p2:b1:0:24").target.TARGET).toBe("La neige fond.");
  } finally { corpus.close(); }
  const changed = new Database(path);
  changed.prepare("UPDATE source_blocks SET text=? WHERE id='new:p2:b1'").run("🌨 La neige reste.");
  changed.close();
  const stale = new QuebecoisCorpus(path);
  try { expect(() => stale.jevGet("new:p2:b1:0:24")).toThrow("no longer matches"); }
  finally { stale.close(); rmSync(directory,{recursive:true,force:true}); }
});

it("rejects unchanged text linked to changed PDF or JSONL provenance", () => {
  const directory = mkdtempSync(join(tmpdir(), "fr-qc-provenance-")), path = join(directory,"pilot.sqlite");
  fixture(path);
  const db = new Database(path);
  db.prepare("UPDATE source_blocks SET pdf_sha256='different-pdf' WHERE id='new:p2:b1'").run();
  db.prepare("INSERT INTO pilot_jev_annotations VALUES(?,?,?,?,?)").run("a1","pilot-key","typesafe/jev-1.13",
    JSON.stringify({id:"a1",article:"a",section:"results",TARGET:"La neige diminue; les débits augmentent.",source:{
      kind:"legacy_jsonl_sentence",path:"/fixture/phrases.jsonl",line:1,sha256:"stale-hash",
    }}),"{}");
  db.close();
  const corpus = new QuebecoisCorpus(path);
  try {
    expect(() => corpus.jevGet("new:p2:b1:0:24")).toThrow("provenance no longer matches");
    expect(() => corpus.jevGet("a1")).toThrow("provenance no longer matches");
  } finally { corpus.close(); rmSync(directory,{recursive:true,force:true}); }
});

it("serves the French pilot through MCP without exposing English writing tools or unavailable Jev filters", async () => {
  const directory = mkdtempSync(join(tmpdir(), "fr-qc-mcp-")), path = join(directory,"pilot.sqlite");
  fixture(path);
  const client = new Client({ name: "fr-qc-test", version: "1" });
  const transport = new StdioClientTransport({ command: process.execPath,
    args: ["--import","tsx",resolve("src/quebecois-server.ts"),"--database",path],stderr:"pipe" });
  try {
    await client.connect(transport);
    expect(client.getServerVersion()?.name).toBe("corpuscribe-fr-qc");
    const tools = await client.listTools();
    expect(tools.tools.map(t => t.name)).not.toContain("writing_assist");
    const response = await client.callTool({ name:"qc_corpus_search",arguments:{query:"neige",genre:"article",section:"results"} });
    expect(response.isError).not.toBe(true);
    const value = JSON.parse((response.content as { text:string }[])[0].text);
    expect(value.reference).toEqual({sentences:1,documents:1});
    expect(value.examples).toHaveLength(1);
    const unavailable = await client.callTool({name:"qc_corpus_search",arguments:{query:"neige",rhetoricalFilters:[{label:"certainty",choice:"possible"}]}});
    expect(unavailable.isError).toBe(true);
    const source = await client.callTool({name:"qc_source_get",arguments:{id:"new:p2:b1"}});
    expect(JSON.parse((source.content as {text:string}[])[0].text).referenceEligible).toBe(false);
    const pending = await client.callTool({name:"qc_pending_search",arguments:{query:"extrait",group:"recent"}});
    expect(JSON.parse((pending.content as {text:string}[])[0].text)).toMatchObject({referenceEligible:false,matches:{blocks:1,documents:1}});
    const annotation = await client.callTool({name:"qc_jev_get",arguments:{id:"new:p2:b1:0:24"}});
    expect(JSON.parse((annotation.content as {text:string}[])[0].text)).toMatchObject({referenceEligible:false,model:"typesafe/jev-1.13"});
    const classified=await client.callTool({name:"qc_jev_search",arguments:{query:"extrait",qualite:"fragment",minimumProbability:0.8}});
    expect(JSON.parse((classified.content as {text:string}[])[0].text)).toMatchObject({referenceEligible:false,matches:{targets:1,documents:1}});
  } finally { await client.close(); rmSync(directory,{recursive:true,force:true}); }
},20000);

it("rejects a database whose French identity cannot be established", () => {
  const directory = mkdtempSync(join(tmpdir(), "fr-qc-wrong-")), path = join(directory,"pilot.sqlite");
  fixture(path);
  const db = new Database(path);db.prepare("UPDATE pilot_metadata SET value=? WHERE key='language'").run('"en"');db.close();
  try { expect(() => new QuebecoisCorpus(path)).toThrow("fr-QC pilot database"); }
  finally { rmSync(directory,{recursive:true,force:true}); }
});

it("retrieves an exact HTML-derived Markdown span and refuses changed source bytes", () => {
  const directory = mkdtempSync(join(tmpdir(), "fr-qc-md-")), path = join(directory,"full.sqlite");
  fixture(path);
  const bodyPath = join(directory,"body.md"), prefix = "🌨\n## Résultats\n", sentence = "La neige fond plus rapidement dans ce bassin.";
  const body = prefix + sentence + "\n", start = Array.from(prefix).length, end = start + Array.from(sentence).length;
  writeFileSync(bodyPath,body);
  const sha256 = createHash("sha256").update(body).digest("hex"), id = `html:new:${start}:${end}`;
  const db = new Database(path);
  db.exec("CREATE TABLE source_md_blocks(id TEXT,candidate_id TEXT,text TEXT,path TEXT,sha256 TEXT,start INTEGER,end INTEGER,section TEXT,review_status TEXT)");
  db.prepare("UPDATE candidates SET metadata_json=? WHERE id='new'").run(JSON.stringify({
    genre:"article",selectionStatus:"selected_pending_sentence_review",documentarySupported:true,
    language_evidence:{body_file:bodyPath},
  }));
  db.prepare("INSERT INTO source_md_blocks VALUES(?,?,?,?,?,?,?,?,?)").run(id,"new",sentence,bodyPath,sha256,start,end,"results","pending");
  db.prepare("INSERT INTO pilot_jev_annotations VALUES(?,?,?,?,?)").run(id,"full-key","jev-1.13.0",JSON.stringify({
    id,article:"new",section:"results",TARGET:sentence,source:{kind:"exact_span_file",path:bodyPath,sha256,start,end,offset_unit:"unicode_codepoints"},
  }),"{}");
  db.close();
  const corpus = new QuebecoisCorpus(path);
  try {
    expect(corpus.jevGet(id)).toMatchObject({referenceEligible:false,target:{TARGET:sentence},source:{kind:"unreviewed_markdown_span",pagePdf:null}});
    expect(corpus.status().sentences).toBe(3);
    const corrupt = new Database(path);
    corrupt.prepare("UPDATE source_md_blocks SET start=?,end=? WHERE id=?").run(start+0.1,end+0.1,id);
    expect(() => corpus.source(id)).toThrow("Markdown source no longer matches");
    corrupt.prepare("UPDATE source_md_blocks SET start=?,end=? WHERE id=?").run(start,end,id);
    corrupt.close();
    writeFileSync(bodyPath,body.replace("rapidement","lentement"));
    expect(() => corpus.jevGet(id)).toThrow("Markdown source no longer matches");
  } finally {corpus.close();rmSync(directory,{recursive:true,force:true});}
});

it("refuses a derived PDF annotation whose extraction recipe differs", () => {
  const directory = mkdtempSync(join(tmpdir(), "fr-qc-derived-")), path = join(directory,"full.sqlite");
  fixture(path);
  const db = new Database(path);
  db.exec(`CREATE TABLE clean_block_provenance(block_id TEXT,source_kind TEXT,source_path TEXT,source_sha256 TEXT,
    column_id TEXT,flags_json TEXT,original_layout_path TEXT,original_layout_sha256 TEXT,recipe_path TEXT,recipe_sha256 TEXT);
    INSERT INTO clean_block_provenance VALUES('new:p2:b1','derived_pdf_words_columns','/fixture/blocks.jsonl','extraction-hash',
      'left','[]','/fixture/words.jsonl','words-hash','/fixture/recipe.json','recipe-hash');`);
  db.close();
  const corpus = new QuebecoisCorpus(path);
  try {
    expect(corpus.source("new:p2:b1")).toMatchObject({extractionKind:"derived_pdf_words_columns",derivation:{recipe_sha256:"recipe-hash"}});
    expect(() => corpus.jevGet("new:p2:b1:0:24")).toThrow("derived extraction provenance");
  } finally {corpus.close();rmSync(directory,{recursive:true,force:true});}
});
