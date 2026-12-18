#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { QuebecoisCorpus } from "./quebecois.js";

const index = process.argv.indexOf("--database");
const path = index >= 0 ? process.argv[index + 1] : process.env.CORPUSCRIBE_QC_DB;
if (!path) throw new Error("Pass --database /absolute/path/to/quebecois-pilot.sqlite or set CORPUSCRIBE_QC_DB.");
const corpus = new QuebecoisCorpus(path);
const server = new McpServer({ name: "corpuscribe-fr-qc", version: "0.2.1" }, {
  instructions: "French scientific-corpus retrieval pilot. Keep source text exact. Legacy sentences have JSONL-line provenance, without verified PDF pages. Candidate PDF blocks are unreviewed and excluded from reference counts. Frequencies do not validate meaning. Any available Jev pilot labels are estimates with source provenance; they do not certify prose, scientific truth or calibrated confidence. French writing diagnostics are unavailable. Never apply the English Corpuscribe style profile to these results.",
});
const result = (value: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(value) }] });
const selection = {
  genre: z.enum(["article", "these", "memoire", "financement", "rapport"]).optional(),
  section: z.string().min(1).max(80).optional(),
  group: z.enum(["historical", "recent", "archive"]).optional(),
};
const matchMode = z.enum(["whole_phrase", "substring", "raw_substring"]).default("whole_phrase");
server.registerTool("qc_corpus_status", { description: "Coverage, provenance limits and separate candidate counts for the French retrieval pilot.", inputSchema: z.object({}) },
  async () => result(corpus.status()));
server.registerTool("qc_corpus_search", {
  description: "Find exact original French sentences with document, genre, section and JSONL line/hash provenance. Filters restrict both counts and examples. New PDF candidates remain excluded.",
  inputSchema: z.object({ query: z.string().min(1).max(200), limit: z.number().int().min(1).max(50).default(3), matchMode, ...selection }).strict(),
}, async ({ query, limit, matchMode, ...filters }) => result(corpus.search(query, filters, limit, matchMode)));
server.registerTool("qc_terminology_compare", {
  description: "Compare proposed French expressions in the same selected genre/section, with exact source examples. These are sentence counts and do not establish equivalent meaning.",
  inputSchema: z.object({ terms: z.array(z.string().min(1).max(200)).min(2).max(12), exampleLimit: z.number().int().min(0).max(5).default(3), matchMode, ...selection }).strict(),
}, async ({ terms, exampleLimit, matchMode, ...filters }) => result(corpus.compare(terms, filters, exampleLimit, matchMode)));
server.registerTool("qc_candidates", {
  description: "Inspect newly discovered documents, inclusion evidence and unresolved checks. All candidate records are excluded from the legacy reference, including admissible-looking notices.",
  inputSchema: z.object({ limit: z.number().int().min(1).max(50).default(20), offset: z.number().int().min(0).default(0) }),
}, async ({ limit, offset }) => result(corpus.candidates(limit, offset)));
server.registerTool("qc_source_get", {
  description: "Read an exact indexed sentence or a pending PDF layout block by its identifier. PDF blocks have page and bounding box provenance but are not verified paragraphs or reference sentences.",
  inputSchema: z.object({ id: z.string().min(1).max(250) }),
}, async ({ id }) => result(corpus.source(id)));
server.registerTool("qc_pending_search", {
  description: "Search newly selected French article PDFs while extraction review is pending. Results are extracted blocks with physical PDF pages and provenance, excluded from reference frequencies. Consult qc_corpus_status for Jev coverage and qc_jev_search for classified targets.",
  inputSchema: z.object({query: z.string().min(1).max(200), limit: z.number().int().min(1).max(20).default(3), matchMode,
    genre: selection.genre.default("article"), group: selection.group }).strict(),
}, async ({ query, limit, matchMode, ...filters }) => result(corpus.pendingSearch(query, filters, limit, matchMode)));
server.registerTool("qc_jev_get", {
  description: "Read one completed pilot Jev annotation by target identifier, with exact target, source and four estimated dimensions. Pilot labels never add reference sentences or validate scientific truth.",
  inputSchema: z.object({id:z.string().min(1).max(300)}).strict(),
}, async ({id}) => result(corpus.jevGet(id)));
server.registerTool("qc_jev_search", {
  description:"Find source-linked French examples by estimated rhetorical function, posture, extraction quality or attribution. These are provisional Jev targets, not calibrated writing references or scientific validation.",
  inputSchema:z.object({query:z.string().min(1).max(200).optional(),
    role:z.enum(["contexte","objectif","methode","resultat","comparaison","interpretation","limite","conclusion","transition","mixte","indetermine"]).optional(),
    posture:z.enum(["descriptive","association","causalite_affirmee","hypothese_condition","limitation","mixte","indetermine"]).optional(),
    qualite:z.enum(["prose","legende","table_biblio","fragment","indetermine"]).optional(),
    attribution:z.enum(["etude","travaux_cites","generale","mixte","indetermine"]).optional(),
    minimumProbability:z.number().min(0).max(1).default(0).describe("Minimum choice probability for explicitly selected dimensions only; no effect when no choice filter is supplied."),limit:z.number().int().min(1).max(20).default(3)}).strict(),
}, async({query,limit,...filters})=>result(corpus.jevSearch(query,filters,limit)));
await server.connect(new StdioServerTransport());
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => { corpus.close(); process.exit(0); });
