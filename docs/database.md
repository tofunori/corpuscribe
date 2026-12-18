# Database contract

## Search semantics and migration (v0.2)

The default `whole_phrase` mode uses Unicode word boundaries and normalized whitespace/case. It matches `imply`, not `simply` or `implying`, and finds phrases spanning PDF line breaks. Optional `normalized_text` is preferred when populated; `text` is the fallback. Original `text` is always returned for quotations. This is not lemmatization or semantic search.

Explicit `substring` uses normalized text without word boundaries; `raw_substring` reproduces the old case-insensitive raw-text substring behavior. Results expose `matchMode` and `matchVersion`. Counts are matching sentences, never token occurrences. Search and count use the same predicate and eligibility scope.

Eligible rows and status are cached per connection and invalidated on SQLite `data_version` changes, including external Jev synchronization. Result sets are not cached. The server opens SQLite read-only. The legacy FTS preparation utility remains available but is not used by this normalized path; do not rebuild the source index for this upgrade.

`corpus_search` now returns `{corpus, matchMode, matchVersion, coverage, examples}` rather than a bare array. Adapt consumers to `.examples` and reconnect the MCP client after upgrading. `terminology_compare` retains its array with additive metadata. An explicit `section` routes to the separate legacy JSONL reference and returns its provenance/availability, not a main-database search.

Corpus reads a prepared SQLite database. It does not ingest PDFs or run Jev. See [the fictional demo](../examples/demo.sql) for a minimal working schema.

## Required tables

Both tables must exist, even when there are no rhetorical classifications.

### `sentences`

| Column | Type | Purpose |
| :--- | :--- | :--- |
| `id` | TEXT | Stable sentence identifier; primary key. |
| `article` | TEXT | Article identifier, such as a DOI. |
| `title` | TEXT | Publication title, nullable. |
| `source_id` | TEXT | Identifier of the source containing the passage. |
| `page_pdf` | INTEGER | PDF page reference, nullable. |
| `frequency_eligible` | INTEGER | Only rows equal to 1 enter search and frequency counts. |
| `canonical_verified` | INTEGER | Higher values rank before unverified examples; verification is an upstream responsibility. |
| `text` | TEXT | Extracted sentence text. |
| `word_count` | INTEGER | Upstream word count; shorter sentences rank first after verification status. |

Additional columns are permitted. Corpuscribe currently returns identifiers and page references, not local PDF paths or a PDF viewer.

### `jev_labels`

| Column | Type | Purpose |
| :--- | :--- | :--- |
| `sentence_id` | TEXT | Sentence identifier matching `sentences.id`. |
| `label` | TEXT | Classification dimension, for example `certainty`. |
| `choice` | TEXT | Selected answer, for example `possible`. |
| `choice_probability` | REAL | Probability of the selected answer, between 0 and 1. |

Leave this table empty for a corpus without classifications. For versioned labels, add `schema_hash` and `jev_sync_metadata(key,value)` with `active_schema_hash`. Only the active schema is counted or filtered. Legacy unversioned tables remain searchable, but writing-reference filters require an active schema. Multiple filters must all match a sentence, including their probability thresholds (default 0.5). A label/choice absent from the selected schema yields an explicit unavailable error, not a misleading zero. Model probabilities are not validated accuracy estimates.

## Counts and provenance

`corpus_status` counts eligible sentence rows and distinct articles/sources. Jev counts use only eligible sentences in the active schema, excluding orphan and stale-schema labels. Search and terminology results expose eligible, annotated, jointly annotated requested dimensions, and probability-filtered sentence/article denominators. A filtered zero says nothing about unannotated sentences.

Writing references additionally deduplicate and quality-screen sentences. Their `coverage.population` explicitly describes that narrower reference before optional article selection; `selected` and `domainExcludingSelected` provide the final groups. Do not compare these denominators as though preprocessing were identical.

`terminology_compare.occurrences` is a count of matching sentence rows. It does not count each appearance of a phrase within a sentence. The server relies on upstream article identities and eligibility flags to control duplicates.

Startup checks table names only. A database with missing required columns will fail when the affected tool is called. Preserve your source database and prepare compatible indexes upstream.
