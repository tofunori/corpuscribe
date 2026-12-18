import { readFileSync, statSync } from "node:fs";
import { digest, parseText, wordTokens, opening, TEXT_VERSION } from "./text.js";
import { summarizeReference, type ReferenceSentence } from "./calibration.js";
import { lexicalMatcher, MATCH_VERSION, type MatchMode } from "./lexical.js";

const SECTIONS = ["abstract", "intro", "methods", "results", "discussion", "conclusion"];
type Row = ReferenceSentence & { section: string; sourceLine: number };

/** Separate, read-only legacy corpus. A source section label is not a verified PDF boundary. */
export class SectionCorpus {
  private cached?: { stamp: string; fingerprint: string; rows: Row[]; excluded: number };
  constructor(private path?: string) {}

  private load() {
    if (!this.path) throw new Error("Section corpus is not configured.");
    const stat = statSync(this.path);
    if (!stat.isFile() || stat.size > 128 * 1024 * 1024) throw new Error("Section corpus must be a bounded JSONL file.");
    const stamp = `${stat.mtimeMs}:${stat.ctimeMs}:${stat.size}`;
    if (this.cached?.stamp === stamp) return this.cached;
    const content = readFileSync(this.path, "utf8"), rows: Row[] = [];
    let excluded = 0;
    content.split(/\r?\n/).forEach((line, index) => {
      if (!line.trim()) return;
      const r = JSON.parse(line);
      if (typeof r.slug !== "string" || !r.slug.trim() || typeof r.section !== "string" || typeof r.sent !== "string" || r.sent.length > 30000) throw new Error("Malformed section corpus row.");
      if (!SECTIONS.includes(r.section)) { excluded++; return; }
      const parsed = parseText(r.sent, "plain"), words = wordTokens(parsed.analysis).length;
      if (words < 5 || words > 100 || parsed.sentences.length !== 1 || !/[.!?][”"')\]]?$/.test(r.sent.trim())) { excluded++; return; }
      rows.push({ id: `redaction:${index + 1}`, article: r.slug, sourceId: "redaction-article:sentences2.jsonl", sourceLine: index + 1,
        pagePdf: null, section: r.section, text: r.sent, words, opening: opening(parsed.analysis.trim()) });
    });
    this.cached = { stamp, fingerprint: digest(content), rows, excluded };
    return this.cached;
  }

  reference(requestedSection: string, articles: string[] = [], filters: unknown[] = []) {
    const section = requestedSection === "introduction" ? "intro" : requestedSection;
    let rows: Row[] = [], fingerprint: string | null = null, excluded = 0, reason: string | null = null;
    try {
      if (!SECTIONS.includes(section)) throw new Error("Unsupported or unknown section; no pooled fallback.");
      if (articles.length || filters.length) throw new Error("Main-corpus article IDs and Jev filters cannot be applied to the separate section corpus.");
      const loaded = this.load(); fingerprint = loaded.fingerprint; excluded = loaded.excluded;
      rows = loaded.rows.filter(r => r.section === section);
      if (!rows.length) reason = "No eligible sentences in the requested section; no pooled fallback.";
    } catch (error) {
      // Do not expose source contents or local parser errors through the MCP.
      reason = error instanceof Error && /^(Unsupported|Main-corpus|Section corpus is not configured)/.test(error.message)
        ? error.message : "Section corpus unavailable or malformed; no pooled fallback.";
    }
    const selected = summarizeReference(rows);
    return { fingerprint: digest([fingerprint, section, TEXT_VERSION, rows.map(r => r.id), reason]), analyzerVersion: TEXT_VERSION,
      corpus: "redaction-article", available: rows.length > 0, unavailableReason: reason, section, sourceFingerprint: fingerprint,
      activeJevSchema: null, selected, domainExcludingSelected: null, missingArticles: articles, requestedArticles: articles, filters,
      excludedByQualityHeuristic: excluded,
      sectionCalibration: "source-labelled legacy section; not independently PDF-verified",
      paragraphCalibration: "unavailable: legacy positions are not verified paragraph boundaries",
      limitations: ["Separate corpus; never add these counts to the main corpus or merge Jev schemes.",
        "Slugs identify source entries, not verified unique works. Related versions may remain.",
        "NUM/REF extraction placeholders are retained; examples are not evidence for original quantities or citations.",
        "Same lexical analyzer for draft and reference; quality-screened counts differ from the legacy whitespace-count profile.",
        "Descriptive article-balanced statistics, not quality targets or semantic validation."], rows };
  }

  search(query: string, section: string, limit = 10, mode: MatchMode = "whole_phrase") {
    const { rows, ...reference } = this.reference(section);
    const match = lexicalMatcher(query, mode), hits = rows.filter(r => match(r.text));
    const seen = new Set<string>();
    const examples = hits.filter(r => { if (seen.has(r.article)) return false; seen.add(r.article); return true; }).slice(0, Math.min(50, Math.max(1, limit)));
    return { reference, matchMode: mode, matchVersion: MATCH_VERSION, countUnit: "matching_sentences_not_token_occurrences", occurrences: hits.length,
      articles: new Set(hits.map(r => r.article)).size, examples };
  }
}
