import schemaSql from "../schema.sql";

let schemaReady = null;

/** Apply the schema once per isolate (every statement is IF NOT EXISTS). */
export function ensureSchema(db) {
  if (!schemaReady) {
    const stmts = schemaSql
      .replace(/--.*$/gm, "")
      .split(/;\s*(?:\n|$)/)
      .map((s) => s.trim())
      .filter(Boolean)
      .map((s) => db.prepare(s));
    schemaReady = db.batch(stmts).catch((e) => { schemaReady = null; throw e; });
  }
  return schemaReady;
}

export async function getMeta(db) {
  const { results } = await db.prepare("SELECT key, value FROM meta").all();
  const out = {};
  for (const r of results) {
    try { out[r.key] = JSON.parse(r.value); } catch { out[r.key] = r.value; }
  }
  return out;
}

export function setMetaStmt(db, key, value) {
  return db.prepare("INSERT INTO meta(key, value) VALUES(?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
    .bind(key, JSON.stringify(value));
}

/** Sum rows written across D1 results (for the daily write budget). */
export const rowsWritten = (results) => (results || []).reduce((n, r) => n + ((r && r.meta && r.meta.rows_written) || 0), 0);
