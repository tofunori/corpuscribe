/** Search normalization is not a transformation of quoted source text. */
export type MatchMode = "whole_phrase" | "substring" | "raw_substring";
export const MATCH_VERSION = "normalized-phrase-v1";
export function normalizeSearch(text: string): string {
  return text.replace(/\s+/gu, " ").trim().toLowerCase();
}
export function lexicalMatcher(query: string, mode: MatchMode = "whole_phrase", inputIsNormalized = false) {
  if (!["whole_phrase", "substring", "raw_substring"].includes(mode)) throw new Error("Unknown match mode.");
  const needle = mode === "raw_substring" ? query.toLowerCase() : normalizeSearch(query);
  if (!needle.trim()) throw new Error("Search query must contain non-whitespace text.");
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])`, "u");
  return (text: string) => {
    const haystack = mode === "raw_substring" ? text.toLowerCase() : inputIsNormalized ? text : normalizeSearch(text);
    return mode === "whole_phrase" ? pattern.test(haystack) : haystack.includes(needle);
  };
}
