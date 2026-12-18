import { CorpusDatabase } from "./database.js";
import { lexicalMatcher, MATCH_VERSION, type MatchMode } from "./lexical.js";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";

export type QuebecoisSelection = { genre?: string; section?: string; group?: string };
type Row = {
  id: string; article: string; title: string; text: string; wordCount: number;
  genre: string; section: string; referenceGroup: string; year: number | null;
  sourceUrl: string | null; sourcePath: string; sourceLine: number; sourceSha256: string;
  provenanceLevel: string; studyFamily: string;
};

/** French retrieval pilot. English writing diagnostics are deliberately not registered. */
export class QuebecoisCorpus {
  readonly corpus: CorpusDatabase;
  constructor(path: string) {
    this.corpus = new CorpusDatabase(path);
    try {
      const language = this.corpus.db.prepare("SELECT value FROM pilot_metadata WHERE key='language'").get() as { value: string } | undefined;
      if (!language || JSON.parse(language.value) !== "fr-QC") throw new Error("A verified fr-QC pilot database is required.");
    } catch (error) {
      this.corpus.close();
      throw error;
    }
  }
  close() { this.corpus.close(); }

  private rows(selection: QuebecoisSelection = {}) {
    const conditions: string[] = ["s.frequency_eligible=1"], values: string[] = [];
    for (const [column, value] of [["d.genre", selection.genre], ["s.section", selection.section], ["d.reference_group", selection.group]]) {
      if (value !== undefined) { conditions.push(`${column}=?`); values.push(value); }
    }
    return this.corpus.db.prepare(`SELECT s.id,s.article,s.title,s.text,s.word_count AS wordCount,
      d.genre,s.section,d.reference_group AS referenceGroup,d.year,d.source_url AS sourceUrl,
      p.source_path AS sourcePath,p.source_line AS sourceLine,p.source_sha256 AS sourceSha256,
      d.provenance_level AS provenanceLevel,d.study_family AS studyFamily
      FROM sentences s JOIN documents d ON d.id=s.article
      JOIN sentence_provenance p ON p.sentence_id=s.id WHERE ${conditions.join(" AND ")}
      ORDER BY s.id`).all(...values) as Row[];
  }

  status() {
    const db = this.corpus.db;
    const { articles: documents, ...coverage } = this.corpus.status();
    const articles = (db.prepare(`SELECT COUNT(DISTINCT d.id) AS count FROM documents d
      JOIN sentences s ON s.article=d.id WHERE s.frequency_eligible=1 AND d.genre='article'`).get() as { count: number }).count;
    return {
      corpus: "fr-QC", stage: "retrieval_pilot", ...coverage, documents, articles,
      genres: db.prepare(`SELECT d.genre,COUNT(*) AS sentences,COUNT(DISTINCT d.id) AS documents
        FROM sentences s JOIN documents d ON d.id=s.article WHERE s.frequency_eligible=1 GROUP BY d.genre`).all(),
      candidateDocuments: (db.prepare("SELECT COUNT(*) AS count FROM candidates").get() as { count: number }).count,
      unreviewedPdfBlocks: (db.prepare("SELECT COUNT(*) AS count FROM source_blocks WHERE review_status='pending'").get() as { count: number }).count,
      documentarySelection: (() => {
        const row = db.prepare("SELECT value FROM pilot_metadata WHERE key='documentary_article_selection'").get() as { value: string } | undefined;
        return row ? JSON.parse(row.value) : null;
      })(),
      jev: (() => {
        const row = db.prepare("SELECT value FROM pilot_metadata WHERE key='jev_pilot_status'").get() as {value:string} | undefined;
        return row ? JSON.parse(row.value) : {execution:"not_started",available:false};
      })(),
      limitations: [
        "Legacy reference has JSONL line and hash provenance, without verified PDF pages or paragraphs.",
        "Candidate PDFs and their blocks are pending review and are excluded from reference counts.",
        "Counts describe this selected corpus, not Quebec scientific French in general.",
        "French writing calibration and rewriting checks are unavailable. Any pilot Jev annotations are estimated labels, not validated reference sentences.",
      ],
    };
  }

  search(query: string, selection: QuebecoisSelection = {}, limit = 3, mode: MatchMode = "whole_phrase") {
    const rows = this.rows(selection), matches = lexicalMatcher(query, mode);
    const hits = rows.filter(r => matches(r.text));
    const seen = new Set<string>();
    const diversified = hits.filter(r => { if (seen.has(r.article)) return false; seen.add(r.article); return true; });
    const firstIds = new Set(diversified.map(r => r.id));
    const bounded = Math.max(1, Math.min(50, limit));
    return {
      corpus: "fr-QC", selection, matchMode: mode, matchVersion: MATCH_VERSION,
      countUnit: "matching_sentences_not_token_occurrences",
      reference: { sentences: rows.length, documents: new Set(rows.map(r => r.article)).size },
      matches: { sentences: hits.length, documents: seen.size },
      examples: [...diversified, ...hits.filter(r => !firstIds.has(r.id))].slice(0, bounded),
      semanticEquivalence: "not_established",
    };
  }

  compare(terms: string[], selection: QuebecoisSelection = {}, exampleLimit = 3, mode: MatchMode = "whole_phrase") {
    return terms.map(term => {
      const value = this.search(term, selection, Math.max(1, exampleLimit), mode);
      return { term, ...value, examples: exampleLimit === 0 ? [] : value.examples };
    });
  }

  candidates(limit = 20, offset = 0) {
    return (this.corpus.db.prepare("SELECT metadata_json FROM candidates ORDER BY id LIMIT ? OFFSET ?")
      .all(Math.max(1, Math.min(50, limit)), Math.max(0, offset)) as { metadata_json: string }[])
      .map(r => ({ ...JSON.parse(r.metadata_json), referenceEligible: false }));
  }

  pendingSearch(query: string, selection: QuebecoisSelection = {}, limit = 3, mode: MatchMode = "whole_phrase") {
    const conditions = ["json_extract(c.metadata_json,'$.selectionStatus')='selected_pending_sentence_review'", "b.review_status='pending'"], values: string[] = [];
    for (const [field, value] of [["genre", selection.genre], ["group", selection.group]]) {
      if (value !== undefined) { conditions.push(`json_extract(c.metadata_json,'$.${field}')=?`); values.push(value); }
    }
    if (selection.section !== undefined) throw new Error("Pending PDF blocks do not have verified sections.");
    const rows = this.corpus.db.prepare(`SELECT b.id,b.candidate_id AS candidateId,b.text FROM source_blocks b
      JOIN candidates c ON c.id=b.candidate_id WHERE ${conditions.join(" AND ")} ORDER BY b.id`).all(...values) as { id: string; candidateId: string; text: string }[];
    const matches = lexicalMatcher(query, mode), hits = rows.filter(r => matches(r.text));
    const seen = new Set<string>();
    const diverse = hits.filter(r => { if (seen.has(r.candidateId)) return false; seen.add(r.candidateId); return true; });
    const firstIds = new Set(diverse.map(r => r.id));
    return {
      corpus: "fr-QC", selection, matchMode: mode, matchVersion: MATCH_VERSION,
      stage: "candidate_pdf_extraction_pending_review", referenceEligible: false,
      countUnit: "matching_pdf_layout_blocks_not_sentences_or_occurrences",
      searched: { blocks: rows.length, documents: new Set(rows.map(r => r.candidateId)).size },
      matches: { blocks: hits.length, documents: seen.size },
      examples: [...diverse, ...hits.filter(r => !firstIds.has(r.id))].slice(0, Math.max(1,Math.min(20,limit))).map(r => this.source(r.id)),
      limitations: ["Blocks may contain abstracts, captions, tables or extraction defects; they are not verified paragraphs.",
        "Any completed pilot annotations are available separately through qc_jev_get; these blocks are not all classified. French writing calibration is unavailable."],
    };
  }

  source(id: string) {
    const sentence = this.corpus.db.prepare(`SELECT s.article,s.section,s.text,p.source_path AS sourcePath,
      p.source_line AS sourceLine,p.source_sha256 AS sourceSha256,d.source_url AS sourceUrl,
      d.provenance_level AS provenanceLevel,s.page_pdf AS pagePdf
      FROM sentences s JOIN sentence_provenance p ON p.sentence_id=s.id
      JOIN documents d ON d.id=s.article WHERE s.id=?`).get(id) as {
        article:string;section:string;text:string;sourcePath:string;sourceLine:number;sourceSha256:string;
        sourceUrl:string|null;provenanceLevel:string;pagePdf:number|null;
      } | undefined;
    if (sentence) return { kind: "legacy_sentence" as const, id, ...sentence, paragraphVerified: false };
    if (this.corpus.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='source_md_blocks'").get()) {
      const span = this.corpus.db.prepare(`SELECT b.candidate_id AS article,b.text,b.path AS sourcePath,
        b.sha256 AS sourceSha256,b.start,b.end,b.section,b.review_status AS reviewStatus,
        c.metadata_json AS metadataJson FROM source_md_blocks b JOIN candidates c ON c.id=b.candidate_id
        WHERE b.id=?`).get(id) as {article:string;text:string;sourcePath:string;sourceSha256:string;
          start:number;end:number;section:string;reviewStatus:string;metadataJson:string} | undefined;
      if (span) {
        const {metadataJson,...value} = span, metadata = JSON.parse(metadataJson);
        const raw = readFileSync(span.sourcePath);
        const points = Array.from(raw.toString("utf8"));
        if (!Number.isInteger(span.start) || !Number.isInteger(span.end)
            || span.start < 0 || span.start >= span.end || span.end > points.length
            || createHash("sha256").update(raw).digest("hex") !== span.sourceSha256
            || points.slice(span.start,span.end).join("") !== span.text)
          throw new Error("Markdown source no longer matches its indexed span.");
        return {kind:"unreviewed_markdown_span" as const,id,...value,pagePdf:null,
          selectionStatus:metadata.selectionStatus,genre:metadata.genre,
          documentarySupported:metadata.documentarySupported === true,
          originalBodyPath:metadata.language_evidence?.body_file,
          sourceUrl:metadata.document_url ?? metadata.notice_url ?? null,
          referenceEligible:false,paragraphVerified:false};
      }
    }
    const block = this.corpus.db.prepare(`SELECT b.candidate_id AS candidateId,b.page_pdf AS pagePdf,
      b.bbox_json AS bboxJson,b.text,b.pdf_sha256 AS pdfSha256,
      b.extraction_sha256 AS extractionSha256,b.review_status AS reviewStatus,
      b.has_replacement AS hasReplacement,c.metadata_json AS metadataJson
      FROM source_blocks b JOIN candidates c ON c.id=b.candidate_id WHERE b.id=?`).get(id) as {
        candidateId: string; pagePdf: number; bboxJson: string; text: string; pdfSha256: string;
        extractionSha256: string; reviewStatus: string; hasReplacement: number; metadataJson: string;
      } | undefined;
    if (!block) throw new Error("Unknown source identifier.");
    const { bboxJson, metadataJson, ...value } = block;
    const metadata = JSON.parse(metadataJson);
    const version = metadata.selectedPdfSource;
    const sourceMetadata = version?.record ?? metadata;
    const issuePageStart = sourceMetadata.source_page_pdf_start ?? sourceMetadata.page_issue_pdf_first;
    const derivation = this.corpus.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='clean_block_provenance'").get()
      ? this.corpus.db.prepare(`SELECT source_kind,source_path,source_sha256,column_id,flags_json,
          original_layout_path,original_layout_sha256,recipe_path,recipe_sha256
          FROM clean_block_provenance WHERE block_id=?`).get(id) as Record<string,string|number> | undefined
      : undefined;
    return { kind: value.reviewStatus === "pending" ? "unreviewed_pdf_layout_block" as const : "excluded_pdf_layout_block" as const, id, ...value, bbox: JSON.parse(bboxJson),
      extractionKind:derivation?.source_kind ?? "poppler_layout_block",
      derivation:derivation ?? null,
      sourceUrl: sourceMetadata.pdf_url ?? sourceMetadata.pdf_url_observed ?? sourceMetadata.source_url,
      sourcePath: version?.pdf_path ?? sourceMetadata.article_pdf_path ?? sourceMetadata.pdf_file ?? sourceMetadata.pdf_path ?? sourceMetadata.local_pdf ?? null,
      pagePdfUnit: "physical_page_in_saved_source_pdf",
      originalIssuePath: sourceMetadata.original_pdf_file ?? sourceMetadata.source_issue_pdf_path ?? null,
      originalIssueSha256: sourceMetadata.original_pdf_sha256 ?? sourceMetadata.source_issue_pdf_sha256 ?? null,
      originalIssuePagePdf: Number.isInteger(issuePageStart) ? issuePageStart + value.pagePdf - 1 : null,
      title: metadata.title, documentarySupported: metadata.documentarySupported ?? false,
      selectionStatus: metadata.selectionStatus ?? "pending_documentary_evidence",
      referenceEligible: false, paragraphVerified: false };
  }

  jevGet(id: string) {
    if (!this.corpus.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='pilot_jev_annotations'").get())
      throw new Error("No completed Jev pilot has been imported.");
    const row = this.corpus.db.prepare("SELECT plan_key AS planKey,model,target_json AS targetJson,answers_json AS answersJson FROM pilot_jev_annotations WHERE target_id=?").get(id) as
      {planKey:string;model:string;targetJson:string;answersJson:string} | undefined;
    if (!row) throw new Error("Unknown Jev pilot target identifier.");
    const target = JSON.parse(row.targetJson);
    const source = this.source(target.source.block_id ?? target.id);
    const provenance = target.source;
    if (provenance.kind === "pending_pdf_block_span") {
      const current = source as ReturnType<QuebecoisCorpus["source"]> & {
        candidateId:string;reviewStatus:string;pdfSha256:string;extractionSha256:string;bbox:Record<string,number>;selectionStatus:string;
      };
      const length = Array.from(source.text).length;
      if (source.kind !== "unreviewed_pdf_layout_block" || current.candidateId !== target.article
          || current.reviewStatus !== provenance.extraction_review || current.reviewStatus !== "pending"
          || current.pdfSha256 !== provenance.pdf_sha256 || current.extractionSha256 !== provenance.extraction_sha256
          || current.pagePdf !== provenance.page_pdf || current.sourcePath !== provenance.pdf_path
          || !["xMin","yMin","xMax","yMax"].every(k => current.bbox[k] === provenance.bbox?.[k])
          || !Number.isInteger(provenance.start) || !Number.isInteger(provenance.end)
          || provenance.start < 0 || provenance.start >= provenance.end || provenance.end > length
          || provenance.offset_unit !== "unicode_codepoints" || target.section !== "unknown"
          || current.selectionStatus !== "selected_pending_sentence_review")
        throw new Error("Jev source provenance no longer matches its indexed target.");
      if (source.derivation) {
        const derived = provenance.derivation;
        if (!derived || !Object.entries(source.derivation).every(([key,value]) => derived[key] === value))
          throw new Error("Jev derived extraction provenance no longer matches its indexed target.");
      } else if (provenance.derivation) throw new Error("Jev derived extraction provenance is missing.");
    } else if (provenance.kind === "legacy_jsonl_sentence") {
      if (source.kind !== "legacy_sentence" || source.article !== target.article || source.section !== target.section
          || source.sourcePath !== provenance.path || source.sourceLine !== provenance.line
          || source.sourceSha256 !== provenance.sha256)
        throw new Error("Jev source provenance no longer matches its indexed target.");
    } else if (provenance.kind === "exact_span_file") {
      if (source.kind !== "unreviewed_markdown_span" || source.article !== target.article
          || source.section !== target.section || source.sourcePath !== provenance.path
          || source.sourceSha256 !== provenance.sha256 || source.start !== provenance.start
          || source.end !== provenance.end || source.reviewStatus !== "pending"
          || provenance.offset_unit !== "unicode_codepoints"
          || source.genre !== "article" || !source.documentarySupported
          || source.selectionStatus !== "selected_pending_sentence_review"
          || source.originalBodyPath !== source.sourcePath)
        throw new Error("Jev source provenance no longer matches its indexed target.");
    } else throw new Error("Unknown Jev source kind.");
    const exact = provenance.kind === "pending_pdf_block_span"
      ? Array.from(source.text).slice(target.source.start,target.source.end).join("")
      : source.text;
    if (exact !== target.TARGET) throw new Error("Jev target no longer matches its indexed source.");
    return {id,planKey:row.planKey,model:row.model,target,
      estimatedLabels:JSON.parse(row.answersJson),
      source,
      referenceEligible:false,confidenceCalibrated:false,scientificTruthValidated:false,
      contextPolicy:"Adjacent extracted entries, not a verified paragraph."};
  }

  jevSearch(query: string | undefined, filters: {role?:string;posture?:string;qualite?:string;attribution?:string;minimumProbability?:number} = {}, limit = 3) {
    const minimum = filters.minimumProbability ?? 0;
    if (!Number.isFinite(minimum) || minimum < 0 || minimum > 1) throw new Error("Invalid choice probability filter.");
    const conditions:string[] = [], values:(string|number)[] = [];
    for (const dimension of ["role","posture","qualite","attribution"] as const) {
      const choice = filters[dimension];
      if (choice !== undefined) {
        conditions.push("json_extract(answers_json,?)=? AND json_extract(answers_json,?)>=?");
        values.push(`$.${dimension}.choice`,choice,`$.${dimension}.probabilities.${choice}`,minimum);
      }
    }
    const rows = this.corpus.db.prepare(`SELECT target_id,target_json FROM pilot_jev_annotations
      ${conditions.length ? "WHERE "+conditions.join(" AND ") : ""} ORDER BY target_id`).all(...values) as {target_id:string;target_json:string}[];
    const matcher = query?.trim() ? lexicalMatcher(query,"whole_phrase") : undefined;
    const hits = rows.map(row=>({...row,target:JSON.parse(row.target_json)})).filter(row=>!matcher || matcher(row.target.TARGET));
    const seen = new Set<string>();
    const diverse = hits.filter(row=>{if(seen.has(row.target.article)) return false;seen.add(row.target.article);return true;});
    const firstIds = new Set(diverse.map(row=>row.target_id));
    return {corpus:"fr-QC",stage:"estimated_jev_annotations",query:query ?? null,filters,
      countUnit:"matching_classified_targets_not_reference_frequency",
      matches:{targets:hits.length,documents:seen.size},referenceEligible:false,confidenceCalibrated:false,scientificTruthValidated:false,
      examples:[...diverse,...hits.filter(row=>!firstIds.has(row.target_id))].slice(0,Math.max(1,Math.min(20,limit))).map(row=>this.jevGet(row.target_id)),
      probabilityPolicy:"Choice probability filter applies only to selected dimensions; no globally calibrated threshold."};
  }
}
