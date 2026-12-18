import fs from 'node:fs';
import assert from 'node:assert/strict';
process.umask(0o077);
const dir='data/preferences-v1/',read=n=>JSON.parse(fs.readFileSync(dir+n+'.json'));
const lessons={
 H68:"When several statistics use a common criterion, check whether stating the criterion first reduces backtracking and breaks repetitious openings.",
 H87:"When contrasting mechanisms, frame the second clause with its condition before introducing a long subject, if this clarifies the comparison.",
 H69:"Distinguish the purposes of consecutive diagnostics and identify which predictions the reported intervals cover.",
 H61:"Separate temporal coincidence from causation. Attach an uncertain mechanism to the relevant amount and interval rather than a broader total.",
 H31:"Keep the measurement scale adjacent to the parameter or prior it helps interpret. Do not import a different scale.",
 H93:"Explain an exception where a set is defined, so the reader can identify the omitted member without searching the caption.",
 H42:"Group actions of the same agent if this removes repetition. Preserve who did what, independent checks and responsibility.",
 H62:"When describing a new procedure, state the purpose that connects it to the next calculation.",
 H47:"Group alternatives by scientific function. Distinguish model changes from input filtering. State what each comparison includes."
};
const cases=read('results').items.filter(x=>x.id.startsWith('H')&&x.profile[x.axis]!=='B');
assert.deepEqual(cases.map(x=>x.id).sort(),Object.keys(lessons).sort());
const entries=read('profile').entries;
assert(read('hold').every(x=>!entries.some(y=>y.id===x.id)));
const profile={version:2,entries,lessons:cases.map(x=>({id:x.id,axis:x.axis,principle:lessons[x.id]}))};
fs.writeFileSync('data/preferences-v2/profile.json',JSON.stringify(profile,null,2));
