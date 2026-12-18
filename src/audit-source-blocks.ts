#!/usr/bin/env node
import { readFileSync, writeFileSync, realpathSync, statSync } from "node:fs";
import { resolve, relative, isAbsolute } from "node:path";
import { z } from "zod";
import { CorpusDatabase } from "./database.js";
import { digest } from "./text.js";
import type { SourceBlock } from "./structured-corpus.js";

const [, , database, rootPath, selectionPath, output] = process.argv;
if (!database || !rootPath || !selectionPath || !output) throw new Error("Usage: corpuscribe-audit-blocks DB BLOCK-ARTIFACT-ROOT selection.json NEW-audit.json");
const root = realpathSync(rootPath);
const selection = z.object({ preferredWorks: z.array(z.string()).max(300) }).passthrough().parse(JSON.parse(readFileSync(selectionPath, "utf8")));
const artifactSchema = z.object({ sha256: z.string(), work_id: z.string(), extractor: z.string(), extractor_version: z.string(), error: z.unknown().optional(), blocks: z.array(z.object({ page: z.number().int().positive(), block: z.number().int().nonnegative(), text: z.string(), bbox: z.array(z.number()) })).max(10000) });
type Row = { id: string; article: string; sourceId: string; text: string; provenance: string };
const corpus = new CorpusDatabase(database);
try {
  const rows = corpus.db.transaction(() => (corpus.db.prepare("SELECT id,article,source_id AS sourceId,text,provenance_json AS provenance FROM sentences WHERE frequency_eligible=1").all() as Row[]).filter(r => selection.preferredWorks.includes(r.article)))();
  const sources = new Map<string, Row[]>();
  for (const row of rows) { const group = sources.get(row.sourceId) ?? []; group.push(row); sources.set(row.sourceId, group); }
  const records: unknown[] = []; const blocks: SourceBlock[] = [];
  const skipped: { sourceId: string; reason: string }[] = [];
  for (const [sourceId, sourceRows] of sources) {
    // Never follow arbitrary PDF or other paths embedded in provenance.
    let provenance: { block_artifact?: string };
    try { provenance = JSON.parse(sourceRows[0].provenance); } catch { skipped.push({ sourceId, reason: "invalid provenance" }); continue; }
    if (!provenance.block_artifact?.endsWith(".json")) { skipped.push({ sourceId, reason: "no saved JSON block artifact" }); continue; }
    const path = realpathSync(provenance.block_artifact); const rel = relative(root, path);
    if (rel.startsWith("..") || isAbsolute(rel) || statSync(path).size > 20_000_000) throw new Error("Block artifact is outside the explicit root or exceeds size limit.");
    const raw = readFileSync(path, "utf8"); const artifact = artifactSchema.parse(JSON.parse(raw));
    if (artifact.sha256 !== sourceId || artifact.error || !sourceRows.every(r => r.article === artifact.work_id)) { skipped.push({ sourceId, reason: "artifact identity mismatch or extraction error" }); continue; }
    const version = digest(raw); let offset = 0; let aligned = 0; let mismatched = 0;
    const checkedIds = new Set<string>();
    const blockKeys = new Set<string>();
    const virtualText = artifact.blocks.map(b => b.text).join("\n\n");
    const blockEvidence: unknown[] = [];
    for (const block of artifact.blocks) {
      const blockKey = `${block.page}:${block.block}`;
      if (blockKeys.has(blockKey)) throw new Error("Duplicate page/block identity in source artifact.");
      blockKeys.add(blockKey);
      const candidates = sourceRows.filter(r => { const p = JSON.parse(r.provenance); return p.page_pdf === block.page && p.block === block.block; });
      const spanChecks = candidates.map(r => {
        checkedIds.add(r.id);
        const p = JSON.parse(r.provenance); const range = p.span_in_block;
        const validRange = Array.isArray(range) && range.length === 2 && range.every(Number.isInteger) && range[0] >= 0 && range[1] >= range[0];
        // Upstream PyMuPDF extraction stored Python codepoint offsets, not UTF-16.
        const codepoints = Array.from(block.text);
        const exact = validRange && range[1] <= codepoints.length && codepoints.slice(range[0], range[1]).join("") === r.text;
        if (exact) aligned++; else mismatched++;
        return { sentenceId: r.id, exact, spanInBlockCodepoints: validRange ? range : null };
      });
      if (candidates.length && block.text.trim() && block.text.length <= 30000) {
        blocks.push({ article: artifact.work_id, workId: artifact.work_id, sourceId, sourceVersion: version, section: "unknown", sectionVerified: false, paragraphVerified: false,
          text: block.text, format: "plain", sourceStart: offset, pagePdf: block.page });
        blockEvidence.push({ page: block.page, block: block.block, bbox: block.bbox, virtualStart: offset, virtualEnd: offset + block.text.length, spanChecks });
      }
      offset += block.text.length + 2;
    }
    records.push({ workId: artifact.work_id, sourceId, sourceVersion: version, artifactRelativePath: rel, extractor: artifact.extractor, extractorVersion: artifact.extractor_version,
      virtualText, virtualTextHash: digest(virtualText), exactSentenceSpans: aligned, mismatchedSentenceSpans: mismatched,
      unmatchedSentenceIds: sourceRows.filter(r => !checkedIds.has(r.id)).map(r => r.id), blocks: blockEvidence });
  }
  const report = { version: "source-block-audit-v1", preferredWorks: selection.preferredWorks, sources: records, blocks, skipped,
    policy: "Source offsets refer to the saved virtualText, formed from the JSON extraction blocks with two newline separators. Exact sentence alignment verifies extraction provenance, NOT paragraph boundaries or sections. Both remain unknown pending curation. No PDF was opened." };
  writeFileSync(resolve(output), JSON.stringify(report, null, 2) + "\n", { flag: "wx", mode: 0o600 });
  console.log(JSON.stringify({ output: resolve(output), sources: records.length, candidateBlocks: blocks.length, skipped: skipped.length }));
} finally { corpus.close(); }
