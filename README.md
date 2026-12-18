<p align="center">
  <img src="docs/assets/banner.png" alt="Corpuscribe — Write with the language of your literature." width="100%">
</p>

<p align="center">
  <a href="https://github.com/tofunori/corpuscribe/actions/workflows/ci.yml"><img src="https://github.com/tofunori/corpuscribe/actions/workflows/ci.yml/badge.svg" alt="CI status"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-182C32?style=flat-square" alt="MIT license"></a>
  <img src="https://img.shields.io/badge/interface-MCP-D65A36?style=flat-square" alt="MCP interface">
  <img src="https://img.shields.io/badge/database-SQLite-182C32?style=flat-square" alt="SQLite database">
</p>

<p align="center">
  <strong>A scientific writing companion grounded in your literature.</strong><br>
  Find the wording. Inspect the examples. Keep the source.
</p>

<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="#three-tools-one-corpus">Tools</a> ·
  <a href="docs/database.md">Database guide</a> ·
  <a href="CONTRIBUTING.md">Contributing</a>
</p>

---

## Let your literature inform your language

How do researchers express uncertainty? Is a formulation common across several papers, or repeated in just one? What wording accompanies a particular kind of estimate?

Corpuscribe brings those questions into your AI writing workflow. Its local MCP server searches a prepared literature database, compares formulations, and returns sentences with their article and page references. Your writing assistant uses those examples to suggest revisions you can inspect.

| Find the wording | Keep the context | Check the evidence |
| :--- | :--- | :--- |
| Compare formulations across articles. | Filter examples using existing Jev classifications. | Return article identifiers, pages and source identifiers. |

**Early release · v0.2.** Local writing tools are available, including the unified `writing_assist` prepare/check workflow and the experimental legacy diagnostic. The host assistant writes the revision; the server retrieves examples and checks protected changes. PDF ingestion and automatic classification are outside this server's current scope. The user-facing tool is Corpus; technical `corpuscribe` identifiers remain compatible.

For an optional review of draft transitions, paragraph progression and logical connectors, see [semantic_flow](docs/decision-flow.md#semantic-review-of-a-new-draft). Preview is local. Explicit online review sends the supplied section to Google Gemini Decision 2.

### Unified scientific revision

Use `writing_assist` to prepare the original paragraph, rewrite with the host assistant,
then check the full candidate against the returned snapshot. The default `thesis-natural`
profile integrates registre-naturel editorial rules without importing incompatible old
statistics. Scientific meaning and explicit user instructions take priority over style.

The workflow preserves source spans, percentages and citations, applies active Jev
filters, retrieves article-diverse examples, and retains one reference throughout a
revision. No hidden model calls, manuscript edits or automatic scientific approval.
Optional local spaCy analysis uses `CORPUSCRIBE_PYTHON`; it is not required for lexical
diagnostics. See the [workflow and host adapter](docs/unified-writing.md) and the
[implementation ledger](docs/implementation-progress.md) for precise limits and work
still required for section-calibrated profiles.

## From literature to a revision

```mermaid
flowchart LR
    A[Prepared literature corpus] --> B[(Local SQLite database)]
    J[Optional Jev classifications] --> B
    B --> C[Corpuscribe MCP]
    C --> D[Your writing assistant]
    D --> E[Revision with sourced examples]
    classDef paper fill:#F4F0E8,stroke:#182C32,color:#182C32
    classDef accent fill:#182C32,stroke:#182C32,color:#ffffff
    class A,B,J,D,E paper
    class C accent
```

The server queries saved data. It makes no model calls and requires no API key. An optional upstream classifier can attach rhetorical labels before you search.

## Quick start

Use Node.js 22 or newer for the documented setup. The repository's CI tests Node.js 22.

```bash
git clone https://github.com/tofunori/corpuscribe.git
cd corpuscribe
npm ci
npm run build
```

Point the server at an existing compatible database, or try the included **fictional two-sentence corpus** with Python 3:

```bash
python3 - <<'PY'
import sqlite3
from pathlib import Path
path = Path('data/demo.sqlite')
path.parent.mkdir(exist_ok=True)
if path.exists():
    raise SystemExit('Demo database already exists; use it without recreating it.')
with sqlite3.connect(path) as db:
    db.executescript(Path('examples/demo.sql').read_text())
PY
node dist/server.js --database "$PWD/data/demo.sqlite"
```

The server uses **stdio**: it waits for an MCP client rather than opening a webpage or an interactive terminal prompt.

Reconnect your MCP client after updating the server. Version 0.2 uses a read-only normalized-text cache, refreshed after external database commits; no index rebuild is required. Searches default to whole phrases, not substrings. `corpus_search` now returns an envelope containing `examples`, matching semantics and coverage rather than a bare array. See the [database contract](docs/database.md).

### Connect your assistant

Add this entry to a client that accepts an `mcpServers` configuration, replacing the two paths with absolute paths on your machine:

```json
{
  "mcpServers": {
    "corpuscribe": {
      "command": "node",
      "args": [
        "/absolute/path/to/corpuscribe/dist/server.js",
        "--database",
        "/absolute/path/to/linguistic.sqlite"
      ]
    }
  }
}
```

You can alternatively supply the database path through `CORPUSCRIBE_DB`. The server does not automatically load `.env` files. Client configuration formats vary; the JSON above is a configuration example, not an automatic installer.

## Four tools, one corpus

| Tool | What it returns | Example input |
| :--- | :--- | :--- |
| `corpus_status` | Eligible sentence, article and source counts; stored Jev coverage. | `{}` |
| `corpus_search` | Three examples by default, up to 50, with provenance and optional label filters. | `{"query":"may underestimate","limit":3}` |
| `terminology_compare` | Compare 2–12 candidates in one call, with counts and sourced examples. | `{"terms":["upper bound","maximum estimate"]}` |
| `writing_diagnose` | Experimental article-balanced length reference, repeated openings and optional revision checks. | `{"text":"Your English paragraph.","original":"Optional original version."}` |

### Scientific paragraph diagnostics (experimental)

`writing_diagnose` compares sentence lengths with the prepared corpus. Each article has equal weight; exact whitespace-normalized duplicate sentences within an article are counted once. The reference excludes ambiguous line-break hyphens, sentences without accepted terminal punctuation, and lengths outside 5–100 tokens. These filters reduce extraction noise but do not certify clean prose. Returned coverage and quantiles describe this retained subset, not every sentence in the database.

Optional `referenceArticles` selects exact article identifiers. Optional `rhetoricalFilters` selects existing Jev annotations under `jev_sync_metadata.active_schema_hash`; filtered requests require that explicit schema. No annotation or paid model call is made. The tool records a reference fingerprint and analyzer version so comparisons can be traced. This is not a saved historical snapshot.

Percentiles and length alerts require at least 20 articles and 500 retained sentences. This operational guard is provisional, not a statistically validated threshold. Small reference sets still return descriptive quantiles and coverage. Sections are pooled; the tool does not infer Methods or Discussion.

For a revision, pass `original` alongside the revised `text`. The tool flags changed inventories of numbers, recognized citations and selected uncertainty words. These are review prompts: unchanged inventories do not guarantee unchanged meaning, attribution, units or uncertainty scope. Markdown bracket groups are treated conservatively as possible citations. Numbers in intervals are recognized across common dash forms; mathematical notation still requires review.

Rhythm variation is descriptive only and requires five supplied sentences; there is no calibrated paragraph baseline. Three identical consecutive two-token openings are flagged for inspection. The sourced examples illustrate length, not semantic similarity. Use `corpus_search` or `terminology_compare` to find wording appropriate to the intended meaning. No human/AI score, automatic shortening or automatic substitutions are provided.

Example request: “Diagnose this paragraph against my corpus, inspect any changed uncertainty markers, then find sourced wording examples for the transitions that need improvement.” Reconnect the MCP client after rebuilding to discover the new tool.

For alternative wording, submit the original and candidate formulations together using `terminology_compare`, rather than searching each separately. `rhetoricalFilters` apply to both counts and examples; `exampleLimit` (0–5, default 3) controls response size. Both search and comparison default to compact examples (article, page, source identifier and text); pass `compact: false` for full fields. The tool retrieves evidence for assistant-supplied candidates; it does not generate replacements or prove that they mean the same thing. `corpus_status` is optional and need not precede a search.

Responses contain JSON in `content[0].text`; the redundant `structuredContent.result` copy is no longer emitted. Programmatic clients should parse the text JSON. `compact: false` restores full example fields, not the duplicate envelope.

### Find cautious language

Call `corpus_search` with:

```json
{
  "query": "underestimate",
  "limit": 5,
  "rhetoricalFilters": [
    { "label": "certainty", "choice": "possible", "minProbability": 0.9 }
  ]
}
```

The fictional demo corpus returns this sentence inside the tool's result:

```json
{
  "id": "demo-1",
  "article": "demo:paper-a",
  "title": "Fictional snow study",
  "pagePdf": 4,
  "sourceId": "demo:source-a",
  "text": "These assumptions may underestimate melt.",
  "wordCount": 6
}
```

In a writing session, try: **“Find examples of ‘may underestimate’, show their sources, and use them to suggest a cautious revision of my sentence.”** The assistant proposes the revision; Corpuscribe supplies the examples.

## Read the counts correctly

- Search defaults to **normalized whole-phrase matching**, including PDF line breaks. Substring modes are explicit; none is semantic retrieval.
- `occurrences` currently counts **matching sentences**, not individual repetitions of a term.
- Article counts help distinguish broad usage from repeated wording in one source. Source duplication depends on the upstream database.
- A common expression is evidence of usage, not proof of scientific correctness or a universal style rule.
- Jev labels are optional and probabilistic. Versioned tables use the active schema only; result coverage distinguishes annotated and probability-filtered populations. Labels do not validate scientific claims.

See the [database contract](docs/database.md) for required columns and coverage definitions.

## Your corpus stays under your control

The SQLite connection is read-only. The repository contains code and fictional examples; personal databases, PDFs and environment files are ignored by Git.

Retrieved sentences are returned to your MCP client. If that client uses a hosted model, the excerpts it includes in its prompts may be sent to that provider. Choose a client appropriate for your corpus.

## Development

```bash
npm test
npm run check
npm run build
```

Tests use a synthetic SQLite fixture. See [Contributing](CONTRIBUTING.md) for reporting problems and proposing changes.

### Next directions

- Linguistic feature queries for verbs, adverbs and connectors.
- Richer classification provenance and schema selection.
- Corpus-aware paragraph diagnostics.
- Easier corpus preparation and onboarding.

These are planned directions, not tools available in v0.1.

---

<p align="center"><strong>Write with the language of your literature.</strong><br>Open source · <a href="LICENSE">MIT license</a></p>
