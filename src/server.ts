#!/usr/bin/env node
import {writingView,sectionView} from "./lite.js";
import {orderInput,orderReview} from "./progression.js";
import { Preferences, comparisonInput, requestAnswers } from "./preferences.js";
import { auditInput, auditSection } from "./semantic-flow.js";
import { NatureProfile, sections as natureSections, selectNature } from "./nature-profile.js";
import { DecisionFlow, flowFilters } from "./decision-flow.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { CorpusDatabase, type SentenceResult } from "./database.js";
import { ScientificDiagnostics } from "./diagnostics.js";
import { Corrections, loadCorrections } from "./corrections.js";
import { WritingAssistant } from "./writing.js";
import { LinguisticWorker } from "./linguistics.js";
import { loadStyleArtifact, measureStyle, compareStyle } from "./style-calibration.js";
import { localRuntime } from "./runtime-config.js";
import { HOST_INSTRUCTIONS, registerWritingPrompt } from "./host-adapter.js";
import { EDIT_POLICY } from "./edit-policy.js";
import { SectionCorpus } from "./section-corpus.js";
import { MATCH_VERSION } from "./lexical.js";

function databasePath(): string {
  const argumentIndex = process.argv.indexOf("--database");
  const fromArgument = argumentIndex >= 0 ? process.argv[argumentIndex + 1] : undefined;
  const path = fromArgument ?? process.env.CORPUSCRIBE_DB;
  if (!path) {
    throw new Error("Set CORPUSCRIBE_DB or pass --database /absolute/path/to/linguistic.sqlite");
  }
  return path;
}

function result(value: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(value) }],
  };
}

function compactSentence(row: SentenceResult) {
  return { article: row.article, pagePdf: row.pagePdf, sourceId: row.sourceId, ...(row.sourceUrl ? {sourceUrl:row.sourceUrl,paragraphId:row.paragraphId} : {}), text: row.text };
}

const rhetoricalFilter = z.object({
  label: z.string().min(1).describe("Jev label, for example certainty or estimated"),
  choice: z.string().min(1).describe("Required choice, for example possible or present"),
  minProbability: z.number().min(0).max(1).default(0.5),
});

const selectedDatabase = databasePath();
const runtime = localRuntime(selectedDatabase);
const corpus = new CorpusDatabase(selectedDatabase);
const diagnostics = new ScientificDiagnostics(corpus);
const stylePath = process.env.CORPUSCRIBE_STYLE_PROFILE ?? runtime?.styleProfile;
const styleArtifact = stylePath ? loadStyleArtifact(stylePath) : undefined;
const sections = new SectionCorpus(process.env.CORPUSCRIBE_SECTION_CORPUS ?? runtime?.sectionCorpus);
const nature = runtime?.natureProfile ? new NatureProfile(runtime.natureProfile) : undefined;
const journalOption = z.enum(["auto","nature-geoscience","legacy"]).default("auto")
  .describe("With a named section, auto uses the configured Nature Geoscience profile for its five sections. Legacy selects redaction-article. Without a section, auto uses the main corpus.");
const preferences = runtime?.preferences ? Preferences.load(runtime.preferences) : undefined;
const writing = new WritingAssistant(corpus, Date.now, 30 * 60 * 1000, 32, styleArtifact, sections,
  new Corrections(runtime?.corrections ? loadCorrections(runtime.corrections) : []), nature, preferences);
const pythonPath = process.env.CORPUSCRIBE_PYTHON ?? runtime?.python;
const linguistics = pythonPath ? new LinguisticWorker(pythonPath) : null;
const server = new McpServer({ name: "corpuscribe", version: "0.2.1" }, { instructions: HOST_INSTRUCTIONS + " " + EDIT_POLICY });
const matchMode = z.enum(["whole_phrase", "substring", "raw_substring"]).default("whole_phrase");
const sectionName = z.enum(["abstract", "introduction", "intro", "methods", "results", "discussion", "conclusion", "results_discussion", "unknown"]);
registerWritingPrompt(server);

if(preferences)server.registerTool("preference_review",{
 description:"Compare two English drafts on flow, scientific precision, vocabulary and structure. Local diagnostic by default. Only with explicit authorization, sendToGoogle=true sends drafts, context and up to four private precedent excerpts to Gemini twice, with reversed order. isolateUnstable optionally adds two single-draft calls only for order-sensitive dimensions. princeton=true adds two advisory readings of the drafts and context only. These signals never replace the initial verdict. No manuscript edits. Treat unstable results as unresolved.",
 inputSchema:comparisonInput.shape
},async input=>result(await preferences.compare(input)));

server.registerTool("reasoning_review",{
 description:"Compare the order of information in two plain English drafts. Returns local rhetorical steps and dependencies. Only with explicit authorization, sendToGoogle=true sends both drafts and context to Gemini twice in opposite orders. Combined verdict checks local and semantic evidence. With verifyDisagreements=true allow two additional blind readings for ambiguous cases. princeton=true adds two advisory readings, never changing combined.verdict. Opposing votes require human review. No automatic revision.",
 inputSchema:orderInput.shape
},async input=>result({
 ...await orderReview(input,body=>{
   const key=process.env.GEMINI_API_KEY;
   if(!key?.trim())throw Error("Missing GEMINI_API_KEY");
   return requestAnswers(body,key);
 })}));
server.registerTool("semantic_flow", {
  description: "Audit mode groups findings by passage. includeAll=true returns raw decisions. mode=presubmission requests the optional Princeton checks. Preview a semantic review of one complete ordered English prose section with headings. Only with explicit user authorization for Gemini, sendToGoogle=true transmits that section to Google Decision 2 for joint previous–current–next sentence triplets, adjacent links, possible orphans, argument progression and connector fit. princeton=true adds a separate argument review and targeted verification (up to two more calls on that section). Author preferences take priority. Requires GEMINI_API_KEY. Default is offline preview. No automatic edits.",
  inputSchema:auditInput.shape
},async input=>result(sectionView(await auditSection(input),input.includeAll)));

if(nature)server.registerTool("nature_profile", {
  description: "Read article-balanced Nature Geoscience style, evidence, limitations and editorial guidance for one section or all five. Use corpus_search with the same section for sourced examples.",
  inputSchema: {section:z.enum(natureSections).optional()}
},async ({section})=>result(section?nature.report(section):natureSections.map(s=>nature.report(s))));

const decisionFlow = runtime?.decisionFlow ? new DecisionFlow(runtime.decisionFlow,nature) : undefined;
if (decisionFlow) {
  server.registerTool("corpus_flow", {
    description: "Read cached Gemini Decision 2 paragraph fluency, sentence transitions and possible orphan sentences. Search by DOI, exact substring, corpus sentence ID or relation. Use collection=nature100 for the Nature Geoscience HTML extension. Filter by profileSection for the five journal functions, exact sectionTitle for publisher headings, paragraph role or incoming transition. Returns complete candidate passages. No upload. Use corpus_search separately to verify wording.",
    inputSchema: flowFilters.shape
  }, async input => result(decisionFlow.search(input)));
  process.once("exit", () => decisionFlow.close());
}

server.registerTool(
  "corpus_status",
  {
    description: "Return corpus coverage and synchronized Jev label counts. Use for coverage questions; not required before searches or comparisons.",
    inputSchema: z.object({}),
  },
  async () => result(corpus.status()),
);

server.registerTool(
  "corpus_search",
  {
    description: "Find original sourced sentences using normalized whole-phrase matching by default. Returns examples with explicit search mode and coverage. Use a named section for the configured journal reference. Select journal=legacy for redaction-article. Never pool counts. No stemming or semantic search.",
    inputSchema: z.object({
      query: z.string().min(1),
      limit: z.number().int().min(1).max(50).default(3),
      compact: z.boolean().default(true).describe("Return only source, article, page and text. False includes internal identifiers and title."),
      rhetoricalFilters: z.array(rhetoricalFilter).max(8).default([]),
      matchMode,
      journal:journalOption, section: sectionName.default("unknown"),
    }),
  },
  async ({ query, limit, rhetoricalFilters, compact, matchMode, section, journal }) => {
    const profile = selectNature(journal,section,nature);
    if(profile){
      if(rhetoricalFilters.length)throw Error("Jev filters cannot be applied to Nature Geoscience.");
      return result({corpus:"nature-geoscience",...profile.search(query,section,limit,matchMode)});
    }
    if (section !== "unknown") {
      if (rhetoricalFilters.length) throw new Error("Main-corpus Jev filters cannot be applied to redaction-article.");
      return result({ corpus: "redaction-article", ...sections.search(query, section, limit, matchMode) });
    }
    return corpus.db.transaction(() => {
      const coverage = corpus.coverage(rhetoricalFilters);
      const rows = corpus.search(query, limit, rhetoricalFilters, matchMode);
      return result({ corpus: "main", matchMode, matchVersion: MATCH_VERSION, coverage, examples: compact ? rows.map(compactSentence) : rows });
    })();
  },
);

server.registerTool(
  "terminology_compare",
  {
    description: "For alternative wording, supply the original and candidate formulations together in ONE call. Returns matching sentence counts, article counts and sourced examples for each; optional Jev filters apply to both counts and examples. Candidates are supplied by the assistant, not generated by this tool. Frequency does not establish equivalent meaning.",
    inputSchema: z.object({
      terms: z.array(z.string().min(1)).min(2).max(12),
      rhetoricalFilters: z.array(rhetoricalFilter).max(8).default([]),
      exampleLimit: z.number().int().min(0).max(5).default(3),
      compact: z.boolean().default(true),
      matchMode,
      journal:journalOption, section: sectionName.default("unknown"),
    }),
  },
  async ({ terms, rhetoricalFilters, exampleLimit, compact, matchMode, section, journal }) => {
    const profile = selectNature(journal,section,nature);
    if(profile){
      if(rhetoricalFilters.length)throw Error("Jev filters cannot be applied to Nature Geoscience.");
      return result(terms.map(term=>({term,corpus:"nature-geoscience",...profile.search(term,section,exampleLimit,matchMode)})));
    }
    if (section !== "unknown") {
      if (rhetoricalFilters.length) throw new Error("Main-corpus Jev filters cannot be applied to redaction-article.");
      return result(terms.map(term => {
        const report = sections.search(term, section, Math.max(1, exampleLimit), matchMode);
        return { term, corpus: "redaction-article", ...report, examples: exampleLimit === 0 ? [] : report.examples };
      }));
    }
    return corpus.db.transaction(() => {
      const rows = corpus.compareTerms(terms, rhetoricalFilters, exampleLimit, matchMode);
      return result(compact ? rows.map(row => ({ ...row, examples: row.examples.map(compactSentence) })) : rows);
    })();
  },
);

const transport = new StdioServerTransport();
server.registerTool("writing_diagnose", {
  description: "Inspect English scientific prose against an article-balanced corpus length reference. Returns sourced examples, repeated openings and optional before/after inventories of numbers, citations and uncertainty words. No authorship score, semantic validation or automatic rewriting. Optional Jev filters select reference sentences under the active schema; no model calls.",
  inputSchema: z.object({
    text: z.string().min(1).max(30000),
    original: z.string().max(30000).optional(),
    referenceArticles: z.array(z.string().min(1)).max(300).default([]).describe("Optional exact article identifiers for a chosen style reference; empty uses all eligible articles."),
    rhetoricalFilters: z.array(rhetoricalFilter).max(8).default([]),
  }),
}, async ({ text, original, rhetoricalFilters, referenceArticles }) => result(diagnostics.analyze(text, rhetoricalFilters, original, referenceArticles)));
server.registerTool("writing_assist", {
  description: "Lightweight local writing mode. Read summary and all scientific guards. detailed=true adds raw cues, syntax and triplets. Scientific writing with thesis-natural preferences and an optional section-specific Nature Geoscience reference. First prepare the original, then rewrite in the host model and check the full candidate with the returned snapshotId. Local sourced retrieval and mechanical checks only; never certifies semantic equivalence. Snapshot expires after 30 minutes or server restart.",
  inputSchema: z.object({
    detailed:z.boolean().default(false), phase: z.enum(["prepare", "check"]), text: z.string().min(1).max(30000),
    snapshotId: z.string().uuid().optional(), format: z.enum(["plain", "markdown", "latex"]).default("plain"),
    previousParagraph: z.string().max(10000).optional(), nextParagraph: z.string().max(10000).optional(),
    intent: z.string().max(2000).optional(), context: z.string().max(10000).optional(),
    journal:journalOption, section: sectionName.default("unknown"),
    referenceArticles: z.array(z.string().min(1)).max(300).default([]),
    rhetoricalFilters: z.array(rhetoricalFilter).max(8).default([]),
    queries: z.array(z.string().min(1).max(200)).max(4).optional(),
  }),
}, async input => {
  if (input.phase === "check" && !input.snapshotId) throw new Error("check requires the snapshotId returned by prepare.");
  const report = input.phase === "prepare" ? writing.prepare(input) : writing.check(input.snapshotId!, input.text);
  let syntax: unknown = { available: false, reason: "Optional local Python engine not configured; lexical diagnostics remain available." };
  if (linguistics && input.detailed) {
    try {
      const measured = await measureStyle(input.text, report.analysis.format, linguistics);
      syntax = { ...measured, comparison: report.task.section !== "unknown"
        ? { comparable: false, reason: "The frozen syntax profile is pooled, not section-calibrated; use the separate lexical section reference." }
        : styleArtifact ? compareStyle(styleArtifact, measured) : { comparable: false, reason: "No frozen syntax reference configured." } };
    }
    catch { syntax = { available: false, reason: "Local syntax engine unavailable. No semantic or POS analysis claimed; no automatic install or download." }; }
  }
  const flowReference = decisionFlow ? {
    tool: "corpus_flow", ...decisionFlow.summary,
    guidance: "For transition and fluency reviews, retrieve relevant paragraphs by query or relation. Read the full passage. For journal examples, retrieve the exact paragraphId from the frozen reference with pid. Keep pooled counts separate. The draft itself has not been sent to Gemini."
  } : undefined;
  return result({ ...writingView(report,input.detailed), ...(input.detailed?{syntax}:{}), flowReference });
});
await server.connect(transport);

process.on("SIGINT", () => {
  linguistics?.close();
  corpus.close();
  process.exit(0);
});
