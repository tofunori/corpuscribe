import {readFileSync} from "node:fs";
import {z} from "zod";
import {summarizeReference} from "./calibration.js";
import {digest, opening, type parseText, wordTokens} from "./text.js";
import {lexicalMatcher, MATCH_VERSION, type MatchMode} from "./lexical.js";

export const sections = ["abstract","introduction","results","discussion","methods"] as const;
export type Section = typeof sections[number];
export function sectionKey(name: string) {
  const key = name === "intro" ? "introduction" : name;
  return sections.find(s => s === key);
}
export const natureVersion = "nature-geoscience-1.0";
export const advice: Record<Section,string[]> = {
  abstract: ["Identify the scientific question and the evidence that answers it. Keep population, magnitude and uncertainty together.", "Let the last sentence state the specific implication within the scope of the study. Avoid a generic closing claim."],
  introduction: ["Connect the physical process to the unresolved question. Distinguish earlier evidence from the contribution here.", "Check whether the reader can tell why the chosen observations or comparison address the gap."],
  results: ["Name the quantity and comparison before interpreting the change. Keep units, baseline, period, uncertainty and figure references close to the finding.", "Group related contrasts. Check whether each transition signals a change of scale or comparison."],
  discussion: ["Connect each interpretation to a finding. Distinguish a possible mechanism from a demonstrated cause and consider alternative explanations.", "Place a limitation beside the inference it qualifies. End with an implication supported by the evidence."],
  methods: ["Follow the sequence from observation and selection to transformation, model and checks. Explain what each step contributes.", "Use data or processes as subjects when clear. Reserve we for author choices. Keep exceptions with the operation they qualify."]
};

const passage = z.object({
  article:z.string(), src:z.string(), pid:z.string(), section:z.enum(sections), heading:z.string(),
  basis:z.enum(["heading","opening","role"]), url:z.string().url(), sentences:z.array(z.string()).min(1),
  ids:z.array(z.string().nullable()), transitions:z.array(z.string()), previous:z.string().optional(),
  incoming:z.string().optional()
}).refine(p=>p.sentences.length===p.ids.length && p.transitions.length===p.sentences.length-1);
export type Passage = z.infer<typeof passage>;
const catalog=z.object({version:z.literal(natureVersion), excluded:z.number().int().nonnegative(), passages:z.array(passage)});
const marker=/^(?:however|therefore|thus|hence|consequently|accordingly|in contrast|by contrast|although|despite|yet|but|for example|for instance|in particular|similarly|likewise|in addition|also|moreover|furthermore|first|second|finally|next|then|overall|taken together)\b/i;
const caution=/\b(?:may|might|could|likely|possibly|suggests?|suggested|potentially)\b/i;
function sentence(text:string){
  const prose=text.replace(/\[[\d,–\-\s]+\]|\\\([\s\S]*?\\\)/g," ").trim();
  return {words:wordTokens(prose).length, we:/^we\b/i.test(prose), marker:marker.test(prose),
    caution:caution.test(prose), numeric:/\d/.test(prose), opening:opening(prose)};
}
function proportion(flags:boolean[]){return flags.filter(Boolean).length/flags.length}
function mean(xs:number[]){return xs.reduce((a,b)=>a+b,0)/xs.length}
function grouped<T>(xs:T[],key:(t:T)=>string){
  const groups=new Map<string,T[]>();
  for(const x of xs){ const k=key(x); if(!groups.has(k))groups.set(k,[]);groups.get(k)!.push(x) }
  return [...groups.values()];
}
// Each DOI receives equal total weight, split evenly over its own observations.
export function quantiles(groups:number[][]){
  const data=groups.filter(g=>g.length).flatMap(g=>g.map(x=>({x,w:1/g.length}))).sort((a,b)=>a.x-b.x);
  const n=groups.filter(g=>g.length).length;
  function q(f:number){let s=0;for(const {x,w} of data){s+=w;if(s+1e-9>=f*n)return x}return null}
  return {p25:q(.25),p50:q(.5),p75:q(.75)};
}
function distribution(groups:string[][]){
  const contributing=groups.filter(g=>g.length);
  const rates:Record<string,number>={};
  for(const g of contributing)for(const k of g)rates[k]=(rates[k]??0)+1/(g.length*contributing.length);
  return {articles:contributing.length,count:contributing.reduce((n,g)=>n+g.length,0),rates};
}
export function describeSection(ps:Passage[]){
  const articles=grouped(ps,p=>p.article);
  const byArticle=articles.map(g=>g.map(p=>p.sentences.map(sentence)));
  const sentences=byArticle.map(g=>g.flat());
  const rate=(field:"we"|"marker"|"numeric"|"caution")=>mean(sentences.map(g=>proportion(g.map(x=>x[field]))));
  const ids=new Set(ps.map(p=>p.pid));
  const cues=["here","however","although","by contrast","in contrast","for example","therefore","thus","we","to","in addition","similarly"];
  const starts=cues.map(phrase=>{
    const pattern=new RegExp("^"+phrase+"\\b","i");
    const examples=articles.flatMap(g=>{
      const p=g.find(p=>p.sentences.some(t=>pattern.test(t)));
      if(!p)return [];
      return [{pid:p.pid,article:p.article,position:1+p.sentences.findIndex(t=>pattern.test(t)),sourceUrl:p.url}];
    });
    return {phrase,articles:examples.length,example:examples[0]};
  }).filter(x=>x.articles).sort((a,b)=>b.articles-a.articles);
  const bases=Object.fromEntries(["heading","opening","role"].map(b=>{
    const p=ps.filter(x=>x.basis===b);
    return [b,{paragraphs:p.length,articles:new Set(p.map(x=>x.article)).size}];
  }));
  return {articles:articles.length,paragraphs:ps.length,sentences:sentences.flat().length,bases,
    wordsPerSentence:quantiles(sentences.map(g=>g.map(x=>x.words))),
    sentencesPerParagraph:quantiles(byArticle.map(g=>g.map(p=>p.length))),
    wordsPerParagraph:quantiles(byArticle.map(g=>g.map(p=>p.reduce((a,x)=>a+x.words,0)))),
    sentenceRates:{startsWe:rate("we"),startsWithConnector:rate("marker"),containsCautionMarker:rate("caution"),containsDigit:rate("numeric")},
    selectedSentenceStarts:starts.slice(0,5),
    openings:distribution(articles.map(g=>g.map(p=>sentence(p.sentences[0]).opening))),
    within:distribution(articles.map(g=>g.flatMap(p=>p.transitions))),
    between:distribution(articles.map(g=>g.flatMap(p=>p.previous&&ids.has(p.previous)&&p.incoming?[p.incoming]:[])))};
}

export function draftMeasures(parsed:ReturnType<typeof parseText>){
  const groups=grouped(parsed.sentences,s=>s.paragraphId).map(g=>g.map(s=>sentence(s.analysis)));
  const all=groups.flat();
  if(!all.length)return null;
  return {sentences:all.length,paragraphs:groups.length,wordsPerSentence:quantiles([all.map(x=>x.words)]),
    sentencesPerParagraph:quantiles([groups.map(g=>g.length)]),
    wordsPerParagraph:quantiles([groups.map(g=>g.reduce((n,x)=>n+x.words,0))]),
    sentenceRates:{startsWe:proportion(all.map(x=>x.we)),startsWithConnector:proportion(all.map(x=>x.marker)),
      containsCautionMarker:proportion(all.map(x=>x.caution)),containsDigit:proportion(all.map(x=>x.numeric))}};
}
function buildReference(section:Section, ps:Passage[], excluded:number){
  if(!ps.length)throw Error("Empty Nature Geoscience section: "+section);
  const rows=ps.flatMap(p=>p.sentences.flatMap((text,i)=>{
    const id=p.ids[i]; if(!id)return [];
    const {words,opening}=sentence(text);
    return [{id,text,article:p.article,sourceId:p.src,pagePdf:null,words,opening,section,heading:p.heading,
      basis:p.basis,paragraphId:p.pid,sourceUrl:p.url,position:i+1}];
  }));
  const style=describeSection(ps);
  return {corpus:"nature-geoscience",version:natureVersion,section,available:true,
    fingerprint:digest([natureVersion,ps,style,advice[section],excluded]),selected:summarizeReference(rows),style,advice:advice[section],
    excludedFromFiveSections:excluded,
    weighting:"Equal DOI weight within each section and metric. Rates are proportions. Quartiles are descriptive, not targets.",
    limitations:["100 open-access works. HTML sections and inferred rhetorical functions are distinct. Frequencies describe this sample, not editorial requirements.",
      "Style includes complete passages. Lexical search uses only indexed sentences. Connector and caution lists are partial. Do not infer causality or quality from marker rates.",
      "Decision 2 links are predictions. Mixed paragraphs can be excluded. Do not combine counts with the main or legacy section corpus."],rows};
}
export class NatureProfile {
  private membership=new Map<string, {section:Section;basis:Passage["basis"]}>();
  private references=new Map<Section,ReturnType<typeof buildReference>>();
  constructor(path:string){
    const data=catalog.parse(JSON.parse(readFileSync(path,"utf8")));
    if(new Set(data.passages.map(p=>p.pid)).size!==data.passages.length)throw Error("Duplicate Nature paragraph");
    for(const p of data.passages)this.membership.set(p.pid,{section:p.section,basis:p.basis});
    for(const s of sections)this.references.set(s,buildReference(s,data.passages.filter(p=>p.section===s),data.excluded));
  }
  classification(pid:string){return this.membership.get(pid)}
  paragraphIds(section:Section){return [...this.membership].filter(([,v])=>v.section===section).map(([pid])=>pid)}
  reference(name:string){
    const section=sectionKey(name);
    if(!section)throw Error("Select one of the five Nature Geoscience sections.");
    return this.references.get(section)!;
  }
  report(name:string){
    const {rows,...reference}=this.reference(name);
    return reference;
  }
  search(query:string,name:string,limit=3,mode:MatchMode="whole_phrase"){
    const {rows,...reference}=this.reference(name);
    const match=lexicalMatcher(query,mode),hits=rows.filter(r=>match(r.text));
    const groups=grouped(hits,r=>r.article);
    return {reference,matchMode:mode,matchVersion:MATCH_VERSION,countUnit:"matching_sentences_not_token_occurrences",
      occurrences:hits.length,articles:groups.length,examples:groups.map(g=>g[0]).slice(0,limit)};
  }
}

export type Journal = "auto"|"nature-geoscience"|"legacy";
export function selectNature(journal:Journal="auto", section="unknown", nature?:NatureProfile){
  if(journal==="legacy")return undefined;
  if(journal==="nature-geoscience"){
    if(!nature)throw Error("Nature Geoscience profile is not configured.");
    if(!sectionKey(section))throw Error("Select abstract, introduction, results, discussion or methods.");
  }
  return sectionKey(section)?nature:undefined;
}
