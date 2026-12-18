# Profil rédactionnel de Nature Geoscience

Version 1.0 · Corpuscribe · 17 décembre 2026

Ce profil décrit 100 publications en libre accès de 2021 à 2026, dont 95 articles et 5 communications brèves. La sélection privilégie la cryosphère, les feux, les aérosols et le climat. La revue ne prescrit pas les valeurs observées ici. Les préférences de Thierry et la fidélité scientifique priment lors de la révision.

## Ce qui distingue les cinq sections

| Section | Articles | Paragraphes | Mots par phrase¹ | Phrases par paragraphe¹ | Début en « We » | Marqueur de prudence |
|---|---:|---:|---:|---:|---:|---:|
| Résumé | 100 | 100 | 26 (20–33) | 7 (7–8) | 11,8 % | 12,7 % |
| Introduction | 100 | 364 | 28 (22–35) | 5 (4–7) | 3,8 % | 11,5 % |
| Résultats | 95 | 360 | 29 (21–38) | 5 (4–7) | 4,8 % | 6,5 % |
| Discussion | 99 | 502 | 29 (22–38) | 5 (4–7) | 3,9 % | 26,0 % |
| Méthodes | 100 | 1 342 | 25 (18–34) | 5 (3–7) | 9,0 % | 3,7 % |

¹ Médiane et quartiles. Chaque publication a le même poids dans chaque section à laquelle elle contribue. Les pourcentages représentent la moyenne des proportions de phrases par publication. La liste des marqueurs de prudence inclut notamment « may », « might », « could », « likely » et certaines formes de « suggest ». Elle ne suffit pas à déterminer la force d’une conclusion. Le décompte lexical inclut les nombres, avec retrait des appels bibliographiques numériques et des expressions mathématiques balisées.

## Comment relire un passage

Les cinq liens ci-dessous ouvrent le même [article sur les feux boréaux nord-américains](https://www.nature.com/articles/s41561-026-01940-3). Ils permettent de comparer les fonctions dans un seul travail. Les titres affichés par la revue restent visibles dans Corpuscribe.

### [Résumé](https://www.nature.com/articles/s41561-026-01940-3#Abs1)

Vérifier si le lecteur peut retrouver la question, la comparaison, le résultat principal et sa portée sans consulter le reste de l’article. Dans 88 résumés sur 100, au moins une phrase commence par « Here ». Cette formulation peut aider à signaler la contribution des auteurs lorsqu’elle est difficile à repérer. Elle reste facultative.

### [Introduction](https://www.nature.com/articles/s41561-026-01940-3#Sec1)

Repérer le passage des connaissances établies à la question encore ouverte. Dans 71 introductions sur 100, au moins une phrase commence par « However ». Avant d’ajouter ce connecteur, vérifier si la phrase oppose réellement deux éléments. Une question laissée ouverte par les observations précédentes peut suffire à relier les idées.

### [Résultats](https://www.nature.com/articles/s41561-026-01940-3#Sec2)

Identifier la quantité, la référence de comparaison, la période et l’échelle spatiale. Environ 58 % des liens entre phrases correspondent à un développement de l’idée précédente selon Decision 2. Pour une succession de valeurs, vérifier que chaque changement de région, de période ou de dénominateur est explicite. Garder les incertitudes et les renvois près de la valeur concernée.

### [Discussion](https://www.nature.com/articles/s41561-026-01940-3#Sec4)

Repartir du résultat précis, puis examiner le mécanisme proposé, les explications concurrentes et les limites de l’interprétation. Decision 2 classe environ 27 % des liens comme des inférences, contre 9 % dans les résultats. Une transition vers un mécanisme possible doit préserver le degré d’incertitude. La proximité entre les termes utilisés pour le classement et ceux de la prudence peut accentuer le contraste entre sections.

### [Méthodes](https://www.nature.com/articles/s41561-026-01940-3#Sec5)

Suivre une observation de sa sélection au résultat calculé. Environ 18 % des liens concernent une succession d’étapes ou de moments. Rapprocher chaque exception de la règle à laquelle elle s’applique. Dans 90 articles, une phrase au moins commence par « We », mais ces phrases représentent en moyenne 9 % des phrases de méthodes. Un choix des auteurs peut justifier ce sujet. Un processus physique ou une donnée constitue souvent un sujet plus clair ailleurs.

## Origine des sections et limites

Sur 3 244 paragraphes HTML, 2 668 sont classés et 576 restent disponibles hors profil. L’analyse descriptive utilise les 14 320 phrases des paragraphes classés. Les recherches lexicales portent sur les 13 955 phrases déjà indexées dans ces mêmes paragraphes. Les autres phrases restent accessibles dans leur contexte. Les résultats ne s’ajoutent pas aux comptes du corpus principal.

- Le résumé et les méthodes reprennent les titres de l’éditeur. Seuls deux articles possèdent une rubrique « Results » et cinq une rubrique « Discussion », soit 27 paragraphes de chaque type.
- L’introduction correspond à l’ouverture de « Main ». Neuf articles ont une limite spécifique après examen de leurs ouvertures. Cette limite reste interprétative.
- Pour le reste, les fonctions sont déduites des annotations de rôle déjà calculées par Decision 2. Le seuil de sélection est de 0,65 pour la probabilité de résultat ou pour la somme des probabilités d’explication, d’implication et de limite, avec un rôle dominant de ce dernier groupe pour la discussion. Il s’agit d’un choix de classement. Ces valeurs ne garantissent pas une attribution exacte. Un titre thématique peut contenir plusieurs fonctions.
- Entre les seuils 0,55 et 0,75, les résultats passent de 471 à 243 paragraphes et la discussion de 586 à 409. La médiane reste à cinq phrases par paragraphe dans les deux sections. La médiane de longueur varie de 28 à 29 mots dans les résultats et reste à 29 en discussion.
- Les transitions entre paragraphes sont comptées uniquement lorsque les deux voisins d’origine appartiennent à la même fonction et qu’un lien a été analysé. L’absence de liens entre résumés ne mesure pas leur fluidité.

## Utilisation locale

Dans une nouvelle session MCP, appeler `nature_profile` pour les cinq profils ou préciser `section` parmi `abstract`, `introduction`, `results`, `discussion` et `methods`. L’alias `intro` est accepté par les outils de recherche et de révision.

Pour ce corpus local, `writing_assist`, `corpus_search` et `terminology_compare` utilisent automatiquement le profil pour ces cinq sections. `journal=legacy` conserve l’accès au corpus historique par section. Sans section, la recherche habituelle reste active. Les annotations Jev ne sont pas combinées avec cette référence.

Dans `corpus_flow`, `profileSection` filtre par fonction et `sectionTitle` par titre original. Le champ `pid` retrouve un paragraphe à partir du `paragraphId` fourni par la recherche. Les comparaisons avant et après conservent la même référence. Aucun brouillon n’est transmis à Google par ce profil.

Pour reproduire le calcul depuis la racine de Corpuscribe, exécuter `npm run build` puis `node scripts/decision-flow/build-nature-profile.mjs`. Le calcul lit les annotations locales et produit le profil, les statistiques et le registre de classement dans `data/ngeo100/`. L’activation passe par le chemin absolu `natureProfile` de la configuration locale. Les comptages historiques Jev, le profil syntaxique global et les documents sources restent distincts.
