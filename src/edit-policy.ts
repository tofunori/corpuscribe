import { parseText, type TextFormat } from "./text.js";

export const EDIT_POLICY = "Prefer minimal, justified edits unless the user explicitly requests restructuring. First identify a concrete ambiguity, awkward construction or broken logical link; if none needs fixing, retain the original. Preserve effective long sentences, clause connections and paragraph progression. Do not shorten, split, add connectors or repeat technical labels merely to improve a metric. Before presenting a candidate, compare it with the original for naturalness and continuity; explain the benefit of structural changes. Returning the original or only local corrections is a valid outcome. User-requested restructuring takes precedence; do not treat longer sentences as inherently better either.";

export function reviewStructure(original: string, candidate: string, format: TextFormat) {
  return reviewParsedStructure(parseText(original, format),parseText(candidate, format));
}
export function reviewParsedStructure(before:ReturnType<typeof parseText>,after:ReturnType<typeof parseText>){
  const original=before.source, candidate=after.source;
  const changed = original !== candidate;
  return {
    version: "editorial-review-v1", changed,
    counts: { before: { sentences: before.sentences.length, paragraphs: before.paragraphs.length }, after: { sentences: after.sentences.length, paragraphs: after.paragraphs.length } },
    cues: [
      ...(after.sentences.length > before.sentences.length ? ["More sentences: verify that splitting improves clarity without breaking clause connections."] : []),
      ...(after.paragraphs.length !== before.paragraphs.length ? ["Paragraph boundaries changed: justify the effect on the argument's progression."] : []),
    ],
    reviewRequired: changed,
    questions: changed ? ["What concrete problem does each substantive edit solve?", "Have connectors and clause relationships been preserved, rather than simply added or removed?", "Has repeated terminology made the paragraph more mechanical?", "Is this actually more natural than the original, or should some edits be reverted?"] : [],
    verdict: changed ? "host_or_user_comparison_required" : "unchanged_not_a_quality_verdict",
    limitations: "Counts cannot measure coherence, connector adequacy or naturalness; unchanged counts can conceal a worse rewrite. No automatic preference or quality score is inferred.",
  };
}
