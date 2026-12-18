# Unified writing implementation ledger

Goal: unify Corpuscribe retrieval, registre-naturel editorial rules, scientific analysis
and available Jev annotations. Preserve manuscript, Zotero, Ragdoc, source PDFs and
external skills. No new paid Jev execution or unapproved rename.

Implemented in this increment:

- Explicit source-preserving text parser with UTF-16 spans and hard section boundaries.
- Integrated versioned editorial profile; scientific priority over stylistic statistics.
- Article-balanced lexical recalibration and source-diverse lexical examples.
- `writing_assist prepare/check` with frozen expiring bounded snapshots.
- Mechanical revision checks plus explicit semantic/attribution review requirements.
- Conservative review alerts for uncited vague attribution, content-free evaluation,
  explicit paraphrase markers and terminology drift introduced during revision.
- Optional persistent spaCy worker with limits, timeout, restart and degraded mode.
- Active Jev schema scope in search/status/compare and reference calibration.
- Source-block calibration library/CLI retaining unknowns, gaps and ambiguous versions.
- Real saved-block audit: 695 candidate blocks from ten sources, 2,338 exact indexed
  sentence alignments, zero span mismatches; no section/paragraph verification inferred.
- Frozen grammatical profile builder, dedicated local Python environment, dependency
  lock, version-matched draft comparison, equal-work bootstrap and reserved holdout.
- Project-local runtime activation constrained to its exact database; no external client
  configuration file changes.
- Unexecuted content-addressed Jev context jobs and exact evidence validation.

Still required for the full planned product (do not label completed):

- Curate twelve preferred work/version identities against the current index.
- Recover and independently verify real source paragraph/section boundaries. Historical
  sentence files lack sufficient proof and are not silently reassembled.
- Extend the pooled four-metric grammatical profile to verified sections/paragraphs and
  the remaining preferred identities. The available preferred subset is explicit; it is
  not the original twelve-article profile.
- Evaluate useful/false alerts and blind preference on real held-out revisions.
- Test live refreshed Codex/Claude Desktop/Claude Code integration, not just stdio.
- Add resumable contextual Jev runner only with authorized budget and evaluated labels.
- Choose final name before compatible branding migration.

No external configuration, external skill, private corpus or manuscript changes are
required by the implemented runtime. Private generated artifacts belong under `data/`.

## Verification observed 2026-09-20

- 32 automated tests passed; TypeScript check and build passed; diff whitespace check passed.
- Real stdio MCP connection listed all five tools and completed prepare/check; a 72% to
  73% mutation was detected. This does not prove already-open desktop clients refreshed.
- Pack dry-run includes the local Python worker and documentation, no private corpus.
- Independent review reproduced six concrete issues across text/calibration/structured
  modules; corrections and regression tests cover reference identity after Jev updates,
  section boundaries, TeX units, composite source/version identity, source key collisions
  and unknown-opening coverage. Extraction line-wrap regression also covered.
- Local full-reference preparation: 52,284 retained sentences, 253 articles; approximately
  3,918 ms cold and 40/37 ms warm on this machine, with three lexical examples. This is a
  small smoke measurement, not a p95 benchmark or guarantee.
- Local spaCy 3.8.16, en_core_web_sm 3.8.0: 933 ms startup/request, 3 ms subsequent request
  on a two-sentence fixture. Daily was not miscounted as an adverb; rapidly was.
- No Jev model request, source-PDF edit, external skill edit, commit or push performed.

## Second increment

- 39 tests pass, including artifact integrity, fixed work-level partitions, bootstrap
  reproducibility, null measurements, sentence-unit consistency and database-scoped
  runtime selection. Build/type checking pass.
- Offline pilot measured up to 100 deterministically selected sentences per work,
  23,807 in total over 248 works. Eight preferred works are represented; six enter
  calibration and two are held out. Comparator: 184 calibration works. Total holdout:
  58 works. Four historical preferred IDs are still missing/unresolved.
- Dedicated `data/python` runtime installed with locked dependencies. The final profile
  is rebuilt with a dependency/config fingerprint; earlier experimental artifacts are
  not activated and are not equivalent to the final engine identity.
- Real MCP prepare/check test with frozen syntax reference passed; protected number
  mutation detected, same profile fingerprint retained, syntax versions comparable.
- Human quality evaluation, curated paragraph/section confirmation and refreshed live
  desktop clients are not implied by these tests.
- Final private profile `data/style-profile-v3.json` completed successfully and is selected
  in ignored `data/runtime.json` for the existing linguistic database. Fingerprint:
  `95c65c3351751dc2a47f8f88f2e4f11c905b944bbb56fd340559fecaf98bbe0c`.
  Dedicated runtime and profile auto-loaded on a new real MCP connection without profile
  environment overrides; prepare/check retained the same fingerprint and both syntax
  comparisons were available. The 72% to 73% mutation was detected.
- Complete prepare including grammar and frozen comparison: 5,890 ms cold, 97 ms warm
  median, 124 ms warm sample p95 (ten warm observations). No host-model generation is
  included in these measurements; the sample is not a latency guarantee.
- Package inspection: dedicated Python worker and dependency lock included, zero private
  corpus/profile/runtime-config files included. Earlier private profile experiments remain
  inactive for reproducibility; no existing generated artifact was overwritten.

## Third increment: scientific regression evaluation

- 42 tests pass. Relationship and evidence-type lexical changes now produce specific
  review cues, separately from protected quantity/citation/uncertainty inventories.
- Developer-authored synthetic evaluation: 15 cases; 11 meaning-changing revisions,
  nine with a specific cue and two missed; four benign revisions, one flagged for review.
  Misses include reversing a trend and removing regional heterogeneity. This is not a
  blind evaluation or a measured general accuracy rate. Generic mandatory semantic
  review is never counted as successful detection.
- Independent review reproduced this result and confirmed experimental-only framing.
  Regression assertions protect each of the nine covered cases without requiring the
  two current blind spots to remain undetectable in future versions.
- Historical cleaned text contains `NUM` substitutions and does not prove original
  paragraph boundaries. Importing it as verified scientific source text was rejected.
- No paid processing or external client/skill/source-document changes were performed.

Next decision: permission for limited read-only inspection of original PDF pages, or
curator-supplied verified paragraph/section boundaries. The original no-PDF scope remains
in force. Real human preference evaluation and refreshed-client validation also remain
unverified; the implementation is an experimental local delivery, not the complete
validated product described above.

## Fourth increment: shared MCP host adapter

- MCP initialization now supplies the common rewrite instructions; the discoverable
  `scientific-rewrite` prompt accepts bounded original text, format and context.
- In-memory MCP integration verifies initialization, prompt discovery, exact text
  round-trip and rejection of oversized text/unsupported formats. All 43 tests pass,
  with type checking/build and independent review. Protocol support does not prove
  an already-open client refreshed or its model followed the instructions.
- Expired snapshots explicitly require re-preparing the original, not the candidate.
- No external client configuration changes. Source-PDF inspection still awaits the
  requested permission; the remaining data/human-validation gates are unchanged.

## Fifth increment: authorized read-only PDF validation

- User explicitly authorized limited read-only PDF inspection after the blocked gate.
  Three pages were rendered privately: Sierra-Hernández pages 1–2 and Moore page 2.
  No original PDF or Zotero record was modified.
- Sierra-Hernández page 2 blocks 4, 5 and 6 were visually confirmed as complete
  Introduction paragraphs. PDF SHA-256 matches the indexed source; unchanged source
  text and virtual spans were verified. Independent visual review confirmed all three.
- Moore page 2 blocks 10 and 12 are not whole paragraphs: multiple paragraphs and
  cross-column/page continuation. They were not promoted to verified paragraph status.
- Private manifest and audit: `data/pdf-review/structured-manifest-v1.json` and
  `boundary-review-v1.json`. Structured report: three verified paragraphs, ten eligible
  sentences, five adjacent eligible pairs, one preferred work, no domain comparator.
- This pilot remains separate from the active pooled profile. No extrapolation to other
  pages or to a representative section-specific profile is justified. Broader curation,
  real human quality evaluation and refreshed-client validation remain outstanding.

## Sixth increment: conservative editorial alerts

- The versioned profile now includes review rules for uncited vague attribution,
  content-free evaluation, explicit paraphrase markers and terminology drift.
- Prepare reports sentence-local attribution/evaluation/paraphrase cues. Check also
  compares the revision with the original for newly introduced study-population,
  association and evidence-type terms.
- All cues are lexical and advisory. They do not rewrite prose, infer citation support,
  establish repeated meaning or declare two terms equivalent.
- 55 automated tests pass; TypeScript check, build and diff whitespace check pass.
  Human false-positive evaluation and refreshed live-client validation remain pending.

## Seventh increment: Corpus v0.2 reliability (2026-09-26)

- Search/count now share normalized whole-phrase semantics, explicit substring modes,
  unchanged source quotations and versioned matching metadata. No source-index rebuild.
  `corpus_search` migration: read `.examples` from the new envelope, not a bare array.
- Retrieval reports eligible, annotated, joint-dimensional and probability-filtered
  denominators. Writing references report their narrower quality-screened/deduplicated
  population before article selection. Unknown/unavailable Jev choices fail explicitly.
- Optional, separately configured redaction-article section reference is read-only,
  source-line/fingerprint traced, quality screened and never pooled with the main DB.
  Unavailable sections have no pooled fallback. Legacy labels are not PDF verification;
  paragraph boundaries remain unverified and pooled syntax comparison is disabled.
- Revision guards v3 add direction, spatial/temporal scope, percentage-point meaning,
  ordered quantities and sentence-local citation cues. The independently authored,
  developer-visible synthetic set improves from 2/11 to 11/11 harmful cases flagged;
  2/5 benign cases still trigger review. Three additional post-implementation probes
  expose residual claim/entity/citation attachment misses. No semantic certification.
- 69 tests / 12 files pass, including 13 independent tests and real MCP stdio fixtures;
  TypeScript check, build and diff whitespace check pass. Independent final review found
  and verified fixes for unknown writing filters, legacy coverage, section matchVersion
  and stale documentation. This is not human preference or general-accuracy validation.
- Compiled local MCP v0.2.0 tested with the actual sources: 74,707 eligible sentences,
  253 article IDs, 31,656 active-schema annotated sentences, 379,872 labels. Whole-word
  `imply`: 38 sentences / 31 articles; `albedo reduction`: 183 / 48. One two-term search
  took 1,487 ms cold and 41 ms warm; these are observations, not a performance guarantee.
- Discussion reference: 3,073 quality-screened sentences / 61 source entries. Search,
  source-line provenance and frozen prepare/check tested through the compiled MCP.
  Main filtered writing reference: 52,284 eligible rows, 26,559 annotated, 1,391 retained
  for certainty=possible at 0.5, before article selection. Different populations are
  intentional; never add corpus sizes or silently compare incompatible script counts.
- Local ignored runtime config enables the section source for the existing database.
  Corpus/redaction-article/legacy shortcut instructions now agree: whole-paragraph
  analysis, individually acceptable local edits by default, full paragraph if requested.
  Skill validation passes for corpus and corpuscribe. redaction-article retains existing
  `invoke_as`/`triggers` fields unsupported by the generic validator; not silently removed.
- No manuscript, PDF, Zotero, Ragdoc or source-corpus edits, no paid calls/Jev restart.
  Source SQLite and JSONL size/mtime remained unchanged across production smoke checks.
  No client app was restarted: reconnect existing clients to load v0.2. Their actual
  refreshed sessions and editorial behavior have not been verified.

Next validation, before claiming better prose: curate work identities and representative
section/paragraph boundaries; reserve unseen works and passages; have Thierry compare
original versus proposed revisions blind for meaning, naturalness and unnecessary edits.
Measure missed harmful changes and false alarms separately from preference. Do not tune
on that evaluation set or equate synthetic regression coverage with publication safety.
