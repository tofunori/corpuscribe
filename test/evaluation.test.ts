import { describe, it, expect } from "vitest";
import { evaluateRevisions } from "../src/evaluation.js";
import { checkRevision } from "../src/revision.js";

describe("scientific revision regression evaluation", () => {
  it("detects lexical causal and evidence-type shifts", () => {
    expect(checkRevision("Smoke was associated with darkening.", "Smoke caused darkening.", "plain").changes.map(x => x.kind)).toContain("relationship");
    expect(checkRevision("Simulations showed low albedo.", "Observations showed low albedo.", "plain").changes.map(x => x.kind)).toContain("evidence_type");
  });
  it("does not inspect excluded TeX comments as scientific claims", () => {
    expect(checkRevision("Albedo fell. % observations caused this", "Albedo fell. % simulations drive this", "latex").changes).toEqual([]);
  });
  it("reports misses honestly rather than counting a generic warning as detection", () => {
    const report = evaluateRevisions();
    expect(report.cases).toBe(15);
    for (const id of ["percentage", "units", "certainty", "negation", "citation", "year-owner", "study-owner", "causal-strength", "evidence-type", "direction-blindspot", "regional-blindspot"]) {
      expect(report.results.find(r => r.id === id)?.specificCue, id).toBe(true);
    }
    expect(report.harmful.missed).toEqual(report.results.filter(r => r.meaningChanged && !r.specificCue).map(r => r.id));
    expect(report.benign.withReviewCue).toBeGreaterThan(0);
    expect(report.results.every(r => r.semanticEquivalence === "not_established")).toBe(true);
  });
});
