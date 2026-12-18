import { it, expect } from "vitest";
import { reviewStructure, EDIT_POLICY } from "../src/edit-policy.js";

// Synthetic analogue of the user's rejected rewrite, not a human-quality benchmark.
it("requests review of fragmentation without asserting shorter or longer is better", () => {
  const original = "Although the model includes summer snowfall, it omits winter accumulation, whose early loss exposes ice for longer.";
  const candidate = "The model includes summer snowfall. It omits winter accumulation. Early snow loss exposes ice for longer.\n\nThis matters.";
  const report = reviewStructure(original, candidate, "plain");
  expect(report.counts.before).toEqual({ sentences: 1, paragraphs: 1 });
  expect(report.counts.after).toEqual({ sentences: 4, paragraphs: 2 });
  expect(report.cues).toHaveLength(2);
  expect(report.verdict).toBe("host_or_user_comparison_required");
});
it("requires qualitative comparison even when structural counts are unchanged", () => {
  const report = reviewStructure("Although snowfall increased, ice darkened.", "Snowfall increased and ice darkened.", "plain");
  expect(report.cues).toHaveLength(0);
  expect(report.reviewRequired).toBe(true);
  expect(report.questions.length).toBeGreaterThan(0);
});
it("permits retaining the original without claiming quality validation", () => {
  const report = reviewStructure("Ice darkened.", "Ice darkened.", "plain");
  expect(report.reviewRequired).toBe(false);
  expect(report.verdict).toBe("unchanged_not_a_quality_verdict");
  expect(EDIT_POLICY).toContain("retain the original");
  expect(EDIT_POLICY).toContain("User-requested restructuring takes precedence");
});
