import fs from 'node:fs';
import assert from 'node:assert/strict';
process.umask(0o077);
const dir='data/preferences-v1/',read=k=>JSON.parse(fs.readFileSync(dir+k+'.json'));
const d=read('results'),s=read('stress-results');assert.equal(d.fingerprint,s.fingerprint);
const groups=[['Inédits synthétiques',d.items.slice(0,24)],['Chapitre 1 réservé',d.items.slice(24)],['Contrôles ciblés',s.items]];
const axes={flow:'Fluidité',precision:'Précision scientifique',vocabulary:'Vocabulaire',structure:'Structure argumentative'};
const verdict={A:'Avant',B:'Après',tie:'Égalité',unstable:'Instable',uncertain:'Indéterminé'};
const esc=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const hit=(x,k)=>x[k][x.axis]===(x.expected||'B');
const score=(xs,k)=>xs.length?xs.filter(x=>hit(x,k)).length+' / '+xs.length:'—';
const table=xs=>'<table><tr><th>Dimension principale</th><th>Sans profil</th><th>Avec profil</th></tr>'+[...Object.entries(axes),['all','Ensemble']].map(([k,v])=>{const a=xs.filter(x=>k==='all'||x.axis===k);return '<tr><td>'+v+'</td><td>'+score(a,'generic')+'</td><td>'+score(a,'profile')+'</td></tr>'}).join('')+'</table>';
const cards=xs=>xs.map(x=>`<details data-axis="${x.axis}" data-hit="${hit(x,'profile')}"><summary>${x.id} · ${axes[x.axis]} · attendu : ${verdict[x.expected||'B']} · profil : ${verdict[x.profile[x.axis]]}</summary>${x.context?'<p>Contexte fictif fourni aux deux modèles de lecture · '+esc(x.context)+'</p>':''}<div class="pair"><section><b>Avant</b><pre>${esc(x.before)}</pre></section><section><b>Après</b><pre>${esc(x.after)}</pre></section></div><table><tr><th>Dimension</th><th>Sans profil</th><th>Avec profil</th></tr>${Object.entries(axes).map(([k,v])=>'<tr><td>'+v+'</td><td>'+verdict[x.generic[k]]+'</td><td>'+verdict[x.profile[k]]+'</td></tr>').join('')}</table></details>`).join('');
const html=`<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Corpuscribe · Profil rédactionnel</title>
<style>body{max-width:1040px;margin:4% auto;padding:0 18px;color:#152e43;background:#f2f6f7;font:17px/1.55 system-ui}h1{font: bold 36px Georgia}b,h2{color:#086459}table{border-collapse:collapse;width:100%;background:white;text-align:left;margin:1em 0}td,th{padding:9px;border-bottom:1px solid #dee6ec}details{background:white;border-left:4px solid #198570;margin:6px 0;padding:10px}details[data-hit=false]{border-color:#bc6a33}summary,select{cursor:pointer;font-weight:600}pre{font:16px/1.5 Georgia;white-space:pre-wrap;overflow-wrap:anywhere}.pair{display:grid;grid-template-columns:1fr 1fr;gap:20px}select{padding:10px}nav{position:sticky;top:0;background:#f2f6f7;padding:8px 0} @media(max-width:710px){.pair{display:block}body{font-size:14px}}</style>
<b>CORPUSCRIBE　·　17 DÉCEMBRE 2026</b><h1>Quatre dimensions de la révision scientifique</h1>
<p>La personnalisation améliore surtout le vocabulaire dans les exercices. Dans les textes historiques, les deux lectures concordent avec ta révision dans cinq cas sur quatorze. Aucune préférence de style ne justifie à elle seule une modification scientifique.</p>
<p>Profil local de 114 exemples, dont 101 décisions du chapitre et 13 corrections courtes. Classement éditorial par dimension dominante, attribué pour cette étude. Gemini Decision 2 reçoit les règles et un exemple proche par dimension. Aucun poids du modèle n’a été modifié.</p>
<p>Chaque paire est présentée dans les deux sens, avec et sans profil. Le résultat compte uniquement si les deux ordres donnent le choix attendu pour la dimension principale. Une égalité, une incertitude ou une réponse instable ne compte que si elle correspond à la consigne. Les passages du chapitre ont déjà servi lors d’une évaluation antérieure, mais restent exclus de ce calibrage. Les exercices et leurs réponses attendues ont été créés pour le test, sans validation humaine indépendante. Les contrôles ciblés ont été ajoutés après le premier essai, sans ajustement du profil. Les extraits sont normalisés pour le test et ne doivent pas être repris comme texte source.</p>
<nav><select id="axis" aria-label="Dimension"><option value="">Toutes les dimensions</option>${Object.entries(axes).map(([k,v])=>'<option value="'+k+'">'+v+'</option>').join('')}</select> <label><input type="checkbox" id="miss"> Désaccords uniquement</label></nav>
${groups.map(([name,xs])=>'<h2>'+name+'</h2>'+table(xs)+cards(xs)).join('')}
<script>document.onchange=()=>{const a=document.getElementById('axis').value,m=document.getElementById('miss').checked;for(const d of document.querySelectorAll('details'))d.hidden=!!a&&a!==d.dataset.axis||m&&d.dataset.hit==='true'}</script></html>`;
assert.equal(html.match(/<details /g).length,50);
fs.writeFileSync(dir+'rapport.html',html);
