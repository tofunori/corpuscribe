<p align="center">
  <img src="docs/assets/banner.png" alt="Corpuscribe — Write with the language of your literature." width="100%">
</p>

<p align="center">
  <a href="https://github.com/tofunori/corpuscribe/actions/workflows/ci.yml"><img src="https://github.com/tofunori/corpuscribe/actions/workflows/ci.yml/badge.svg" alt="CI status"></a>
  <a href="https://github.com/tofunori/corpuscribe/releases/tag/v0.2.0"><img src="https://img.shields.io/badge/release-v0.2.0-182C32?style=flat-square" alt="Release v0.2.0"></a>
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
  <a href="#tools">Tools</a> ·
  <a href="docs/database.md">Database guide</a> ·
  <a href="CONTRIBUTING.md">Contributing</a>
</p>

---

## What changed in v0.2.0

Corpuscribe is an MCP server for scientific writing. It searches your literature, shows how authors use a phrase and checks a proposed revision against the original paragraph. Your writing assistant drafts the revision. You decide what to keep.

| When you want to… | Start here |
| --- | --- |
| Check a phrase in context | Search a local SQLite database and inspect the article, page and source identifier. |
| Revise a paragraph | Use **Corpuscribe Lite**, the default view. It highlights changes to review and keeps weaker hints available on demand. |
| Follow an argument through a section | Review sentence triplets, logical connectors, paragraph transitions and possible orphan sentences. |
| Compare two drafts | Inspect the order of information and, with a local preference profile, assess flow, scientific precision, vocabulary and structure. |

[Release notes](https://github.com/tofunori/corpuscribe/releases/tag/v0.2.0) · [Lite and detailed review](docs/corpuscribe-lite.md) · [Privacy](#privacy)

## Quick start

Use Node.js 22 or newer for this setup. CI runs on Node.js 22. Local review needs no API key.

```bash
git clone https://github.com/tofunori/corpuscribe.git
cd corpuscribe
git switch --detach v0.2.0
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

You can alternatively supply the database path through `CORPUSCRIBE_DB`. The server does not load `.env` files automatically. Reconnect the MCP client after changing the configuration.

## Tools

| MCP tool | Purpose |
| --- | --- |
| `corpus_status` | Inspect eligible sentences, articles, sources and stored Jev coverage. |
| `corpus_search` | Retrieve sourced examples with normalized whole-phrase matching by default. |
| `terminology_compare` | Compare 2–12 formulations using sentence counts, article counts and examples. |
| `writing_assist` | Prepare a paragraph, then check the proposed revision against the same reference. |
| `writing_diagnose` | Inspect sentence lengths, repeated openings and optional before/after inventories. |
| `semantic_flow` | Preview a section review locally or request an authorized online audit. |
| `reasoning_review` | Compare two ways to order evidence, conditions and conclusions. |

The server also exposes `nature_profile`, `corpus_flow` and `preference_review` when their respective local resources are configured. The [Québec French server](docs/quebecois.md) has its own search and terminology tools.

### Try a search

Call `corpus_search` with the fictional database.

```json
{"query":"may underestimate","limit":3}
```

The first entry in `examples` should look like this.

```json
{"article":"demo:paper-a","pagePdf":4,"sourceId":"demo:source-a","text":"These assumptions may underestimate melt."}
```

A count of matching sentences tells you how often wording appears. Check the article count to see how widely authors use it. Jev filters use existing labels from the main corpus. Keep counts for different corpora separate.

### Check a revision

Call `writing_assist` twice in the same server session. Start with the complete original paragraph.

```json
{
  "phase": "prepare",
  "format": "plain",
  "text": "The sensor missed two storms. These gaps may affect the seasonal mean."
}
```

Replace the placeholder with the returned `snapshotId` and submit the full revised paragraph.

```json
{
  "phase": "check",
  "snapshotId": "<snapshotId from prepare>",
  "text": "The sensor missed two storms. The missing observations may affect the seasonal mean."
}
```

Read `summary.status` and `revision` together. Check numbers, units, citations, uncertainty and scientific scope against the source. A `keep` status means no priority local issue was found. It cannot establish scientific equivalence.

- Pass `previousParagraph` and `nextParagraph` at preparation time to inspect transitions at paragraph boundaries.
- Use `detailed: true` on either call for individual cues and sentence triplets. Optional local syntax analysis requires `CORPUSCRIBE_PYTHON` and the [linguistic dependencies](python/requirements.in).
- Plain text, Markdown and LaTeX are supported. Prepare again if the snapshot expires after 30 minutes or the server restarts.

### Preview a section review

This `semantic_flow` request previews the checks locally. It does not send the text to Google.

```json
{
  "section": "Results",
  "mode": "presubmission",
  "sendToGoogle": false,
  "paragraphs": [
    {"id":"P1","text":"Rainfall increased in June. Streamflow peaked two weeks later."},
    {"id":"P2","text":"The delay was longer at the upstream station."}
  ]
}
```

With authorized online review, `audit` groups findings by passage and `presubmission` adds Princeton checks for reader effort, evidence, claim scope, prerequisites and paragraph unity. Use `includeAll: true` for raw decisions. In `reasoning_review`, `verifyDisagreements: true` can trigger a second reading when the evidence is ambiguous.

### Choose a reference

Without a named section, the default search uses the main corpus. When a section reference is configured, use the same `journal` and `section` for search, comparison and draft preparation. With `journal: "auto"`, a configured [Nature Geoscience profile](docs/nature-geoscience.md) covers the abstract, introduction, results, discussion and methods. Use `"legacy"` for the separate section corpus. The demo database is for basic searches and workflow checks.

See the [database contract](docs/database.md), [revision workflow](docs/unified-writing.md), [preference calibration](docs/preferences.md) and [semantic review guide](docs/decision-flow.md).

## Privacy

- The main server reads SQLite locally. The release includes code, documentation and fictional examples. Supply your own compatible database, profiles and annotations.
- Online review with Gemini Decision 2 requires explicit authorization, `sendToGoogle: true` and a server-side `GEMINI_API_KEY`. Depending on the tool, Google receives the section, both drafts, context or selected preference examples. Keep credentials outside the repository.
- Your MCP client receives search excerpts and drafts. A hosted client may forward them to its own provider. Review that client's data policy before using unpublished material.
- Separate upstream scripts can contact external services or write local artifacts. Review their inputs and configuration before running them.

## Upgrading from v0.1

Rebuild with `npm ci` and `npm run build`, then reconnect your client. Parse the JSON in `content[0].text`. Search results now contain an `examples` array and coverage metadata. Use `compact: false` for full example fields. If you relied on substring matching, select `matchMode: "substring"` or `"raw_substring"` explicitly. The normalized search cache needs no manual index rebuild.

## Development

```bash
npm test
npm run check
npm run build
```

The Node.js suite uses synthetic fixtures. To run the optional Python tests in an isolated environment with uv, use `uv run --no-project --with pytest --with pymupdf python -m pytest -q python`. The full suite includes a large offline recovery simulation.

[Contributing](CONTRIBUTING.md) · [MIT license](LICENSE)
