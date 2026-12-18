import { describe, it, expect } from "vitest";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sealArtifact, loadStyleArtifact, styleSummary, workPartition, compareStyle, measureStyle, METRIC_VERSION, type StylePayload } from "../src/style-calibration.js";
import { TEXT_VERSION } from "../src/text.js";
import type { LinguisticWorker } from "../src/linguistics.js";

const engine = { engineVersion: "3.8", model: "test", modelVersion: "1", rulesVersion: "syntax-v1", dependencyFingerprint: "c".repeat(64), textVersion: TEXT_VERSION, metricVersion: METRIC_VERSION };
function payload(): StylePayload {
  const ids = Array.from({ length: 30 }, (_, i) => `work-${i}`);
  return { version: "style-artifact-v1", engine, corpusFingerprint: "a".repeat(64), request: { preferredWorks: ids.slice(0, 8), excludedWorks: [], maxSentencesPerWork: 100, splitSeed: "seed" },
    works: ids.map((workId, i) => ({ workId, sourceIds: [`source-${i}`], sourcePolicy: "fixture", sentences: i + 1, preferred: i < 8, partition: workPartition(workId, "seed"), metrics: { wordsPerSentence: i + 10, adverbsPer100Words: 2, passiveFraction: .2, clauseCandidatesPerSentence: 1 } })),
    missingPreferredWorks: [], excludedAmbiguousWorks: [], section: "pooled_unknown", paragraphRhythm: "not_calibrated" };
}
describe("frozen syntax calibration", () => {
  it("weights works equally rather than by sentences and excludes heldout works", () => {
    const p = payload(); const summary = styleSummary(sealArtifact(p));
    const retained = p.works.filter(w => w.preferred && w.partition === "calibration");
    expect(summary.preferred.estimate?.wordsPerSentence).toBe(retained.reduce((s, w) => s + w.metrics.wordsPerSentence, 0) / retained.length);
    expect(summary.preferred.works + summary.domain.works + summary.heldOutWorks.length).toBe(p.works.length);
    expect(summary.preferred.intervals).not.toBeNull();
    expect(styleSummary(sealArtifact(p))).toEqual(summary);
  });
  it("refuses duplicate identities, false partition and preferred membership", () => {
    const p = payload();
    expect(() => sealArtifact({ ...p, works: [...p.works, p.works[0]] })).toThrow(/Duplicate/);
    expect(() => sealArtifact({ ...p, works: p.works.map((w, i) => i ? w : { ...w, partition: w.partition === "holdout" ? "calibration" : "holdout" }) })).toThrow(/Partition/);
    expect(() => sealArtifact({ ...p, works: p.works.map((w, i) => i ? w : { ...w, preferred: !w.preferred }) })).toThrow(/membership/);
    expect(() => sealArtifact({ ...p, missingPreferredWorks: ["fiction"] })).toThrow(/Missing/);
  });
  it("detects changed artifacts and rejects unknown payload fields", () => {
    const directory = mkdtempSync(join(tmpdir(), "corpuscribe-style-")); const path = join(directory, "profile.json");
    try {
      const artifact = sealArtifact(payload()); writeFileSync(path, JSON.stringify(artifact));
      expect(loadStyleArtifact(path)).toEqual(artifact);
      writeFileSync(path, JSON.stringify({ ...artifact, paragraphRhythm: "calibrated" }));
      expect(() => loadStyleArtifact(path)).toThrow();
      writeFileSync(path, JSON.stringify({ ...artifact, corpusFingerprint: "b".repeat(64) }));
      expect(() => loadStyleArtifact(path)).toThrow(/fingerprint/);
    } finally { rmSync(directory, { recursive: true, force: true }); }
  });
  it("refuses comparison across engines and never returns a quality verdict", () => {
    const artifact = sealArtifact(payload()); const measured = { engine, sentences: 1, metrics: payload().works[0].metrics };
    expect(compareStyle(artifact, measured).comparable).toBe(true);
    expect(compareStyle(artifact, { ...measured, engine: { ...engine, modelVersion: "2" } }).comparable).toBe(false);
    expect(compareStyle(artifact, { ...measured, sentences: 0, metrics: null }).comparable).toBe(false);
    expect(compareStyle(sealArtifact({ ...payload(), works: [], missingPreferredWorks: payload().request.preferredWorks }), measured).comparable).toBe(false);
    expect(compareStyle(artifact, measured)).toHaveProperty("verdict", "descriptive_comparison_only");
  });
  it("retains a common sentence denominator when spaCy resegments abbreviations", async () => {
    const worker = { analyze: async () => ({ ...engine, engine: "spacy", words: 5, adverbs: 0, sentences: [{ passive: false, clauseCandidates: 0 }, { passive: true, clauseCandidates: 1 }] }) } as unknown as LinguisticWorker;
    const measured = await measureStyle("Fig. 2 shows the glacier.", "plain", worker);
    expect(measured.sentences).toBe(1);
    expect(measured.metrics?.clauseCandidatesPerSentence).toBe(1);
    expect(measured.metrics?.passiveFraction).toBe(1);
  });
  it("uses one sentence pipeline for corpus and draft without dropping percentages", async () => {
    const inputs: string[] = [];
    const worker = { analyze: async (text: string) => { inputs.push(text); return { ...engine, engine: "spacy", words: 6, adverbs: 1, sentences: [{ passive: true, clauseCandidates: 1 }] }; } } as unknown as LinguisticWorker;
    const measured = await measureStyle("Seven summers contributed 72% of darkening.\nThe glacier surface was unusually dark.", "plain", worker);
    expect(inputs).toHaveLength(2);
    expect(inputs[0]).toContain("72%");
    expect(inputs.every(x => !x.includes("\n"))).toBe(true);
    expect(measured.sentences).toBe(2);
    expect(measured.metrics?.passiveFraction).toBe(1);
  });
});
