import schemaSql from "../schema.sql";

let schemaReady = null;

// Columns added after the first deploy (SQLite has no ADD COLUMN IF NOT EXISTS).
const COLUMNS = [["decisions", "summary", "TEXT"], ["facts", "heads", "TEXT"]];
// Statements that need those columns.
const AFTER_COLUMNS = [
  // Won claims stored before heads of loss were extracted; headsStep in src/sync.js works through them.
  "CREATE INDEX IF NOT EXISTS facts_heads_todo ON facts(id) WHERE heads IS NULL AND outcome IN (1, 2)",
];

async function migrate(db) {
  const stmts = schemaSql
    .replace(/--.*$/gm, "")
    .split(/;\s*(?:\n|$)/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => db.prepare(s));
  await db.batch(stmts);
  for (const [table, col, type] of COLUMNS) {
    const { results } = await db.prepare(`SELECT name FROM pragma_table_info('${table}')`).all();
    if (!results.some((r) => r.name === col)) {
      await db.prepare(`ALTER TABLE ${table} ADD COLUMN ${col} ${type}`).run();
      // Decisions fetched before the column existed are fetched again so they get a summary and facts.
      if (table === "decisions") await db.prepare("UPDATE decisions SET detail_state = 0, attempts = 0 WHERE detail_state IN (1, 2)").run();
    }
  }
  for (const sql of AFTER_COLUMNS) await db.prepare(sql).run();
  // The company index is filled from the rows already there once; the triggers keep it current after that.
  const built = await db.prepare("SELECT 1 AS ok FROM meta WHERE key = 'respondents_fts_built'").first();
  if (!built) {
    await db.batch([
      db.prepare("INSERT INTO respondents_fts(respondents_fts) VALUES ('rebuild')"),
      db.prepare("INSERT INTO meta(key, value) VALUES ('respondents_fts_built', '1') ON CONFLICT(key) DO NOTHING"),
    ]);
  }
}

/** Apply the schema once per isolate. */
export function ensureSchema(db) {
  if (!schemaReady) schemaReady = migrate(db).catch((e) => { schemaReady = null; throw e; });
  return schemaReady;
}

/** Small state values (analytics blobs, keys "an_*" and "cube_*", are read separately as raw JSON). */
export async function getMeta(db) {
  const { results } = await db.prepare("SELECT key, value FROM meta WHERE key NOT LIKE 'an\\_%' ESCAPE '\\' AND key NOT LIKE 'cube\\_%' ESCAPE '\\'").all();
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

const OVERLOADED = /overloaded|Too many resources|SQLITE_BUSY|reset because its code was updated/i;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Run a D1 call, waiting and trying again when D1 says it is overloaded ("Too many resources consumed within a
 * 10 second window"): heavy batches can hit that limit, and a short pause is enough for it to pass.
 */
export async function withRetry(fn, tries = 4) {
  for (let i = 1; ; i += 1) {
    try {
      return await fn();
    } catch (e) {
      if (i >= tries || !OVERLOADED.test(String(e && e.message ? e.message : e))) throw e;
      await sleep(2500 * i);
    }
  }
}
