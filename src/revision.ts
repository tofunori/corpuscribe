import { parseText, type TextFormat } from "./text.js";

export const REVISION_VERSION = "scientific-guards-v3";
const semanticMarkers = {
  relationship: /\b(?:associat(?:ed|ion|ions)\s+with|correlat(?:ed|es|ion)\s+with|related\s+to|caus(?:e|es|ed|ing|al)|driv(?:e|es|en)|drove|due\s+to|attribut(?:ed|able)\s+to|result(?:s|ed|ing)?\s+(?:in|from))\b/gi,
  evidence_type: /\b(?:observ(?:e|ed|es|ation|ations)|measur(?:ed|ement|ements)|simulat(?:ed|ion|ions)|model(?:led|ed)|estimat(?:ed|e|es))\b/gi,
};

// Category equivalence only reduces lexical noise; these are not semantic judgments.
const reviewMarkers = {
  trend_direction: [
    ["increase", /\b(?:increas(?:e|es|ed|ing)|ris(?:e|es|ing)|rose|risen|higher|rais(?:e|es|ed|ing))\b/gi],
    ["decrease", /\b(?:decreas(?:e|es|ed|ing)|declin(?:e|es|ed|ing)|fall(?:s|ing)?|fell|fallen|lower(?:s|ed|ing)?|reduc(?:e|es|ed|ing))\b/gi],
    ["darken", /\b(?:darken(?:s|ed|ing)?|darker)\b/gi],
    ["brighten", /\b(?:brighten(?:s|ed|ing)?|brighter)\b/gi],
  ],
  spatial_scope: [
    ["average", /\b(?:on average|averaged|mean|average)\b/gi],
    ["subset", /\b(?:some|few|certain|selected|several|subset|locally|local)\b/gi],
    ["universal", /\b(?:all|every|everywhere|throughout|uniform(?:ly)?|entire)\b/gi],
    ["heterogeneity", /\b(?:heterogene(?:ity|ous)|spatial(?:ly)?|regional(?:ly)?|regions?|catchments?|sites?)\b/gi],
  ],
  temporal_scope: [
    ["before", /\b(?:before|prior to|preceding)\b/gi],
    ["after", /\b(?:after|following|subsequent(?:ly)?)\b/gi],
    ["during", /\b(?:during|concurrent(?:ly)?)\b/gi],
    ["winter", /\bwinters?\b/gi], ["summer", /\bsummers?\b/gi],
    ["spring", /\bsprings?\b/gi], ["autumn", /\b(?:autumns?|fall season)\b/gi],
    ["annual", /\b(?:annual(?:ly)?|interannual|yearly)\b/gi],
    ["persistent", /\b(?:persistent(?:ly)?|always|year-round)\b/gi],
  ],
  quantity_interpretation: [
    ["percentage_points", /\bpercentage points?\b/gi],
    ["relative", /\brelative(?:ly)?\b/gi],
    ["absolute", /\babsolute(?:ly)?\b/gi],
  ],
} satisfies Record<string, [string, RegExp][]>;

function categoryMarkers(text: string, patterns: [string, RegExp][]) {
  return patterns.flatMap(([category, pattern]) => [...text.matchAll(new RegExp(pattern.source, pattern.flags))].map(() => category)).sort();
}

export function checkRevision(original: string, revised: string, format: TextFormat) {
  return checkParsedRevision(parseText(original, format),parseText(revised, format));
}
export function checkParsedRevision(before:ReturnType<typeof parseText>,after:ReturnType<typeof parseText>){
  const original=before.source, revised=after.source;
  const changes: { kind: string; before: string[]; after: string[]; level: string }[] = [];
  const normal = (s: string) => s.replace(/\\%/g, "%").replace(/--|—/g, "–").replace(/\s+/g, " ").trim();
  for (const kind of ["quantity", "citation", "uncertainty", "negation", "math"]) {
    const a = before.protectedSpans.filter(x => x.kind === kind).map(x => normal(x.text)).sort();
    const b = after.protectedSpans.filter(x => x.kind === kind).map(x => normal(x.text)).sort();
    if (JSON.stringify(a) !== JSON.stringify(b)) changes.push({ kind, before: a, after: b, level: "mechanical_change_requires_review" });
  }
  for (const [kind, pattern] of Object.entries(semanticMarkers)) {
    const markers = (text: string) => [...text.matchAll(new RegExp(pattern.source, pattern.flags))].map(m => m[0].toLowerCase().replace(/\s+/g, " ")).sort();
    const a = markers(before.semantic), b = markers(after.semantic);
    if (JSON.stringify(a) !== JSON.stringify(b)) changes.push({ kind, before: a, after: b, level: "lexical_semantic_cue_requires_review" });
  }
  for (const [kind, patterns] of Object.entries(reviewMarkers)) {
    const a = categoryMarkers(before.semantic, patterns), b = categoryMarkers(after.semantic, patterns);
    if (JSON.stringify(a) !== JSON.stringify(b)) changes.push({ kind, before: a, after: b, level: "lexical_scope_cue_requires_review" });
  }
  // Clause/sentence association signatures are conservative review cues, not semantic proofs.
  const associations = (parsed: typeof before) => parsed.sentences.map(s => {
    const spans = parsed.protectedSpans.filter(x => x.start >= s.start && x.start < s.end);
    const entities = s.text.match(/\b[A-Z][a-z]+(?:[-–][A-Z][a-z]+)?(?:\s+[A-Z][a-z]+)*/g) ?? [];
    return JSON.stringify({ quantities: spans.filter(x => x.kind === "quantity").map(x => normal(x.text)),
      citations: spans.filter(x => x.kind === "citation").map(x => normal(x.text)).sort(),
      directionAndScope: Object.fromEntries(Object.entries(reviewMarkers).map(([kind, patterns]) => [kind, categoryMarkers(s.analysis, patterns)])),
      qualifiers: spans.filter(x => ["negation", "uncertainty"].includes(x.kind)).map(x => normal(x.text)).sort(),
      entities: entities.sort(), cited: /\[[^\]]+\]|\\cite|\bprevious studies\b|\bet al\./i.test(s.text), own: /\b(?:we|our)\b/i.test(s.text) });
  }).sort();
  const scopeChanged = JSON.stringify(associations(before)) !== JSON.stringify(associations(after));
  return { revisionVersion: REVISION_VERSION, changes, scopeReview: scopeChanged ? "Sentence-level association signatures differ; inspect attribution, entity-value links and uncertainty scope. Reordering or splitting can also trigger this cue." : null,
    semanticEquivalence: "not_established", humanOrHostReviewRequired: original !== revised,
    limitations: ["Inventories are lexical checks, not scientific validation. Direction, scope and evidence markers are incomplete and may flag harmless paraphrases.", "Sentence signatures and quantity order cannot resolve clauses, coreference, paraphrases or citation support. Unchanged signatures do not imply equivalent meaning."] };
}
