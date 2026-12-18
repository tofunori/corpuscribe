import { it, expect } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import Database from "better-sqlite3";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";

it("runs normalized search, section references, and frozen revision checks through real MCP stdio", async () => {
  const directory = mkdtempSync(join(tmpdir(), "corpus-mcp-test-"));
  const database = join(directory, "test.sqlite"), sections = join(directory, "sections.jsonl");
  const writer = new Database(database);
  writer.exec(`CREATE TABLE sentences(id TEXT,article TEXT,title TEXT,source_id TEXT,page_pdf INTEGER,
    frequency_eligible INTEGER,canonical_verified INTEGER,text TEXT,word_count INTEGER);
    CREATE TABLE jev_labels(sentence_id TEXT,label TEXT,choice TEXT,choice_probability REAL,schema_hash TEXT);
    CREATE TABLE jev_sync_metadata(key TEXT,value TEXT);
    INSERT INTO jev_sync_metadata VALUES('active_schema_hash','fixture');
    INSERT INTO sentences VALUES('1','main-a','Study','source',1,1,1,'The observations imply lower albedo.',6);
    INSERT INTO sentences VALUES('2','main-b','Study','source',2,1,1,'The observations simply indicate lower albedo.',7);
    INSERT INTO jev_labels VALUES('1','certainty','possible',0.9,'fixture');`);
  writer.close();
  writeFileSync(sections, [
    { slug: "section-a", section: "discussion", sent: "The observations imply lower glacier albedo." },
    { slug: "section-b", section: "methods", sent: "The observations imply lower glacier albedo." },
  ].map(r => JSON.stringify(r)).join("\n"));
  const client = new Client({ name: "test", version: "1" });
  const transport = new StdioClientTransport({ command: process.execPath, args: ["--import", "tsx", resolve("src/server.ts"), "--database", database],
    env: { CORPUSCRIBE_SECTION_CORPUS: sections }, stderr: "pipe" });
  const call = async (name: string, args: Record<string, unknown>) => {
    const r = await client.callTool({ name, arguments: args });
    expect(r.isError).not.toBe(true);
    const content = r.content as { type: string; text: string }[];
    return JSON.parse(content[0].text);
  };
  try {
    await client.connect(transport);
    expect(client.getServerVersion()?.version).toBe("0.2.1");
    const search = await call("corpus_search", { query: "imply" });
    expect(search.matchMode).toBe("whole_phrase");
    expect(search.examples).toHaveLength(1);
    expect(search.coverage.eligibleSentences).toBe(2);
    const raw = await call("corpus_search", { query: "imply", matchMode: "raw_substring" });
    expect(raw.examples).toHaveLength(2);
    const unavailable = await client.callTool({ name: "corpus_search", arguments: { query: "imply", rhetoricalFilters: [{ label: "hedging", choice: "present" }] } });
    expect(unavailable.isError).toBe(true);
    const terms = await call("terminology_compare", { terms: ["imply", "simply"], section: "discussion", exampleLimit: 1 });
    expect(terms[0].reference.corpus).toBe("redaction-article");
    expect(terms[0].articles).toBe(1);
    expect(terms[0].examples[0]).toMatchObject({ sourceLine: 1, pagePdf: null, section: "discussion" });
    expect(terms[1].occurrences).toBe(0);
    const input = { text: "Glacier albedo declined during summer.", section: "discussion", format: "plain", queries: ["imply"] };
    const prepared = await call("writing_assist", { phase: "prepare", ...input });
    expect(prepared.reference.available).toBe(true);
    expect(prepared.summary).toBeDefined();
    expect(prepared.flow.triplets).toBeUndefined();
    const full = await call("writing_assist", {phase:"prepare", ...input, detailed:true});
    expect(full.flow.triplets).toBeDefined();
    expect(full.analysis.sentences).toBeDefined();
    expect(prepared.reference.selected.articles).toBe(1);
    expect(prepared.calibratedStyle).toBeNull();
    writeFileSync(sections, "malformed");
    const checked = await call("writing_assist", { phase: "check", snapshotId: prepared.snapshotId, text: "Glacier albedo increased during winter." });
    expect(checked.reference).toEqual(prepared.reference);
    expect(checked.revision.changes.map((r: { kind: string }) => r.kind)).toEqual(expect.arrayContaining(["trend_direction", "temporal_scope"]));
    expect(checked.revision.semanticEquivalence).toBe("not_established");
    const missing = await call("writing_assist", { phase: "prepare", ...input });
    expect(missing.reference.available).toBe(false);
    expect(missing.examples).toHaveLength(0);
    expect(missing.reference.selected.sentences).toBe(0);
  } finally {
    await client.close();
    rmSync(directory, { recursive: true, force: true });
  }
}, 20000);
