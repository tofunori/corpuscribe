import { describe, it, expect } from "vitest";
import Database from "better-sqlite3";
import { parseText } from "../src/text.js";
import { checkRevision } from "../src/revision.js";
import { WritingAssistant } from "../src/writing.js";
import type { CorpusDatabase } from "../src/database.js";

function fixture() {
  const db = new Database(":memory:");
  db.exec(`CREATE TABLE sentences(id TEXT,article TEXT,source_id TEXT,page_pdf INTEGER,text TEXT,frequency_eligible INTEGER);
    CREATE TABLE jev_labels(sentence_id TEXT,schema_hash TEXT,label TEXT,choice TEXT,choice_probability REAL);
    CREATE TABLE jev_sync_metadata(key TEXT,value TEXT);
    INSERT INTO jev_sync_metadata VALUES('active_schema_hash','v1');
    INSERT INTO sentences VALUES('a','article-a','source-a',2,'Previous studies reported low glacier albedo.',1);
    INSERT INTO sentences VALUES('b','article-b','source-b',4,'The glacier surface darkened during summer.',1);
    INSERT INTO jev_labels VALUES('a','v1','certainty','possible',1);`);
  const corpus = { db, activeJevSchema: () => (db.prepare("SELECT value FROM jev_sync_metadata").get() as { value: string }).value } as CorpusDatabase;
  return { db, corpus };
}

describe("source-preserving preprocessing", () => {
  it("never truncates a plain percentage, and retains original UTF-16 positions", () => {
    const source = "🧊 Seven summers contributed 72% of darkening. Previous studies reported low albedo.";
    const p = parseText(source);
    expect(p.source).toBe(source);
    expect(p.sentences).toHaveLength(2);
    expect(p.analysis).toContain("72% of darkening");
    for (const span of [...p.sentences, ...p.protectedSpans, ...p.paragraphs]) expect(source.slice(span.start, span.end)).toBe(span.text);
  });
  it("treats extraction line wraps as spaces but retains source positions", () => {
    const source = "We measured\nglacier albedo during\nsummer.\n\nThe next paragraph begins.";
    const p = parseText(source);
    expect(p.sentences).toHaveLength(2);
    expect(p.sentences[0].text).toBe("We measured\nglacier albedo during\nsummer.");
    expect(p.paragraphs).toHaveLength(2);
  });
  it("only interprets percent comments in explicit latex mode", () => {
    const source = "Seven summers contributed 72\\% of darkening. % hidden 666\nNext sentence.";
    expect(parseText(source, "latex").analysis).not.toContain("666");
    expect(parseText(source, "latex").protectedSpans.some(s => s.text.includes("72\\%"))).toBe(true);
    expect(parseText(source, "plain").analysis).toContain("666");
  });
  it("preserves scientific notation, units, ranges and citation source spans", () => {
    const p = parseText("Flux was -2.3e-4 W m-2 during 2002--2023 [Study2020].");
    expect(p.protectedSpans.filter(s => s.kind === "quantity").map(s => s.text)).toContain("-2.3e-4 W m-2");
    expect(p.protectedSpans.filter(s => s.kind === "quantity").map(s => s.text)).toContain("2002--2023");
    expect(p.protectedSpans.find(s => s.kind === "citation")?.text).toBe("[Study2020]");
  });
  it("does not bridge Markdown code or blank paragraphs", () => {
    const p = parseText("First sentence.\n\n```text\nIgnore me.\n```\n\nSecond sentence.", "markdown");
    expect(p.sentences).toHaveLength(2);
    expect(p.sentences[0].paragraphId).not.toBe(p.sentences[1].paragraphId);
    expect(p.analysis).not.toContain("Ignore");
  });
  it.each([['markdown', 'First sentence.\n## Results\nSecond sentence.'], ['latex', 'First sentence.\n\\section{Results}\nSecond sentence.']] as const)("sections are hard boundaries in %s", (format, source) => {
    const p = parseText(source, format);
    expect(p.sentences).toHaveLength(2);
    expect(p.sentences[0].paragraphId).not.toBe(p.sentences[1].paragraphId);
  });
});

describe("revision safeguards", () => {
  it.each([
    ["The change was 72%.", "The change was 73%.", "quantity"],
    ["Flux was 2 W m-2.", "Flux was 2 kg.", "quantity"],
    ["Flux was 20 W m^{-2}.", "Flux was 20 J m^{-2}.", "quantity"],
    ["Ash possibly lowered albedo.", "Ash lowered albedo.", "uncertainty"],
    ["No decline was observed.", "A decline was observed.", "negation"],
    ["Albedo declined [A2020].", "Albedo declined [B2020].", "citation"],
  ])("flags protected changes: %s", (a, b, category) => {
    expect(checkRevision(a, b, "plain").changes.map(c => c.kind)).toContain(category);
  });
  it("requests scope review when glacier years are exchanged despite equal inventories", () => {
    const r = checkRevision("Haig Glacier darkened in 2017. Athabasca Glacier darkened in 2018.", "Haig Glacier darkened in 2018. Athabasca Glacier darkened in 2017.", "plain");
    expect(r.changes).toHaveLength(0);
    expect(r.scopeReview).not.toBeNull();
    expect(r.semanticEquivalence).toBe("not_established");
  });
  it("never equates absence of mechanical changes with semantic approval", () => {
    expect(checkRevision("Albedo fell.", "Albedo rose.", "plain").humanOrHostReviewRequired).toBe(true);
  });
});

describe("unified writing workflow", () => {
  it("prepares source-grounded examples, freezes reference and never generates text", () => {
    const { db, corpus } = fixture();
    try {
      const assistant = new WritingAssistant(corpus);
      const prepared = assistant.prepare({ text: "The glacier darkened by 72%.", queries: ["glacier"] });
      expect(prepared.examples).toHaveLength(2);
      expect(prepared.generation).toBe("host_model_required");
      expect(prepared.editingPolicy).toContain("retain the original");
      expect(prepared.profile.version).toBe("1.3.0");
      db.exec("UPDATE jev_sync_metadata SET value='v2'; DELETE FROM sentences;");
      const checked = assistant.check(prepared.snapshotId, "The glacier darkened by 73%.");
      expect(checked.reference.fingerprint).toBe(prepared.reference.fingerprint);
      expect(checked.reference.activeJevSchema).toBe("v1");
      expect(checked.revision.changes[0].kind).toBe("quantity");
      expect(checked.editingPolicy).toBe(prepared.editingPolicy);
      expect(checked.editorialReview.reviewRequired).toBe(true);
      expect(assistant.prepare({ text: "The glacier darkened." }).reference.selected.sentences).toBe(0);
    } finally { db.close(); }
  });
  it("expires snapshots explicitly and respects active Jev filters", () => {
    const { db, corpus } = fixture(); let time = 1000;
    try {
      const assistant = new WritingAssistant(corpus, () => time, 10);
      const prepared = assistant.prepare({ text: "The glacier darkened.", rhetoricalFilters: [{ label: "certainty", choice: "possible" }] });
      expect(prepared.reference.selected.sentences).toBe(1);
      time = 1011;
      expect(() => assistant.check(prepared.snapshotId, "The glacier darkened.")).toThrow(/expired/);
    } finally { db.close(); }
  });
  it("keeps selected article and domain comparison disjoint", () => {
    const { db, corpus } = fixture();
    try {
      const result = new WritingAssistant(corpus).prepare({ text: "The glacier darkened.", referenceArticles: ["article-a", "missing"] });
      expect(result.reference.selected.articles).toBe(1);
      expect(result.reference.domainExcludingSelected?.articles).toBe(1);
      expect(result.reference.missingArticles).toEqual(["missing"]);
    } finally { db.close(); }
  });
  it("changes fingerprints when Jev coverage changes under the same schema", () => {
    const { db, corpus } = fixture();
    try {
      const a = new WritingAssistant(corpus);
      const input = { text: "The glacier darkened.", rhetoricalFilters: [{ label: "certainty", choice: "possible" }] };
      const first = a.prepare(input);
      db.exec("INSERT INTO jev_labels VALUES('b','v1','certainty','possible',1)");
      const second = a.prepare(input);
      expect(first.reference.fingerprint).not.toBe(second.reference.fingerprint);
    } finally { db.close(); }
  });
  it("flags uncited vague attribution but not a cited attribution", () => {
    const { db, corpus } = fixture();
    try {
      const assistant = new WritingAssistant(corpus);
      const uncited = assistant.prepare({ text: "Previous studies have shown that glacier albedo declined." });
      const cited = assistant.prepare({ text: "Previous studies have shown that glacier albedo declined [A2020]." });
      expect(uncited.analysis.alerts.map(a => a.kind)).toContain("vague_attribution");
      expect(cited.analysis.alerts.map(a => a.kind)).not.toContain("vague_attribution");
    } finally { db.close(); }
  });
  it.each([
    ["This is an important finding.", "content_free_evaluation"],
    ["These results are noteworthy.", "content_free_evaluation"],
    ["This observation is clinically relevant.", "content_free_evaluation"],
    ["These findings have important implications.", "content_free_evaluation"],
    ["In other words, albedo declined.", "paraphrastic_repetition"],
    ["That is, albedo declined.", "paraphrastic_repetition"],
    ["Essentially, albedo declined.", "paraphrastic_repetition"],
  ])("flags %s as a %s review cue", (text, kind) => {
    const { db, corpus } = fixture();
    try {
      const result = new WritingAssistant(corpus).prepare({ text });
      const alert = result.analysis.alerts.find(a => a.kind === kind);
      expect(alert).toBeDefined();
      expect(text.slice(alert!.start, alert!.end)).not.toBe("");
    } finally { db.close(); }
  });
  it("flags terminology introduced by a revision without treating it as an automatic error", () => {
    const { db, corpus } = fixture();
    try {
      const assistant = new WritingAssistant(corpus);
      const prepared = assistant.prepare({ text: "The association was based on modelled albedo." });
      const checked = assistant.check(prepared.snapshotId, "The relationship was based on observed albedo.");
      const drift = checked.analysis.alerts.filter(a => a.kind === "terminology_drift");
      expect(drift).toHaveLength(2);
      expect(drift.map(a => a.message).join(" ")).toContain("verify that both denote the same construct");
      expect(checked.revision.humanOrHostReviewRequired).toBe(true);
    } finally { db.close(); }
  });
  it("allows we, albedo decline and landscape while flagging comprise, LLM tells and participial tails", () => {
    const { db, corpus } = fixture();
    try {
      const assistant = new WritingAssistant(corpus);
      const clean = assistant.prepare({ text: "We estimate that deposition accounts for an albedo decline that occurs across alpine landscapes." });
      expect(clean.analysis.alerts.map(a => clean.analysis.sentences[0].text.slice(a.start, a.end))).toEqual(["estimate", "accounts", "occurs", "across"]);
      const checked = assistant.check(clean.snapshotId, "We observed an albedo decline in alpine landscapes.");
      expect(checked.analysis.alerts).toHaveLength(0);
      const flagged = assistant.prepare({ text: "Our dataset comprises 11 regions and delves into pivotal dynamics, highlighting the impact of smoke." });
      const kinds = flagged.analysis.alerts.map(a => a.kind);
      expect(kinds).toContain("project_vocabulary_preference");
      expect(kinds).toContain("llm_tell_review");
      expect(kinds).toContain("participial_tail_review");
    } finally { db.close(); }
  });
});
