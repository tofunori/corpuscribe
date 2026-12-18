import { parseText, type TextFormat } from "./text.js";
import { reviewFlow, type Neighbours } from "./flow.js";
import { editorialScan } from "./editorial-rules.js";
import { checkParsedRevision } from "./revision.js";

// One immutable-by-convention analysis per draft. No global cache of private text.
export function localReview(text:string,format:TextFormat,neighbours:Neighbours={}) {
  const parsed=parseText(text,format);
  return {parsed,flow:reviewFlow(parsed,neighbours),scan:editorialScan(parsed)};
}
export type DraftReview=ReturnType<typeof localReview>;
export function compareLocal(before:DraftReview,after:DraftReview){
  return {before,after,revision:checkParsedRevision(before.parsed,after.parsed)};
}
export type LocalComparison=ReturnType<typeof compareLocal>;
export const weakCues=new Set(["possible_digression","detached_ending","single_sentence_paragraph","short_sequence"]);
