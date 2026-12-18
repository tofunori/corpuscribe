import { z } from "zod";
import { digest } from "./text.js";

export const contextSchema = z.object({
  schemaVersion: z.literal("jev-context-v1"), sourceHash: z.string().min(1),
  claims: z.array(z.object({ start: z.number().int().nonnegative(), end: z.number().int().positive(), evidence: z.string().min(1),
    owner: z.enum(["present_study", "cited_study", "mixed", "unclear"]),
    role: z.enum(["observation", "interpretation", "comparison", "limitation", "method", "context", "unclear"]),
    relation: z.enum(["support", "contrast", "example", "qualification", "none", "unclear"]),
    confidence: z.number().min(0).max(1).nullable(),
  })).max(100),
});
export function contextJob(text: string, context: string, model: string, promptVersion: string) {
  if (!text.trim() || text.length > 30000 || context.length > 10000 || !model || !promptVersion) throw new Error("Bounded text, context and explicit model/prompt versions required.");
  return { key: digest([text, context, model, promptVersion, "jev-context-v1"]), sourceHash: digest(text), text, context, model, promptVersion,
    schemaVersion: "jev-context-v1", execution: "not_started", recordedCostUsd: 0,
    instructions: "Identify clause-level ownership and rhetorical role. Cite exact source spans using UTF-16 offsets. Abstain as unclear when unsupported. Never interpret confidence as calibrated truth." };
}
export function validateContextResult(text: string, value: unknown) {
  const result = contextSchema.parse(value);
  if (result.sourceHash !== digest(text)) throw new Error("Context result refers to a different source text.");
  for (const claim of result.claims) if (claim.end <= claim.start || claim.end > text.length || text.slice(claim.start, claim.end) !== claim.evidence) throw new Error("Claim evidence must match exact source offsets.");
  return { ...result, provenanceValidated: true, scientificTruthValidated: false, confidenceCalibrated: false };
}
