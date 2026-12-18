import { readFileSync, statSync } from "node:fs";
import { z } from "zod";
import { digest, parseText, wordTokens, TEXT_VERSION, type TextFormat } from "./text.js";
import type { LinguisticWorker } from "./linguistics.js";

export const METRIC_VERSION = "sentence-syntax-v2";
export const metricNames = ["wordsPerSentence", "adverbsPer100Words", "passiveFraction", "clauseCandidatesPerSentence"] as const;
const metricsSchema = z.object({ wordsPerSentence: z.number().finite().nonnegative(), adverbsPer100Words: z.number().finite().nonnegative(), passiveFraction: z.number().min(0).max(1), clauseCandidatesPerSentence: z.number().finite().nonnegative() }).strict();
export type StyleMetrics = z.infer<typeof metricsSchema>;
export const engineSchema = z.object({ engineVersion: z.string(), model: z.string(), modelVersion: z.string(), rulesVersion: z.string(), dependencyFingerprint: z.string().length(64), textVersion: z.literal(TEXT_VERSION), metricVersion: z.literal(METRIC_VERSION) }).strict();
export type EngineIdentity = z.infer<typeof engineSchema>;
export const workSchema = z.object({ workId: z.string(), sourceIds: z.array(z.string()).min(1), sourcePolicy: z.string(), sentences: z.number().int().positive(), partition: z.enum(["calibration", "holdout"]), preferred: z.boolean(), metrics: metricsSchema }).strict();
type Work = z.infer<typeof workSchema>;
const requestSchema = z.object({ preferredWorks: z.array(z.string()), excludedWorks: z.array(z.string()), maxSentencesPerWork: z.number().int().positive(), splitSeed: z.string() }).strict();
const payloadSchema = z.object({ version: z.literal("style-artifact-v1"), engine: engineSchema, corpusFingerprint: z.string().length(64), request: requestSchema,
  works: z.array(workSchema), missingPreferredWorks: z.array(z.string()), excludedAmbiguousWorks: z.array(z.string()),
  section: z.literal("pooled_unknown"), paragraphRhythm: z.literal("not_calibrated"),
}).strict();
export type StylePayload = z.infer<typeof payloadSchema>;
export type StyleArtifact = StylePayload & { fingerprint: string };

export function sealArtifact(payload: StylePayload): StyleArtifact {
  const data = payloadSchema.parse(payload);
  if (new Set(data.works.map(w => w.workId)).size !== data.works.length) throw new Error("Duplicate work IDs in style reference.");
  if (new Set(data.request.preferredWorks).size !== data.request.preferredWorks.length) throw new Error("Duplicate preferred work IDs.");
  const missing = data.request.preferredWorks.filter(id => !data.works.some(w => w.workId === id));
  if (digest([...missing].sort()) !== digest([...data.missingPreferredWorks].sort())) throw new Error("Missing preferred work declaration is inconsistent.");
  for (const work of data.works) {
    if (work.preferred !== data.request.preferredWorks.includes(work.workId)) throw new Error("Preferred membership is inconsistent.");
    if (data.request.excludedWorks.includes(work.workId)) throw new Error("Excluded work appears in reference.");
    if (data.excludedAmbiguousWorks.includes(work.workId)) throw new Error("Ambiguous work appears in reference.");
    if (work.sentences > data.request.maxSentencesPerWork) throw new Error("Work exceeds declared sampling limit.");
    if (work.partition !== workPartition(work.workId, data.request.splitSeed)) throw new Error("Partition differs from frozen work-level split.");
  }
  return { ...data, fingerprint: digest(data) };
}
export function loadStyleArtifact(path: string) {
  if (statSync(path).size > 5_000_000) throw new Error("Style artifact exceeds 5 MB.");
  const value = JSON.parse(readFileSync(path, "utf8"));
  const { fingerprint, ...payload } = value;
  const artifact = sealArtifact(payload);
  if (fingerprint !== artifact.fingerprint) throw new Error("Style artifact fingerprint mismatch.");
  return artifact;
}
export function workPartition(workId: string, seed: string): "calibration" | "holdout" {
  return parseInt(digest([seed, workId]).slice(0, 8), 16) % 5 === 0 ? "holdout" : "calibration";
}
export function meanMetrics(metrics: StyleMetrics[]): StyleMetrics | null {
  if (!metrics.length) return null;
  return Object.fromEntries(metricNames.map(k => [k, metrics.reduce((s, m) => s + m[k], 0) / metrics.length])) as StyleMetrics;
}

/** Same sentence-level worker invocation for a corpus row and a submitted paragraph. */
export async function measureStyle(text: string, format: TextFormat, worker: LinguisticWorker) {
  const parsed = parseText(text, format);
  const metrics: StyleMetrics[] = [];
  let engine: EngineIdentity | null = null;
  for (const sentence of parsed.sentences) {
    const analysis = sentence.analysis.replace(/[\r\n]/g, " ");
    if (!analysis.trim()) continue;
    const result = await worker.analyze(analysis);
    const identity: EngineIdentity = { engineVersion: result.engineVersion, model: result.model, modelVersion: result.modelVersion, rulesVersion: result.rulesVersion, dependencyFingerprint: result.dependencyFingerprint, textVersion: TEXT_VERSION, metricVersion: METRIC_VERSION };
    if (engine && digest(engine) !== digest(identity)) throw new Error("Linguistic engine changed within one measurement.");
    engine = identity;
    if (!result.sentences.length || !result.words) continue;
    metrics.push({ wordsPerSentence: wordTokens(analysis).length, adverbsPer100Words: 100 * result.adverbs / result.words,
      passiveFraction: Number(result.sentences.some(s => s.passive)),
      clauseCandidatesPerSentence: result.sentences.reduce((s, row) => s + row.clauseCandidates, 0) });
  }
  return { engine, sentences: metrics.length, metrics: meanMetrics(metrics) };
}

function summarizeWorks(works: Work[], seed: string) {
  const estimate = meanMetrics(works.map(w => w.metrics));
  if (!estimate) return { works: 0, sentences: 0, estimate: null, intervals: null };
  let state = parseInt(digest(seed).slice(0, 8), 16) || 1;
  const random = () => { state ^= state << 13; state ^= state >>> 17; state ^= state << 5; return (state >>> 0) / 4294967296; };
  const samples: StyleMetrics[] = [];
  if (works.length >= 3) for (let b = 0; b < 1000; b++) samples.push(meanMetrics(Array.from({ length: works.length }, () => works[Math.floor(random() * works.length)].metrics))!);
  const intervals = samples.length ? Object.fromEntries(metricNames.map(k => { const values = samples.map(m => m[k]).sort((a, b) => a - b); return [k, [values[24], values[974]]]; })) : null;
  return { works: works.length, sentences: works.reduce((s, w) => s + w.sentences, 0), estimate, intervals };
}
export function styleSummary(artifact: StyleArtifact) {
  const calibration = artifact.works.filter(w => w.partition === "calibration");
  return { fingerprint: artifact.fingerprint, corpusFingerprint: artifact.corpusFingerprint, source: "frozen_offline_calibration", engine: artifact.engine, section: artifact.section, paragraphRhythm: artifact.paragraphRhythm,
    preferred: summarizeWorks(calibration.filter(w => w.preferred), "preferred"), domain: summarizeWorks(calibration.filter(w => !w.preferred), "domain"),
    heldOutWorks: artifact.works.filter(w => w.partition === "holdout").map(w => w.workId), missingPreferredWorks: artifact.missingPreferredWorks, excludedAmbiguousWorks: artifact.excludedAmbiguousWorks,
    sampling: artifact.request, interpretation: "Equal-work means; 95% percentile bootstrap intervals resample works (1000 deterministic replicates). Small-sample uncertainty is substantial. Intervals are not target ranges for individual drafts.",
    metricUnits: { sentence: "One unit from the common parseText segmenter, even if spaCy splits it again.", adverbsPer100Words: "Mean of per-unit adverb/word rates, then equal-work mean; not the global token-weighted rate.", passiveFraction: "Fraction of common sentence units with at least one predicted passive.", clauseCandidatesPerSentence: "Sum of clause candidates across spaCy subsegments within each common sentence unit." },
    limitations: ["Pooled across sections; no validated paragraph baseline.", "Work groups rely on indexed IDs plus the explicit exclusion list; unresolved related versions can remain.", "Held-out articles are excluded from both calibration summaries; no quality claim follows from this split."] };
}
export function compareStyle(artifact: StyleArtifact, measured: Awaited<ReturnType<typeof measureStyle>>) {
  if (!measured.engine || !measured.metrics || measured.sentences < 1 || digest(measured.engine) !== digest(artifact.engine)) return { comparable: false, reason: "Reference and draft engine/preprocessing versions differ, or no analyzable sentences." };
  const reference = styleSummary(artifact);
  if (!reference.preferred.estimate && !reference.domain.estimate) return { comparable: false, reason: "Frozen calibration contains no usable reference works." };
  return { comparable: true, measured: measured.metrics, measuredSentences: measured.sentences, reference,
    verdict: "descriptive_comparison_only", instruction: "Do not rewrite to fit a numeric range. Inspect clarity, scientific meaning and section context; short drafts cannot establish a style distribution." };
}
