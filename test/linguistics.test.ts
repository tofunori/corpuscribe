import { describe, expect, it } from "vitest";
import { LinguisticWorker } from "../src/linguistics.js";

describe("optional linguistic runtime", () => {
  it("rejects unbounded input without starting a process", async () => {
    const worker = new LinguisticWorker("/nonexistent/corpuscribe-test-python");
    await expect(worker.analyze(" ")).rejects.toThrow(/characters/);
    await expect(worker.analyze("x".repeat(30001))).rejects.toThrow(/characters/);
    worker.close();
  });
  it("handles startup failure and permits a fresh retry without hanging", async () => {
    const worker = new LinguisticWorker("/nonexistent/corpuscribe-test-python", 500);
    try {
      await expect(worker.analyze("Glacier albedo declined.")).rejects.toThrow();
      await expect(worker.analyze("Glacier albedo declined.")).rejects.toThrow();
    } finally { worker.close(); }
  });
});
