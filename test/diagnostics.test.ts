import { describe, it, expect } from "vitest";
import Database from "better-sqlite3";
import { ScientificDiagnostics, tokens, splitScientific, revisionChanges } from "../src/diagnostics.js";
import type { CorpusDatabase } from "../src/database.js";

describe("scientific diagnostics", () => {
  it("preserves years, scientific abbreviations and uncertainty changes", () => {
    expect(tokens("Over 2002--2023, deposition increased.")).toContain("2002");
    expect(revisionChanges("Over 2002--2023.", "Over 2002–2023.")).toEqual([]);
    expect(revisionChanges("The change was -2.", "The change was 2.")).toHaveLength(1);
    expect(splitScientific("Smith et al. reported 0.25. Fig. 2 shows the result.")).toHaveLength(2);
    expect(revisionChanges("It was possibly due to ash [Klok2005].", "It was due to ash [Klok2005].").map(x => x.category)).toEqual(["uncertainty"]);
    expect(revisionChanges("72% [A2020]", "73% [B2020]").map(x => x.category)).toEqual(["numbers", "citations"]);
  });

  it("weights articles equally, deduplicates sentences and isolates active Jev labels", () => {
    const db = new Database(":memory:");
    try {
      db.exec(`CREATE TABLE sentences(id TEXT,article TEXT,text TEXT,page_pdf INTEGER,frequency_eligible INTEGER);
        CREATE TABLE jev_labels(sentence_id TEXT,schema_hash TEXT,label TEXT,choice TEXT,choice_probability REAL);
        CREATE TABLE jev_sync_metadata(key TEXT,value TEXT);
        INSERT INTO jev_sync_metadata VALUES('active_schema_hash','new');`);
      const insert = db.prepare("INSERT INTO sentences VALUES(?,?,?,1,1)");
      insert.run("a", "a", "The daily flux increased during summer.");
      insert.run("dup", "a", "The daily flux increased during summer.");
      for (let i = 0; i < 10; i++) insert.run(`b${i}`, "b", `The measured daily surface flux increased during the summer season ${i}.`);
      db.prepare("INSERT INTO jev_labels VALUES('a','old','certainty','possible',1)").run();
      const diagnostic = new ScientificDiagnostics({ db } as CorpusDatabase);
      const report = diagnostic.analyze("The daily flux increased. Over 2002--2023, deposition increased.");
      expect(report.reference.sentences).toBe(11);
      expect(report.reference.lengthQuantiles.p50).toBe(6);
      expect(report.alerts).toEqual([]);
      expect(report.rhythm.calibrated).toBe(false);
      expect(diagnostic.analyze("The daily flux increased.", [{ label: "certainty", choice: "possible" }]).reference.sentences).toBe(0);
      db.prepare("INSERT INTO jev_labels VALUES('a','new','certainty','possible',1)").run();
      expect(diagnostic.analyze("The daily flux increased.", [{ label: "certainty", choice: "possible" }]).reference.sentences).toBe(1);
    } finally { db.close(); }
  });
});
