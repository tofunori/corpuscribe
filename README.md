<p align="center">
  <img src="docs/assets/banner.png" alt="Corpuscribe — Write with the language of your literature." width="100%">
</p>

<p align="center">
  <a href="https://github.com/tofunori/corpuscribe/actions/workflows/ci.yml"><img src="https://github.com/tofunori/corpuscribe/actions/workflows/ci.yml/badge.svg" alt="CI status"></a>
  <a href="https://github.com/tofunori/corpuscribe/releases/tag/v0.2.1"><img src="https://img.shields.io/badge/release-v0.2.1-182C32?style=flat-square" alt="Release v0.2.1"></a>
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
  <a href="docs/demarrage.md">Guide en français</a> ·
  <a href="#tools">Tools</a> ·
  <a href="docs/database.md">Database guide</a> ·
  <a href="CONTRIBUTING.md">Contributing</a>
</p>

---

## What can I ask?

> Find examples of “may underestimate” in my papers. Show me the full sentence, the paper and the page.

Corpuscribe connects a collection of research papers to your AI assistant. You can compare wording, see how ideas connect between sentences and check whether a proposed edit changed a number or weakened a qualification. You choose which edits to keep.

**[Version 0.2.1](https://github.com/tofunori/corpuscribe/releases/tag/v0.2.1)** updates dependencies and adds a working demonstration. Try it with two fictional sentences. You need no programming experience, personal papers, API key or Python installation for this first run.

## Quick start

### 1. Get the software

1. Install the **LTS** version of [Node.js](https://nodejs.org/en/download). It includes the `npm` command. Use Node.js 22 or newer.
2. [Download the v0.2.1 ZIP](https://github.com/tofunori/corpuscribe/archive/refs/tags/v0.2.1.zip). Extract it and move the folder somewhere you plan to keep it. Your assistant will use its location.
3. Open the folder containing `package.json` in a terminal. On **macOS**, open Terminal, type `cd` followed by a space, drag the extracted folder into the window and press Return. On **Windows**, open the folder in File Explorer, type `cmd` in the address bar and press Enter. On **Linux**, choose **Open in Terminal** in your file manager.

### 2. Run the demonstration

Enter these commands one at a time. The first downloads dependencies. The second builds Corpuscribe and runs a local search.

```bash
npm ci
npm run demo
```

Look for this line.

```text
Demo passed. Fictional result: These assumptions may underestimate melt. (demo:paper-a, page 4)
```

This confirms that the server can start, read a database and return a source. The demo creates `data/fictional-v1.sqlite` and exits after printing connection settings. You can run it again. It refuses to overwrite a different database.

### 3. Connect your assistant

MCP is the connection your assistant uses to call Corpuscribe. Choose **one** of the following setup paths. The demo prints settings for your computer. Keep those local paths private.

- **Codex** — Open `~/.codex/config.toml` in a text editor. On Windows, look for `.codex` in your user folder. Copy the three lines starting with `[mcp_servers.corpuscribe]` from the demo output. If the entry already exists, update it in place. Save and restart Codex. [Codex setup guide](https://developers.openai.com/codex/mcp/)
- **Claude Desktop** — In **Settings → Developer → Edit Config**, open the configuration file. If it is empty, paste the complete JSON block printed for Claude Desktop. If it already contains `mcpServers`, add only the `"corpuscribe"` entry inside it, separated from other entries by a comma. Save, quit the app completely and reopen it. [Claude Desktop setup guide](https://modelcontextprotocol.io/docs/develop/connect-local-servers)

Your assistant starts the server when needed. You can close the terminal. Moving the folder later requires running the demo again and updating the paths.

### 4. Ask your first question

> Use Corpuscribe to find “may underestimate”. Give me the exact sentence, article ID and page. Use only the local database.

You should see the same fictional result as in step 2. Try this paragraph check next.

> Use Corpuscribe Lite to review this paragraph. Explain how the second sentence follows from the first. Keep the uncertainty intact and show any proposed change before applying it. “The sensor missed two storms. These gaps may affect the seasonal mean.”

The two-sentence demo tests the connection. It is too small to establish writing conventions. Check [privacy](#privacy) before using unpublished work with an assistant.

## Use your own literature

Corpuscribe searches a prepared **SQLite database**, a single file containing sentences and source details. The main server cannot search a folder of PDFs directly.

1. Start with articles you have permission to process. Keep each sentence with its paper identifier, page and source so you can verify quotations.
2. If you already have a compatible database, replace **only the path after** `--database` in your assistant settings with its full path. Keep your research database outside the software folder. If you need help preparing it, give a data manager the [database guide](docs/database.md) and [fictional example](examples/demo.sql).
3. Restart your assistant and ask “Use Corpuscribe to report the number of articles and eligible sentences.” Compare the result with your collection, then search for a phrase you know appears in a paper.

The [Québec French collection tools](docs/quebecois.md) use a separate server. Section profiles, saved transition reviews and personal preferences require their own local resources.

## Troubleshooting

| What you see | What to do |
| --- | --- |
| `npm` is missing | Install Node.js LTS, reopen the terminal and run `node -v` and `npm -v`. |
| `package.json` cannot be found | Open the extracted folder containing both `package.json` and `README.md`. Repeat step 2. |
| An error mentions `better-sqlite3` or a native module | Check that you are using a supported Node.js LTS release. Run `npm ci` again after changing Node.js versions. |
| The demo succeeds but the assistant cannot find Corpuscribe | Restart the app and check that the paths printed by the demo still exist. Preserve quotation marks and backslashes. |
| A section profile is unavailable | Try a search without a section. The demo only includes the main database. |
| The server appears to wait silently | Running `node dist/server.js` with a database opens a connection over standard input and output. Press Ctrl+C and use `npm run demo` for a visible test. |

## Tools

The following reference is for readers who want to call MCP tools directly. Most researchers can use the questions above.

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

## Upgrading

Keep your own database and settings in a separate location. Extract the new version into a fresh folder, repeat the quick start and point the updated configuration at your database. If you use Git, the equivalent commands for a fresh checkout are

```bash
git clone --branch v0.2.1 --depth 1 https://github.com/tofunori/corpuscribe.git
cd corpuscribe
npm ci
npm run demo
```

Clients migrating from v0.1 should parse the JSON in `content[0].text`. Search results now contain an `examples` array and coverage metadata. Use `compact: false` for full example fields. If you relied on substring matching, select `matchMode: "substring"` or `"raw_substring"` explicitly. The normalized search cache needs no manual index rebuild.

## Development

```bash
npm test
npm run check
npm run build
```

The Node.js suite uses synthetic fixtures. To run the optional Python tests in an isolated environment with uv, use `uv run --no-project --with pytest --with pymupdf python -m pytest -q python`. The full suite includes a large offline recovery simulation.

[Contributing](CONTRIBUTING.md) · [MIT license](LICENSE)
