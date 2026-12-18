import Database from "better-sqlite3";

/** Explicit preparation step; MCP connections remain read-only. */
export function prepareSearchIndex(path: string): void {
  const db = new Database(path, { fileMustExist: true, timeout: 30000 });
  try {
    db.transaction(() => {
      db.exec(`
        CREATE VIRTUAL TABLE IF NOT EXISTS corpuscribe_text_fts USING fts5(
          text, tokenize='trigram case_sensitive 1'
        );
        DELETE FROM corpuscribe_text_fts;
        INSERT INTO corpuscribe_text_fts(rowid,text)
          SELECT rowid,lower(text) FROM sentences;
        CREATE TABLE IF NOT EXISTS corpuscribe_text_rows (
          id TEXT PRIMARY KEY, sentence_rowid INTEGER UNIQUE NOT NULL
        );
        DELETE FROM corpuscribe_text_rows;
        INSERT INTO corpuscribe_text_rows SELECT id,rowid FROM sentences;
        DROP TRIGGER IF EXISTS corpuscribe_text_replace;
        DROP TRIGGER IF EXISTS corpuscribe_text_insert;
        DROP TRIGGER IF EXISTS corpuscribe_text_delete;
        DROP TRIGGER IF EXISTS corpuscribe_text_update;
        CREATE TRIGGER corpuscribe_text_insert AFTER INSERT ON sentences BEGIN
          DELETE FROM corpuscribe_text_fts WHERE rowid=new.rowid OR rowid IN (
            SELECT sentence_rowid FROM corpuscribe_text_rows WHERE id=new.id
          );
          INSERT OR REPLACE INTO corpuscribe_text_rows VALUES(new.id,new.rowid);
          INSERT INTO corpuscribe_text_fts(rowid,text) VALUES(new.rowid,lower(new.text));
        END;
        CREATE TRIGGER corpuscribe_text_delete AFTER DELETE ON sentences BEGIN
          DELETE FROM corpuscribe_text_fts WHERE rowid=old.rowid;
          DELETE FROM corpuscribe_text_rows WHERE sentence_rowid=old.rowid;
        END;
        CREATE TRIGGER corpuscribe_text_update AFTER UPDATE ON sentences BEGIN
          DELETE FROM corpuscribe_text_fts WHERE rowid IN (old.rowid,new.rowid) OR rowid IN (
            SELECT sentence_rowid FROM corpuscribe_text_rows WHERE id=new.id
          );
          DELETE FROM corpuscribe_text_rows WHERE sentence_rowid=old.rowid;
          INSERT OR REPLACE INTO corpuscribe_text_rows VALUES(new.id,new.rowid);
          INSERT INTO corpuscribe_text_fts(rowid,text) VALUES(new.rowid,lower(new.text));
        END;
      `);
    })();
  } finally {
    db.close();
  }
}
