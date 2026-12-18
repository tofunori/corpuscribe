import type {WritingAssistant} from "./writing.js";
import type {auditSection} from "./semantic-flow.js";
import {weakCues} from "./local-review.js";

type Draft = ReturnType<WritingAssistant["prepare"]>|ReturnType<WritingAssistant["check"]>;

// Present editorial decisions separately from evidence. Counts are not quality scores.
export function writingView(report:Draft, detailed=false){
  const {analysis,flow,preferences,...rest}=report;
  const hard=analysis.alerts.filter(a=>a.kind==="project_vocabulary_preference");
  const soft=analysis.alerts.filter(a=>a.kind!=="project_vocabulary_preference");
  const cues=flow.cues.filter(c=>!weakCues.has(c.kind));
  const revision="revision" in report?report.revision:undefined;
  const reviewSource=!!(revision?.changes.length||revision?.scopeReview);
  const status=hard.length?"correct":reviewSource?"verify_source":
    soft.length||cues.length?"review":"keep";
  const summary={status,reviewSource,weakHints:flow.cues.length-cues.length,
    guidance:"Check scientific scope independently. Keep means no actionable local signal. Never apply a change automatically."};
  if(detailed)return {...report,summary};
  return {...rest,summary,
    analysis:{version:analysis.version,format:analysis.format,sourceHash:analysis.sourceHash,
      alerts:analysis.alerts,corrections:analysis.corrections,limitations:analysis.limitations,
      sentenceCount:analysis.sentences.length,paragraphCount:analysis.paragraphs.length},
    flow:{cues,guidance:flow.guidance},
    preferences:preferences&&{fingerprint:preferences.fingerprint,guidance:preferences.guidance,
      dimensions:preferences.dimensions.map(({signals,...axis})=>axis)}};
}

type Audit=Awaited<ReturnType<typeof auditSection>>;
export function sectionView(report:Audit, detailed=false){
  if(!("results" in report)||detailed)return report;
  const groups=new Map<string|undefined,{paragraph?:string;sourceCheck:boolean;signals:string[];sentences:number[]}>();
  function add(id:string|undefined,n:number|undefined,signal:string,source=false){
    const g=groups.get(id)??{paragraph:id,sourceCheck:false,signals:[] as string[],sentences:[] as number[]};
    if(!g.signals.includes(signal))g.signals.push(signal);
    if(n!==undefined&&!g.sentences.includes(n))g.sentences.push(n);
    g.sourceCheck||=source;
    groups.set(id,g);
  }
  for(const r of report.results){
    if(!r.flag)continue;
    const orphan=r.kind==="orphan"&&/^S\d+$/.test(r.choice);
    add(r.paragraph,orphan?Number(r.choice.slice(1)):r.sentence,
        orphan?"orphan":[r.kind,r.choice,r.marker].filter(Boolean).join(" "));
  }
  for(const r of report.princeton?.results??[])if(r.advisory)add(r.paragraph,r.sentence,r.rule,r.sourceCheck);
  const {results,princeton,...summary}=report;
  const groupsInOrder=[undefined,...report.order].flatMap(id=>groups.has(id)?[groups.get(id)!]:[]);
  return {...summary,groups:groupsInOrder,princeton:princeton&&{...princeton,results:undefined},
    guidance:"One review per passage. Sentence numbers are local. Inspect the original in context. Use includeAll for raw evidence."};
}
