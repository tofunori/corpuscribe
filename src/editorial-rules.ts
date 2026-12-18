import type { parseText } from "./text.js";

// The profile and the scanner share the same vocabulary decisions.
const rules: [RegExp, string, "avoid" | "review"][] = [
  [/\blies\b/gi, "Avoid the verb lies.", "avoid"],
  [/\boccur(?:s|red|ring|rences?)?\b/gi, "Avoid occur and occurrence in all forms. Name the event or process.", "avoid"],
  [/\bestimat(?:e[sd]?|ing|ions?)\b/gi, "Avoid estimate and estimation in all forms. Distinguish observations, calculations and predictions.", "avoid"],
  [/\bcompris(?:e[sd]?|ing)\b/gi, "Avoid comprise in all forms. Consider include, combine or consist of.", "avoid"],
  [/\baccount(?:s|ed|ing)?\b/gi, "Avoid account in all forms. Specify contribution, explanation or adjustment.", "avoid"],
  [/\b(?:re)?comput(?:e[sd]?|ing)\b/gi, "Avoid compute and recompute in all verb forms. Consider calculate, derive or evaluate.", "avoid"],
  [/\bretain(?:s|ed|ing)?\b/gi, "Avoid retain in all verb forms. State which observations qualify or what is kept.", "avoid"],
  [/\beligib(?:le|ility)\b/gi, "Avoid eligible and eligibility. Describe the observation threshold.", "avoid"],
  [/\bannual\s+(?:pixel|glacier|pixel\/glacier)\s+records\b/gi, "Use annual pixel or glacier observations instead of annual records for these units.", "avoid"],
  [/\bstem(?:s|med|ming)?\b/gi, "Avoid stem as a verb. Consider comes from or reflects.", "review"],
  [/\bshares?\b/gi, "Avoid the noun share for a proportion. Preserve the verb.", "review"],
  [/\bresulting\b/gi, "Avoid adjectival resulting. Check its grammatical role.", "review"],
  [/\bunder\s+(?:(?:the|a|an|this|that|our|each|alternative|regional|linear|bayesian|same|different)\s+){0,4}(?:models?|regressions?|variants?)\b/gi, "Prefer with for a model, regression or variant. Preserve physical uses of under.", "review"],
  [/\bacross\b/gi, "Prefer for to across only if equivalent. Preserve comparisons, spatial extent and averaging over groups.", "review"],
  [/\b(?:hereafter|referred\s+to\s+as|whereas|exogenous|nevertheless|conversely|constitutes|in\s+turn|indeed|prior\s+to|pronounced)\b/gi, "Avoid overly formal wording when a direct alternative preserves meaning.", "review"],
  [/\b(?:color(?:s|ed|ing)?|center(?:ed|ing)|model(?:ed|ing)|analys(?:e[sd]?|ing)|standardis(?:e[sd]?|ing))\b/gi, "Use Canadian spelling including colour, centred, modelled, analyze and standardize.", "review"],
];

export const vocabulary = rules.map(([, message]) => message);
// Suppress only unambiguous uses. Other senses remain available for review.
function contextualException(text:string,m:RegExpMatchArray){
  const left=text.slice(Math.max(0,m.index!-100),m.index);
  const right=text.slice(m.index!+m[0].length,m.index!+m[0].length+80);
  switch(m[0].toLowerCase()){
    case "analyses":
      return /\b(?:sensitivity|statistical|regional|additional|our|these|the|previous|further|similar|independent|all)\s+$/i.test(left)
        || /^\s+(?:are|were|show|indicate|suggest|of|confirm|reveal)\b/i.test(right);
    case "modeling":
      return /\bGlobal\s+$/.test(left)&&/^\s+and\s+Assimilation\s+Office\b/.test(right);
    case "share": case "shares":
      return /^\s+(?:a|an|the same|their|one|common)\b/i.test(right)
        && !/\b(?:the|a|its|their|our|percentage|relative|larger|smaller)\s+$/i.test(left);
    case "across":
      return /^\s+(?:the |a |an )?(?:valley|watershed|divide|ridge|basin|transect|plateau|continent|ocean|Arctic|Antarctica|Greenland)\b/i.test(right);
    default:return false;
  }
}
export function editorialScan(parsed: ReturnType<typeof parseText>) {
  // Include headings for vocabulary only, keeping sentence statistics unchanged.
  const chars = parsed.analysis.split("");
  for (const span of parsed.excluded) {
    if (span.kind !== "section_boundary") continue;
    for (let i = span.start; i < span.end; i++) chars[i] = parsed.source[i];
  }
  if (parsed.format === "latex") {
    const protectedText = /\\(?:label|ref|pageref|url|cite\w*)\{[^}]*\}|\\begin\{thebibliography\}[\s\S]*?\\end\{thebibliography\}|\\[a-zA-Z]+\*?/g;
    for (const m of parsed.source.matchAll(protectedText)) chars.fill(" ", m.index, m.index + m[0].length);
  }
  const text = chars.join("").replace(/~/g, " ");
  const alerts = rules.flatMap(([pattern, message, mode]) =>
    Array.from(text.matchAll(pattern)).filter(m=>mode==="avoid"||!contextualException(text,m)).map(m => ({
      kind: mode === "avoid" ? "project_vocabulary_preference" : "contextual_wording_review",
      start: m.index, end: m.index + m[0].length, message,
    })));
  return { text, alerts: alerts.sort((a, b) => a.start - b.start) };
}
