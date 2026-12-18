import fs from 'node:fs';
import assert from 'node:assert/strict';
process.umask(0o077);
const dir='data/reasoning-v1/',load=f=>JSON.parse(fs.readFileSync(f));
const results=load(dir+'results.json'),source=load('data/preferences-v2/isolated.json').items;
const labels={A:'Avant',B:'Après',equal:'Égalité',unstable:'Instable',unknown:'Indéterminé'};
const esc=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
// Private annotations stay with the local evaluation data.
const rationale=JSON.parse(fs.readFileSync(dir+'editorial-notes.json','utf8'));
const summary=results.filter(x=>x.group==='unstable');
assert.equal(summary.length,6);
const table=xs=>'<table><tr><th>Cas</th><th>Cadre</th><th>Logique</th><th>Regroupement</th><th>Progression globale</th></tr>'+xs.map(x=>'<tr><td>'+x.id+'</td>'+['framing','logic','grouping','progression'].map(k=>'<td>'+labels[x.results[k].verdict]+'</td>').join('')+'</tr>').join('')+'</table>';
const cards=summary.map(x=>{
 const p=source.find(s=>s.id===x.id),[title,reason]=rationale[x.id],d=x.contrast.differences[0];
 const q=x.results.progression;
 return `<article><h2>${x.id} · ${title}</h2><b>Indice local · phrase ${d.a.join(', ')} de la version initiale</b><p>${reason}</p><p>Gemini · ${labels[q.forward]} au premier passage, ${labels[q.reverse].toLowerCase()} après inversion, rapporté au même texte.</p><details><summary>Voir les deux extraits normalisés</summary><div><section><b>Avant</b><pre>${esc(p.before)}</pre></section><section><b>Après</b><pre>${esc(p.after)}</pre></section></div></details></article>`;
}).join('');
const html=`<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Corpuscribe · Progression du raisonnement</title><style>body{margin:4% auto;max-width:1000px;padding:0 18px;font:17px/1.55 system-ui;color:#19354a;background:#f5f7f8}h1,h2{font-family:Georgia}b,summary{color:#086556}article{padding:10px 22px 18px;background:white;border-left:4px solid #198570;margin:18px 0}summary{cursor:pointer}section{min-width:0}pre{font:16px/1.5 Georgia;white-space:pre-wrap;overflow-wrap:anywhere}div{display:grid;grid-template-columns:1fr 1fr;gap:20px}table{width:100%;background:white;border-collapse:collapse}td,th{text-align:left;padding:9px;border-bottom:1px solid #d2dce3}th{background:#19354a;color:white}@media(max-width:680px){div{display:block}td,th{font-size:12px;padding:3px;overflow-wrap:anywhere}table{table-layout:fixed}}</style>
<b>CORPUSCRIBE · CHAPITRE 1 · 17 DÉCEMBRE 2026</b><h1>Dans quel ordre le lecteur reçoit-il les informations ?</h1>
<p>Les six passages ont servi à concevoir les règles locales. Chacun présente un indice dans la version initiale qui disparaît après révision. Ces indices signalent un point de lecture à vérifier, sans établir une préférence automatique.</p>
<p>Gemini Decision 2 compare les deux versions dans les deux ordres sans connaître la décision de l’auteur. Les quatre colonnes sont indépendantes. Sur la progression globale, trois égalités, deux verdicts instables et une préférence pour la version initiale. La lecture locale ne remplace pas ce résultat.</p>
${table(summary)}${cards}
<h2>Autres cas historiques</h2>${table(results.filter(x=>x.group==='other'))}
<h2>Exercices synthétiques et témoins</h2>${table(results.filter(x=>['synthetic','identical'].includes(x.group)))}
<p>N19 à N24 sont des exercices de structure. Gemini privilégie la version attendue cinq fois sur six. Les deux témoins identiques C10 et C11 donnent une égalité. Le contrôle local ne distingue aucune de ces paires synthétiques. Les comparaisons identiques réutilisent la même réponse en cache.</p>
<p>Les extraits normalisés de la validation V2 peuvent perdre des références ou des symboles. Les numéros de phrase suivent le découpage automatique. Les exemples étaient déjà connus. Ces résultats ne mesurent pas la fiabilité sur un nouveau manuscrit.</p></html>`;
fs.writeFileSync(dir+'rapport.html',html);
