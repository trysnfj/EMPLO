// Keeps D1 in step with GOV.UK, within the Workers Free limits (50 outbound requests and ~10ms CPU
// per invocation, 100k D1 row writes per day per account).
//
// Two schedules (wrangler.jsonc):
//   daily  ("37 5 * * *"): list everything published on GOV.UK since the last run (the day's new
//          decisions) and refresh the dashboard aggregates.
//   tick   ("* * * * *"):  background work in small slices: download newly listed decisions,
//          load the archive (every decision since 2015, for the dashboard) and back-fill the
//          full-text index for the last FULLTEXT_DAYS. Once all of that is done a tick exits
//          after one read, without writing anything.
// Search does not wait for any of this: /api/tribunal-decisions queries GOV.UK's own index, which
// always has every published decision.

import { ensureSchema, getMeta, setMetaStmt, rowsWritten, withRetry } from "./db.js";
import { BASE_URL, PATH_PREFIX, slugId, slugFromLink, parseTitle, parseJudge, makeExcerpt, cleanText } from "./parse.js";
import { FACT_SQL, factRow, factArgs } from "./facts.js";
import { computeAnalytics } from "./analytics.js";

export { CATEGORIES } from "./categories.js";
import { CATEGORIES } from "./categories.js";
export const COUNTRIES = ["england-and-wales", "scotland"];

export const ARCHIVE_FROM = "2015-01";
// GOV.UK published its first tribunal decisions in February 2017: the listing back-fill stops here.
const LISTING_FLOOR = "2017-01-01";
const SEARCH_FIELDS = ["link", "title", "public_timestamp", "tribunal_decision_categories",
  "tribunal_decision_country", "tribunal_decision_decision_date"].join(",");
const UA = "EMPLO-CaseLaw/1.0 (Cloudflare Worker)";
const LOCK_MS = 300_000; // longer than any run; released as soon as a run ends
const MAX_BODY_CHARS = 400_000;
const DETAIL_CHUNK = 40; // decisions per write batch
const HOUR = 3_600_000;

const int = (v, d) => (v === undefined || v === null || v === "" || Number.isNaN(Number(v)) ? d : Number(v));
export function config(env) {
  return {
    fulltextDays: int(env.FULLTEXT_DAYS, 365),
    dailyWriteBudget: int(env.DAILY_WRITE_BUDGET, 90000),
    listPageSize: Math.max(10, Math.min(1000, int(env.LIST_PAGE_SIZE, 250))),
    detailsPerRun: Math.max(0, Math.min(500, int(env.DETAILS_PER_RUN, 40))),
    fetchBudget: Math.max(5, int(env.FETCH_BUDGET, 45)),
    listPagesPerRun: Math.max(1, Math.min(20, int(env.LIST_PAGES_PER_RUN, 1))),
    analyticsEveryHours: Math.max(1, int(env.ANALYTICS_EVERY_HOURS, 26)),
  };
}

const isoDay = (d = new Date()) => d.toISOString().slice(0, 10);
const addDays = (iso, n) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return isoDay(d); };
const monthStart = (iso) => `${iso.slice(0, 7)}-01`;
export function addMonths(ym, n) {
  const [y, m] = ym.split("-").map(Number);
  const t = y * 12 + (m - 1) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
}
export const monthEnd = (ym) => addDays(`${addMonths(ym, 1)}-01`, -1);
export const cutoffDate = (cfg) => (cfg.fulltextDays > 0 ? addDays(isoDay(), -cfg.fulltextDays) : "0000-00-00");

/** Outbound requests left in this invocation (the free plan allows 50). */
export class Budget {
  constructor(n) { this.left = n; }
  take() { if (this.left <= 0) throw new Error("request budget used up"); this.left -= 1; }
}

export async function getJson(url, budget, { timeoutMs = 15000, tries = 2 } = {}) {
  let last;
  for (let i = 0; i < tries; i += 1) {
    budget.take();
    try {
      const r = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/json" }, signal: AbortSignal.timeout(timeoutMs) });
      if (r.status === 404 || r.status === 410) return null;
      if (r.ok && (r.headers.get("content-type") || "").includes("json")) return await r.json();
      last = new Error(`HTTP ${r.status}`);
      if (r.status < 500 && r.status !== 429) throw last;
    } catch (e) {
      last = e;
      if (/HTTP 4|budget/.test(String(e))) throw e;
    }
    if (budget.left <= 0) break;
    await new Promise((res) => setTimeout(res, 400 * 2 ** i));
  }
  throw last;
}

export function searchUrl({ published, decided, start = 0, count = 250, order = "public_timestamp", extra = {} }) {
  const p = new URLSearchParams({ filter_format: "employment_tribunal_decision", order, count: String(count), start: String(start), fields: SEARCH_FIELDS, ...extra });
  if (published) p.set("filter_public_timestamp", `from:${published[0]},to:${published[1]}`);
  if (decided) p.set("filter_tribunal_decision_decision_date", `from:${decided[0]},to:${decided[1]}`);
  return `${BASE_URL}/api/search.json?${p}`;
}

export const contentUrl = (slug) => `${BASE_URL}/api/content${PATH_PREFIX}${slug}`;

export function listingRow(r) {
  const link = r.link || r._id || "";
  const slug = slugFromLink(link);
  const title = r.title || "";
  const t = parseTitle(title);
  return {
    id: slugId(slug), slug, title, claimant: t.claimant, respondent: t.respondent,
    caseNumbers: t.caseNumbers.join(" "),
    categories: (r.tribunal_decision_categories || []).join(","),
    cats: r.tribunal_decision_categories || [],
    country: r.tribunal_decision_country || null,
    decisionDate: r.tribunal_decision_decision_date || "",
    publicTimestamp: r.public_timestamp || null,
  };
}

const UPSERT_SQL = `INSERT INTO decisions
  (id, slug, title, claimant, respondent, case_numbers, categories, country, decision_date, public_timestamp, detail_state)
  VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 0)
  ON CONFLICT(id) DO UPDATE SET slug = excluded.slug, title = excluded.title, claimant = excluded.claimant,
    respondent = excluded.respondent, case_numbers = excluded.case_numbers, categories = excluded.categories,
    country = excluded.country, decision_date = excluded.decision_date, public_timestamp = excluded.public_timestamp,
    detail_state = 0, attempts = 0, has_text = 0, version = decisions.version + 1
  WHERE decisions.public_timestamp IS NOT excluded.public_timestamp
  RETURNING id, version`;

/** Upsert one Search API page into `decisions`. Returns { listed, new, changed, writes, maxTs }. */
export async function upsertListing(db, results) {
  const rows = results.filter((r) => r.link || r._id).map(listingRow);
  if (!rows.length) return { listed: 0, new: 0, changed: 0, writes: 0, maxTs: null };
  const res = await db.batch(rows.map((x) => db.prepare(UPSERT_SQL).bind(
    x.id, x.slug, x.title, x.claimant, x.respondent, x.caseNumbers, x.categories, x.country, x.decisionDate, x.publicTimestamp)));
  let writes = rowsWritten(res);
  const follow = [];
  let created = 0;
  let changed = 0;
  rows.forEach((x, i) => {
    const ret = res[i].results && res[i].results[0];
    if (!ret) return; // unchanged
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
    // Searchable by title straight away; the detail step adds the full text.
    follow.push(db.prepare("INSERT INTO decisions_fts(rowid, title, body, judge) VALUES (?1, ?2, '', '')").bind(x.id, x.title));
  });
  if (follow.length) writes += rowsWritten(await db.batch(follow));
  const maxTs = rows.reduce((m, x) => (x.publicTimestamp && x.publicTimestamp > m ? x.publicTimestamp : m), "");
  return { listed: rows.length, new: created, changed, writes, maxTs: maxTs || null };
}

export async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i]); }
  }));
  return out;
}

const factStmt = (db, r) => db.prepare(FACT_SQL).bind(...factArgs(r));

/** Download listed decisions: index their text (if recent), extract facts, store a summary. */
export async function detailStep(db, cfg, budget) {
  const cutoff = cutoffDate(cfg);
  const stats = { fetched: 0, gone: 0, failed: 0, writes: 0 };
  const limit = Math.min(cfg.detailsPerRun, budget.left - 2);
  if (limit <= 0) return stats;
  const { results: pending } = await db.prepare(
    "SELECT id, slug, title, decision_date, country, categories, attempts FROM decisions WHERE detail_state = 0 ORDER BY public_timestamp DESC LIMIT ?1",
  ).bind(limit).all();
  if (!pending.length) return stats;
  const fetched = await mapLimit(pending, 6, async (p) => {
    try { return { p, content: await getJson(contentUrl(p.slug), budget, { tries: 1 }) }; } catch (e) { return { p, error: String(e) }; }
  });
  const now = new Date().toISOString();
  const groups = []; // one group of statements per decision, never split across write batches
  for (const { p, content, error } of fetched) {
    if (error) {
      const attempts = p.attempts + 1;
      groups.push([db.prepare("UPDATE decisions SET attempts = ?2, detail_state = ?3 WHERE id = ?1").bind(p.id, attempts, attempts >= 3 ? 4 : 0)]);
      stats.failed += 1;
      continue;
    }
    if (content === null) {
      groups.push([db.prepare("UPDATE decisions SET detail_state = 3, fetched_at = ?2 WHERE id = ?1").bind(p.id, now)]);
      stats.gone += 1;
      continue;
    }
    const text = cleanText(content.details?.metadata?.hidden_indexable_content);
    const fact = factRow({ ...p, cats: (p.categories || "").split(",").filter(Boolean) }, content, text);
    const indexBody = !!text && (p.decision_date || "") >= cutoff;
    // The "done" flag (detail_state) is written last, so a decision whose batch is lost stays queued.
    groups.push([
      db.prepare("DELETE FROM decisions_fts WHERE rowid = ?1").bind(p.id),
      db.prepare("INSERT INTO decisions_fts(rowid, title, body, judge) VALUES (?1, ?2, ?3, ?4)")
        .bind(p.id, content.title || p.title, indexBody ? text.slice(0, MAX_BODY_CHARS) : "", fact.judge || ""),
      factStmt(db, fact),
      db.prepare("UPDATE decisions SET judge = ?2, excerpt = ?3, summary = ?4, has_text = ?5, detail_state = ?6, fetched_at = ?7, attempts = 0 WHERE id = ?1")
        .bind(p.id, fact.judge, makeExcerpt(text), fact.summary, indexBody ? 1 : 0, indexBody ? 1 : 2, now),
    ]);
    stats.fetched += 1;
  }
  // Written DETAIL_CHUNK decisions at a time, so no single transaction is heavy enough to overload D1.
  for (let i = 0; i < groups.length; i += DETAIL_CHUNK) {
    const chunk = groups.slice(i, i + DETAIL_CHUNK).flat();
    stats.writes += rowsWritten(await withRetry(() => db.batch(chunk)));
  }
  return stats;
}

/**
 * Archive loader: one page of one month (by decision date), newest month first, down to ARCHIVE_FROM.
 * Months listed in meta.archive_skip were loaded by scripts/load_archive.mjs and are skipped.
 */
export async function archiveStep(db, cfg, budget, archive, skip) {
  const out = { loaded: 0, writes: 0 };
  while (!archive.done && skip.includes(archive.month)) archive = nextMonth(archive);
  if (archive.done || budget.left < 4) return { archive, ...out };
  const ym = archive.month;
  const count = Math.min(cfg.detailsPerRun, budget.left - 2);
  const page = await getJson(searchUrl({ decided: [`${ym}-01`, monthEnd(ym)], start: archive.start, count }), budget);
  const results = (page && page.results) || [];
  const rows = results.filter((r) => r.link || r._id).map(listingRow);
  const fetched = await mapLimit(rows, 6, async (x) => {
    try { return { x, content: await getJson(contentUrl(x.slug), budget, { tries: 1 }) }; } catch (e) { return { x, error: true }; }
  });
  const stmts = [];
  const failed = [];
  for (const { x, content, error } of fetched) {
    if (content === null) continue; // withdrawn from GOV.UK
    const base = { id: x.id, slug: x.slug, title: x.title, decision_date: x.decisionDate, country: x.country, cats: x.cats };
    const text = content ? cleanText(content.details?.metadata?.hidden_indexable_content) : "";
    stmts.push(factStmt(db, factRow(base, error ? null : content, text)));
    if (error) failed.push(x.slug);
  }
  if (stmts.length) out.writes = rowsWritten(await db.batch(stmts));
  out.loaded = stmts.length - failed.length;
  archive = { ...archive, loaded: (archive.loaded || 0) + out.loaded, failed: [...(archive.failed || []), ...failed].slice(-1000) };
  const total = page ? page.total : 0;
  if (!results.length || archive.start + results.length >= total) archive = nextMonth(archive);
  else archive.start += results.length;
  return { archive, ...out };
}

function nextMonth(a) {
  const prev = addMonths(a.month, -1);
  return prev < ARCHIVE_FROM ? { ...a, month: ARCHIVE_FROM, start: 0, done: true } : { ...a, month: prev, start: 0 };
}

/** Retry archive rows whose text could not be fetched. */
async function repairStep(db, budget, archive) {
  const slugs = (archive.failed || []).slice(0, Math.max(0, budget.left - 2));
  if (!slugs.length) return { archive, writes: 0 };
  const fetched = await mapLimit(slugs, 6, async (slug) => {
    try { return { slug, content: await getJson(contentUrl(slug), budget, { tries: 1 }) }; } catch { return { slug, error: true }; }
  });
  const stmts = [];
  const still = [];
  for (const { slug, content, error } of fetched) {
    if (error) { still.push(slug); continue; }
    if (content === null) { stmts.push(db.prepare("DELETE FROM facts WHERE id = ?1").bind(slugId(slug))); continue; }
    const text = cleanText(content.details?.metadata?.hidden_indexable_content);
    stmts.push(factStmt(db, factRow({ id: slugId(slug), slug }, content, text)));
  }
  const writes = stmts.length ? rowsWritten(await db.batch(stmts)) : 0;
  const rest = (archive.failed || []).slice(slugs.length);
  return { archive: { ...archive, failed: [...rest, ...still.slice(0, 50)] }, writes };
}

/**
 * Won claims stored before heads of loss were extracted: fetch them again and rewrite their facts row
 * (heads, and the award with the current amount parser). Rows that no longer read as won get heads "{}"
 * so they are not picked again.
 */
export async function headsStep(db, cfg, budget) {
  const out = { redone: 0, writes: 0 };
  const limit = Math.min(cfg.detailsPerRun, budget.left - 2);
  if (limit <= 0) return out;
  const { results: todo } = await db.prepare(
    "SELECT id, slug, title, decision_date, country, cats FROM facts INDEXED BY facts_heads_todo WHERE heads IS NULL AND outcome IN (1, 2) LIMIT ?1",
  ).bind(limit).all();
  if (!todo.length) return out;
  const fetched = await mapLimit(todo, 6, async (r) => {
    try { return { r, content: await getJson(contentUrl(r.slug), budget, { tries: 1 }) }; } catch { return { r, error: true }; }
  });
  const stmts = [];
  for (const { r, content, error } of fetched) {
    if (content === null) { stmts.push(db.prepare("DELETE FROM facts WHERE id = ?1").bind(r.id)); continue; }
    if (!error) {
      let cats = [];
      try { cats = JSON.parse(r.cats || "[]"); } catch { /* none */ }
      const text = cleanText(content.details?.metadata?.hidden_indexable_content);
      stmts.push(factStmt(db, factRow({ ...r, cats }, content, text)));
      out.redone += 1;
    }
    // Not won any more, or not fetchable: do not pick it again.
    stmts.push(db.prepare("UPDATE facts SET heads = '{}' WHERE id = ?1 AND heads IS NULL").bind(r.id));
  }
  out.writes = rowsWritten(await withRetry(() => db.batch(stmts)));
  return out;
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

const COUNT_ITEMS = ["total", ...COUNTRIES.map((c) => `country:${c}`), ...CATEGORIES.map((c) => `category:${c}`)];
/** GOV.UK totals (all decisions, per jurisdiction, per claim type), a few requests per run, refreshed daily. */
async function countsStep(budget, counts, maxRequests) {
  const c = counts && counts.items ? { ...counts, items: { ...counts.items } } : { items: {}, next: 0, at: null };
  if (c.next >= COUNT_ITEMS.length) {
    if (c.at && Date.now() - Date.parse(c.at) < 20 * HOUR) return c;
    c.next = 0;
  }
  const todo = COUNT_ITEMS.slice(c.next, c.next + Math.max(0, Math.min(maxRequests, budget.left - 1)));
  await mapLimit(todo, 6, async (item) => {
    const [kind, value] = item.split(":");
    const extra = kind === "country" ? { filter_tribunal_decision_country: value }
      : kind === "category" ? { filter_tribunal_decision_categories: value } : {};
    try {
      const r = await getJson(searchUrl({ count: 0, extra }), budget, { tries: 1 });
      if (r) c.items[item] = r.total;
    } catch { /* retried next time round */ }
  });
  c.next += todo.length;
  if (c.next >= COUNT_ITEMS.length) c.at = new Date().toISOString();
  return c;
}

export async function computeStats(db, cfg, meta) {
  const counts = (meta.counts && meta.counts.items) || {};
  // Three index-only counts (a single pass with sum(...) would read every row of the table).
  const [a, b, c] = await withRetry(() => db.batch([
    db.prepare("SELECT count(*) AS n FROM decisions INDEXED BY decisions_published"),
    db.prepare("SELECT count(*) AS n FROM decisions INDEXED BY decisions_with_text WHERE has_text = 1"),
    db.prepare("SELECT count(*) AS n FROM decisions INDEXED BY decisions_pending WHERE detail_state = 0"),
  ]));
  const r = { n: a.results[0].n, t: b.results[0].n, p: c.results[0].n };
  const by_country = {};
  for (const c of COUNTRIES) if (counts[`country:${c}`] != null) by_country[c] = counts[`country:${c}`];
  const by_category = CATEGORIES.filter((c) => counts[`category:${c}`] > 0)
    .map((c) => ({ category: c, count: counts[`category:${c}`] })).sort((a, b) => b.count - a.count);
  const archive = meta.archive || {};
  return {
    total: counts.total || r.n || 0, by_country, by_category,
    recent: r.n || 0, with_text: r.t || 0, pending_details: r.p || 0,
    archive: { loaded: archive.loaded || 0, done: !!archive.done, month: archive.month || null },
    fulltext_days: cfg.fulltextDays, computed_at: new Date().toISOString(),
  };
}

/** Is there anything for a tick to do? (Cheap reads; a tick that finds nothing writes nothing.) */
async function tickIsIdle(db, meta, cfg) {
  const cursorDone = meta.cursor && meta.cursor.done;
  const archiveDone = cfg.fulltextDays <= 0 || (meta.archive && meta.archive.done && !(meta.archive.failed || []).length);
  const countsFresh = meta.counts && meta.counts.at && Date.now() - Date.parse(meta.counts.at) < 24 * HOUR;
  if (!cursorDone || !archiveDone || !countsFresh) return false;
  const p = await db.prepare("SELECT 1 AS x FROM decisions WHERE detail_state = 0 LIMIT 1").first();
  if (p) return false;
  const h = await db.prepare("SELECT 1 AS x FROM facts INDEXED BY facts_heads_todo WHERE heads IS NULL AND outcome IN (1, 2) LIMIT 1").first();
  return !h;
}

/** Run one slice of the sync. trigger: "daily", "tick" or "manual" (the Update button). */
export async function runSync(env, trigger = "tick") {
  const db = env.DB;
  const cfg = config(env);
  await ensureSchema(db);
  const meta = await getMeta(db);
  const now = Date.now();
  if (meta.lock_until && meta.lock_until > now) return { skipped: "locked" };
  if (trigger === "tick" && await tickIsIdle(db, meta, cfg)) return { skipped: "idle" };
  await setMetaStmt(db, "lock_until", now + LOCK_MS).run();

  const budget = new Budget(cfg.fetchBudget);
  const day = isoDay();
  let writes = meta.writes_day === day ? meta.writes_count || 0 : 0;
  // Writes made today by scripts/load_archive.mjs count against the same account-wide limit.
  const external = meta.external_writes && meta.external_writes.day === day ? meta.external_writes.n || 0 : 0;
  const budgetLeft = () => (cfg.dailyWriteBudget > 0 ? cfg.dailyWriteBudget - writes - external : Infinity);
  const cutoff = cutoffDate(cfg);
  const run = { trigger, started_at: new Date().toISOString(), listed: 0, new: 0, changed: 0, fetched: 0, gone: 0, failed: 0, archived: 0, pruned: 0 };
  const save = [];
  let cursor = meta.cursor || { window_end: day, start: 0, done: false };
  let incr = meta.incremental || { from: addDays(day, -2), start: 0, at: 0, max_ts: null };
  let archive = meta.archive || { month: cutoff.slice(0, 7), start: 0, done: false, loaded: 0, failed: [] };
  let counts = meta.counts || null;
  let stats = meta.stats;
  let error = null;
  const daily = trigger === "daily" || trigger === "manual";

  try {
    // 1. the day's new decisions (daily run, or the Update button)
    if (daily && budgetLeft() > 5000) {
      for (let pages = 0; pages < 4 && budget.left > 4; pages += 1) {
        const page = await getJson(searchUrl({ published: [incr.from, day], start: incr.start, count: cfg.listPageSize }), budget);
        const u = await upsertListing(db, page ? page.results : []);
        writes += u.writes; run.listed += u.listed; run.new += u.new; run.changed += u.changed;
        if (u.maxTs && (!incr.max_ts || u.maxTs > incr.max_ts)) incr.max_ts = u.maxTs;
        if (incr.start + cfg.listPageSize >= (page ? page.total : 0)) {
          incr = { from: addDays((incr.max_ts || `${day}T`).slice(0, 10), -1), start: 0, at: now, max_ts: incr.max_ts };
          break;
        }
        incr.start += cfg.listPageSize;
      }
    }

    // 2. GOV.UK totals for the search page (spread over runs, refreshed daily)
    counts = await countsStep(budget, counts, daily ? 10 : 12);

    // 3a. heads of loss for won claims stored before they were extracted (shares the request budget
    //     with 3; at most half of it, so new decisions keep flowing)
    if (budgetLeft() > cfg.detailsPerRun * 12 && budget.left > 4) {
      const h = await headsStep(db, { ...cfg, detailsPerRun: Math.floor(cfg.detailsPerRun / 2) }, budget);
      writes += h.writes; run.heads = h.redone;
    }

    // 3. download listed decisions (text index, summary, facts)
    if (budgetLeft() > cfg.detailsPerRun * 12) {
      const d = await detailStep(db, cfg, budget);
      writes += d.writes; run.fetched += d.fetched; run.gone += d.gone; run.failed += d.failed;
    }

    // 4. back-fill the full-text index (by publication date, down to the cutoff; with FULLTEXT_DAYS=0,
    //    every decision GOV.UK has published)
    const floor = cutoff > LISTING_FLOOR ? cutoff : LISTING_FLOOR;
    for (let pages = 0; pages < cfg.listPagesPerRun && !cursor.done && budget.left > 2 && budgetLeft() > cfg.listPageSize * 8; pages += 1) {
      const from = monthStart(cursor.window_end) < floor ? floor : monthStart(cursor.window_end);
      const page = await getJson(searchUrl({ published: [from, cursor.window_end], start: cursor.start, count: cfg.listPageSize }), budget);
      const u = await upsertListing(db, page ? page.results : []);
      writes += u.writes; run.listed += u.listed; run.new += u.new; run.changed += u.changed;
      if (cursor.start + cfg.listPageSize >= (page ? page.total : 0)) {
        const prev = addDays(from, -1);
        cursor = prev < floor ? { window_end: floor, start: 0, done: true } : { window_end: prev, start: 0, done: false };
        if (cursor.done) run.listing_finished = true;
      } else {
        cursor.start += cfg.listPageSize;
      }
    }

    // 5. the archive, for the dashboard
    if ((archive.failed || []).length && budget.left > 4 && budgetLeft() > 1000) {
      const r = await repairStep(db, budget, archive);
      archive = r.archive; writes += r.writes;
    }
    // (With FULLTEXT_DAYS=0 the listing above covers every decision and each download writes its facts row,
    // so the separate archive loader is not needed.)
    if (cfg.fulltextDays > 0 && !archive.done && budget.left > 4 && budgetLeft() > cfg.detailsPerRun * 3) {
      const a = await archiveStep(db, cfg, budget, archive, meta.archive_skip || []);
      if (a.archive.done && !archive.done) run.archive_finished = true;
      archive = a.archive; writes += a.writes; run.archived = a.loaded;
    }

    // 6. daily prune of aged full text
    if (meta.pruned_day !== day && budgetLeft() > 1000) {
      const p = await pruneStep(db, cfg);
      writes += p.writes; run.pruned = p.pruned;
      if (p.pruned < 200) save.push(setMetaStmt(db, "pruned_day", day));
    }

    // 7. dashboard aggregates: with the whole archive one recompute reads ~1M rows. The free plan allows
    //    5M a day, so by default only on the daily run and when loading finishes; Workers Paid includes
    //    25bn a month, so ANALYTICS_EVERY_HOURS can be a few hours.
    const anAge = now - (meta.analytics_at || 0);
    if (anAge > HOUR && (trigger === "daily" || run.archive_finished || run.listing_finished || anAge > cfg.analyticsEveryHours * HOUR)) {
      const a = await computeAnalytics(db);
      run.analytics_ms = a.ms;
      save.push(setMetaStmt(db, "analytics_at", now));
      writes += 100;
    }

    // 8. stats for the search page
    const statsAge = now - Date.parse((stats && stats.computed_at) || 0);
    if (!stats || daily || statsAge > 30 * 60_000) {
      stats = await computeStats(db, cfg, { ...meta, counts, archive });
      save.push(setMetaStmt(db, "stats", stats));
    }
  } catch (e) {
    error = String(e && e.message ? e.message : e);
  }

  run.finished_at = new Date().toISOString();
  run.writes_today = writes;
  run.requests = cfg.fetchBudget - budget.left;
  run.budget_exhausted = budgetLeft() <= 0 || undefined;
  save.push(
    setMetaStmt(db, "cursor", cursor),
    setMetaStmt(db, "incremental", incr),
    setMetaStmt(db, "archive", archive),
    setMetaStmt(db, "counts", counts),
    setMetaStmt(db, "writes_day", day),
    setMetaStmt(db, "writes_count", writes + 12),
    setMetaStmt(db, "last_run", run),
    setMetaStmt(db, "last_error", error),
    setMetaStmt(db, "lock_until", 0),
  );
  if (daily) save.push(setMetaStmt(db, "last_daily", run));
  try {
    await withRetry(() => db.batch(save));
  } catch (e) {
    // Never leave the lock held: the next tick would skip for LOCK_MS.
    await withRetry(() => setMetaStmt(db, "lock_until", 0).run()).catch(() => {});
    throw e;
  }
  return { ...run, error };
}
