import { digest, parseText, wordTokens, opening, type TextFormat } from "./text.js";

export type SourceBlock = {
  article: string; workId: string; sourceId: string; sourceVersion: string;
  section: string; sectionVerified: boolean; paragraphVerified: boolean;
  text: string; format: TextFormat; sourceStart: number; pagePdf: number | null;
};
export type StructuredSentence = ReturnType<typeof structureBlocks>["sentences"][number];

/** Source blocks must come from explicit extraction boundaries, never para_pos guesses. */
export function structureBlocks(blocks: SourceBlock[]) {
  const paragraphs: { id: string; article: string; workId: string; sourceId: string; sourceVersion: string; section: string; start: number; end: number; text: string; verified: boolean }[] = [];
  const sentences: { id: string; article: string; workId: string; sourceId: string; sourceVersion: string; section: string; paragraphId: string | null; start: number; end: number; text: string; words: number; opening: string; pagePdf: number | null; eligible: boolean }[] = [];
  const occupied = new Map<string, { start: number; end: number }[]>();
  for (const b of blocks) {
    if (!b.article || !b.workId || !b.sourceId || !b.sourceVersion || !Number.isInteger(b.sourceStart) || b.sourceStart < 0) throw new Error("Explicit source identity, version and nonnegative source offset required.");
    const sourceKey = digest([b.sourceId, b.sourceVersion]);
    const ranges = occupied.get(sourceKey) ?? [];
    if (ranges.some(r => b.sourceStart < r.end && b.sourceStart + b.text.length > r.start)) throw new Error("Overlapping source blocks would duplicate evidence.");
    ranges.push({ start: b.sourceStart, end: b.sourceStart + b.text.length }); occupied.set(sourceKey, ranges);
    const parsed = parseText(b.text, b.format);
    const section = b.sectionVerified ? b.section : "unknown";
    const ids = new Map<string, string>();
    for (const p of parsed.paragraphs) {
      const start = b.sourceStart + p.start, end = b.sourceStart + p.end;
      const id = digest([b.sourceId, b.sourceVersion, start, end, p.text]); ids.set(p.id, id);
      paragraphs.push({ id, article: b.article, workId: b.workId, sourceId: b.sourceId, sourceVersion: b.sourceVersion, section, start, end, text: p.text, verified: b.paragraphVerified });
    }
    for (const s of parsed.sentences) {
      const start = b.sourceStart + s.start, end = b.sourceStart + s.end;
      const words = wordTokens(s.analysis).length;
      sentences.push({ id: digest([b.sourceId, b.sourceVersion, start, end, s.text]), article: b.article, workId: b.workId, sourceId: b.sourceId, sourceVersion: b.sourceVersion, section,
        paragraphId: b.paragraphVerified ? ids.get(s.paragraphId)! : null, start, end, text: s.text, words, opening: opening(s.analysis.trim()), pagePdf: b.pagePdf,
        eligible: words >= 5 && words <= 100 && !/\p{L}-\s*\n\s*\p{L}/u.test(s.text) && /[.!?][”"')\]]?$/.test(s.text.trim()) });
    }
  }
  return { version: "structured-blocks-v1", fingerprint: digest(blocks), paragraphs, sentences,
    provenancePolicy: "Verified flags are assertions by the supplying curator, not inferred from legacy para_pos. Unknown boundaries are not used for rhythm." };
}

export function calibrateStructured(corpus: ReturnType<typeof structureBlocks>, preferredWorks: string[], section = "unknown") {
  // Keep all rows to preserve gaps. Select after identifying adjacency.
  const selected = corpus.sentences.filter(s => section === "unknown" || s.section === section);
  const versions = new Map<string, Set<string>>();
  for (const s of selected) { const v = versions.get(s.workId) ?? new Set<string>(); v.add(digest([s.sourceId, s.sourceVersion])); versions.set(s.workId, v); }
  const ambiguousWorks = [...versions].filter(([, v]) => v.size > 1).map(([id]) => id);
  const accepted = selected.filter(s => !ambiguousWorks.includes(s.workId));
  const summarize = (rows: typeof accepted) => {
    const workIds = [...new Set(rows.filter(s => s.eligible).map(s => s.workId))];
    const perWork = workIds.map(workId => {
      const all = rows.filter(s => s.workId === workId); const eligible = all.filter(s => s.eligible);
      const repeated: number[] = [], differences: number[] = [];
      for (let i = 1; i < all.length; i++) {
        const a = all[i - 1], b = all[i];
        if (a.eligible && b.eligible && a.paragraphId && a.paragraphId === b.paragraphId) {
          differences.push(Math.abs(a.words - b.words));
          if (a.opening !== "other" && b.opening !== "other") repeated.push(Number(a.opening === b.opening));
        }
      }
      return { workId, sentences: eligible.length, meanWords: eligible.reduce((n, s) => n + s.words, 0) / eligible.length,
        comparablePairs: differences.length, recognizedOpeningPairs: repeated.length, repeatedOpenings: repeated.length ? repeated.reduce((a, b) => a + b, 0) / repeated.length : null,
        meanAdjacentLengthDifference: differences.length ? differences.reduce((a, b) => a + b, 0) / differences.length : null };
    });
    return { works: workIds.length, sentences: perWork.reduce((n, w) => n + w.sentences, 0), perWork,
      meanWords: perWork.length ? perWork.reduce((n, w) => n + w.meanWords, 0) / perWork.length : null,
      weighting: "equal work; only one explicit source version per work; unknown and excluded gaps do not create adjacency" };
  };
  return { fingerprint: digest([corpus.fingerprint, preferredWorks, section]), section, ambiguousWorks,
    preferred: summarize(accepted.filter(s => preferredWorks.includes(s.workId))), domain: summarize(accepted.filter(s => !preferredWorks.includes(s.workId))),
    missingPreferredWorks: preferredWorks.filter(w => !accepted.some(s => s.workId === w && s.eligible)),
    limitations: ["Descriptive pilot statistics, not a validated model or style target.", "Verified boundary and identity flags require source inspection by the curator."] };
}
