#!/usr/bin/env node
import { readFileSync, writeFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";
import { structureBlocks, calibrateStructured } from "./structured-corpus.js";

const schema = z.object({ preferredWorks: z.array(z.string().min(1)).max(300), section: z.string().default("unknown"), blocks: z.array(z.object({
  article: z.string().min(1), workId: z.string().min(1), sourceId: z.string().min(1), sourceVersion: z.string().min(1),
  section: z.string(), sectionVerified: z.boolean(), paragraphVerified: z.boolean(), text: z.string().min(1).max(30000),
  format: z.enum(["plain", "markdown", "latex"]), sourceStart: z.number().int().nonnegative(), pagePdf: z.number().int().positive().nullable(),
})).max(5000) });
const [, , source, target] = process.argv;
if (!source || !target) throw new Error("Usage: corpuscribe-calibrate-blocks manifest.json NEW-output.json (never overwrites)");
if (statSync(source).size > 20_000_000) throw new Error("Manifest exceeds 20 MB.");
const input = schema.parse(JSON.parse(readFileSync(source, "utf8")));
const corpus = structureBlocks(input.blocks);
const report = calibrateStructured(corpus, input.preferredWorks, input.section);
writeFileSync(resolve(target), JSON.stringify(report, null, 2) + "\n", { flag: "wx", mode: 0o600 });
console.log(JSON.stringify({ output: resolve(target), fingerprint: report.fingerprint, preferred: report.preferred.works, domain: report.domain.works, ambiguous: report.ambiguousWorks.length }));
