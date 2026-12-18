# Corpuscribe Lite

## Rédaction courante

Utiliser `writing_assist` en deux étapes. Donner le paragraphe complet, la section, le format et si possible les deux paragraphes voisins à `prepare`. Fournir à `check` le texte révisé et le même `snapshotId`. Le mode local est actif par défaut. Vérifier les formulations avec `corpus_search` dans la même section. Le profil de revue reste une référence descriptive.

| Champ | Lecture |
|---|---|
| `summary.status = correct` | Une préférence lexicale explicite est enfreinte. Vérifier le contexte avant toute intervention. |
| `review` | Vérifier une difficulté de lecture possible. |
| `keep` | Aucun signal local prioritaire. |
| `verify_source` ou `summary.reviewSource` | Inspecter les variations de portée, les nombres, les unités, les réserves et les références. Cette vérification reste nécessaire même en présence d’une alerte de vocabulaire. |

Les quatre axes sont le vocabulaire, la précision, la fluidité et la structure. Les indices faibles restent comptés dans `weakHints`. Fournir `detailed=true` à chaque étape pour consulter les indices lexicaux, la chronologie du raisonnement, les triplets, les liens et la syntaxe facultative. Les changements scientifiques restent accessibles dans `revision` dans les deux formats. Aucun verdict ne valide la science ni ne modifie le texte.

## Audit et pré-soumission

Pour `semantic_flow`, le mode `audit` regroupe les signaux par paragraphe dans `groups`. Les numéros de phrase sont locaux. Un groupe sans identifiant porte sur la section entière. Examiner les transitions avec les paragraphes voisins et vérifier les renvois aux tableaux ou équations dans la source. Une alerte groupée peut couvrir plusieurs points.

Le mode `presubmission` ajoute la grille Princeton et sa vérification ciblée. Le paramètre historique `princeton` reste prioritaire si fourni. `includeAll=true` renvoie les décisions brutes et le détail de la grille. Les clients qui lisaient directement `results` doivent demander cette option et filtrer sur `flag`. Les clients qui lisaient les triplets de `writing_assist` doivent demander `detailed=true`.

Comparer deux ordres possibles avec `reasoning_review` et, si la question le justifie, `verifyDisagreements=true`. La seconde lecture ne part que si une décision reste possible. Les avis opposés sont laissés à la relecture humaine. Pour comparer les quatre préférences personnelles, utiliser `preference_review`. Ce dernier peut inclure des exemples privés dans les requêtes. Les deux modes de comparaison gardent leur option Princeton explicite.

Toute transmission exige `sendToGoogle=true` et l’autorisation de l’utilisateur. Aucun changement de mode n’active seul la transmission. Sans cela, l’audit prépare un aperçu local. Les formules et les citations doivent toujours être contrôlées à la source.

## Vérification locale

Les tests de non-régression sont dans `test/lite.test.ts` et `test/mcp.integration.test.ts`. Depuis le projet, lancer `npm run build` puis `node scripts/preferences/lite-eval.mjs` pour rejouer les deux jeux à partir des réponses archivées. Le rejeu normal ne fait aucun appel externe. Il exige la copie de référence et les données locales de `data/lite-01`. Les données du corpus et les clés sont exclues du code. La taille comparée est celle du JSON local de préparation et de vérification sur une base en mémoire, sans mesure du temps réseau.
