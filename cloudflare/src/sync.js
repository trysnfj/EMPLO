// Incremental, budget-aware sync from GOV.UK into D1.
//
// Each run (cron, every minute, or the "Update" button) does a small slice of work:
//   1. details: fetch full text for up to DETAILS_PER_RUN pending recent decisions
//      and add it to the search index;
//   2. listing: new decisions since the last run (every 10 min), then one page of
//      the backfill, newest month first, back to 2017;
//   3. once a day, drop full text from the index for decisions older than FULLTEXT_DAYS;
//   4. refresh the cached stats when due.
// Writes are counted against DAILY_WRITE_BUDGET (D1 Free allows 100k rows/day per account).

import { ensureSchema, getMeta, setMetaStmt, rowsWritten } from "./db.js";
import { BASE_URL, PATH_PREFIX, slugId, slugFromLink, parseTitle, parseJudge, makeExcerpt, cleanText } from "./parse.js";

const EARLIEST = "2017-01-01";
const SEARCH_FIELDS = ["link", "title", "public_timestamp", "tribunal_decision_categories",
  "tribunal_decision_country", "tribunal_decision_decision_date"].join(",");
const UA = "EMPLO-CaseLaw/1.0 (Cloudflare Worker)";
const LOCK_MS = 90_000;
const INCREMENTAL_EVERY_MS = 10 * 60_000;
const MAX_BODY_CHARS = 400_000;

const int = (v, d) => (v === undefined || v === null || v === "" || Number.isNaN(Number(v)) ? d : Number(v));
export function config(env) {
  return {
    fulltextDays: int(env.FULLTEXT_DAYS, 365),
    dailyWriteBudget: int(env.DAILY_WRITE_BUDGET, 60000),
    listPageSize: Math.max(10, Math.min(1000, int(env.LIST_PAGE_SIZE, 250))),
    detailsPerRun: Math.max(0, Math.min(200, int(env.DETAILS_PER_RUN, 10))),
    timeBudgetMs: int(env.RUN_TIME_BUDGET_MS, 20000),
  };
}

const isoDay = (d = new Date()) => d.toISOString().slice(0, 10);
const addDays = (iso, n) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return isoDay(d); };
const monthStart = (iso) => `${iso.slice(0, 7)}-01`;
export const cutoffDate = (cfg) => (cfg.fulltextDays > 0 ? addDays(isoDay(), -cfg.fulltextDays) : "0000-00-00");

async function getJson(url, { timeoutMs = 15000, tries = 3 } = {}) {
  let last;
  for (let i = 0; i < tries; i += 1) {
    try {
      const r = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/json" }, signal: AbortSignal.timeout(timeoutMs) });
      if (r.status === 404 || r.status === 410) return null;
      if (r.ok && (r.headers.get("content-type") || "").includes("json")) return await r.json();
      last = new Error(`HTTP ${r.status} for ${url}`);
      if (r.status < 500 && r.status !== 429) throw last;
    } catch (e) {
      last = e;
      if (String(e).includes("HTTP 4")) throw e;
    }
    await new Promise((res) => setTimeout(res, 500 * 2 ** i));
  }
  throw last;
}

export function searchUrl(from, to, start, count, order = "public_timestamp") {
  const p = new URLSearchParams({
    filter_format: "employment_tribunal_decision",
    filter_public_timestamp: `from:${from},to:${to}`,
    order, count: String(count), start: String(start), fields: SEARCH_FIELDS,
  });
  return `${BASE_URL}/api/search.json?${p}`;
}

export const contentUrl = (slug) => `${BASE_URL}/api/content${PATH_PREFIX}${slug}`;

function listingRow(r, cutoff) {
  const link = r.link || r._id || "";
  const slug = slugFromLink(link);
  const title = r.title || "";
  const t = parseTitle(title);
  const decisionDate = r.tribunal_decision_decision_date || "";
  return {
    id: slugId(slug), slug, title, claimant: t.claimant, respondent: t.respondent,
    caseNumbers: t.caseNumbers.join(" "),
    categories: (r.tribunal_decision_categories || []).join(","),
    cats: r.tribunal_decision_categories || [],
    country: r.tribunal_decision_country || null,
    decisionDate, publicTimestamp: r.public_timestamp || null,
    state: decisionDate >= cutoff ? 0 : 2,
  };
}

const UPSERT_SQL = `INSERT INTO decisions
  (id, slug, title, claimant, respondent, case_numbers, categories, country, decision_date, public_timestamp, detail_state)
  VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
  ON CONFLICT(id) DO UPDATE SET slug = excluded.slug, title = excluded.title, claimant = excluded.claimant,
    respondent = excluded.respondent, case_numbers = excluded.case_numbers, categories = excluded.categories,
    country = excluded.country, decision_date = excluded.decision_date, public_timestamp = excluded.public_timestamp,
    detail_state = excluded.detail_state, attempts = 0, has_text = 0, version = decisions.version + 1
  WHERE decisions.public_timestamp IS NOT excluded.public_timestamp
  RETURNING id, version`;

/** Upsert one Search API page. Returns { listed, new, changed, writes, maxTs }. */
export async function upsertListing(db, results, cutoff) {
  const rows = results.filter((r) => r.link || r._id).map((r) => listingRow(r, cutoff));
  if (!rows.length) return { listed: 0, new: 0, changed: 0, writes: 0, maxTs: null };
  const res = await db.batch(rows.map((x) => db.prepare(UPSERT_SQL).bind(
    x.id, x.slug, x.title, x.claimant, x.respondent, x.caseNumbers, x.categories, x.country, x.decisionDate,
    x.publicTimestamp, x.state)));
  let writes = rowsWritten(res);
  const follow = [];
  let created = 0;
  let changed = 0;
  rows.forEach((x, i) => {
    const ret = res[i].results && res[i].results[0];
    if (!ret) return; // unchanged
    // version 0 = fresh insert; >0 = republished, so clear its old categories and index entry.
    if (ret.version > 0) {
      changed += 1;
      follow.push(db.prepare("DELETE FROM decision_categories WHERE id = ?1").bind(x.id));
      follow.push(db.prepare("DELETE FROM decisions_fts WHERE rowid = ?1").bind(x.id));
    } else {
      created += 1;
    }
    for (const c of x.cats) {
      follow.push(db.prepare("INSERT OR IGNORE INTO decision_categories(category, decision_date, id) VALUES (?1, ?2, ?3)")
        .bind(c, x.decisionDate, x.id));
    }
    // Every decision is searchable by title (parties, case numbers) straight away; for recent
    // ones the detail step later replaces this entry with title + full text.
    follow.push(db.prepare("INSERT INTO decisions_fts(rowid, title, body, judge) VALUES (?1, ?2, '', '')").bind(x.id, x.title));
  });
  if (follow.length) writes += rowsWritten(await db.batch(follow));
  const maxTs = rows.reduce((m, x) => (x.publicTimestamp && x.publicTimestamp > m ? x.publicTimestamp : m), "");
  return { listed: rows.length, new: created, changed, writes, maxTs: maxTs || null };
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i]); }
  }));
  return out;
}

/** Fetch full text for pending decisions and index it. */
export async function detailStep(db, cfg, limit) {
  const cutoff = cutoffDate(cfg);
  const { results: pending } = await db.prepare(
    "SELECT id, slug, title, decision_date, attempts FROM decisions WHERE detail_state = 0 ORDER BY public_timestamp DESC LIMIT ?1",
  ).bind(limit).all();
  const stats = { fetched: 0, gone: 0, failed: 0, writes: 0 };
  if (!pending.length) return stats;
  const fetched = await mapLimit(pending, 5, async (p) => {
    try { return { p, content: await getJson(contentUrl(p.slug), { tries: 2 }) }; } catch (e) { return { p, error: String(e) }; }
  });
  const now = new Date().toISOString();
  const stmts = [];
  for (const { p, content, error } of fetched) {
    stmts.push(db.prepare("DELETE FROM decisions_fts WHERE rowid = ?1").bind(p.id));
    if (error) {
      const attempts = p.attempts + 1;
      const giveUp = attempts >= 3;
      stmts.push(db.prepare("UPDATE decisions SET attempts = ?2, detail_state = ?3 WHERE id = ?1").bind(p.id, attempts, giveUp ? 4 : 0));
      stmts.push(db.prepare("INSERT INTO decisions_fts(rowid, title, body, judge) VALUES (?1, ?2, '', '')").bind(p.id, p.title));
      stats.failed += 1;
      continue;
    }
    if (content === null) {
      stmts.push(db.prepare("UPDATE decisions SET detail_state = 3, fetched_at = ?2 WHERE id = ?1").bind(p.id, now));
      stats.gone += 1;
      continue;
    }
    const text = cleanText(content.details?.metadata?.hidden_indexable_content);
    const judge = parseJudge(text);
    const indexBody = text && (p.decision_date || "") >= cutoff;
    stmts.push(db.prepare("UPDATE decisions SET judge = ?2, excerpt = ?3, has_text = ?4, detail_state = ?5, fetched_at = ?6, attempts = 0 WHERE id = ?1")
      .bind(p.id, judge, makeExcerpt(text), indexBody ? 1 : 0, indexBody ? 1 : 2, now));
    stmts.push(db.prepare("INSERT INTO decisions_fts(rowid, title, body, judge) VALUES (?1, ?2, ?3, ?4)")
      .bind(p.id, content.title || p.title, indexBody ? text.slice(0, MAX_BODY_CHARS) : "", judge || ""));
    stats.fetched += 1;
  }
  stats.writes = rowsWritten(await db.batch(stmts));
  return stats;
}

/** Drop full text from the index for decisions that have aged past FULLTEXT_DAYS. */
export async function pruneStep(db, cfg) {
  if (cfg.fulltextDays <= 0) return { pruned: 0, writes: 0 };
  const cutoff = cutoffDate(cfg);
  const { results } = await db.prepare(
    "SELECT id, title, judge FROM decisions WHERE decision_date < ?1 AND decision_date >= ?2 AND has_text = 1 LIMIT 200",
  ).bind(cutoff, addDays(cutoff, -60)).all();
  if (!results.length) return { pruned: 0, writes: 0 };
  const stmts = [];
  for (const r of results) {
    stmts.push(db.prepare("DELETE FROM decisions_fts WHERE rowid = ?1").bind(r.id));
    stmts.push(db.prepare("INSERT INTO decisions_fts(rowid, title, body, judge) VALUES (?1, ?2, '', ?3)").bind(r.id, r.title, r.judge || ""));
    stmts.push(db.prepare("UPDATE decisions SET has_text = 0, detail_state = 2 WHERE id = ?1").bind(r.id));
  }
  return { pruned: results.length, writes: rowsWritten(await db.batch(stmts)) };
}

export async function computeStats(db, cfg) {
  const [byCountry, byCat] = await db.batch([
    db.prepare(`SELECT country, count(*) AS n, sum(has_text) AS t, sum(detail_state = 0) AS p FROM decisions GROUP BY country`),
    db.prepare(`SELECT category, count(*) AS n FROM decision_categories GROUP BY category ORDER BY n DESC`),
  ]);
  const s = { total: 0, with_text: 0, pending_details: 0, by_country: {}, by_category: [] };
  for (const r of byCountry.results) {
    s.total += r.n; s.with_text += r.t || 0; s.pending_details += r.p || 0;
    if (r.country) s.by_country[r.country] = r.n;
  }
  s.by_category = byCat.results.map((r) => ({ category: r.category, count: r.n }));
  s.fulltext_days = cfg.fulltextDays;
  s.computed_at = new Date().toISOString();
  return s;
}

/** Run one slice of the sync. Safe to call concurrently (a lock in meta serialises runs). */
export async function runSync(env, trigger = "cron") {
  const db = env.DB;
  const cfg = config(env);
  await ensureSchema(db);
  const meta = await getMeta(db);
  const now = Date.now();
  if (meta.lock_until && meta.lock_until > now) return { skipped: "locked" };
  await setMetaStmt(db, "lock_until", now + LOCK_MS).run();

  const started = new Date().toISOString();
  const day = isoDay();
  let writes = meta.writes_day === day ? meta.writes_count || 0 : 0;
  const budgetLeft = () => (cfg.dailyWriteBudget > 0 ? cfg.dailyWriteBudget - writes : Infinity);
  const timeLeft = () => cfg.timeBudgetMs - (Date.now() - now);
  const cutoff = cutoffDate(cfg);
  const run = { trigger, started_at: started, listed: 0, new: 0, changed: 0, fetched: 0, gone: 0, failed: 0, pruned: 0 };
  const save = [];
  let cursor = meta.cursor || { window_end: day, start: 0, done: false };
  let incr = meta.incremental || { from: addDays(day, -1), start: 0, at: 0, max_ts: null };
  let stats = meta.stats;
  let error = null;
  let progress = null;

  try {
    // 1. full text for recent pending decisions
    if (cfg.detailsPerRun && budgetLeft() > cfg.detailsPerRun * 40) {
      progress = { phase: "detail" };
      const d = await detailStep(db, cfg, cfg.detailsPerRun);
      writes += d.writes; run.fetched += d.fetched; run.gone += d.gone; run.failed += d.failed;
    }

    // 2a. incremental listing of newly published decisions
    const pageCost = cfg.listPageSize * 8;
    if (now - (incr.at || 0) > INCREMENTAL_EVERY_MS && budgetLeft() > pageCost && timeLeft() > 5000) {
      progress = { phase: "list", window: `${incr.from}..${day}` };
      const page = await getJson(searchUrl(incr.from, day, incr.start, cfg.listPageSize));
      const u = await upsertListing(db, page ? page.results : [], cutoff);
      writes += u.writes; run.listed += u.listed; run.new += u.new; run.changed += u.changed;
      if (u.maxTs && (!incr.max_ts || u.maxTs > incr.max_ts)) incr.max_ts = u.maxTs;
      const total = page ? page.total : 0;
      if (incr.start + cfg.listPageSize >= total) {
        const lastDay = (incr.max_ts || `${day}T`).slice(0, 10);
        incr = { from: addDays(lastDay, -1), start: 0, at: now, max_ts: incr.max_ts };
      } else {
        incr.start += cfg.listPageSize;
      }
    }

    // 2b. backfill: one page, newest month first
    if (!cursor.done && budgetLeft() > pageCost && timeLeft() > 5000) {
      const from = monthStart(cursor.window_end) < EARLIEST ? EARLIEST : monthStart(cursor.window_end);
      progress = { phase: "list", window: `${from}..${cursor.window_end}` };
      const page = await getJson(searchUrl(from, cursor.window_end, cursor.start, cfg.listPageSize));
      const u = await upsertListing(db, page ? page.results : [], cutoff);
      writes += u.writes; run.listed += u.listed; run.new += u.new; run.changed += u.changed;
      const total = page ? page.total : 0;
      if (cursor.start + cfg.listPageSize >= total) {
        const prev = addDays(from, -1);
        cursor = prev < EARLIEST ? { window_end: EARLIEST, start: 0, done: true } : { window_end: prev, start: 0, done: false };
      } else {
        cursor.start += cfg.listPageSize;
      }
    }

    // 3. daily prune of aged full text
    if (meta.pruned_day !== day && budgetLeft() > 1000 && timeLeft() > 3000) {
      const p = await pruneStep(db, cfg);
      writes += p.writes; run.pruned = p.pruned;
      if (p.pruned < 200) save.push(setMetaStmt(db, "pruned_day", day));
    }

    // 4. stats: refresh more often while the dataset is small (cost scales with size)
    const total = (stats && stats.total) || 0;
    const everyMs = Math.max(3, total / 300) * 60_000;
    if (!stats || now - Date.parse(stats.computed_at || 0) > everyMs || trigger === "manual") {
      stats = await computeStats(db, cfg);
      save.push(setMetaStmt(db, "stats", stats));
    }
  } catch (e) {
    error = String(e && e.stack ? e.message : e);
  }

  run.finished_at = new Date().toISOString();
  run.writes_today = writes;
  run.budget_exhausted = budgetLeft() <= 0 || undefined;
  run.backfill = cursor;
  save.push(
    setMetaStmt(db, "cursor", cursor),
    setMetaStmt(db, "incremental", incr),
    setMetaStmt(db, "writes_day", day),
    setMetaStmt(db, "writes_count", writes),
    setMetaStmt(db, "last_run", run),
    setMetaStmt(db, "last_error", error),
    setMetaStmt(db, "progress", progress && { ...progress, remaining: stats ? stats.pending_details : null }),
    setMetaStmt(db, "lock_until", 0),
  );
  await db.batch(save);
  return { ...run, error };
}
