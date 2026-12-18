import fs from 'node:fs';
import assert from 'node:assert/strict';
const dir='data/transfer-02/';
const rows=JSON.parse(fs.readFileSync(dir+'results.json'));
const pick=x=>x==='A'||x==='B';
const labels={local:"Règles locales",gemini:"Gemini Decision 2",union:"Au moins une alerte",combined:"Analyse combinée"};
const status={silent:"Silence",equal:"Égalité",unstable:"Instable",unknown:"Incertain",abstain:"Abstention",conflict:"Conflit"};
const tr=x=>status[x]??x;
const why={semantic_support:"Préférence confirmée par un autre critère de Gemini",agreement:"Accord des deux niveaux",local_only:"Indice local seul",position_sensitive:"Jugement sensible à la position",opposed:"Avis opposés",isolated_preference:"Préférence de Gemini sans autre appui",no_preference:"Aucune préférence stable",missing_context:"Contexte insuffisant"};
const esc=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;');
assert.equal(rows.length,30);
const stats={};
for(const key of Object.keys(labels)){
 const choices=x=>[...new Set((key==='union'?[x.local,x.gemini]:[x[key]]).filter(pick))];
 const pos=rows.filter(x=>x.expected!=='equal'),neg=rows.filter(x=>x.expected==='equal');
 const correct=pos.filter(x=>choices(x).includes(x.expected)).length;
 const falseAlarms=neg.filter(x=>choices(x).length).length;
 const wrong=pos.filter(x=>choices(x).some(y=>y!==x.expected)).length;
 stats[key]={correct,wrong,falseAlarms,precision:correct/(correct+wrong+falseAlarms),balancedAccuracy:(correct/pos.length+1-falseAlarms/neg.length)/2};
}
fs.writeFileSync(dir+'summary.json',JSON.stringify(stats,null,2));console.table(stats);
const pct=x=>(100*x).toFixed(1).replace('.',',')+' %';
const page=`<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Corpuscribe · Progression scientifique</title>
<style>body{margin:auto;max-width:920px;padding:4%;background:#f5f6f2;color:#193637;font:17px/1.55 system-ui}h1{font: bold 2.2em Georgia}article,table{background:white;border-radius:10px;margin:18px 0;padding:18px}table{width:100%}td,th{text-align:left;padding:6px}tr:last-child,h3{color:#006657}select{padding:10px}p[lang]{font:1.15em/1.55 Georgia}small{color:#445e64}section{overflow:auto}</style>
<small>CORPUSCRIBE · TEST 02</small><h1>Le lecteur peut-il suivre le raisonnement ?</h1>
18 difficultés simulées et 12 témoins en géosciences. Les réponses attendues ont été définies avant les appels, sans validation indépendante.
<section><table><tr><th>Approche</th><th>Détections</th><th>Fausses alertes</th><th>Précision des alertes</th><th>Exactitude équilibrée</th></tr>
${Object.entries(stats).map(([k,s])=>`<tr><th>${labels[k]}</th><td>${s.correct}/18</td><td>${s.falseAlarms}/12</td><td>${pct(s.precision)}</td><td>${pct(s.balancedAccuracy)}</td></tr>`).join('')}</table></section>
<p>La précision donne la proportion d’alertes justifiées. L’exactitude équilibrée fait la moyenne du taux de détection et du taux de témoins sans alerte. Une abstention sur une difficulté compte comme un échec. Le cumul simple signale tout choix stable de l’un ou l’autre outil, même en cas de désaccord.</p>
<p>Les règles locales favorisent ici la version avec moins d’indices concordants. Gemini juge chaque paire dans les deux sens. Les choix sont ramenés aux lettres d’origine. Une relecture ciblée utilise le même modèle, sans connaître son premier vote. Seule la progression est évaluée. Les données scientifiques sont fictives.</p>
<select aria-label="Afficher" onchange="document.querySelectorAll('article').forEach(a=>a.hidden=this.value&&!a.classList.contains(this.value))"><option value="">Les 30 paires</option><option value="errors">Erreurs de la combinaison</option><option value="check">Relectures ciblées</option><option value="neutral">Témoins</option><option value="order">Ordre seul</option></select>
${rows.map(x=>{let t=x.expected==='equal',v=x.audit;return `<article class="${(t?pick(x.combined):x.combined!==x.expected)?'errors':''} ${t?'neutral':''} ${v.checked?'check':''} ${x.id.startsWith('O')?'order':''}"><h3>${x.id} · ${esc(x.axis)}</h3><p lang="en"><b>A</b> · ${esc(x.a)}</p><p lang="en"><b>B</b> · ${esc(x.b)}</p><b>Attendu · ${tr(x.expected)}</b> — ${esc(x.note)}<br>Local · ${tr(x.local)} &nbsp; Gemini · ${tr(x.gemini)} &nbsp; <b>Combinaison · ${tr(x.combined)}</b><br><small>${why[v.reason]}${v.checked?' · Relecture AB / BA → '+tr(v.forward)+' / '+tr(v.reverse):''}</small><details><summary>Votes initiaux AB / BA</summary>${Object.entries(x.details).map(([k,m])=>k+' · '+tr(m.forward)+' / '+tr(m.reverse)).join('<br>')}</details></article>`}).join('')}</html>`;
assert.equal(page.match(/<article /g).length,30);
fs.writeFileSync(dir+'rapport.html',page);
