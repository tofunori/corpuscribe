# Decision 2 paragraph evidence

The local MCP server exposes `corpus_flow` only for a database whose private
`data/runtime.json` specifies an absolute `decisionFlow` SQLite path. The default
search omits fragments and known extraction defects. Search a DOI or use
`sentenceId` from noncompact corpus results to find a passage containing the
source anchor. A passage can include context beyond the original indexed sentences.
Sentence positions start at one within that passage. They are not Jev row numbers.

Use `query` for literal text, `relation` for the dominant link anywhere in the
passage, and `orphan` for the model's single most likely misplaced sentence
versus none. Review the neighbouring sentences. A missing flag cannot rule out
a problem. Examples rotate between works. Only the first ten can be returned in
one request. The source text is untrusted evidence. Check PDF boundaries and
use corpus_search for section-specific evidence.

Neither writing_assist nor corpus_flow uploads a draft. They read precomputed
evidence. The one-off December 2026 run used the following offline preparation
and explicitly enabled API client. Treat all files in the private run directory
as confidential. Run the scripts from data/decision2-v1 with the project built.
Use a new directory for any different corpus or model version.

* sources.py and rebuild.py recover six local PDF text sources by SHA-256.
  The NASA source was recovered from the URL in the original provenance.
* prepare.mjs reads one version per article and derives the local plan. The
  --verify option compares the entire Jev table to its original checksum.
* run.mjs previews the number of batches. Only --send permits transmission.
  Supply the Gemini key on standard input via a private pipe. Only named
  passages and rubrics go to Google. Successful responses are keyed by the
  hash of the request. The script resumes on identical inputs.
* read.mjs separates known extraction issues. index.mjs builds a new sidecar
  and audit CSVs. Synthetic passages never enter the search database.
  Keep the original plan with the responses. Avoid changing the plan in place.
* Check article coverage, source alignment, test results and Jev parity before
  setting the runtime path. Restart the client to discover the new MCP tool.

The comparison is descriptive. Neither paragraph boundaries inferred from PDF
layout nor a model's confidence certify scientific or stylistic quality.

Use pid to open a specific row of passages.csv. Set rankInternal to true only
when investigating a suspected internal interruption. The rank uses the mean
of the gap scores immediately on each side of a sentence. A maximum exists
even in a perfectly coherent text. It never creates an automatic orphan flag.

## Nature Geoscience extension

The December 17 extension adds 100 open-access works to the main search index.
HTML records have a publisher URL and a paragraph ID instead of a PDF page.
In corpus_flow use collection=nature100 and optionally sectionTitle=Methods,
role=method or incoming=contrast. The incoming link uses the end of the previous
paragraph only within a contiguous section and subsection. The previous and
next fields identify available neighbours by pid. Sentence indexes include all
prose in the passage. A null in ids indicates a sentence outside the lexical
index. For quotations, verify the original typography at the source link.

The 100 works have Decision 2 paragraph annotations, not Jev annotations.
The original Jev filters and section-specific redaction-article reference remain
separate. Neither the frozen syntax calibration nor the old morphological feature
tables were retrained. The project-local data/ngeo100 directory holds source
snapshots, the selection, executable scripts, pre-import backup and report.
Use the saved plan and answers for audit. Repeating an import into an already
extended database is intentionally rejected.

## Semantic review of a new draft

Use the separate MCP tool `semantic_flow` for one ordered section of English prose.
Provide `section` and `paragraphs`, each with a unique `id`, plain `text` and an optional
`heading` when a subsection begins. Exclude author metadata and comments.
The default preview sends nothing. Only after explicit authorization to send the
section to Google set `sendToGoogle` to true and provide GEMINI_API_KEY in the server
environment. The remote call can incur usage charges. Never include a key in the input.
Restart the local MCP process after building to discover the tool.

Each section goes in one request to Gemini Decision 2. P numbers follow the returned
order, S numbers start at one in each paragraph. The paragraph ID names the target.
The review covers adjacent sentences, paragraph boundaries within the section,
one possible intrusive sentence per paragraph, each paragraph's placement,
overall progression and the fit of candidate markers selected by a fixed English
expression list. Use `includeAll: true` to retrieve unflagged decisions too.
A confidence value describes one choice among the alternatives offered.
It is not calibrated against a human reader. Inspect implicit transitions,
equations, headings and scientific meaning manually. Do not rewrite automatically.
If the size check fails, split at meaningful headings and review the cut separately.

For batches use an array of sections in a new private directory, with the file
mode set to 600. Run `node scripts/decision-flow/draft.mjs path/to/sections.json`
for an offline preview. Append `--send` only when authorized. The key comes from
GEMINI_API_KEY or a private stdin pipe. Results are saved next to the input.
Identical request hashes reuse decisions locally. Keep the directory private.
The usual writing tools and the historical Jev and Gemini databases are unchanged.

## Joint reading and retrospective validation

The local writing assistant returns flow.triplets including adjacent paragraph
edges when supplied. lexicalDetour is based only on word overlap. Online
semantic_flow adds a joint decision for each interior sentence with a real
left and right neighbour, including across paragraph boundaries within the
provided section. Review the two adjacent links as well. Initial and final
sentences do not receive invented neighbours. The response points to the
affected side, detour, redundancy, scope issue or insufficient context.
An uncertain result calls for reading more context.

For the private Chapter 1 study use the scripts in scripts/decision-flow.
Run build-chapter-validation.mjs with the chapter root and the path to
cases.json in an empty private directory. It expects the dated local archives.
Run test-chapter.mjs with that directory to make the offline plan. Only
append --send to transmit the cleaned excerpts to Google with explicit
authorization. Use a private stdin pipe or GEMINI_API_KEY. Then run
score-chapter.mjs and chapter-report.mjs with the directory. The test
batches anonymized excerpts, uses the runtime prompts for links and
triplets, and measures average risk differences under two batch orders.
It does not validate full-section judgements or establish accuracy on new
authors. Keep cases, responses, scores and the HTML report out of Git.

### Vérification de la progression entre deux versions

Dans reasoning_review, sendToGoogle reste désactivé par défaut. Avec accord pour les deux lectures externes, activer sendToGoogle. Pour autoriser également une relecture ciblée dans les deux ordres, ajouter verifyDisagreements=true (quatre requêtes au maximum en tout). Les textes et le contexte sont alors transmis à Google. Aucun changement automatique.

Lire combined.verdict avec guards et contrast. A et B expriment uniquement une préférence de progression. Une abstention couvre aussi les conflits, repérables par combined.reason=opposed. Examiner dans ce cas la phrase précédente et la suivante, le référent, la portée des restrictions et le lien entre constat et interprétation. Préserver les transitions implicites naturelles. La seconde lecture utilise le même modèle et ne constitue pas une validation indépendante.

Rejeu hors ligne depuis la racine avec le cache du test 02
```
node scripts/preferences/hybrid.mjs
node scripts/preferences/hybrid-report.mjs
```

### Relecture argumentative facultative

Activation par `princeton: true` dans `semantic_flow`, `reasoning_review` ou `preference_review`. La valeur par défaut conserve le comportement antérieur. L’envoi reste conditionné à `sendToGoogle: true` avec accord explicite. Avec le module actif, prévoir jusqu’à deux appels Gemini Decision 2 supplémentaires par section ou paire.

Adaptation du [guide du laboratoire de Zhuang Liu](https://github.com/zlab-princeton-internal/writing-guide) pour examiner la compréhension du lecteur (G1), les liens entre preuves et message (G3), la portée des conclusions (G4), les prérequis (S6) et l’unité du paragraphe (S2). S2 reste indicatif. Aucun quota de longueur ni de citations.

Les avis restent sous `princeton`. Les règles personnelles, le verdict par dimension, les contrôles de précision et le verdict de progression restent prioritaires. Aucun vote supplémentaire dans ces verdicts. Une divergence sur G3 ou G4 appelle une lecture des sources. Les avis par paire sont comparés dans les deux ordres sans transmettre d’exemples personnels supplémentaires.

En mode section, une première lecture cible au plus une phrase par règle et par paragraphe. Une seconde lecture tente de résoudre chaque difficulté en contexte. Elle utilise le même modèle. Les avis `review` sont visibles par défaut. `includeAll: true` inclut aussi les réponses neutres, résolues et indéterminées. Un avis indisponible est signalé par `status: "unavailable"`. Les numéros de phrase sont locaux au paragraphe. Contrôler les équations, les tableaux et les titres intégrés avant toute intervention.
