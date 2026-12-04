// Testlerde Cloudflare D1 yerine Node'un yerleşik SQLite'ını D1 arayüzüyle kullanır.
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";

const schema = readFileSync(new URL("../schema.sql", import.meta.url), "utf8");

export function makeDb() {
  const sql = new DatabaseSync(":memory:");
  sql.exec("PRAGMA foreign_keys = ON");
  sql.exec(schema);
  return {
    raw: sql,
    prepare(q) {
      let args = [];
      const st = sql.prepare(q);
      const obj = {
        bind(...a) { args = a; return obj; },
        first() { const r = st.get(...args); return r ? { ...r } : null; },
        all() { return { results: st.all(...args).map((r) => ({ ...r })) }; },
        run() { const r = st.run(...args); return { meta: { changes: r.changes, last_row_id: Number(r.lastInsertRowid) } }; },
      };
      return obj;
    },
    async batch(stmts) {
      sql.exec("BEGIN");
      try { const out = []; for (const s of stmts) out.push(await s.run()); sql.exec("COMMIT"); return out; }
      catch (e) { sql.exec("ROLLBACK"); throw e; }
    },
  };
}
