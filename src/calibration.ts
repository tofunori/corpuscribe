import type { CorpusDatabase, RhetoricalFilter } from "./database.js";
import { validateJevFilters } from "./database.js";
import { digest, parseText, wordTokens, opening, TEXT_VERSION } from "./text.js";

export type ReferenceSentence = { id: string; article: string; sourceId: string; pagePdf: number | null; text: string; words: number; opening: string };
export class Calibration {
  private cached?: { stamp: string; rows: ReferenceSentence[]; excluded: number; hash: string };
  constructor(private corpus: CorpusDatabase) {}

  reference(articles: string[] = [], filters: RhetoricalFilter[] = []) {
    const db = this.corpus.db;
    const schema = this.corpus.activeJevSchema();
    if (filters.length && !schema) throw new Error("Active Jev schema required for writing reference filters.");
    validateJevFilters(db, filters, schema);
    const stamp = digest([db.pragma("data_version", { simple: true }), db.prepare("SELECT total_changes() n").get(), schema, TEXT_VERSION]);
    if (this.cached?.stamp !== stamp) {
      const raw = db.prepare("SELECT id,article,source_id AS sourceId,page_pdf AS pagePdf,text FROM sentences WHERE frequency_eligible=1 AND article IS NOT NULL ORDER BY article,id").all() as Omit<ReferenceSentence, "words" | "opening">[];
      const seen = new Set<string>(); const rows: ReferenceSentence[] = []; let excluded = 0;
      for (const r of raw) {
        const key = digest([r.article, r.text.replace(/\s+/g, " ").trim().toLowerCase()]);
        if (seen.has(key)) continue;
        seen.add(key);
        if (!r.text.trim() || r.text.length > 30000 || /\p{L}-\s*\n\s*\p{L}/u.test(r.text) || !/[.!?][”"')\]]?$/.test(r.text.trim())) { excluded++; continue; }
        const parsed = parseText(r.text, "plain");
        const words = wordTokens(parsed.analysis).length;
        if (words < 5 || words > 100 || parsed.sentences.length !== 1) { excluded++; continue; }
        rows.push({ ...r, words, opening: opening(parsed.analysis.trim()) });
      }
      this.cached = { stamp, rows, excluded, hash: digest(rows) };
    }
    let rows = this.cached.rows;
    const eligibleIds = new Set(rows.map(r => r.id));
    const versioned = (db.prepare("PRAGMA table_info(jev_labels)").all() as { name: string }[]).some(c => c.name === "schema_hash");
    const annotations = (versioned
      ? schema ? db.prepare("SELECT DISTINCT sentence_id,label FROM jev_labels WHERE schema_hash=?").all(schema) : []
      : db.prepare("SELECT DISTINCT sentence_id,label FROM jev_labels").all()) as { sentence_id: string; label: string }[];
    const annotatedIds = new Set(annotations.filter(r => eligibleIds.has(r.sentence_id)).map(r => r.sentence_id));
    let jointlyAnnotated = new Set(eligibleIds);
    const dimensions = [...new Set(filters.map(f => f.label))].map(label => {
      const ids = new Set(annotations.filter(r => r.label === label && eligibleIds.has(r.sentence_id)).map(r => r.sentence_id));
      jointlyAnnotated = new Set([...jointlyAnnotated].filter(id => ids.has(id)));
      return { label, annotatedSentences: ids.size };
    });
    for (const f of filters) {
      const ids = new Set((db.prepare("SELECT sentence_id FROM jev_labels WHERE schema_hash=? AND label=? AND choice=? AND choice_probability>=?").all(schema, f.label, f.choice, f.minProbability ?? .5) as { sentence_id: string }[]).map(x => x.sentence_id));
      rows = rows.filter(r => ids.has(r.id));
    }
    const coverage = { population: "quality_screened_deduplicated_reference_before_article_selection", activeSchema: schema,
      schemaMode: versioned ? "versioned" : "legacy_unversioned",
      eligibleSentences: eligibleIds.size, eligibleArticles: new Set(this.cached.rows.map(r => r.article)).size,
      annotatedSentences: annotatedIds.size, requestedDimensionsAnnotatedSentences: filters.length ? jointlyAnnotated.size : null,
      filterEligibleSentences: rows.length, filterEligibleArticles: new Set(rows.map(r => r.article)).size, dimensions,
      filters: filters.map(f => ({ ...f, minProbability: f.minProbability ?? .5 })) };
    const rest = articles.length ? this.summarize(rows.filter(r => !articles.includes(r.article))) : null;
    if (articles.length) { const chosen = new Set(articles); rows = rows.filter(r => chosen.has(r.article)); }
    const selected = this.summarize(rows);
    return { fingerprint: digest([this.cached.hash, schema, articles, filters, rows.map(r => r.id), selected]), analyzerVersion: TEXT_VERSION, activeJevSchema: schema,
      selected, domainExcludingSelected: rest, missingArticles: articles.filter(a => !rows.some(r => r.article === a)),
      requestedArticles: articles, filters, coverage, excludedByQualityHeuristic: this.cached.excluded,
      sectionCalibration: "unavailable: no verified section mapping supplied", paragraphCalibration: "unavailable: sentence rows are not paragraph boundaries",
      limitations: ["English, heuristic extraction quality; one retained sentence per row, 5–100 tokens.", "Article IDs are not independently verified work/version identities. Related versions may remain.", "Quantiles describe usage, not quality thresholds or confidence intervals.", "Small article sets are displayed with counts, never treated as thousands of independent samples."],
      rows,
    };
  }

  private summarize(rows: ReferenceSentence[]) { return summarizeReference(rows); }
}

export function summarizeReference(rows: ReferenceSentence[]) {
    const groups = new Map<string, ReferenceSentence[]>();
    for (const r of rows) { const g = groups.get(r.article) ?? []; g.push(r); groups.set(r.article, g); }
    const lengths = rows.map(r => ({ value: r.words, weight: 1 / groups.size / groups.get(r.article)!.length })).sort((a, b) => a.value - b.value);
    const q = (p: number) => { let sum = 0; for (const x of lengths) { sum += x.weight; if (sum + 1e-12 >= p) return x.value; } return lengths.at(-1)?.value ?? null; };
    const openings: Record<string, number> = {};
    for (const r of rows) openings[r.opening] = (openings[r.opening] ?? 0) + 1 / groups.size / groups.get(r.article)!.length;
    return { articles: groups.size, sentences: rows.length, weighting: "equal article, then equal sentence within article", lengthQuantiles: { p05: q(.05), p50: q(.5), p95: q(.95) }, openingRates: openings,
      sampleStatus: groups.size === 0 ? "unavailable" : groups.size < 20 ? "small_article_sample_descriptive_only" : "descriptive_only" };
}
