import fs from 'node:fs';
import assert from 'node:assert/strict';
process.umask(0o077);
const dir='data/preferences-v2/';
const {items}=JSON.parse(fs.readFileSync(dir+'isolated.json'));
// Private annotations stay with the local evaluation data.
const notes=JSON.parse(fs.readFileSync(dir+'editorial-notes.json','utf8'));
const escape=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const v={A:'Avant',B:'Après',tie:'Égalité',unstable:'Instable',uncertain:'Indéterminé'};
const labels={flow:'Fluidité',precision:'Précision',structure:'Structure',vocabulary:'Vocabulaire'};
const history=items.filter(x=>x.id.startsWith('H'));
const count=(xs,k)=>xs.filter(x=>x[k][x.axis]===(x.expected||'B')).length;
const row=x=>[x.id,labels[x.axis],...['profile','held','full'].map(k=>v[x[k][x.axis]])];
const cases=Object.entries(notes).map(([id,[title,why,lesson]])=>{
 const x=history.find(t=>t.id===id);
 assert(x.profile[x.axis]!=='B');
 const raw=x.raw.map((r,i)=>v[i?({A:'B',B:'A'}[r]||r):r]);
 return `<article><h2>${id} · ${title}</h2><b>${labels[x.axis]} · ${v[x.profile[x.axis]]} → ${v[x.full[x.axis]]}</b><p>Ancien profil, ordres normal puis inversé, ramenés au texte d’origine · ${raw.join(' / ')}</p><p>${why}</p><p><b>Critère ajouté</b> · ${lesson}</p><details><summary>Comparer les extraits normalisés</summary><div><section><b>Avant</b><pre>${escape(x.before)}</pre></section><section><b>Après</b><pre>${escape(x.after)}</pre></section></div></details></article>`;
}).join('');
const table=xs=>'<table>'+xs.map(r=>'<tr>'+r.map(t=>'<td>'+t+'</td>').join('')+'</tr>').join('')+'</table>';
const counts=[history.filter(x=>notes[x.id]),history.filter(x=>!notes[x.id]),history,items.filter(x=>x.id[0]==='N'),items.filter(x=>x.id[0]==='C')].map((xs,i)=>[['Neuf désaccords','Cinq réussites','Ensemble historique','Exercices synthétiques','Contrôles ciblés'][i],...['profile','held','full'].map(k=>count(xs,k)+' / '+xs.length)]);
const html=`<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Corpuscribe · Neuf désaccords</title><style>body{margin:4% auto;padding:0 16px;max-width:1020px;color:#183343;background:#f1f5f5;font:17px/1.55 system-ui}h1,h2{font-family:Georgia}article{background:white;border-left:4px solid #087567;padding:12px 24px;margin:20px 0}b,summary{color:#05675e}summary{cursor:pointer}div{display:grid;grid-template-columns:1fr 1fr;gap:16px}section{min-width:0}pre{white-space:pre-wrap;overflow-wrap:anywhere;font:16px/1.55 Georgia}table{width:100%;background:white;border-collapse:collapse}td{padding:8px;border-bottom:1px solid #c8d5dc}tr:first-child{background:#173e50;color:white}@media(max-width:680px){div{display:block}td{font-size:12px;padding:4px}}</style>
<b>CORPUSCRIBE · 17 DÉCEMBRE 2026</b><h1>Neuf désaccords de lecture</h1>
<p>Le profil révisé retrouve H61, H69 et H62, mais perd H39. Le score historique passe de 5 à 7 sur 14. Quand on retire à chaque cas sa propre règle, le total revient à 5. La généralisation reste à démontrer.</p>
${table([['Échantillon','Initial','Sans règle du cas','Complet'],...counts])}
<p>Les deux versions sont présentées dans les deux ordres à Gemini Decision 2. Seul un verdict concordant sur la dimension principale est compté. La colonne centrale retire la règle issue du cas, pas les autres améliorations inspirées par la revue. Le texte de ces quatorze cas reste exclu des 114 exemples. Les neuf critères sont des interprétations éditoriales des motifs d’origine, pas une explication des mécanismes internes de Gemini.</p>
<p>La lecture isolée des six cas historiques instables donne le même niveau aux deux versions. Elle ne permet donc pas de les départager. Le nouvel échec synthétique N15 concerne colored et coloured. La règle locale d’anglais canadien signale toujours colored. Les extraits ci-dessous ont été normalisés lors du premier test. Les citations, les unités ou les équations peuvent être incomplètes.</p>
${cases}<h2>Contrôle des quatorze décisions</h2>${table([['Cas','Dimension','Initial','Sans règle du cas','Complet'],...history.map(row)])}</html>`;
fs.writeFileSync(dir+'rapport.html',html);
