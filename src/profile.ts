import { vocabulary } from "./editorial-rules.js";
import { digest } from "./text.js";
import { EDIT_POLICY } from "./edit-policy.js";

/** Rules imported, not the incompatible historical numerical calibration. */
export const naturalProfile = {
  id: "thesis-natural", version: "1.3.0", language: "en",
  editingPolicy: EDIT_POLICY,
  origin: "registre-naturel editorial rules, synchronized with Chapter 1 AGENTS.md on 2026-12-17; user preferences take priority",
  calibration: "Historical 12-article statistics are not imported. Live reference metrics are descriptive, not targets.",
  priority: ["scientific fidelity and explicit current request", "project vocabulary preferences", "editorial profile", "corpus distributions"],
  rules: [
    "Preserve quantities, units, citations, negation, uncertainty scope and links between entities and measurements.",
    "Distinguish the present study's results from cited studies; do not turn association into causation.",
    "Use concrete subjects and direct verbs. Reconstruct heavy sentences instead of swapping synonyms.",
    "Vary openings where useful; do not force variation, sentence-length quotas or connectors into every paragraph.",
    ...vocabulary,
    "Apply these rules to prose, headings, captions, tables and supplements. Preserve quotations, publication titles and official names. Review ambiguous matches in context.",
    "In methods prefer data, variables and physical processes as subjects. Keep we for author choices when clear, including mid-sentence. Avoid consecutive We openings, repeated infinitives and forced passive voice.",
    "Review transitions with adjacent paragraphs. Integrate methodological details and caveats with their scientific argument. Avoid isolated fragments and orphan conclusions.",
    "Check changed wording via corpus_search in the relevant section and inspect examples in context. Mark unsupported wording as brouillon. Corpus usage cannot validate scientific claims.",
    "Use significant/significantly only with a supported statistical-test meaning.",
    "Use we for what this study did or found, not for results from other studies; no per-paragraph quota.",
    "Retain may, might, could, suggests, indicates and likely with their original scope.",
    "Never replace technical terms just because they are uncommon or appear in a generic banned-word list.",
    "Use modelled and analyzed consistently unless the user specifies another convention.",
    "Avoid stock conclusions such as these findings highlight, trailing LLM-style participial tails (', making ...', ', highlighting ...'), and domain-absent LLM tells (delve, pivotal, paradigm shift, seamless, myriad). Do not copy corpus sentences into the manuscript.",
    "Frames such as Compared with [reference] or Previous studies reported [finding] are optional and require factual support.",
    "Inspect vague literature attributions that lack a citation in the same sentence; do not invent a source or replace a supported attribution.",
    "Remove standalone evaluations only when they add no data, mechanism, comparison or concrete implication.",
    "Inspect explicit paraphrase markers for repeated claims; retain genuine clarification that adds information.",
    "Keep one label for the same construct and preserve distinctions among study populations, associations and evidence types.",
  ],
  semanticChecklist: ["Who makes each claim?", "Which quantity belongs to which entity, region and period?", "What is observed versus modelled?", "Were negation, causal strength or uncertainty scope changed?", "Does each citation still support the adjacent claim?"],
} as const;
export const PROFILE_HASH = digest(naturalProfile);
