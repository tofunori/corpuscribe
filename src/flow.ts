import { progression,orderContrast } from "./progression.js";
import { parseText, wordTokens } from "./text.js";

type Parsed = ReturnType<typeof parseText>;
export type Neighbours = { previousParagraph?: string; nextParagraph?: string };
const relations = [
  ["contrast", /^(?:however|but|yet|nevertheless|nonetheless|conversely|in contrast|by contrast|on the other hand|even so|although|despite this)\b/],
  ["inference", /^(?:therefore|thus|hence|consequently|as a result|accordingly|for this reason)\b/],
  ["reason", /^(?:because|since this)\b/],
  ["addition", /^(?:also|moreover|furthermore|in addition|additionally)\b/],
  ["example", /^(?:for example|for instance|in particular)\b/],
  ["similarity", /^(?:likewise|similarly)\b/],
  ["sequence", /^(?:first|second|finally|next|then|subsequently|meanwhile)\b/],
  ["summary", /^(?:overall|in summary|taken together|in other words)\b/],
] as const;
const stop = new Set("the and that this these those they their its from with for was were has have had are been than into also can could would may might not our each between more less only which when where both using used over such".split(" "));

// Related forms only suppress weak topic-change cues. Never use them as corpus evidence.
function topic(term: string) {
  if (/^depos(?:it(?:s|ed|ing)?|ition)$/.test(term)) return "deposit";
  return term.length > 5 ? term.replace(/(?:ing|ed|s)$/, "") : term;
}

function features(s: Parsed["sentences"][number]) {
  const text = s.analysis.toLowerCase().trim().replace(/\s+/g, " ");
  const words = wordTokens(text);
  const terms = new Set(words.filter(w => w.length > 2 && !stop.has(w) && /^\p{L}/u.test(w)));
  const pair = relations.find(([, pattern]) => pattern.test(text));
  const embedded = pair ? undefined : /\b(however|therefore|thus|nevertheless|consequently|moreover|furthermore|by contrast|in contrast|for example)\b/.exec(text)?.[0];
  const marker = pair?.[1].exec(text)?.[0] ?? embedded;
  const relation = pair?.[0] ?? (embedded ? relations.find(([, pattern]) => pattern.test(embedded))?.[0] : undefined);
  return { ...s, terms, length: words.length, relation, marker,
    reference: /^(?:this|these|such|it|they|those)\b/.test(text),
    bare: /^(?:this|these) (?:is|are|was|were|may|might|could|suggests?|shows?|means?|indicates?|reflects?|explains?)\b/.test(text) };
}

export function reviewFlow(parsed: Parsed, neighbours: Neighbours = {}) {
  const setup = new Set<number>();
  const ignored = new Set<number>();
  if (parsed.format === "latex") {
    for (const line of parsed.source.matchAll(/^[ \t]*\\(?:def|ifdefined|IfFileExists|input|ifx|g@addto@macro|setlength|idee|label)\b[^\n]*/gm)) {
      for (let i = line.index; i < line.index + line[0].length; i++) setup.add(i);
    }
    for (const block of parsed.source.matchAll(/\\begin\{(equation\*?|align\*?|gather\*?|tabular|table\*?|figure\*?)\}[\s\S]*?\\end\{\1\}/g)) {
      for (let i = block.index; i < block.index + block[0].length; i++) setup.add(i);
    }
    parsed.sentences.forEach(s => {
      if (setup.has(s.start) && !s.analysis.split("").some((c,i) => /[a-z]/i.test(c) && !setup.has(s.start+i))) ignored.add(s.start);
    });
  }
  const sentences = parsed.sentences.map(features);
  const links: { from: number | "previous"; to: number | "next"; boundary: boolean; marker?: string; relation?: string; shared: string[] }[] = [];
  const cues: { kind: string; sentence: number; start: number; end: number; message: string }[] = [];
  function cue(i: number, kind: string, message: string) {
    const {start, end} = sentences[i];
    cues.push({kind, sentence: i + 1, start, end, message});
  }
  const barriers = parsed.excluded.filter(s => ["section_boundary","code_block"].includes(s.kind));
  const blocked = (a: number,b: number) => barriers.some(s => s.start >= a && s.start < b);
  function edge(value: string | undefined, last: boolean) {
    if (!value?.trim()) return;
    const p = parseText(value, parsed.format);
    const item = p.sentences.at(last ? -1 : 0);
    if (item && !p.excluded.some(s => ["section_boundary","code_block"].includes(s.kind) &&
      (last ? s.start >= item.end : s.end <= item.start))) return features(item);
  }
  const previous = edge(neighbours.previousParagraph, true), next = edge(neighbours.nextParagraph, false);
  const shared = (a: typeof sentences[number], b: typeof sentences[number]) => [...a.terms].filter(t => b.terms.has(t)).slice(0,3);
  for (let i = 0; i <= sentences.length && sentences.length; i++) {
    const a = i ? sentences[i-1] : previous;
    const b = i === sentences.length ? next : sentences[i];
    if (!a || !b || (i && ignored.has(a.start)) || (i < sentences.length && ignored.has(b.start)) || blocked(i ? a.end : 0, i === sentences.length ? parsed.source.length : b.start)) continue;
    const boundary = !i || i === sentences.length || a.paragraphId !== b.paragraphId;
    links.push({ from: i || "previous", to: i === sentences.length ? "next" : i + 1, boundary,
      marker: b.marker, relation: b.relation, shared: shared(a,b) });
    const target = Math.min(i, sentences.length - 1);
    if (b.marker && a.marker === b.marker) cue(target,"repeated_connector","Check whether successive sentences need the same connector.");
    if (b.bare && (boundary || a.length > 20)) cue(target,"unclear_reference","Identify exactly what the demonstrative refers to. Name the quantity if ambiguous.");
    if (a.relation === "contrast" && b.relation === "inference") cue(target,"logical_scope","Check whether the inference follows from the contrast, the preceding claim or both.");
  }
  // Conservative Chapter 1 signals. The semantic review covers other domains.
  const roles = new Map<string,Set<string>>();
  sentences.forEach((s,i)=>{
    if (ignored.has(s.start)) return;
    const value = s.analysis.toLowerCase();
    const group = roles.get(s.paragraphId) ?? new Set<string>();
    roles.set(s.paragraphId,group);
    const filters = /\b(?:images?|observations?|pixels?)\b/.test(value) && /\b(?:exclud(?:e|ed|ing)|reject(?:ed)?|discard(?:ed)?)\b/.test(value);
    const sums = /\b(?:summed|sum|accumulated)\b/.test(value) && /\b(?:deposition|meteorological variables|rainfall|snowfall)\b/.test(value);
    const slopes = /\bfire slopes?\b/.test(value) && /\b(?:transition|accumulation|ablation) zone/.test(value);
    const ratios = /\b(?:percentage|fraction|proportion)\b/.test(value) && /\bmass loss\b/.test(value);
    for (const [name,present] of Object.entries({filters,sums,slopes,ratios})) if(present) group.add(name);
    if (!group.has("flagged") && ((group.has("filters") && group.has("sums")) || (group.has("slopes") && group.has("ratios")))) {
      cue(i,"mixed_focus","Check whether these operations or results belong in separate paragraphs. Look for an existing explanation before moving material. Preserve necessary justification.");
      group.add("flagged");
    }
  });
  const incoming = new Map(links.map(link => [link.to, link]));
  const outgoing = new Map(links.map(link => [link.from, link]));
  sentences.forEach((s,i) => {
    if (ignored.has(s.start)) return;
    const left = incoming.get(i+1), right = outgoing.get(i+1);
    const standalone = (!left || left.boundary) && (!right || right.boundary);
    if (standalone && (left || right) && !(/^where\b/i.test(s.analysis) &&
        /\\end\{(?:equation|align|gather)\*?\}\s*$/.test(parsed.source.slice(0,s.start))) && !/^(?:[-*•]|\d+[.)]|(?:fig(?:ure)?|table)\s+\d)/i.test(s.analysis) &&
        !/\\caption\s*\{/.test(parsed.source.slice(Math.max(0,s.start-40),s.start))) {
      cue(i,"single_sentence_paragraph","Check whether this paragraph develops a distinct idea or belongs with a neighbouring argument.");
    }
    if (!s.marker && !s.reference && left && !left.boundary && !left.shared.length && s.terms.size >= 2) {
      const related = (other: typeof s) => {
        const topics = new Set([...other.terms].map(topic));
        return [...s.terms].some(t => topics.has(topic(t)));
      };
      if (related(sentences[i-1])) return;
      if (right && !right.boundary && !right.shared.length && !related(sentences[i+1]) && shared(sentences[i-1],sentences[i+1]).length)
        cue(i,"possible_digression","The surrounding sentences share a term absent here. Check the role and placement of this sentence.");
      else if ((!right || right.boundary) && i >= 2 && sentences[i-2].paragraphId === s.paragraphId &&
        !shared(sentences[i-2],s).length && s.length <= 12)
        cue(i,"detached_ending","This short closing sentence introduces different terms. Check whether it completes the argument or needs integration.");
    }
    if (i >= 2 && left && incoming.has(i) && sentences[i-2].paragraphId === s.paragraphId && sentences.slice(i-2,i+1).every(x => x.length <= 7))
      cue(i,"short_sequence","Read the three short sentences together. Preserve deliberate emphasis and combine only closely linked ideas.");
  });
  const triplets = sentences.flatMap((s,i)=>{
    const left=incoming.get(i+1), right=outgoing.get(i+1);
    const a=i===0?previous:sentences[i-1], b=i+1===sentences.length?next:sentences[i+1];
    if(!left||!right||!a||!b)return [];
    const outerShared=shared(a,b);
    return [{from:left.from,center:i+1,to:right.to, boundary:left.boundary||right.boundary,
      incoming:left.relation??"implicit_or_unknown",outgoing:right.relation??"implicit_or_unknown",
      outerShared,lexicalDetour:!!outerShared.length&&!left.shared.length&&!right.shared.length&&!s.marker&&!s.reference}];
  });
  return { links, triplets, cues, progression:progression(parsed,ignored), guidance: "Triplets describe lexical links only. A lexical detour is a review cue. Sentence numbers start at 1. Judge each relation in context, including implicit links. Shared terms and marker categories do not prove coherence. Avoid adding a connector solely because none is present." };
}

type Flow = ReturnType<typeof reviewFlow>;
export function compareFlow(before: Flow, after: Flow) {
  const key = (link: Flow["links"][number]) => JSON.stringify([link.from,link.to,link.boundary]);
  const prior = new Map(before.links.map(link => [key(link),link]));
  const comparablePositions = prior.size === after.links.length && after.links.every(link => prior.has(key(link)));
  const changes = comparablePositions ? after.links.flatMap(link => {
    const old = prior.get(key(link))!;
    if (old.relation === link.relation) return [];
    return [{from:link.from, to:link.to, before:old.relation ?? "implicit_or_unknown", after:link.relation ?? "implicit_or_unknown"}];
  }) : [];
  return { comparablePositions, changes, order:orderContrast(before.progression,after.progression), review: comparablePositions ?
    "Check changes in logical relation at corresponding positions. Sentences may have moved." :
    "Boundaries changed. Read both versions together rather than assuming sentence alignment." };
}
