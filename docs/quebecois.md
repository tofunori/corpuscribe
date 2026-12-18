# Corpus scientifique français québécois

Le serveur `corpuscribe-qc-mcp` expose un corpus français en lecture seule. Il reprend
le stockage SQLite et la recherche Unicode de Corpuscribe. La calibration
rédactionnelle anglaise n’est pas appliquée au français.

## État et usage

- `qc_corpus_status` indique le nombre de documents et d’articles du corpus de
  référence, les candidats séparés et les limites de provenance.
- `qc_corpus_search` retrouve des phrases françaises exactes, avec filtres de genre,
  section et période. Comptages et exemples utilisent la même sélection.
- `qc_terminology_compare` compare des expressions dans cette sélection. Une
  fréquence ne prouve ni leur équivalence sémantique ni leur justesse scientifique.
- `qc_candidates` montre les sources nouvellement recueillies, les preuves
  documentaires, les vérifications restantes et les versions d’un même article.
- `qc_source_get` retrouve une phrase historique ou un bloc PDF non encore contrôlé.
- `qc_pending_search` cherche dans les PDF nouvellement sélectionnés. Les résultats
  restent des blocs d’extraction, avec leurs pages, sans entrer dans les fréquences
  de référence. Ce périmètre n’a pas encore de sections vérifiées.
- `qc_jev_get` consulte les annotations estimées d’une cible d’un traitement terminé,
  avec l’extrait exact, sa source et les quatre dimensions. Il refuse une cible
  dont le texte ne correspond plus à la source; aucune admission automatique
  comme référence ne découle de ces annotations.
- `qc_jev_search` retrouve les cibles classées selon leur fonction rhétorique,
  posture épistémique, qualité d’extraction et attribution. Les filtres se cumulent;
  le seuil de probabilité s’applique seulement aux dimensions choisies. Les
  résultats comptent des cibles classées et des articles, sans modifier les
  fréquences du corpus de référence.

La référence historique contient 73 documents, dont 19 articles. Les phrases ont une
provenance par ligne et empreinte du JSONL historique; leurs pages PDF et paragraphes
n’ont pas été vérifiés. Les nouveaux PDF ont des pages physiques, des coordonnées et
des empreintes. Un bloc PDF n’est pas automatiquement un paragraphe. Ces blocs sont
exclus des fréquences de référence tant que leur extraction n’a pas été contrôlée.

## Expansion documentaire

La transaction locale `data/quebecois/expansion-2026-09-29` vise environ 200 articles
de sciences naturelles en français, avec priorité télédétection, climat, eau, neige
et environnement. Un rattachement québécois d’au moins un auteur doit être documenté
par une source primaire. Le lieu étudié et l’adresse de la revue ne suffisent pas.

Le consolidateur `python/quebecois_catalogue.py TRANSACTION` conserve les manifestes
des chercheurs et leurs preuves, vérifie les empreintes locales, réunit les versions
par DOI ou titre normalisé et produit `catalogue.json`. Le plafond conservateur de
deux documents par premier auteur inclut les autres genres déjà présents. Le
rapprochement nom de famille/première initiale sert aux quotas et demande révision
en cas d’homonymie. Aucun rôle de direction n’est inféré d’une simple cosignature.

Les articles antérieurs à 2005, les ajouts de 2023 et après, et les rapports restent
identifiables séparément. Les rapports ne comptent pas vers l’objectif de 200 articles.
Le nombre d’articles avec preuves documentaires ne représente pas le nombre
d’articles avec extraction, classification ou style calibrés.

## Classification Jev

Le pilote TypeSafe direct est terminé : 200 extraits issus de 200 articles,
800 décisions et 200 annotations importées dans sa base privée. Son coût calculé
est 0,015877260 USD d’après les tokens retournés. Son journal et sa base restent
conservés. Le skill officiel TypeSafe est installé pour Codex dans ce projet.
L’API utilisée est `https://api.typesafe.ai/v1/systemone`, avec le modèle versionné
`jev-1.13.0`.

Le traitement complet autorisé est terminé et importé dans
`data/quebecois/full-2026-09-29` : **27 075 cibles exactes provenant de 208 articles**,
soit 108 300 décisions. Il couvre 22 994 cibles issues de 187 PDF nettoyés,
3 660 phrases historiques et 421 passages exacts de deux textes HTML primaires.
L’import contient les 27 075 annotations et a passé la réconciliation indépendante
avec toutes les réponses brutes et les sources. Le CSV a été comparé intégralement
à la base, texte et quatre étiquettes compris. Le test réel du MCP couvre une
cible pour chacun des 208 articles, les trois provenances et la recherche filtrée.

Coût calculé du traitement complet : **2,218851474 USD**; avec le pilote,
**2,234728734 USD**. Les réserves inconnues restent **0,24 USD**, soit une exposition
commune comptabilisée de **2,474728734 USD**, sous le plafond autorisé de 5 USD.
Ces calculs ne constituent pas une facture confirmée. Les cinq erreurs reçues
(quatre 503 et un 529) sont conservées; leurs cibles ont toutes été récupérées.

Voir le [rapport final](../data/quebecois/full-2026-09-29/rapport-final.md) et
[les classements complets](../data/quebecois/full-2026-09-29/classements-jev-complet.csv).

Les textes identiques sont dédupliqués au sein de chaque article. Les tableaux,
bibliographies, métadonnées et régions étrangères identifiés restent en réserve.
Les critères de longueur et de ponctuation ne garantissent pas une phrase
syntaxiquement complète; Jev peut encore signaler des fragments résiduels.

Le plafond commun approuvé reste **5 USD**, incluant le pilote, le traitement
complet et les réserves de coût inconnu. Une erreur fournisseur HTTP 503 a arrêté
le premier journal après 137 succès. La reprise utilise un journal séparé,
conserve exactement cet historique et ne refait pas les cibles déjà réussies.
La suite s’est arrêtée sur trois autres 503 puis une surcharge HTTP 529.
Une seconde reprise vérifiée conserve le journal entier et
traite ces statuts après revue exacte. Les réserves du traitement complet sont
0,14 USD (quatre 503 et un 529); OpenRouter conserve sa réserve de 0,10 USD.
 Le coût calculé à partir des tokens ne constitue pas une
facture confirmée.

Les annotations additives reprennent les quatre dimensions du pipeline : fonction
rhétorique, posture épistémique, qualité de l’extraction et attribution. La qualité
d’extraction ne mesure pas la qualité stylistique. Les probabilités restent des
estimations non calibrées et ne déclenchent aucune admission automatique comme
référence. Le modèle, les consignes, le contexte et les sources exactes sont signés.

Le runner `python/quebecois_jev_typesafe_run.py TRANSACTION` vérifie le lot hors
ligne par défaut. L’option `--run` exige une autorisation durable correspondant au
plan et au budget, ainsi qu’une clé TypeSafe dédiée. Il conserve réponse brute,
usage et annotations dans un journal sérialisé, sans retry automatique. Le pilote
terminé est importé par `import_typesafe_pilot.py`; le test MCP vérifie les 200
annotations et leur provenance exacte. Ce pilote ne classe pas les articles en
entier et n’autorise pas à lui seul une nouvelle exécution payante.

La lecture ciblée du pilote concorde avec Jev sur la qualité de 8/13 extraits; cinq
éléments de tableau ou de colonnes mêlées sont classés « prose ». Les seuils de
probabilité observés sur ce petit échantillon ne constituent pas une calibration.
Les blocs PDF doivent être corrigés et une validation française élargie doit
précéder l’admission des nouveaux textes comme référence stylistique. Voir le
[rapport et les classements](../data/quebecois/expansion-2026-09-29/rapport-final.md)
et [le contrat Jev existant](unified-writing.md#jev-contextual-pilot).

Le préparateur complet `python/quebecois_jev_full.py TRANSACTION` et son runner
vérifient les textes, sources, empreintes et autorisations avant appel. La reprise
`python/quebecois_jev_full_recovery.py TRANSACTION` conserve les réponses brutes,
les tokens, les coûts connus et les réserves séparément. Elle autorise au maximum
trois tentatives par cible et quatre travailleurs, avec une cadence limitée à
dix départs par seconde. Seuls les 503 examinés selon la politique signée peuvent
être repris; les erreurs différentes et les réponses incertaines arrêtent le lot.
La reprise additive `python/quebecois_jev_full_transient_recovery.py TRANSACTION`
utilise deux travailleurs, cinq départs par seconde et au moins trente secondes
avant une reprise de surcharge 529. Chaque 503 ou 529 exige une revue exacte de
l’appel et de sa réponse; le plafond et le modèle sont hérités de l’autorisation
complète existante. Les journaux antérieurs restent intacts. Une erreur de
transport, une réponse 200 sans usage ou un autre statut arrête le traitement.
L’import final exige toutes les cibles classées et un journal réconcilié.

La revue indépendante des extractions v3 comprend des PDF ciblés et douze PDF
supplémentaires. Elle contrôle les mots sources, les pages, les empreintes et la
reconstruction, sans certifier visuellement toutes les pages du corpus. Les
sections PDF restent inconnues. La comparaison des labels sur un petit
échantillon par un autre agent ne constitue ni une validation experte humaine
ni une calibration des probabilités en français. Sur les 36 cibles comparées,
les choix admis de l’agent indépendant concordent sur le rôle pour 24/36 cas,
la posture pour 32/36 et l’attribution pour 34/36. La qualité aveugle concorde
pour 34/34 cas, tous de la prose : ce contrôle ne mesure pas le rejet des artefacts.
Voir la [comparaison des étiquettes](../data/quebecois/full-2026-09-29/review/blind-quality-assessment-final.md).

Pour retrouver les résultats propres à l’article, combiner par exemple
`role=resultat` et `attribution=etude`, puis lire la phrase et son contexte.
Cette combinaison est proposée; sa précision n’a pas été mesurée.
Le filtre `qualite=prose` concerne la
lisibilité de l’extraction et ne prouve pas la qualité du style. Les résultats
classés conservent `referenceEligible=false`, `confidenceCalibrated=false` et
`scientificTruthValidated=false`.

Le préparateur hors ligne `python/quebecois_jev.py TRANSACTION --limit 200` écrit
un plan et des cibles exactes dans `jev-proposal/`, sans appel au fournisseur.
Il exige que la base et le catalogue aient la même empreinte. Les cibles sont
réparties entre articles avant de prendre plusieurs phrases d’un même document;
cela diversifie les sources, mais ne garantit pas un équilibre entre fonctions
rhétoriques ou qualités d’extraction. Les sections PDF restent `unknown`.
Les limites de phrase et le français sont encore proposés par des règles
conservatrices; une revue du texte précède leur admission comme référence.

Chaque construction conserve le catalogue utilisé dans un snapshot identifié par
son empreinte. Les régions connues appartenant à une autre note sont conservées
pour audit, puis exclues de la recherche et des cibles Jev.

Le PDF Geomatica 61(3), 2007, fourni par l’utilisateur contient des colonnes
françaises et anglaises parallèles. Les seules régions du corps français sont
retenues pour consultation future. Il reste en réserve documentaire pour
l’écriture : sa langue originale ou son statut de traduction ne sont pas établis.
Yvan Bédard et Yves Bédard sont des personnes distinctes; un rapprochement par
initiale ne suffit pas à établir leur identité pour les quotas.

## Configuration préparée

Après compilation, la commande suivante lance le corpus complet local :

```sh
node /path/to/Corpuscribe/dist/quebecois-server.js \
  --database /path/to/Corpuscribe/data/quebecois/full-2026-09-29/quebecois-full.sqlite
```

Extrait de configuration MCP pour un client local :

```json
{
  "mcpServers": {
    "corpuscribe-fr-qc": {
      "command": "node",
      "args": [
        "/path/to/Corpuscribe/dist/quebecois-server.js",
        "--database",
        "/path/to/Corpuscribe/data/quebecois/full-2026-09-29/quebecois-full.sqlite"
      ]
    }
  }
}
```

Cette configuration est préparée; elle n’a pas été installée dans Claude. Les
configurations des clients et le corpus source restent intacts. Le skill TypeSafe
installé ici appartient au projet Codex; il n’installe pas le MCP dans Claude.
