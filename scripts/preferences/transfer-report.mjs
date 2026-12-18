import fs from 'node:fs';
import assert from 'node:assert/strict';
import {orderReview} from '../../dist/progression.js';
process.umask(0o077);
const dir='data/transfer-01/',data=JSON.parse(fs.readFileSync(dir+'results.json'));
const expected=data.filter(x=>x.expected!=='equal'),neutral=data.filter(x=>x.expected==='equal');
assert.equal(expected.length,36);assert.equal(neutral.length,12);
const names={R:'Motifs visés par les règles',P:'Autres formulations',O:'Phrases réordonnées',T:'Témoins sans préférence attendue'};
const tag={A:'A',B:'B',silent:'Silence',unstable:'Instable',equal:'Égalité',unknown:'Indéterminé',conflict:'Conflit'};
const cues={latePurpose:'Objectif tardif',lateCondition:'Condition tardive',implicitDependency:'Justification implicite',longEnumeration:'Longue liste',possibleException:'Exception possible',repeatedAgent:'Acteur répété',lateCriterion:'Seuil tardif'};
const esc=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const direct=x=>x==='A'||x==='B';
for(const x of data){
 const r=await orderReview({a:x.b,b:x.a},async()=>{throw Error()});
 assert.deepEqual(r.contrast.differences.map(t=>[t.kind,t.a,t.b]).sort(),x.cues.map(t=>[t.kind,t.b,t.a]).sort());
 x.union=[...new Set([x.local,x.gemini].filter(direct))];
}
const count=(set,fn)=>set.filter(fn).length;
const summary={};
for(const k of ['R','P','O','T','all']){
 const set=k==='all'?expected:data.filter(x=>x.id[0]===k);
 summary[k]={n:set.length,localExpected:count(set,x=>x.local===x.expected),localSilent:count(set,x=>x.local==='silent'),geminiExpected:count(set,x=>x.gemini===x.expected),geminiUnstable:count(set,x=>x.gemini==='unstable'),geminiEqual:count(set,x=>x.gemini==='equal'),eitherSignal:count(set,x=>x.union.length>0),eitherCorrect:count(set,x=>x.union.includes(x.expected))};
}
fs.writeFileSync(dir+'summary.json',JSON.stringify(summary,null,2));console.log(summary);
const render=x=>`<details data-family="${x.id[0]}" data-signal="${direct(x.local)?'l':''}${direct(x.gemini)?'g':''}" data-unstable="${x.gemini==='unstable'}"><summary><b>${x.id}</b> · ${esc(x.note)}<br><small>Attendu : ${tag[x.expected]}　·　Local : ${tag[x.local]}　·　Gemini : ${tag[x.gemini]}</small></summary>
<div class="pair"><article><b>A</b><p>${esc(x.a)}</p></article><article><b>B</b><p>${esc(x.b)}</p></article></div>
<p>Contrôle local · ${x.cues.map(c=>cues[c.kind]+' (A : '+(c.a.join(', ')||'—')+', B : '+(c.b.join(', ')||'—')+')').join(' · ')||'Aucune différence dans le nombre des indices surveillés.'}</p>
<table><tr><th>Gemini</th><th>A puis B</th><th>B puis A</th><th>Verdict</th></tr>${Object.entries(x.details).map(([k,v])=>'<tr><td>'+({framing:'Cadre',logic:'Logique',grouping:'Regroupement',progression:'Progression'})[k]+'</td><td>'+tag[v.forward]+'</td><td>'+tag[v.reverse]+'</td><td>'+tag[v.verdict]+'</td></tr>').join('')}</table></details>`;
const rows=['R','P','O','all'].map(k=>{const v=summary[k];return '<tr><td>'+(names[k]||'Total')+'</td><td>'+v.n+'</td><td>'+v.localExpected+'</td><td>'+v.geminiExpected+'</td><td>'+v.eitherCorrect+'</td></tr>'}).join('');
const html=`<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Corpuscribe · 48 paires inédites</title><style>body{max-width:1020px;margin:4% auto;padding:0 18px;background:#f3f6f6;color:#1b3547;font:17px/1.55 system-ui}h1,h2,article p{font-family:Georgia}b{color:#00665c}table{width:100%;text-align:left;border-collapse:collapse;background:white}th{background:#143447;color:white}th,td{padding:9px;border-bottom:1px solid #dae6e4}details{background:white;margin:9px 0;padding:14px;border-left:4px solid #a8b5bc}details[data-signal=l]{border-color:#128477}details[data-signal=g]{border-color:#4f68aa}summary,select{cursor:pointer}summary{font-weight:600}small{font-weight:400}.pair{display:grid;grid-template-columns:1fr 1fr;gap:24px;margin-top:1rem}nav{position:sticky;top:0;padding:12px 0;background:#f3f6f6}select{padding:8px;margin:2px;font-size:15px}@media(max-width:660px){.pair{display:block}table{table-layout:fixed}td,th{font-size:12px;padding:3px;overflow-wrap:anywhere}body{font-size:15px}}</style>
<b>CORPUSCRIBE　/　17 DÉCEMBRE 2026</b><h1>Quand faut-il réordonner un passage scientifique ?</h1>
<p>Les règles locales repèrent des indices précis à l’intérieur des phrases. Gemini Decision 2 repère mieux les changements de progression entre phrases. Les deux approches se complètent sur ce jeu construit pour le test.</p>
<h2>Préférence attendue retrouvée</h2><table><tr><th>Famille</th><th>Paires</th><th>Local</th><th>Gemini</th><th>Au moins un</th></tr>${rows}</table>
<p>Sur 36 paires orientées, le contrôle local ne distingue pas 25 paires. Gemini donne 8 égalités et 7 décisions instables. Aucun des deux ne préfère fermement la version opposée dans ces 36 cas. Leurs réussites ne se recouvrent pas.</p>
<h2>Coût en fausses alertes</h2><p>Sur 12 témoins, 3 différences locales et 1 préférence stable de Gemini vont à l’encontre de la neutralité attendue. Gemini donne aussi une réponse instable. Si on retient chaque signal de l’un ou de l’autre, 4 témoins sur 12 sont à revoir. Ce rapprochement est exploratoire.</p>
<h2>Protocole</h2><p>48 paires synthétiques en anglais rédigées pour cette évaluation. Leurs chiffres fictifs ne sont pas des résultats. Objectifs et réponses attendues fixés avant exécution par le même auteur que les exercices. Le groupe R a été conçu en connaissant les règles. Aucun segment commun de huit mots normalisés détecté dans les 93 039 phrases du corpus et six fichiers de travail antérieurs. Cela ne démontre pas une originalité mondiale.</p>
<p>Le module local ne désigne pas de gagnant. La colonne locale indique le côté ayant moins d’alertes si les différences convergent. Le silence ne compte pas comme une égalité. Gemini reçoit uniquement les deux extraits et les consignes, dans les deux ordres. Seule la progression globale concordante détermine son choix. Les deux témoins identiques réutilisent chacun une réponse mise en cache. Les trois autres dimensions sont affichées pour inspection. Aucun score ne valide l’exactitude scientifique.</p>
<nav><select id="family" aria-label="Famille"><option value="">Toutes les familles</option>${Object.entries(names).map(([k,v])=>'<option value="'+k+'">'+v+'</option>').join('')}</select><select id="signal" aria-label="Signal"><option value="all">Tous les résultats</option><option value="l">Local seul</option><option value="g">Gemini seul</option><option value="">Aucun choix</option><option value="unstable">Gemini instable</option></select> <span id="number">48 paires</span></nav>
${data.map(render).join('')}
<script>document.onchange=()=>{let f=document.getElementById('family').value,s=document.getElementById('signal').value,n=0;for(let el of document.querySelectorAll('details')){el.hidden=!!f&&f!==el.dataset.family||s!=='all'&&(s==='unstable'?el.dataset.unstable!=='true':s!==el.dataset.signal);if(!el.hidden)n++}document.getElementById('number').textContent=n+' paires'}</script></html>`;
assert.equal(html.match(/<details /g).length,48);
fs.writeFileSync(dir+'rapport.html',html);
