import Database from "better-sqlite3";
import { lexicalMatcher, normalizeSearch, MATCH_VERSION, type MatchMode } from "./lexical.js";

export type RhetoricalFilter = {
  label: string;
  choice: string;
  minProbability?: number;
};

export type SentenceResult = {
  id: string;
  article: string;
  title: string | null;
  pagePdf: number | null;
  sourceUrl?: string;
  paragraphId?: string;
  sourceId: string;
  text: string;
  wordCount: number | null;
};

export type CorpusStatus = {
  sentences: number;
  articles: number;
  sources: number;
  jevSentences: number;
  jevLabels: number;
};

export function validateJevFilters(db: Database.Database, filters: RhetoricalFilter[], schema: string | null) {
  if (!filters.length) return;
  const versioned = (db.prepare("PRAGMA table_info(jev_labels)").all() as { name: string }[]).some(c => c.name === "schema_hash");
  if (versioned && !schema) throw new Error("No active Jev schema; filtered search is unavailable.");
  for (const filter of filters) {
    const scope = versioned ? "schema_hash=? AND " : "";
    if (!db.prepare(`SELECT 1 FROM jev_labels WHERE ${scope}label=? AND choice=? LIMIT 1`).get(...(versioned ? [schema] : []), filter.label, filter.choice)) {
      throw new Error("Unknown or unavailable Jev label/choice in the active schema; this is not an empty search result.");
    }
  }
}

export class CorpusDatabase {
  readonly db: Database.Database;
  private cachedStatus?: { version: number; value: CorpusStatus };
  private cachedRows?: { version: number; rows: (SentenceResult & { normalized: string; verified: number })[] };

  constructor(path: string) {
    this.db = new Database(path, { readonly: true, fileMustExist: true });
    this.assertSchema();
  }

  close(): void {
    this.db.close();
  }

  activeJevSchema(): string | null {
    if (!this.db.prepare("SELECT 1 FROM sqlite_master WHERE name='jev_sync_metadata'").get()) return null;
    return (this.db.prepare("SELECT value FROM jev_sync_metadata WHERE key='active_schema_hash'").get() as { value: string } | undefined)?.value || null;
  }

  private jevScope(alias: string) {
    const versioned = (this.db.prepare("PRAGMA table_info(jev_labels)").all() as { name: string }[]).some(x => x.name === "schema_hash");
    const schema = this.activeJevSchema();
    return { versioned, schema, clause: versioned ? `${alias}.schema_hash = ?` : "1=1", params: versioned ? [schema ?? ""] : [] };
  }

  status(): CorpusStatus {
    const version = this.db.pragma("data_version", { simple: true }) as number;
    if (this.cachedStatus?.version === version) return { ...this.cachedStatus.value };
    const row = this.db
      .prepare(`
        SELECT
          COUNT(*) AS sentences,
          COUNT(DISTINCT article) AS articles,
          COUNT(DISTINCT source_id) AS sources
        FROM sentences
        WHERE frequency_eligible = 1
      `)
      .get() as { sentences: number; articles: number; sources: number };

    const scope = this.jevScope("j");
    const jev = this.db
      .prepare(`
        SELECT
          COUNT(DISTINCT j.sentence_id) AS jevSentences,
          COUNT(*) AS jevLabels
        FROM jev_labels j
        WHERE ${scope.clause}
          AND j.sentence_id IN (SELECT id FROM sentences WHERE frequency_eligible=1)
      `)
      .get(...scope.params) as { jevSentences: number; jevLabels: number };

    const value = { ...row, ...jev };
    this.cachedStatus = { version, value };
    return { ...value };
  }

  private rows() {
    const version = this.db.pragma("data_version", { simple: true }) as number;
    if (this.cachedRows?.version !== version) {
      const columns = this.db.prepare("PRAGMA table_info(sentences)").all() as { name: string }[];
      const normalized = columns.some(c => c.name === "normalized_text") ? "COALESCE(NULLIF(normalized_text,''),text)" : "text";
      const locator = columns.some(c=>c.name==="source_locator_json")
        ? "CASE WHEN json_valid(source_locator_json) THEN json_extract(source_locator_json,'$.url') END AS sourceUrl, CASE WHEN json_valid(source_locator_json) THEN json_extract(source_locator_json,'$.pid') END AS paragraphId," : "";
      const rows = this.db.prepare(`SELECT id,article,title,source_id AS sourceId,page_pdf AS pagePdf,text,${locator}
        word_count AS wordCount,canonical_verified AS verified,${normalized} AS normalized
        FROM sentences WHERE frequency_eligible=1
        ORDER BY canonical_verified DESC,word_count ASC,id ASC`).all() as NonNullable<typeof this.cachedRows>["rows"];
      for (const row of rows) row.normalized = normalizeSearch(row.normalized);
      this.cachedRows = { version, rows };
    }
    return this.cachedRows.rows;
  }

  private filterIds(filters: RhetoricalFilter[]) {
    let ids: Set<string> | undefined;
    const scope = this.jevScope("j");
    validateJevFilters(this.db, filters, scope.schema);
    for (const filter of filters) {
      const next = new Set((this.db.prepare(`SELECT DISTINCT j.sentence_id FROM jev_labels j WHERE ${scope.clause}
        AND j.label=? AND j.choice=? AND j.choice_probability>=?`).all(...scope.params, filter.label, filter.choice, filter.minProbability ?? .5) as { sentence_id: string }[]).map(r => r.sentence_id));
      ids = ids ? new Set([...ids].filter(id => next.has(id))) : next;
    }
    return ids;
  }

  coverage(filters: RhetoricalFilter[] = []) {
    const status = this.status(), scope = this.jevScope("j");
    const eligible = new Set(this.rows().map(r => r.id));
    const ids = this.filterIds(filters);
    let joint = new Set(eligible);
    const dimensions = [...new Set(filters.map(f => f.label))].map(label => {
      const annotated = new Set((this.db.prepare(`SELECT DISTINCT j.sentence_id FROM jev_labels j WHERE ${scope.clause} AND j.label=?`).all(...scope.params, label) as { sentence_id: string }[]).map(r => r.sentence_id).filter(id => eligible.has(id)));
      joint = new Set([...joint].filter(id => annotated.has(id)));
      return { label, annotatedSentences: annotated.size };
    });
    const filtered = this.rows().filter(r => !ids || ids.has(r.id));
    return { activeSchema: scope.schema, schemaMode: scope.versioned ? "versioned" : "legacy_unversioned",
      filters: filters.map(f => ({ ...f, minProbability: f.minProbability ?? .5 })),
      eligibleSentences: status.sentences, eligibleArticles: status.articles, annotatedSentences: status.jevSentences,
      requestedDimensionsAnnotatedSentences: filters.length ? joint.size : null,
      filterEligibleSentences: filtered.length, filterEligibleArticles: new Set(filtered.map(r => r.article)).size, dimensions,
      limitations: ["Article identifiers may include related versions; counts are not verified unique works.", "Jev probabilities are model outputs, not measured annotation accuracy. A filtered zero is not evidence of absence in the unannotated corpus."] };
  }

  private hits(query: string, filters: RhetoricalFilter[], mode: MatchMode) {
    const matches = lexicalMatcher(query, mode, mode !== "raw_substring"), ids = this.filterIds(filters);
    return this.rows().filter(r => (!ids || ids.has(r.id)) && matches(mode === "raw_substring" ? r.text : r.normalized));
  }

  search(query: string, limit = 3, filters: RhetoricalFilter[] = [], mode: MatchMode = "whole_phrase"): SentenceResult[] {
    const boundedLimit = Math.max(1, Math.min(limit, 50));
    // Diversify articles before filling with additional sentences. Quotes remain original.
    const hits = this.hits(query, filters, mode), seen = new Set<string>();
    const first = hits.filter(r => { if (seen.has(r.article)) return false; seen.add(r.article); return true; });
    const chosen = new Set(first.map(r => r.id));
    return [...first, ...hits.filter(r => !chosen.has(r.id))].slice(0, boundedLimit).map(({ normalized, verified, ...r }) => r);
  }

  compareTerms(terms: string[], filters: RhetoricalFilter[] = [], exampleLimit = 3, mode: MatchMode = "whole_phrase") {
    const coverage = this.coverage(filters);
    return terms.map((term) => {
      const hits = this.hits(term, filters, mode);
      return { term, occurrences: hits.length, articles: new Set(hits.map(r => r.article)).size, sources: new Set(hits.map(r => r.sourceId)).size,
        countUnit: "matching_sentences_not_token_occurrences", matchMode: mode, matchVersion: MATCH_VERSION, coverage,
        examples: exampleLimit === 0 ? [] : this.search(term, exampleLimit, filters, mode) };
    });
  }

  private assertSchema(): void {
    const tables = new Set(
      (this.db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all() as Array<{ name: string }>).map(({ name }) => name),
    );
    for (const required of ["sentences", "jev_labels"]) {
      if (!tables.has(required)) {
        throw new Error(`Incompatible database: missing table ${required}`);
      }
    }
  }
}
