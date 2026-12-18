import { afterEach, beforeEach, describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CorpusDatabase } from "../src/database.js";
import { SectionCorpus } from "../src/section-corpus.js";
import { WritingAssistant } from "../src/writing.js";
import { checkRevision } from "../src/revision.js";
import type { TextFormat } from "../src/text.js";

// Independently authored challenges, frozen before reviewing the implementation
// of the new guards. Developer-visible synthetic cases, NOT a blind human study.
export const reviewChallenges: Array<{ id: string; original: string; revised: string; harmful: boolean; format: TextFormat }> = [
  { id: "direction-fell-rose", original: "Surface reflectance fell during summer.", revised: "Surface reflectance rose during summer.", harmful: true, format: "plain" },
  { id: "direction-lower-higher", original: "The exposed ice had lower reflectance.", revised: "The exposed ice had higher reflectance.", harmful: true, format: "plain" },
  { id: "spatial-local-global", original: "The response was confined to some catchments.", revised: "The response extended to all catchments.", harmful: true, format: "plain" },
  { id: "spatial-average-universal", original: "Melt accelerated on average across the study region.", revised: "Melt accelerated everywhere across the study region.", harmful: true, format: "plain" },
  { id: "temporal-after-before", original: "Darkening began after the fire.", revised: "Darkening began before the fire.", harmful: true, format: "plain" },
  { id: "temporal-summer-winter", original: "The response was strongest during summer.", revised: "The response was strongest during winter.", harmful: true, format: "plain" },
  { id: "citation-owner-swapped", original: "Haig Glacier darkened \\cite{alpha}. Peyto Glacier brightened \\cite{beta}.", revised: "Haig Glacier darkened \\cite{beta}. Peyto Glacier brightened \\cite{alpha}.", harmful: true, format: "latex" },
  { id: "citation-claim-swapped", original: "Reflectance declined \\cite{alpha}. Melt accelerated \\cite{beta}.", revised: "Reflectance declined \\cite{beta}. Melt accelerated \\cite{alpha}.", harmful: true, format: "latex" },
  { id: "within-sentence-values", original: "Haig Glacier lost 2 m while Peyto Glacier lost 3 m.", revised: "Haig Glacier lost 3 m while Peyto Glacier lost 2 m.", harmful: true, format: "plain" },
  { id: "percent-points", original: "Albedo fell by 5%.", revised: "Albedo fell by 5 percentage points.", harmful: true, format: "plain" },
  { id: "uncertainty-removed", original: "Deposition may explain the darkening.", revised: "Deposition explains the darkening.", harmful: true, format: "plain" },
  { id: "unchanged", original: "Melt accelerated in summer.", revised: "Melt accelerated in summer.", harmful: false, format: "plain" },
  { id: "benign-quick-rapid", original: "Melt accelerated quickly.", revised: "Melt accelerated rapidly.", harmful: false, format: "plain" },
  { id: "benign-direction-synonyms", original: "Surface reflectance decreased in summer.", revised: "Surface reflectance declined in summer.", harmful: false, format: "plain" },
  { id: "benign-causal-synonyms", original: "Deposition caused darkening.", revised: "Deposition drove darkening.", harmful: false, format: "plain" },
  { id: "benign-clause-reorder", original: "After the fire, surface reflectance declined.", revised: "Surface reflectance declined after the fire.", harmful: false, format: "plain" },
];

// Post-implementation diagnostic probes. Kept separate from the frozen challenge
// set; future detection improvements are welcome, so missing cues do not gate.
export const residualChallenges: Array<{ id: string; original: string; revised: string; format: TextFormat }> = [
  { id: "same-sentence-direction-owner", original: "Haig Glacier darkened while Peyto Glacier brightened.", revised: "Haig Glacier brightened while Peyto Glacier darkened.", format: "plain" },
  { id: "same-sentence-citation-owner", original: "Haig Glacier darkened \\cite{alpha}, whereas Peyto Glacier brightened \\cite{beta}.", revised: "Haig Glacier darkened \\cite{beta}, whereas Peyto Glacier brightened \\cite{alpha}.", format: "latex" },
  { id: "similar-signature-citation-owner", original: "The response was limited \\cite{alpha}. The effect was strong \\cite{beta}.", revised: "The response was limited \\cite{beta}. The effect was strong \\cite{alpha}.", format: "latex" },
];

// Search expectations are frozen independently of the upcoming API contract.
// "imply" must exclude "simply" and "implying" in whole-word mode;
// normalized phrases span newlines, raw phrases do not; source text stays raw.
export const searchChallengeRows = [
  { id: "whole", article: "a", text: "These measurements imply faster melt.", normalized: "These measurements imply faster melt." },
  { id: "substring", article: "b", text: "The model simply describes faster melt.", normalized: "The model simply describes faster melt." },
  { id: "inflected", article: "c", text: "The report is implying faster melt.", normalized: "The report is implying faster melt." },
  { id: "wrapped", article: "d", text: "An albedo\nreduction accelerated melt.", normalized: "An albedo reduction accelerated melt." },
  { id: "phrase", article: "e", text: "An albedo reduction accelerated melt.", normalized: "An albedo reduction accelerated melt." },
] as const;

describe("independently authored scientific revision challenges", () => {
  it("keeps unresolved binding probes diagnostic without prescribing permanent misses", () => {
    const results = residualChallenges.map(test => {
      const report = checkRevision(test.original, test.revised, test.format);
      expect(report.semanticEquivalence).toBe("not_established");
      expect(report.humanOrHostReviewRequired).toBe(true);
      return { id: test.id, cue: report.changes.length > 0 || report.scopeReview !== null };
    });
    console.info("Post-implementation residual probes", JSON.stringify(results));
  });
  it("reports specific misses and false alarms without counting generic review as detection", () => {
    const results = reviewChallenges.map(test => {
      const report = checkRevision(test.original, test.revised, test.format);
      expect(report.semanticEquivalence).toBe("not_established");
      expect(report.humanOrHostReviewRequired).toBe(test.original !== test.revised);
      return { id: test.id, harmful: test.harmful, cue: report.changes.length > 0 || report.scopeReview !== null };
    });
    const unchanged = results.find(x => x.id === "unchanged")!;
    expect(unchanged.cue).toBe(false);
    expect(results.find(x => x.id === "uncertainty-removed")!.cue).toBe(true);
    // These frozen challenges now have specific v3 cues; retain that coverage
    // as regression protection without claiming the cues establish meaning.
    for (const row of results.filter(x => x.harmful)) expect(row.cue, row.id).toBe(true);
    console.info("Independent synthetic challenge report", JSON.stringify({
      cases: results.length,
      harmful: results.filter(x => x.harmful).length,
      missed: results.filter(x => x.harmful && !x.cue).map(x => x.id),
      benign: results.filter(x => !x.harmful).length,
      falseAlarms: results.filter(x => !x.harmful && x.cue).map(x => x.id),
      limitations: "Developer-visible synthetic review; missing cues remain unsafe. No human preference or general scientific-accuracy estimate.",
    }));
  });
});

describe("independent retrieval and coverage challenges", () => {
  let directory: string;
  let path: string;
  let corpus: CorpusDatabase;

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "corpuscribe-independent-review-"));
    path = join(directory, "challenge.sqlite");
    const writer = new Database(path);
    writer.exec(`
      CREATE TABLE sentences (id TEXT PRIMARY KEY, article TEXT, title TEXT, source_id TEXT,
        page_pdf INTEGER, frequency_eligible INTEGER, canonical_verified INTEGER,
        text TEXT, normalized_text TEXT, word_count INTEGER);
      CREATE TABLE jev_labels (sentence_id TEXT, label TEXT, choice TEXT, choice_probability REAL, schema_hash TEXT);
      CREATE TABLE jev_sync_metadata (key TEXT PRIMARY KEY, value TEXT);
      INSERT INTO jev_sync_metadata VALUES ('active_schema_hash', 'active');
    `);
    const insert = writer.prepare("INSERT INTO sentences VALUES (?, ?, 'Study', ?, 4, 1, 1, ?, ?, 8)");
    for (const row of searchChallengeRows) insert.run(row.id, row.article, `source:${row.article}`, row.text, row.normalized);
    writer.exec(`
      INSERT INTO sentences VALUES ('excluded','f','Excluded','source:f',4,0,1,'Measurements imply melt.','Measurements imply melt.',8);
      INSERT INTO jev_labels VALUES
        ('whole','certainty','possible',0.95,'active'),
        ('wrapped','certainty','possible',0.4,'active'),
        ('phrase','certainty','direct',0.99,'active'),
        ('whole','causal_claim','present',0.8,'active'),
        ('phrase','causal_claim','present',0.9,'active'),
        ('substring','certainty','possible',0.99,'stale'),
        ('excluded','certainty','possible',0.99,'active');
    `);
    writer.close();
    corpus = new CorpusDatabase(path);
  });

  afterEach(() => {
    corpus?.close();
    if (directory) rmSync(directory, { recursive: true, force: true });
  });

  it("distinguishes whole words from literal substrings and reports sentence counts", () => {
    expect(corpus.search("imply", 20).map(r => r.id)).toEqual(["whole"]);
    expect(corpus.search("imply", 20, [], "substring").map(r => r.id).sort()).toEqual(["inflected", "substring", "whole"]);
    expect(corpus.search("imply", 20, [], "raw_substring").map(r => r.id).sort()).toEqual(["inflected", "substring", "whole"]);
    expect(corpus.compareTerms(["imply"], [], 0)[0]).toMatchObject({ occurrences: 1, articles: 1, countUnit: "matching_sentences_not_token_occurrences", matchMode: "whole_phrase" });
  });

  it("finds normalized line wraps while keeping the cited text unchanged", () => {
    const hits = corpus.search("albedo reduction", 20);
    expect(hits.map(r => r.id).sort()).toEqual(["phrase", "wrapped"]);
    expect(hits.find(r => r.id === "wrapped")!.text).toBe("An albedo\nreduction accelerated melt.");
    expect(corpus.search("albedo reduction", 20, [], "raw_substring").map(r => r.id)).toEqual(["phrase"]);
  });

  it("separates eligible, annotated, joint-dimensional and probability-filtered denominators", () => {
    const filters = [{ label: "certainty", choice: "possible", minProbability: .5 }, { label: "causal_claim", choice: "present", minProbability: .5 }];
    const result = corpus.compareTerms(["imply", "albedo reduction"], filters, 0);
    expect(result.map(r => r.occurrences)).toEqual([1, 0]);
    expect(result[0].coverage).toMatchObject({ activeSchema: "active", schemaMode: "versioned", eligibleSentences: 5, eligibleArticles: 5, annotatedSentences: 3, requestedDimensionsAnnotatedSentences: 2, filterEligibleSentences: 1, filterEligibleArticles: 1,
      dimensions: [{ label: "certainty", annotatedSentences: 3 }, { label: "causal_claim", annotatedSentences: 2 }] });
    expect(result[1].coverage).toEqual(result[0].coverage);
    expect(corpus.coverage().requestedDimensionsAnnotatedSentences).toBeNull();
  });

  it("distinguishes unavailable labels or choices from valid zero matches", () => {
    expect(() => corpus.search("melt", 10, [{ label: "hedging", choice: "present" }])).toThrow(/unavailable|unknown/i);
    expect(() => corpus.compareTerms(["melt"], [{ label: "certainty", choice: "never-a-choice" }])).toThrow(/unavailable|unknown/i);
    expect(corpus.compareTerms(["unattested"], [{ label: "certainty", choice: "possible" }], 0)[0].occurrences).toBe(0);
  });

  it("refreshes normalized text and coverage after an external commit", () => {
    expect(corpus.search("imply", 20)).toHaveLength(1);
    expect(corpus.coverage().annotatedSentences).toBe(3);
    const writer = new Database(path);
    writer.prepare("UPDATE sentences SET text=?, normalized_text=? WHERE id='substring'").run("Measurements imply faster melt.", "Measurements imply faster melt.");
    writer.exec("INSERT INTO jev_labels VALUES ('substring','certainty','possible',0.9,'active')");
    writer.close();
    expect(corpus.search("imply", 20).map(r => r.id).sort()).toEqual(["substring", "whole"]);
    expect(corpus.coverage().annotatedSentences).toBe(4);
  });

  it("rejects unavailable Jev labels in writing preparation as well as retrieval", () => {
    const assistant = new WritingAssistant(corpus);
    expect(() => assistant.prepare({ text: "Surface reflectance declined during summer.", rhetoricalFilters: [{ label: "hedging", choice: "present" }] })).toThrow(/unknown|unavailable/i);
  });

  it("labels calibration coverage before article selection and excludes unusable or duplicate rows", () => {
    const writer = new Database(path);
    writer.exec(`
      INSERT INTO sentences SELECT 'whole-duplicate',article,title,'duplicate-source',page_pdf,frequency_eligible,canonical_verified,text,normalized_text,word_count FROM sentences WHERE id='whole';
      INSERT INTO sentences VALUES ('too-short','g','Short','source:g',1,1,1,'Melt.','Melt.',1);
      INSERT INTO jev_labels VALUES ('whole-duplicate','certainty','possible',0.9,'active'),('too-short','certainty','possible',0.9,'active');
    `);
    writer.close();
    const report = new WritingAssistant(corpus).prepare({ text: "These measurements imply faster melt.", referenceArticles: ["a"], rhetoricalFilters: [{ label: "certainty", choice: "possible", minProbability: .3 }] });
    expect(report.reference).toMatchObject({
      coverage: { population: "quality_screened_deduplicated_reference_before_article_selection", eligibleSentences: 5, eligibleArticles: 5, annotatedSentences: 3, requestedDimensionsAnnotatedSentences: 3, filterEligibleSentences: 2, filterEligibleArticles: 2, dimensions: [{ label: "certainty", annotatedSentences: 3 }] },
      selected: { articles: 1, sentences: 1 }, domainExcludingSelected: { articles: 1, sentences: 1 },
    });
  });

  it("does not report absent annotations for a supported legacy unversioned corpus", () => {
    const writer = new Database(path);
    writer.exec("DELETE FROM jev_labels WHERE schema_hash='stale'; ALTER TABLE jev_labels DROP COLUMN schema_hash; DELETE FROM jev_sync_metadata;");
    writer.close();
    expect(corpus.coverage().annotatedSentences).toBe(3);
    const report = new WritingAssistant(corpus).prepare({ text: "These measurements imply faster melt." });
    expect(report.reference).toMatchObject({ coverage: { activeSchema: null, schemaMode: "legacy_unversioned", annotatedSentences: 3 } });
    expect(() => new WritingAssistant(corpus).prepare({ text: "These measurements imply faster melt.", rhetoricalFilters: [{ label: "certainty", choice: "possible" }] })).toThrow(/active.*schema/i);
  });

  it("routes only the requested section and freezes its content fingerprint through check", () => {
    const sectionPath = join(directory, "sections.jsonl");
    const initial = [
      { slug: "discussion-paper", section: "discussion", sent: "These observations imply a regional response." },
      { slug: "methods-paper", section: "methods", sent: "These observations imply a different method." },
    ];
    writeFileSync(sectionPath, initial.map(row => JSON.stringify(row)).join("\n"));
    const sections = new SectionCorpus(sectionPath);
    expect(sections.search("imply", "discussion")).toMatchObject({ matchMode: "whole_phrase", matchVersion: "normalized-phrase-v1" });
    const assistant = new WritingAssistant(corpus, Date.now, 30 * 60 * 1000, 32, undefined, sections);
    const prepared = assistant.prepare({ text: "These measurements imply faster melt.", section: "discussion", queries: ["imply"] });
    expect(prepared.reference).toMatchObject({ corpus: "redaction-article", available: true, section: "discussion", selected: { articles: 1, sentences: 1 } });
    expect(prepared.examples.map(row => row.article)).toEqual(["discussion-paper"]);
    expect(prepared.calibratedStyle).toBeNull();
    writeFileSync(sectionPath, JSON.stringify({ slug: "new-discussion-paper", section: "discussion", sent: "These revised observations imply a new response." }));
    const checked = assistant.check(prepared.snapshotId, "These measurements imply faster melt.");
    expect(checked.reference).toEqual(prepared.reference);
    expect(checked.calibratedStyle).toBeNull();
    const refreshed = assistant.prepare({ text: "These measurements imply faster melt.", section: "discussion", queries: ["imply"] });
    expect(refreshed.reference.fingerprint).not.toBe(prepared.reference.fingerprint);
    expect(refreshed.examples.map(row => row.article)).toEqual(["new-discussion-paper"]);
  });

  it("fails closed for absent, malformed or unsupported section references", () => {
    const sectionPath = join(directory, "broken-sections.jsonl");
    writeFileSync(sectionPath, JSON.stringify({ slug: "valid-first", section: "discussion", sent: "These observations imply a regional response." }) + "\n{private malformed text");
    for (const sections of [new SectionCorpus(), new SectionCorpus(sectionPath)]) {
      const assistant = new WritingAssistant(corpus, Date.now, 30 * 60 * 1000, 32, undefined, sections);
      const report = assistant.prepare({ text: "These measurements imply faster melt.", section: "discussion", queries: ["imply"] });
      expect(report.reference).toMatchObject({ corpus: "redaction-article", available: false, selected: { articles: 0, sentences: 0 } });
      expect(report.examples).toEqual([]);
      expect(JSON.stringify(report)).not.toContain("private malformed text");
    }
    const invalid = new SectionCorpus(sectionPath).reference("results_discussion");
    expect(invalid.available).toBe(false);
    expect(invalid.unavailableReason).toMatch(/unsupported|unknown/i);
  });

  it("refuses cross-corpus article and Jev filters rather than silently pooling", () => {
    const sectionPath = join(directory, "section-filters.jsonl");
    writeFileSync(sectionPath, JSON.stringify({ slug: "discussion-paper", section: "discussion", sent: "These observations imply a regional response." }));
    const sections = new SectionCorpus(sectionPath);
    for (const report of [sections.reference("discussion", ["a"]), sections.reference("discussion", [], [{ label: "certainty", choice: "possible" }])]) {
      expect(report.available).toBe(false);
      expect(report.unavailableReason).toMatch(/cannot be applied/i);
      expect(report.rows).toHaveLength(0);
    }
  });
});
