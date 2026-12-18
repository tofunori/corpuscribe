import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CorpusDatabase } from "../src/database.js";
import { prepareSearchIndex } from "../src/search-index.js";

let directory: string;
let corpus: CorpusDatabase;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "corpuscribe-"));
  const path = join(directory, "fixture.sqlite");
  const db = new Database(path);
  db.exec(`
    CREATE TABLE sentences (
      id TEXT PRIMARY KEY,
      article TEXT,
      title TEXT,
      source_id TEXT,
      page_pdf INTEGER,
      frequency_eligible INTEGER,
      canonical_verified INTEGER,
      text TEXT,
      word_count INTEGER
    );
    CREATE TABLE jev_labels (
      sentence_id TEXT,
      label TEXT,
      choice TEXT,
      choice_probability REAL
    );
  `);
  const insert = db.prepare("INSERT INTO sentences VALUES (?, ?, ?, ?, ?, 1, 1, ?, ?)");
  insert.run("s1", "article:a", "Snow study", "pdf:a", 4, "These assumptions may underestimate melt.", 6);
  insert.run("s2", "article:b", "Ice study", "pdf:b", 9, "The estimate provides an upper bound.", 7);
  db.prepare("INSERT INTO jev_labels VALUES (?, ?, ?, ?)").run("s1", "certainty", "possible", 0.94);
  db.close();
  corpus = new CorpusDatabase(path);
});

afterEach(() => {
  corpus.close();
  rmSync(directory, { recursive: true, force: true });
});

describe("CorpusDatabase", () => {
  it("keeps indexed searches equivalent to literal scans, including punctuation and Unicode", () => {
    const path = join(directory, "fixture.sqlite");
    const writer = new Database(path);
    const insert = writer.prepare("INSERT INTO sentences VALUES (?, 'a', 'title', 'src', 1, ?, 1, ?, 8)");
    for (const [i, text] of ['UPPER BOUND; 50%_snow', 'a "quoted" phrase', 'a \\ b', 'café ÄBC', 'foo-bar and snow, ice', 'may\nreflect', ' abc ', 'ab', '...'].entries()) {
      insert.run(`extra${i}`, 1, text);
    }
    insert.run('excluded', 0, 'upper bound');
    writer.close();
    const queries = ['upper bound', '50%_', '"quoted"', '\\ b', 'café', 'ÄBC', 'foo-bar', 'snow, ice', 'may\nreflect', 'abc', 'ab', '...', 'NOT OR *', 'missing'];
    const expected = queries.map(q => corpus.search(q, 50));
    const expectedCounts = corpus.compareTerms(queries);
    corpus.close();
    prepareSearchIndex(path);
    corpus = new CorpusDatabase(path);
    expect(queries.map(q => corpus.search(q, 50))).toEqual(expected);
    expect(corpus.compareTerms(queries)).toEqual(expectedCounts);
    expect(corpus.compareTerms(['underestimate','upper bound'], [{label:'certainty',choice:'possible'}]).map(x=>x.occurrences)).toEqual([1,0]);
  });

  it("maintains the index on writes and invalidates cached status across connections", () => {
    const path = join(directory, "fixture.sqlite");
    corpus.close();
    prepareSearchIndex(path);
    prepareSearchIndex(path);
    corpus = new CorpusDatabase(path);
    expect(corpus.status().sentences).toBe(2);
    const writer = new Database(path);
    writer.exec("UPDATE sentences SET text='Revised glacier melt.' WHERE id='s1'");
    expect(corpus.search('underestimate')).toHaveLength(0);
    expect(corpus.search('Revised glacier')).toHaveLength(1);
    writer.exec("INSERT OR REPLACE INTO sentences SELECT id,article,title,source_id,page_pdf,frequency_eligible,canonical_verified,'Replacement glacier text.',word_count FROM sentences WHERE id='s1'");
    expect(corpus.search('Revised glacier')).toHaveLength(0);
    expect(corpus.search('Replacement glacier')).toHaveLength(1);
    expect(writer.prepare('SELECT count(*) n FROM corpuscribe_text_fts').get()).toEqual({ n: 2 });
    writer.exec("INSERT OR IGNORE INTO sentences SELECT * FROM sentences WHERE id='s1'");
    expect(corpus.search('Replacement glacier')).toHaveLength(1);
    expect(writer.prepare('SELECT count(*) n FROM corpuscribe_text_fts').get()).toEqual({ n: 2 });
    writer.exec("INSERT INTO sentences SELECT 's3',article,title,source_id,page_pdf,frequency_eligible,canonical_verified,'New glacier observation.',word_count FROM sentences WHERE id='s2'");
    expect(corpus.search('New glacier')).toHaveLength(1);
    expect(corpus.status().sentences).toBe(3);
    writer.exec("DELETE FROM sentences WHERE id='s3'");
    expect(corpus.search('New glacier')).toHaveLength(0);
    writer.exec("INSERT INTO jev_labels VALUES ('s2','certainty','direct',0.9)");
    expect(corpus.status().jevLabels).toBe(2);
    writer.close();
  });
  it("reports corpus and Jev coverage", () => {
    expect(corpus.status()).toEqual({
      sentences: 2,
      articles: 2,
      sources: 2,
      jevSentences: 1,
      jevLabels: 1,
    });
  });

  it("filters examples by a Jev classification", () => {
    const rows = corpus.search("underestimate", 10, [
      { label: "certainty", choice: "possible", minProbability: 0.9 },
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.article).toBe("article:a");
  });

  it("compares terminology with provenance", () => {
    const comparison = corpus.compareTerms(["upper bound", "underestimate"]);
    expect(comparison.map(({ occurrences }) => occurrences)).toEqual([1, 1]);
    expect(comparison[0]?.examples[0]?.pagePdf).toBe(9);
  });
});
