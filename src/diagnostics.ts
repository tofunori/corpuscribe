import { createHash } from "node:crypto";
import type { CorpusDatabase, RhetoricalFilter } from "./database.js";

export const ANALYZER_VERSION = "scientific-v1";
const segmenter = new Intl.Segmenter("en", { granularity: "sentence" });
const protectedWords = /\b(?:may|might|could|possibly|likely|unlikely|suggests?|suggested|approximately|about|partly|largely|estimated|modelled|modeled)\b/gi;

function numericRanges(text: string) {
  return text.replace(/(\d)\s*(?:--|–|—|-)\s*(?=\d)/g, "$1 · ");
}

export function tokens(text: string): string[] {
  return numericRanges(text).match(/\p{L}+(?:['’-]\p{L}+)*|[−-]?\d+(?:[.,]\d+)*(?:[eE][+-]?\d+)?/gu) ?? [];
}

export function splitScientific(text: string): string[] {
  // Protect common scientific abbreviations before Unicode sentence segmentation.
  const safe = text.replace(/\b(?:et al|e\.g|i\.e|Fig|Figs|Eq|Eqs|Dr|vs)\./gi, x => x.replaceAll(".", "\uE000"));
  return [...segmenter.segment(safe)].map(x => x.segment.replaceAll("\uE000", ".").trim()).filter(Boolean);
}

function prose(text: string): string {
  return text.replace(/\\(?:cite\w*)\{[^}]*\}|\[[^\]]+\]/g, " ").replace(/\$[^$]*\$/g, " ");
}

function inventory(text: string) {
  return {
    numbers: numericRanges(text).match(/[−-]?\d+(?:[.,]\d+)*(?:[eE][+-]?\d+)?/g) ?? [],
    citations: text.match(/\\cite\w*\{[^}]*\}|\[[^\]]+\]|\([^()]*\b(?:19|20)\d{2}[a-z]?[^()]*\)/g) ?? [],
    uncertainty: (text.match(protectedWords) ?? []).map(x => x.toLowerCase()),
  };
}

export function revisionChanges(original: string, revised: string) {
  const before = inventory(original), after = inventory(revised);
  return Object.keys(before).flatMap(key => {
    const k = key as keyof typeof before;
    const a = [...before[k]].sort(), b = [...after[k]].sort();
    return JSON.stringify(a) === JSON.stringify(b) ? [] : [{ category: key, before: before[k], after: after[k], message: "Review this change; equivalence and preservation of meaning are not established automatically." }];
  });
}

type ReferenceRow = { id: string; article: string; text: string; page: number | null };
type ReferenceData = {
  groups: Map<string, { row: ReferenceRow; length: number }[]>;
  lengths: { value: number; weight: number }[];
  excluded: number; matched: number; fingerprint: string;
};

export class ScientificDiagnostics {
  private cached?: { key: string; data: ReferenceData };
  constructor(private corpus: CorpusDatabase) {}

  analyze(text: string, filters: RhetoricalFilter[] = [], original?: string, articles: string[] = []) {
    if (!text.trim() || text.length > 30000 || (original?.length ?? 0) > 30000) throw new Error("Provide 1–30000 characters of English prose.");
    if (filters.length > 8) throw new Error("At most eight Jev filters are supported.");
    if (articles.length > 300) throw new Error("At most 300 reference article identifiers are supported.");
    return this.corpus.db.transaction(() => this.snapshot(text, filters, original, articles))();
  }

  private snapshot(text: string, filters: RhetoricalFilter[], original: string | undefined, articles: string[]) {
    const db = this.corpus.db;
    const hasMetadata = !!db.prepare("SELECT 1 FROM sqlite_master WHERE name='jev_sync_metadata'").get();
    const active = hasMetadata ? (db.prepare("SELECT value FROM jev_sync_metadata WHERE key='active_schema_hash'").get() as { value: string } | undefined)?.value : undefined;
    const hasSchema = (db.prepare("PRAGMA table_info(jev_labels)").all() as { name: string }[]).some(x => x.name === "schema_hash");
    if (filters.length && (!active || !hasSchema)) throw new Error("An explicit active Jev schema is required for filtered calibration.");
    const params: (string | number)[] = [];
    const clauses = ["s.frequency_eligible=1", "s.article IS NOT NULL"];
    if (articles.length) {
      clauses.push(`s.article IN (${articles.map(() => "?").join(",")})`);
      params.push(...articles);
    }
    for (const f of filters) {
      clauses.push("s.id IN (SELECT j.sentence_id FROM jev_labels j WHERE j.schema_hash=? AND j.label=? AND j.choice=? AND j.choice_probability>=?)");
      params.push(active!, f.label, f.choice, f.minProbability ?? 0.5);
    }
    const version = db.pragma("data_version", { simple: true });
    const changes = db.prepare("SELECT total_changes() AS n").get() as { n: number };
    const cacheKey = JSON.stringify([version, changes.n, active, params, articles, ANALYZER_VERSION]);
    if (this.cached?.key !== cacheKey) {
    const rows = db.prepare(`SELECT s.id,s.article,s.text,s.page_pdf AS page FROM sentences s WHERE ${clauses.join(" AND ")} ORDER BY s.article,s.id`).all(...params) as ReferenceRow[];
    const groups = new Map<string, { row: ReferenceRow; length: number }[]>();
    const seen = new Set<string>();
    const hash = createHash("sha256");
    let excluded = 0;
    for (const row of rows) {
      const clean = row.text.replace(/\s+/g, " ").trim();
      const key = row.article + "\0" + clean.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      // Ambiguous line-break hyphenation is excluded, not silently repaired.
      if (/\p{L}-\s*\n\s*\p{L}/u.test(row.text)) { excluded++; continue; }
      const length = tokens(prose(clean)).length;
      if (length < 5 || length > 100 || !/[.!?][”"')\]]?$/.test(clean)) { excluded++; continue; }
      const group = groups.get(row.article) ?? [];
      group.push({ row, length }); groups.set(row.article, group);
      hash.update(key + "\n");
    }
    const lengths: { value: number; weight: number }[] = [];
    for (const group of groups.values()) for (const item of group) lengths.push({ value: item.length, weight: 1 / group.length / groups.size });
    lengths.sort((a, b) => a.value - b.value);
    this.cached = { key: cacheKey, data: { groups, lengths, excluded, matched: rows.length, fingerprint: hash.digest("hex") } };
    }
    const { groups, lengths, excluded, matched, fingerprint } = this.cached.data;
    const quantile = (q: number) => { let sum = 0; for (const x of lengths) { sum += x.weight; if (sum >= q) return x.value; } return lengths.at(-1)?.value ?? null; };
    const adequate = groups.size >= 20 && lengths.length >= 500;
    const sentences = splitScientific(text).map((sentence, index) => {
      const words = tokens(prose(sentence));
      return { index: index + 1, text: sentence, words: words.length, opening: words.slice(0, 2).join(" ").toLowerCase(), lengthPercentile: adequate ? Math.round(100 * lengths.reduce((sum, x) => sum + (x.value < words.length ? x.weight : x.value === words.length ? x.weight / 2 : 0), 0)) : null };
    });
    const alerts: { sentence: number; kind: string; message: string }[] = [];
    for (let i = 0; i < sentences.length; i++) {
      const s = sentences[i];
      if (adequate && s.words > quantile(.95)!) alerts.push({ sentence: s.index, kind: "unusual_length", message: "Longer than the reference 95th percentile; inspect readability, not an error or an instruction to shorten." });
      if (i >= 2 && s.opening && s.opening === sentences[i - 1].opening && s.opening === sentences[i - 2].opening) alerts.push({ sentence: s.index, kind: "repeated_opening", message: "Three consecutive sentences begin with the same two tokens; inspect whether repetition is useful." });
    }
    const mean = sentences.reduce((sum, s) => sum + s.words, 0) / sentences.length;
    const cv = sentences.length >= 5 && mean ? Math.sqrt(sentences.reduce((sum, s) => sum + (s.words - mean) ** 2, 0) / sentences.length) / mean : null;
    const examples = [...groups.values()].slice(0, 3).map(group => {
      const nearest = [...group].sort((a, b) => Math.abs(a.length - mean) - Math.abs(b.length - mean))[0];
      return { article: nearest.row.article, pagePdf: nearest.row.page, sentenceId: nearest.row.id, text: nearest.row.text };
    });
    return {
      analyzerVersion: ANALYZER_VERSION,
      reference: { fingerprint, weighting: "equal article weight, equal sentence weight within article", requestedArticles: articles, missingArticles: articles.filter(a => !groups.has(a)), articles: groups.size, sentences: lengths.length, excludedByQualityHeuristic: excluded, matchedBeforeCleaning: matched, activeJevSchema: active ?? null, filters, adequate, lengthQuantiles: { p05: quantile(.05), p50: quantile(.5), p95: quantile(.95) } },
      sentences, alerts, rhythm: { cv, calibrated: false },
      revisionChanges: original === undefined ? null : revisionChanges(original, text),
      examples,
      limitations: ["English prose only. Quality screening and sentence segmentation are heuristic.", "Reference quantiles describe retained sentences of 5–100 tokens with terminal punctuation, excluding ambiguous line-break hyphens; extraction errors can remain.", "Reference is pooled across sections; no paragraph-rhythm baseline or authorship score.", "Jev labels select stored reference sentences; this tool does not classify the draft or call an AI.", "Examples are length illustrations from distinct articles, not semantic matches or endorsements.", "No changes found does not establish semantic equivalence; attribution and uncertainty scope require review.", "Minimum reference size (20 articles, 500 sentences) is an operational guard, not validated statistical power."],
    };
  }
}
