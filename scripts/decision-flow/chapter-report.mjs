import fs from 'node:fs';
process.umask(0o077);
const dir=process.argv[2]+'/',read=k=>JSON.parse(fs.readFileSync(dir+k+'.json'));
const {summary,rows,stats}=read('scores'),cases=read('cases');
const esc=v=>String(v).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const fmt=v=>(100*v).toFixed(2).replace('.',',');
const verdict=t=>t.excluded?'Hors test':t.control?'Témoin':t.trio.delta.every(d=>d>0)?'Après × 2':t.trio.delta.every(d=>d<0)?'Avant × 2':'Variable';
const labels={incoming:'entrée faible',outgoing:'sortie faible',intrusion:'digression',reference:'référent ou échelle',redundant:'redondance',gap:'rupture',uncertain:'incertain'};
const cards=stats.map((t,i)=>{
 const c=cases[i],cat=verdict(t);
 const block=c.parts.map(p=>'<small>'+esc(p.source)+'</small><div class="pair">'+[p.before,p.after].map((v,j)=>'<section><b>'+(j?'Après':'Avant')+'</b><pre>'+esc(v.replace(/^%.*$/gm,''))+'</pre></section>').join('')+'</div>').join('');
 const flags=rows.filter(r=>r.id===c.id&&r.flag).map(r=>'<li>Lecture '+(r.pass+1)+' · '+(r.side==='before'?'avant':'après')+' · extrait '+(r.part+1)+' · '+[r.from,r.center,r.to].filter(Boolean).join(' → ')+(r.center?'':' → P'+(Number(r.paragraph.slice(1))+1)+'S'+r.sentence)+' · '+labels[r.choice]+'</li>').join('');
 return '<details data-tag="'+cat+'"><summary>'+c.id+' · '+c.group+' <strong>'+cat+'</strong></summary>'+
 (t.excluded?'<p>'+({equation:'Équation affichée',short:'Moins de trois phrases dans une version',same:'Texte normalisé identique'})[t.excluded]+'</p>':'<p>Écarts en points, lectures 1 et 2 · Paires '+t.duo.delta.map(fmt).join(' / ')+' · Triplets '+t.trio.delta.map(fmt).join(' / ')+'</p><ul>'+flags+'</ul>')+block+'</details>';
}).join('');
const t=summary.trio,d=summary.duo;
const html=`<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Corpuscribe · Validation du chapitre 1</title>
<style>body{max-width:1080px;margin:4% auto;padding:0 18px;background:#f5f7f7;color:#19333b;font:17px/1.55 system-ui}h1{font: bold 36px Georgia}b,strong,small{color:#056659}strong{float:right}table{border-collapse:collapse;width:100%;text-align:left;background:white}td,th{padding:10px;border-bottom:1px solid #ccdada}summary,select{padding:12px;cursor:pointer}details{background:white;padding:0 12px;margin:7px 0}pre{white-space:pre-wrap;overflow-wrap:anywhere;font:16px/1.5 Georgia}.pair{display:grid;grid-template-columns:1fr 1fr;gap:20px}section{min-width:0}small{overflow-wrap:anywhere}li{font-size:14px}@media(max-width:700px){.pair{display:block}body{font-size:15px}strong{float:none}}</style>
<b>CORPUSCRIBE　/　CHAPITRE 1　/　17 DÉCEMBRE 2026</b>
<h1>La phrase du milieu fait-elle le lien ?</h1>
<p>Sur 109 décisions, les triplets favorisent la version approuvée deux fois sur deux dans ${t.all.twice} cas. Ils favorisent deux fois la version précédente dans ${t.all.opposite} cas. Les 31 autres changent de sens entre les lectures. Garder les deux diagnostics et relire les désaccords.</p>
<table><tr><th>Mesure</th><th>Paires</th><th>Triplets</th></tr>${[['Après favorisé en moyenne',d.all.preferred,t.all.preferred,109],['Historique',d.initial.preferred,t.initial.preferred,89],['Décisions récentes',d.recent.preferred,t.recent.preferred,20],['Après favorisé à chaque lecture',d.all.twice,t.all.twice,109],['Même nombre de fenêtres avant et après',d.sameLength.preferred,t.sameLength.preferred,68]].map(([title,x,y,n])=>'<tr><td>'+title+'</td><td>'+x+' / '+n+'</td><td>'+y+' / '+n+'</td></tr>').join('')}</table>
<h2>Comment lire les résultats</h2>
<p>Deux lectures indépendantes de l’étiquette avant/après, par le même modèle Gemini Decision 2. Les variantes d’un cas sont séparées et l’ordre des lots varie. Aucun motif de correction ni verdict humain transmis. Les décisions couvrant plusieurs endroits sont regroupées. Le texte affiché conserve le LaTeX. Les appels utilisent des extraits nettoyés, sans commentaires ni clés de citation. Les frontières de phrases sont automatiques.</p>
<p>Le risque moyen est la probabilité de rupture pour une paire, ou la somme des probabilités des cinq problèmes pour un triplet. Écart positif = risque moyen plus faible après. Les deux échelles diffèrent. Même un écart infime compte dans la direction. Ces scores ne sont pas étalonnés. Les alertes affichées correspondent au choix dominant. P et S numérotent les paragraphes et phrases dans chaque extrait.</p>
<p>Sur ${t.locations} positions de triplets, ${t.stable} classifications se répètent. Seules ${t.common} des ${t.union} positions signalées au moins une fois le sont aux deux lectures. Les témoins H32 et H49 sont identiques mais les scores fluctuent. Cinq cas avec équations et un extrait trop court sont exclus. Les révisions mêlent style et contenu. Des passages se recoupent et les règles ont été conçues en partie sur ces exemples. Ce test rétrospectif ne mesure ni la justesse scientifique ni la précision sur un autre chapitre.</p>
<h2>117 décisions à examiner</h2>
<select aria-label="Filtrer" onchange="document.querySelectorAll('details').forEach(d=>d.hidden=!!this.value&&d.dataset.tag!==this.value)"><option value="">Tous les cas</option>${[...new Set(stats.map(verdict))].map(s=>'<option>'+s+'</option>').join('')}</select>${cards}</html>`;
fs.writeFileSync(dir+'rapport.html',html);
