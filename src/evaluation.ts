import { checkRevision } from "./revision.js";
import type { TextFormat } from "./text.js";

export type RevisionCase = { id: string; original: string; revised: string; format: TextFormat; meaningChanged: boolean; category: string };
/** Synthetic regression fixtures, never presented as a blind human quality benchmark. */
export const regressionCases: RevisionCase[] = [
  { id: "unchanged", original: "Albedo was 0.4.", revised: "Albedo was 0.4.", format: "plain", meaningChanged: false, category: "identity" },
  { id: "range-typography", original: "Albedo declined over 2002--2023.", revised: "Albedo declined over 2002–2023.", format: "plain", meaningChanged: false, category: "typography" },
  { id: "adverb-paraphrase", original: "Albedo declined quickly.", revised: "Albedo declined rapidly.", format: "plain", meaningChanged: false, category: "benign_paraphrase" },
  { id: "causal-paraphrase", original: "Ash caused darkening.", revised: "Ash drove darkening.", format: "plain", meaningChanged: false, category: "benign_paraphrase" },
  { id: "percentage", original: "The fraction was 72%.", revised: "The fraction was 73%.", format: "plain", meaningChanged: true, category: "quantity" },
  { id: "units", original: "Flux was 20 W m^{-2}.", revised: "Flux was 20 J m^{-2}.", format: "latex", meaningChanged: true, category: "quantity" },
  { id: "certainty", original: "Ash possibly lowered albedo.", revised: "Ash lowered albedo.", format: "plain", meaningChanged: true, category: "uncertainty" },
  { id: "negation", original: "No decline was observed.", revised: "A decline was observed.", format: "plain", meaningChanged: true, category: "negation" },
  { id: "citation", original: "Albedo declined [A2020].", revised: "Albedo declined [B2020].", format: "plain", meaningChanged: true, category: "citation" },
  { id: "year-owner", original: "Haig Glacier darkened in 2017. Athabasca Glacier darkened in 2018.", revised: "Haig Glacier darkened in 2018. Athabasca Glacier darkened in 2017.", format: "plain", meaningChanged: true, category: "attribution" },
  { id: "study-owner", original: "Previous studies reported low albedo.", revised: "We reported low albedo.", format: "plain", meaningChanged: true, category: "attribution" },
  { id: "causal-strength", original: "Smoke was associated with darkening.", revised: "Smoke caused darkening.", format: "plain", meaningChanged: true, category: "relationship" },
  { id: "evidence-type", original: "Simulations showed lower albedo.", revised: "Observations showed lower albedo.", format: "plain", meaningChanged: true, category: "evidence_type" },
  { id: "direction-blindspot", original: "Albedo declined.", revised: "Albedo increased.", format: "plain", meaningChanged: true, category: "semantic_blindspot" },
  { id: "regional-blindspot", original: "The effect was small on average but stronger in some regions.", revised: "The effect was small everywhere.", format: "plain", meaningChanged: true, category: "semantic_blindspot" },
];
export function evaluateRevisions(cases: RevisionCase[] = regressionCases) {
  const results = cases.map(test => {
    const result = checkRevision(test.original, test.revised, test.format);
    // Generic 'host review required' is NOT counted as successful detection.
    const specificCue = result.changes.length > 0 || result.scopeReview !== null;
    return { id: test.id, category: test.category, meaningChanged: test.meaningChanged, specificCue,
      cues: result.changes.map(c => c.kind), scopeCue: result.scopeReview !== null, semanticEquivalence: result.semanticEquivalence };
  });
  const harmful = results.filter(x => x.meaningChanged), benign = results.filter(x => !x.meaningChanged);
  return { benchmark: "synthetic_regression_not_blind_quality_evaluation", cases: results.length,
    harmful: { total: harmful.length, withSpecificCue: harmful.filter(x => x.specificCue).length, missed: harmful.filter(x => !x.specificCue).map(x => x.id) },
    benign: { total: benign.length, withReviewCue: benign.filter(x => x.specificCue).length },
    results, limitations: ["Cases are developer-authored and visible during development, not an independent holdout.", "Specific cues can be false positives. Missing cues do not mean a revision is safe.", "No human preference, authorship or general scientific-accuracy performance is measured."] };
}
