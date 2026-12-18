import { createHash } from "node:crypto";

export const TEXT_VERSION = "source-spans-v1";
export type TextFormat = "plain" | "markdown" | "latex";
export type Span = { start: number; end: number; text: string };
export type ProtectedSpan = Span & { kind: string };
export const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const segmenter = new Intl.Segmenter("en", { granularity: "sentence" });

/** Mask, never delete: all offsets are UTF-16 offsets into the original input. */
export function parseText(source: string, format: TextFormat = "plain") {
  if (!source.trim() || source.length > 30000) throw new Error("Provide 1–30000 characters.");
  if (!["plain", "markdown", "latex"].includes(format)) throw new Error("Unknown text format.");
  let analysis = source;
  const excluded: ProtectedSpan[] = [];
  const mask = (pattern: RegExp, kind: string) => {
    analysis = analysis.replace(pattern, (text: string, ...args: unknown[]) => {
      const start = args.at(-2) as number;
      excluded.push({ kind, start, end: start + text.length, text: source.slice(start, start + text.length) });
      return text.replace(/[^\r\n]/g, " ");
    });
  };
  if (format === "latex") {
    // An even number of preceding backslashes leaves % unescaped in TeX.
    for (let i = 0; i < source.length; i++) if (source[i] === "%") {
      let n = 0; for (let j = i - 1; j >= 0 && source[j] === "\\"; j--) n++;
      if (n % 2 === 0) {
        const end = source.indexOf("\n", i) < 0 ? source.length : source.indexOf("\n", i);
        excluded.push({ kind: "latex_comment", start: i, end, text: source.slice(i, end) });
        analysis = analysis.slice(0, i) + " ".repeat(end - i) + analysis.slice(end);
        i = end;
      }
    }
  }
  if (format === "markdown") {
    mask(/^(`{3,}|~{3,})[^\n]*\n[\s\S]*?^\1[ \t]*$/gm, "code_block");
    mask(/`[^`\n]+`/g, "inline_code");
    mask(/^ {0,3}#{1,6}[ \t]+[^\n]*$/gm, "section_boundary");
    // Do not interpret citation brackets as Markdown links.
    mask(/\]\([^\n)]*\)/g, "link_destination");
  }
  if (format === "latex") mask(/\\(?:sub)*section\*?(?:\[[^\]]*\])?\{[^}]*\}/g, "section_boundary");
  const semantic = analysis;
  const protectedSpans: ProtectedSpan[] = [];
  const protect = (pattern: RegExp, kind: string) => {
    for (const m of semantic.matchAll(pattern)) protectedSpans.push({ kind, start: m.index, end: m.index + m[0].length, text: m[0] });
  };
  protect(/\\cite\w*\*?(?:\[[^\]]*\]){0,2}\{[^}]*\}|\[[^\]\n]+\]|\([^()\n]*\b(?:19|20)\d{2}[a-z]?[^()\n]*\)/g, "citation");
  protect(/[+−-]?\d+(?:[.,]\d+)*(?:[eE][+−-]?\d+)?(?:\s*(?:--|[–—])\s*\d+(?:\.\d+)?)?(?:\s*(?:[WJ]\s*m(?:\^\{[-−]?2\}|\^?[-−]?2|⁻²))|\s*(?:°[CFK]|percentage points?|m\s*w\.?\s*e\.?|mm|cm|km|kg|mg|µg|ng|Gt|m|K)\b|\s*\\?%)?/g, "quantity");
  protect(/\b(?:may|might|could|possibly|possible|likely|unlikely|suggests?|suggested|indicates?|indicated|approximately|about|partly|largely|estimated|modelled|modeled|potentially|probably)\b/gi, "uncertainty");
  protect(/\b(?:not|no|never|neither|without|cannot|absence|lack(?:s|ed|ing)?)\b|\b\w+n['’]t\b/gi, "negation");
  protect(/\$\$[\s\S]*?\$\$|\$[^$\n]+\$|\\\([\s\S]*?\\\)|\\\[[\s\S]*?\\\]/g, "math");
  for (const span of protectedSpans.filter(s => s.kind === "citation" || s.kind === "math")) {
    analysis = analysis.slice(0, span.start) + analysis.slice(span.start, span.end).replace(/[^\r\n]/g, " ") + analysis.slice(span.end);
  }
  if (format === "latex") {
    mask(/\\(?:begin|end)\{[^}]*\}|\\[a-zA-Z]+\*?/g, "latex_command");
    analysis = analysis.replace(/[{}]/g, " ");
  }
  const paragraphs: (Span & { id: string })[] = [];
  // Excluded blocks are hard boundaries: never synthesize adjacency across them.
  const breaks = [...analysis.matchAll(/\r?\n[ \t]*\r?\n/g)].map(m => ({ start: m.index, end: m.index + m[0].length }));
  breaks.push(...excluded.filter(x => x.kind === "code_block" || x.kind === "section_boundary"));
  breaks.sort((a, b) => a.start - b.start);
  const addParagraph = (from: number, to: number) => {
    const content = analysis.slice(from, to);
    if (!content.trim()) return;
    const start = from + content.search(/\S/);
    const end = to - (content.length - content.trimEnd().length);
    paragraphs.push({ id: digest([source, start, end]), start, end, text: source.slice(start, end) });
  };
  let cursor = 0;
  for (const gap of breaks) { if (gap.start >= cursor) addParagraph(cursor, gap.start); cursor = Math.max(cursor, gap.end); }
  addParagraph(cursor, source.length);
  const sentences: (Span & { paragraphId: string; analysis: string })[] = [];
  for (const p of paragraphs) {
    const safe = analysis.slice(p.start, p.end).replace(/[\r\n]/g, " ").replace(/\b(?:et al|e\.g|i\.e|Fig|Figs|Eq|Eqs|Dr|vs)\./gi, x => x.replaceAll(".", "\uE000"));
    for (const part of segmenter.segment(safe)) {
      if (!part.segment.trim()) continue;
      const start = p.start + part.index + part.segment.search(/\S/);
      const end = p.start + part.index + part.segment.trimEnd().length;
      sentences.push({ start, end, text: source.slice(start, end), paragraphId: p.id, analysis: analysis.slice(start, end) });
    }
  }
  return { version: TEXT_VERSION, format, source, hash: digest([format, source]), analysis, semantic, paragraphs, sentences, protectedSpans, excluded,
    limitations: ["Conservative heuristic parser, not a full TeX/Markdown interpreter. No macros are executed.", "Offsets use JavaScript UTF-16 indices. Source is retained unchanged; masked analysis is not a quotation."] };
}

export function wordTokens(text: string) {
  return text.match(/\p{L}+(?:['’]\p{L}+)*|[+−-]?\d+(?:[.,]\d+)*(?:[eE][+−-]?\d+)?/gu) ?? [];
}

export function opening(text: string): string {
  if (/^(?:we|our)\b/i.test(text)) return "study_subject";
  if (/^(?:although|while|because|when|if|whereas)\b/i.test(text)) return "subordinate";
  if (/^(?:however|therefore|thus|overall|similarly|in contrast|in addition|as a result)\b/i.test(text)) return "connector";
  if (/^(?:during|over|in \d)\b/i.test(text)) return "time";
  if (/^(?:compared with|compared to|despite)\b/i.test(text)) return "comparison";
  if (/^(?:using|based on)\b/i.test(text)) return "participial";
  if (/^to\b/i.test(text)) return "purpose_candidate";
  if (/^there (?:is|are)\b/i.test(text)) return "existential";
  if (/^(?:this|these|such)\b/i.test(text)) return "demonstrative";
  if (/^\d/.test(text)) return "number";
  return "other"; // No guessed nominal subjects or POS from suffixes.
}
