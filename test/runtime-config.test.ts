import { describe, it, expect } from "vitest";
import { mkdtempSync, writeFileSync, rmSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { localRuntime } from "../src/runtime-config.js";

describe("project-local runtime selection", () => {
  it("only attaches a private profile to its exact database, including symlinks", () => {
    const dir = mkdtempSync(join(tmpdir(), "corpuscribe-runtime-"));
    try {
      const a = join(dir, "a.sqlite"), b = join(dir, "b.sqlite"), link = join(dir, "link.sqlite"), config = join(dir, "runtime.json");
      writeFileSync(a, ""); writeFileSync(b, ""); symlinkSync(a, link);
      writeFileSync(config, JSON.stringify({ version: 1, database: a, styleProfile: join(dir, "profile.json") }));
      expect(localRuntime(a, config)?.database).toBe(a);
      expect(localRuntime(link, config)?.database).toBe(a);
      expect(localRuntime(b, config)).toBeNull();
      expect(localRuntime(a, join(dir, "absent"))).toBeNull();
      writeFileSync(config, JSON.stringify({ version: 1, database: join(dir, "removed.sqlite") }));
      expect(localRuntime(b, config)).toBeNull();
      writeFileSync(config, JSON.stringify({ version: 1, database: "relative.sqlite" }));
      expect(() => localRuntime(a, config)).toThrow();
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
