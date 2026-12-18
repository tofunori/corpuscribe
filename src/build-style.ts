#!/usr/bin/env node
import Database from "better-sqlite3";
import { readFileSync, writeFileSync, statSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";
import { CorpusDatabase } from "./database.js";
import { Calibration } from "./calibration.js";
import { LinguisticWorker } from "./linguistics.js";
import { digest, TEXT_VERSION } from "./text.js";
import { measureStyle, meanMetrics, sealArtifact, workPartition, styleSummary, METRIC_VERSION, type EngineIdentity, type StylePayload, type StyleMetrics } from "./style-calibration.js";

const [, , dbPath, manifestPath, outputPath, python, cachePath] = process.argv;
if (!dbPath || !manifestPath || !outputPath || !python || !cachePath) throw new Error("Usage: corpuscribe-build-style DB selection.json NEW-profile.json PYTHON private-cache.sqlite");
if ([dbPath, manifestPath, outputPath].some(p => resolve(p) === resolve(cachePath))) throw new Error("Cache must be a separate private file.");
if (existsSync(cachePath)) {
  const target = statSync(cachePath);
  if ([dbPath, manifestPath, outputPath].filter(existsSync).some(p => { const source = statSync(p); return source.dev === target.dev && source.ino === target.ino; })) throw new Error("Cache aliases a protected input/output file.");
  const probe = new Database(cachePath, { readonly: true, fileMustExist: true });
  try {
    const tables = probe.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[];
    if (tables.some(t => t.name !== "syntax_cache")) throw new Error("Refusing to modify a database that is not a dedicated syntax cache.");
  } finally { probe.close(); }
}
if (statSync(manifestPath).size > 100000) throw new Error("Selection manifest too large.");
const request = z.object({ preferredWorks: z.array(z.string().min(1)).max(300), excludedWorks: z.array(z.string().min(1)).max(300).default([]), maxSentencesPerWork: z.number().int().min(1).max(10000).default(100), splitSeed: z.string().min(1).default("corpuscribe-holdout-v1") }).strict().parse(JSON.parse(readFileSync(manifestPath, "utf8")));
const corpus = new CorpusDatabase(dbPath); const worker = new LinguisticWorker(python);
const cache = new Database(cachePath);
cache.exec("CREATE TABLE IF NOT EXISTS syntax_cache(key TEXT PRIMARY KEY, payload TEXT NOT NULL)");
try {
  const probe = await measureStyle("The glacier surface darkened during summer.", "plain", worker);
  if (!probe.engine) throw new Error("No linguistic engine.");
  const engine: EngineIdentity = probe.engine;
  const snapshot = corpus.db.transaction(() => {
    const reference = new Calibration(corpus).reference();
    const raw = corpus.db.prepare("SELECT article,source_id AS sourceId,text FROM sentences WHERE frequency_eligible=1 ORDER BY article,source_id,text").all() as { article: string; sourceId: string; text: string }[];
    const byWork = new Map<string, Map<string, Set<string>>>();
    for (const r of raw) { const sources = byWork.get(r.article) ?? new Map<string, Set<string>>(); const texts = sources.get(r.sourceId) ?? new Set<string>(); texts.add(r.text.replace(/\s+/g, " ").trim()); sources.set(r.sourceId, texts); byWork.set(r.article, sources); }
    const ambiguous = [...byWork].filter(([, sources]) => new Set([...sources.values()].map(texts => digest([...texts].sort()))).size > 1).map(([id]) => id);
    return { reference, ambiguous };
  })();
  const rows = snapshot.reference.rows.filter(r => !snapshot.ambiguous.includes(r.article) && !request.excludedWorks.includes(r.article));
  const workIds = [...new Set(rows.map(r => r.article))].sort();
  const works: StylePayload["works"] = [];
  for (const [i, workId] of workIds.entries()) {
    const sourceRows = rows.filter(r => r.article === workId);
    const chosen = sourceRows.map(r => ({ r, rank: digest([request.splitSeed, workId, r.text]) })).sort((a, b) => a.rank.localeCompare(b.rank)).slice(0, request.maxSentencesPerWork).map(x => x.r);
    const metrics: StyleMetrics[] = [];
    for (const row of chosen) {
      const key = digest([row.text, engine, TEXT_VERSION, METRIC_VERSION]);
      const cached = cache.prepare("SELECT payload FROM syntax_cache WHERE key=?").get(key) as { payload: string } | undefined;
      const measurement = cached ? JSON.parse(cached.payload) as Awaited<ReturnType<typeof measureStyle>> : await measureStyle(row.text, "plain", worker);
      if (digest(measurement.engine) !== digest(engine)) throw new Error("Reference engine drift.");
      if (!cached) cache.prepare("INSERT OR REPLACE INTO syntax_cache VALUES(?,?)").run(key, JSON.stringify(measurement));
      if (measurement.metrics) metrics.push(measurement.metrics);
    }
    const mean = meanMetrics(metrics);
    if (mean) works.push({ workId, sourceIds: [...new Set(sourceRows.map(r => r.sourceId))].sort(), sourcePolicy: "Distinct sources accepted only when all eligible text sets are identical after whitespace normalization; duplicate sentences count once.", sentences: metrics.length, preferred: request.preferredWorks.includes(workId), partition: workPartition(workId, request.splitSeed), metrics: mean });
    if (i % 10 === 0 || i === workIds.length - 1) console.log(JSON.stringify({ completedWorks: i + 1, totalWorks: workIds.length, cachedOrMeasuredSentences: works.reduce((s, w) => s + w.sentences, 0) }));
  }
  const artifact = sealArtifact({ version: "style-artifact-v1", engine, corpusFingerprint: snapshot.reference.fingerprint, request, works,
    missingPreferredWorks: request.preferredWorks.filter(w => !works.some(x => x.workId === w)), excludedAmbiguousWorks: snapshot.ambiguous,
    section: "pooled_unknown", paragraphRhythm: "not_calibrated" });
  writeFileSync(resolve(outputPath), JSON.stringify(artifact, null, 2) + "\n", { flag: "wx", mode: 0o600 });
  const summary = styleSummary(artifact);
  console.log(JSON.stringify({ output: resolve(outputPath), fingerprint: artifact.fingerprint, preferredWorks: summary.preferred.works, domainWorks: summary.domain.works, holdoutWorks: summary.heldOutWorks.length, missingPreferredWorks: summary.missingPreferredWorks }));
} finally { worker.close(); corpus.close(); cache.close(); }
