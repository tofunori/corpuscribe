import { describe, expect, it } from "vitest";
import { structureBlocks, calibrateStructured, type SourceBlock } from "../src/structured-corpus.js";
import { contextJob, validateContextResult } from "../src/jev-context.js";

const block: SourceBlock = { article: "article", workId: "work", sourceId: "source", sourceVersion: "v1", section: "results", sectionVerified: true, paragraphVerified: true, text: "The glacier surface darkened during summer. The measured albedo declined across the region.", format: "plain", sourceStart: 0, pagePdf: null };
describe("structured corpus", () => {
  it("retains provenance and calibrates only verified boundaries", () => {
    const corpus = structureBlocks([block]);
    expect(corpus.sentences[0].start).toBe(0);
    expect(calibrateStructured(corpus, ["work"], "results").preferred.perWork[0].comparablePairs).toBe(1);
    const unknown = structureBlocks([{ ...block, sectionVerified: false, paragraphVerified: false }]);
    expect(unknown.sentences[0].paragraphId).toBeNull();
    expect(calibrateStructured(unknown, ["work"]).preferred.perWork[0].comparablePairs).toBe(0);
    expect(calibrateStructured(unknown, ["work"], "results").preferred.sentences).toBe(0);
  });
  it("never bridges an excluded sentence to invent a neighbor", () => {
    const corpus = structureBlocks([{ ...block, text: "The glacier surface darkened during summer. Noise. The measured albedo declined across the region." }]);
    expect(corpus.sentences).toHaveLength(3);
    expect(calibrateStructured(corpus, ["work"]).preferred.perWork[0].comparablePairs).toBe(0);
  });
  it("excludes ambiguous source versions, refuses overlapping blocks", () => {
    const corpus = structureBlocks([block, { ...block, sourceVersion: "v2" }]);
    expect(calibrateStructured(corpus, ["work"]).ambiguousWorks).toEqual(["work"]);
    expect(calibrateStructured(corpus, ["work"]).preferred.sentences).toBe(0);
    expect(() => structureBlocks([block, block])).toThrow(/Overlapping/);
    expect(calibrateStructured(structureBlocks([block, { ...block, sourceId: "source-2" }]), ["work"]).ambiguousWorks).toEqual(["work"]);
    expect(() => structureBlocks([{ ...block, sourceId: "ab", sourceVersion: "c" }, { ...block, sourceId: "a", sourceVersion: "bc" }])).not.toThrow();
    const unknown = calibrateStructured(structureBlocks([block]), ["work"]).preferred.perWork[0];
    expect(unknown.repeatedOpenings).toBeNull();
    expect(unknown.recognizedOpeningPairs).toBe(0);
  });
});
describe("optional Jev contextual enrichment", () => {
  it("creates deterministic unexecuted jobs, verifies evidence and abstention", () => {
    const text = "Previous studies reported low albedo.";
    const job = contextJob(text, "", "explicit-model", "prompt-v1");
    expect(job.execution).toBe("not_started");
    expect(job.key).toBe(contextJob(text, "", "explicit-model", "prompt-v1").key);
    expect(job.key).not.toBe(contextJob(text, "new context", "explicit-model", "prompt-v1").key);
    const value = { sourceHash: job.sourceHash, schemaVersion: "jev-context-v1", claims: [{ start: 0, end: text.length, evidence: text, owner: "unclear", role: "context", relation: "unclear", confidence: null }] };
    expect(validateContextResult(text, value).scientificTruthValidated).toBe(false);
    expect(() => validateContextResult(text, { ...value, claims: [{ ...value.claims[0], evidence: "Invented" }] })).toThrow();
  });
});
