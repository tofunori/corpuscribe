import fs from 'node:fs';
import assert from 'node:assert/strict';
const read=f=>JSON.parse(fs.readFileSync(f)),base='data/lite-01/',data=read(base+'comparison.json');
const esc=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const names={abstain:'Indécis',equal:'Équivalence',A:'A',B:'B'};
const page=`<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Corpuscribe Lite · Validation</title><style>body{font:17px/1.5 system-ui;color:#143537;background:#f3f6f4;max-width:940px;margin:auto;padding:4%}h1,h2,p[lang]{font-family:Georgia}article,details,header{padding:14px 22px;background:white;margin:10px 0;border-radius:10px}header{background:#123b40;color:white}summary{cursor:pointer}table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:8px;border-bottom:1px solid #b5cfcc}article{overflow:auto}.review{border-left:5px solid #cb8838}button{padding:10px;cursor:pointer}body.filter details:not(.review){display:none}</style>
<header><small>CORPUSCRIBE LITE · 17 DÉCEMBRE 2026</small><h1>Comparaison sur 60 paires</h1></header>
<p>Chaque jeu contient 18 difficultés et 12 témoins. Les paires sont synthétiques. Chaque choix est évalué dans les deux ordres de présentation. Une abstention est un échec sur une difficulté et évite une fausse alerte sur un témoin. Les jugements attendus ont été fixés avant les appels, sans annotation indépendante.</p>
<p>Les deux versions ont manqué les mêmes difficultés inédites. R06 porte sur la place du motif qui justifie une inférence. P03 présente un lien causal injustifié. Toujours vérifier les inférences dans les sources.</p>
<button onclick="document.body.classList.toggle('filter')">Filtrer les erreurs et les désaccords / tout afficher</button>
${Object.keys(data).reverse().map(dir=>{
 const [a,b]=data[dir],items=read(dir+'results.json');
 assert.equal(items.length,30);
 return `<article><h2>${dir===base?'Nouveaux passages':'Jeu antérieur utilisé pour le calibrage'}</h2><table><tr><th>Version</th><th>Détections</th><th>Fausses alertes</th><th>Appels simulés</th></tr>${[a,b].map(s=>`<tr><td>${s===a?'Avant':'Lite'}</td><td>${s.correct}/18</td><td>${s.falseAlarms}/12</td><td>${s.calls}</td></tr>`).join('')}</table><p>Volume des réponses locales réduit de ${(100*(1-b.bytes/a.bytes)).toFixed(1).replace('.',',')} % sur une base en mémoire. Les appels sont comptés par rejeu du cache, sans facturation supplémentaire. Les réponses distantes communes sont réutilisées.</p></article>`+items.map((x,i)=>{
 const lhs=a.rows[i],rhs=b.rows[i];assert.equal(lhs.id,x.id);assert.equal(rhs.id,x.id);
 const target=x.expected==='equal'?'abstain':x.expected,review=lhs.verdict!==target||rhs.verdict!==target;
 return `<details class="${review?'review':''}"><summary>${x.id} · Attendu ${names[x.expected]} · Avant ${names[lhs.verdict]} · Lite ${names[rhs.verdict]}</summary><p lang="en">A · ${esc(x.a)}</p><p lang="en">B · ${esc(x.b)}</p></details>`
 }).join('')
}).join('')}</html>`;
assert.equal(page.match(/<details /g).length,60);
fs.writeFileSync(base+'rapport.html',page);
