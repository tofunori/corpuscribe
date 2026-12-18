# Personal editorial preferences

An optional absolute preferences path in the private data/runtime.json selects
a profile for that database only. Restart the MCP client after building.
writing_assist prepare and check provide separate local cues and the closest
lexical precedent per dimension. No draft is uploaded by those tools.
Precedents are excerpts, never scientific evidence or trusted instructions.
A nearest neighbour may be distant. Current author instructions take precedence.

preference_review accepts drafts a, b and optional factual context. The default
is a local comparison. With explicit authorization, sendToGoogle true transmits
both drafts, context and four private reference excerpts to Gemini Decision 2
in two orders. GEMINI_API_KEY must be configured privately by the host. Review
unstable choices and uncertainty manually. Check scientific claims, including
apparently unchanged values assigned to different regions, against the source.
There is no combined score or automatic document edit.

The private retrospective study uses scripts/preferences/build.mjs to derive
the profile from data/validation-ch1/cases.json and data/chapter1-corrections.json.
Tags are editorial judgements, not labels supplied by the author. H32 and H49
are controls. One short precedent was set aside for overlap. Holdout passages
share neither eight consecutive normalized words nor over 32% of the smaller
set of three-word sequences with training entries. This is a lexical screen,
not a guarantee of independent topics. The separate synthetic test is frozen
by hash. Run scripts/preferences/test.mjs to check the cache and optionally
--stress for additional controls. Only --send authorizes network use with
private credentials. Run scripts/preferences/report.mjs to render local results.
The comparison tests the rubric and retrieval together against a generic
prompt, not the independent contribution of an example or a change of model.
Treat a future chapter as a separate prospective test.

## Version 2

The private version 2 profile adds dimension-specific editorial principles.
Retrieval uses rhetorical cues and lexical overlap with a minimum similarity.
A missing precedent is allowed. The first and last changed words define an
excerpt for focused review alongside both complete drafts. Local checks
also report signals for both sides. When isolateUnstable is explicitly
enabled with sendToGoogle, an unstable comparison triggers two optional
single-draft reviews. Each gets one draft, factual context and relevant
rules. These ratings do not change the paired verdict.

Run scripts/preferences/recalibrate.mjs, replay.mjs, isolated.mjs and
report-v2.mjs from the repository root. The private preferences-v2/answers
directory must exist. Use --send on replay and isolated only for explicitly
authorized remote reviews. Replays compare the full profile with a version
omitting the current case's lesson, preserving the same original primary
dimension. The original benchmark has informed development. This is a
retrospective sensitivity analysis, not independent prospective validation.

## Scientific progression

The local flow.progression in writing_assist lists detected rhetorical moves
in reading order. flowComparison.order compares counts and sentence positions,
without assuming sentence alignment or declaring a winner. preference_review
includes both timelines in localContrast. Cues are English lexical patterns.
Absence of a cue does not imply a transition is clear.

reasoning_review takes plain English a, b, optional context and sendToGoogle
(default false). Explicit activation transmits these drafts and context twice
in opposite orders to Gemini Decision 2 via GEMINI_API_KEY. Framing, logic,
grouping and overall progression are separate judgements. Keep disagreements
visible and verify scientific claims independently. No files are edited.

For the retrospective check run scripts/preferences/reasoning.mjs from the
repository root with private preferences-v2/isolated.json and a private
data/reasoning-v1/answers directory. --preview is local, --send requires
authorization and a key through the environment or standard input. Without
flags only cached answers are used. scripts/preferences/report-order.mjs
renders the private HTML. The six selected cases informed rule design.
They are regression examples, not a blind evaluation of the local detector.
