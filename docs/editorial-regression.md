# Rejected rewrite: paragraph continuity

User feedback, 2026-09-20: the original Discussion passage was more natural than both
assistant revisions. The first revision split the argument into three paragraphs and
repeated technical contrast labels. The second added connectors without recovering the
original flow. This is a negative user-preference observation, not a controlled benchmark.
Private manuscript text is not reproduced in this public document or synthetic tests.

## Diagnosis

The host chose these rewrites; Corpuscribe did not generate them. Preparation requested
a revision without first requiring a concrete reason to change the original. The checks
protected some scientific content but provided no before/after editorial review.
The available evidence does not establish that sentence-length calibration caused the
failure. Zero mechanical alerts did not mean the rewrite was better.

## Correction

- Versioned editorial profile 1.2.0 defaults to minimal justified intervention. Keeping
  effective long sentences and the original paragraph progression is explicitly allowed.
- The host must compare the result with the original, including clause relationships,
  connectors and repeated terminology. Returning the original is a valid outcome.
- Check returns editorialReview: sentence/paragraph counts, structural review cues and
  qualitative questions even if counts are unchanged. No naturalness score or automatic
  preference is inferred. Explicit requests to restructure still take precedence.
- Synthetic regressions verify the contract, not human writing quality. No external
  skill, manuscript, calibration data or client configuration was changed.

## Acceptance still needed

Try the original passage again through a newly started server and compare the candidate
against the original, ideally with labels hidden. Only user preference can establish
whether this behavior improves this case. Do not claim the quality problem solved merely
because the policy is present or tests pass. The two rejected rewrites remain evidence of
the original failure, not validated positive training examples.
