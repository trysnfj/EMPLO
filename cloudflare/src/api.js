// /api/tribunal-decisions* — same response shapes as the FastAPI backend, so the React pages work unchanged.

import { ensureSchema, getMeta } from "./db.js";
import { BASE_URL, PATH_PREFIX, slugId, parseTitle, parseJudge, cleanText } from "./parse.js";
import { runSync, computeStats, config, contentUrl, listingRow } from "./sync.js";
import { ftsQuery, ftsWord } from "./query.js";
import { extractFacts, OUTCOMES } from "./extract.js";
import { analyticsJson } from "./analytics.js";
import { FACT_SQL, factArgs } from "./facts.js";
import { setMetaStmt, rowsWritten } from "./db.js";
import { companyMatch, companySuggestions, companyProfile } from "./company.js";
import { listAwards } from "./awards.js";

const COUNT_CAP = 5000;
const SOURCE = "GOV.UK Employment Tribunal decisions. Contains public sector information licensed under the Open Government Licence v3.0.";
const CASE_NO = /^\s*(\d{4,7})\s*\/\s*(\d{4})\s*$/;

const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", ...headers } });

const split = (s, sep) => (s ? s.split(sep).filter(Boolean) : []);
function toItem(r) {
  return {
    slug: r.slug, title: r.title, claimant: r.claimant, respondent: r.respondent,
    case_numbers: split(r.case_numbers, " "), categories: split(r.categories, ","),
    country: r.country, decision_date: r.decision_date || null, judge: r.judge || null,
    snippet: r.excerpt || null, has_text: !!r.has_text,
    ...(r.detail_state === 0 ? { detail_fetched: false } : {}),
  };
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const GOVUK_FIELDS = "link,title,public_timestamp,tribunal_decision_categories,tribunal_decision_country,tribunal_decision_decision_date";

/** Outcome, award and summary for listed decisions that have been downloaded. */
async function enrich(db, items) {
  const ids = items.map((x) => slugId(x.slug));
  if (!ids.length) return items;
  const marks = ids.map((_, i) => `?${i + 1}`).join(",");
  const [d, f] = await db.batch([
    db.prepare(`SELECT id, judge, excerpt FROM decisions WHERE id IN (${marks})`).bind(...ids),
    db.prepare(`SELECT id, outcome, award, judge FROM facts WHERE id IN (${marks})`).bind(...ids),
  ]);
  const dm = new Map(d.results.map((r) => [r.id, r]));
  const fm = new Map(f.results.map((r) => [r.id, r]));
  return items.map((x, i) => {
    const a = dm.get(ids[i]) || {};
    const b = fm.get(ids[i]) || {};
    return {
      ...x, judge: x.judge || a.judge || b.judge || null, snippet: x.snippet || a.excerpt || null,
      outcome: b.outcome > 0 ? OUTCOMES[b.outcome] : null, award: b.award || null,
    };
  });
}

/** Search every published decision through GOV.UK's own index (parties, case numbers, claim types, dates). */
async function listFromGovuk(env, { q, country, cats, from, to, page, pageSize }) {
  const p = new URLSearchParams({ filter_format: "employment_tribunal_decision", count: String(pageSize), start: String((page - 1) * pageSize), fields: GOVUK_FIELDS });
  if (q) p.set("q", q.slice(0, 200)); else p.set("order", "-tribunal_decision_decision_date");
  if (cats.length === 1) p.set("filter_tribunal_decision_categories", cats[0]);
  else for (const c of cats) p.append("filter_all_tribunal_decision_categories[]", c);
  if (country) p.set("filter_tribunal_decision_country", country);
  if (from || to) p.set("filter_tribunal_decision_decision_date", [from && `from:${from}`, to && `to:${to}`].filter(Boolean).join(","));
  const r = await fetch(`${BASE_URL}/api/search.json?${p}`, {
    headers: { Accept: "application/json", "User-Agent": "EMPLO-CaseLaw/1.0 (Cloudflare Worker)" },
    cf: { cacheTtl: 300, cacheEverything: true },
  });
  if (!r.ok) throw new Error(`GOV.UK search returned ${r.status}`);
  const data = await r.json();
  const items = (data.results || []).filter((x) => x.link || x._id).map((x) => {
    const l = listingRow(x);
    return {
      slug: l.slug, title: l.title, claimant: l.claimant, respondent: l.respondent,
      case_numbers: l.caseNumbers ? l.caseNumbers.split(" ") : [], categories: l.cats, country: l.country,
      decision_date: l.decisionDate || null, judge: null, snippet: null, has_text: false,
    };
  });
  return { total: data.total || 0, total_capped: false, page, page_size: pageSize, items: await enrich(env.DB, items), scope: "all", source: SOURCE };
}

async function listDecisions(env, url) {
  const p = url.searchParams;
  const judge = (p.get("judge") || "").trim();
  const company = (p.get("company") || "").trim();
  // GOV.UK's index cannot search one party's name, so judge and company filters use the local copy (every decision).
  if (p.get("scope") !== "text" && !judge && !company) {
    const from = p.get("decided_from") || "";
    const to = p.get("decided_to") || "";
    try {
      const data = await listFromGovuk(env, {
        q: (p.get("q") || "").trim(), country: p.get("country") || "",
        cats: (p.get("category") || "").split(",").filter(Boolean).slice(0, 5),
        from: DATE.test(from) ? from : "", to: DATE.test(to) ? to : "",
        page: Math.max(1, Math.min(500, parseInt(p.get("page") || "1", 10) || 1)),
        pageSize: Math.max(1, Math.min(100, parseInt(p.get("page_size") || "20", 10) || 20)),
      });
      return json(data, 200, { "cache-control": "public, max-age=120" });
    } catch (e) {
      console.error("GOV.UK search failed, using the local index", e);
    }
  }
  return listFromIndex(env, url);
}

/** Full-text search of the local index (judgment text for the last FULLTEXT_DAYS; titles for anything listed). */
async function listFromIndex(env, url) {
  const db = env.DB;
  const p = url.searchParams;
  const q = (p.get("q") || "").trim();
  const country = p.get("country") || "";
  const judge = (p.get("judge") || "").trim();
  const company = (p.get("company") || "").trim().slice(0, 200);
  const companyFts = company ? companyMatch(company) : null;
  if (company && !companyFts) return json({ detail: "Type more of the company name." }, 400);
  const from = p.get("decided_from") || "";
  const to = p.get("decided_to") || "";
  const cats = (p.get("category") || "").split(",").filter(Boolean).slice(0, 5);
  const page = Math.max(1, parseInt(p.get("page") || "1", 10) || 1);
  const pageSize = Math.max(1, Math.min(100, parseInt(p.get("page_size") || "20", 10) || 20));

  const match = [];
  const caseNo = CASE_NO.exec(q);
  if (caseNo) match.push(`title : "${caseNo[1]} ${caseNo[2]}"`);
  else if (q) { const fq = ftsQuery(q); if (fq) match.push(`(${fq})`); }
  if (judge) {
    const words = judge.toLowerCase().split(/[^\p{L}\p{N}']+/u).filter(Boolean);
    if (words.length) match.push(`judge : ${ftsWord(words.join(" "))}`);
  }
  const useFts = match.length > 0;
  const ranked = useFts && q && !caseNo;

  const where = [];
  const args = [];
  const bind = (v) => { args.push(v); return `?${args.length}`; };
  let from_ = "decisions d";
  let dateCol = "d.decision_date";
  if (useFts) {
    from_ = "decisions_fts f JOIN decisions d ON d.id = f.rowid";
    where.push(`decisions_fts MATCH ${bind(match.join(" AND "))}`);
  } else if (companyFts) {
    from_ = "respondents_fts r JOIN decisions d ON d.id = r.rowid";
    where.push(`respondents_fts MATCH ${bind(companyFts)}`);
  } else if (cats.length) {
    from_ = "decision_categories c0 JOIN decisions d ON d.id = c0.id";
    where.push(`c0.category = ${bind(cats[0])}`);
    dateCol = "c0.decision_date";
  }
  const extraCats = useFts || companyFts ? cats : cats.slice(1);
  for (const c of extraCats) {
    where.push(`EXISTS (SELECT 1 FROM decision_categories c WHERE c.category = ${bind(c)} AND c.decision_date = d.decision_date AND c.id = d.id)`);
  }
  if (companyFts && useFts) where.push(`d.id IN (SELECT rowid FROM respondents_fts WHERE respondents_fts MATCH ${bind(companyFts)})`);
  if (country) where.push(`d.country = ${bind(country)}`);
  if (from) where.push(`${dateCol} >= ${bind(from)}`);
  if (to) where.push(`${dateCol} <= ${bind(to)}`);
  if (caseNo) where.push(`d.case_numbers LIKE ${bind(`%${caseNo[1]}/${caseNo[2]}%`)}`);
  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const order = ranked ? "ORDER BY bm25(decisions_fts, 10.0, 1.0, 0.0)" : `ORDER BY ${dateCol} DESC`;

  const cols = "d.slug, d.title, d.claimant, d.respondent, d.case_numbers, d.categories, d.country, d.decision_date, d.judge, d.excerpt, d.has_text, d.detail_state";
  const listSql = `SELECT ${cols} FROM ${from_} ${whereSql} ${order} LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`;
  const unfiltered = !where.length;
  const stmts = [db.prepare(listSql).bind(...args)];
  if (!unfiltered) stmts.push(db.prepare(`SELECT count(*) AS n FROM (SELECT 1 FROM ${from_} ${whereSql} LIMIT ${COUNT_CAP + 1})`).bind(...args));
  let res;
  try {
    res = await db.batch(stmts);
  } catch (e) {
    if (/fts5|MATCH|syntax/i.test(String(e))) return json({ detail: "Could not understand that search. Try simpler words." }, 400);
    throw e;
  }
  let total;
  let capped = false;
  if (unfiltered) {
    const meta = await getMeta(db);
    total = (meta.stats && meta.stats.total) || res[0].results.length;
  } else {
    total = res[1].results[0].n;
    if (total > COUNT_CAP) { total = COUNT_CAP; capped = true; }
  }
  const items = await enrich(db, res[0].results.map(toItem));
  return json({ total, total_capped: capped, page, page_size: pageSize, items, scope: "text", source: SOURCE },
    200, { "cache-control": "public, max-age=60" });
}

async function getDecision(env, slug) {
  if (!/^[a-z0-9-]{3,300}$/.test(slug)) return json({ detail: "Decision not found" }, 404);
  const row = await env.DB.prepare("SELECT * FROM decisions WHERE id = ?1 AND slug = ?2").bind(slugId(slug), slug).first();
  let content;
  try {
    const r = await fetch(contentUrl(slug), {
      headers: { Accept: "application/json", "User-Agent": "EMPLO-CaseLaw/1.0 (Cloudflare Worker)" },
      cf: { cacheTtl: 3600, cacheEverything: true },
    });
    if (r.status === 404 || r.status === 410) content = null;
    else if (r.ok) content = await r.json();
    else throw new Error(`GOV.UK returned ${r.status}`);
  } catch (e) {
    if (!row) return json({ detail: "Could not reach GOV.UK" }, 502);
    content = undefined;
  }
  if (content === null && !row) return json({ detail: "Decision not found" }, 404);
  const details = (content && content.details) || {};
  const m = details.metadata || {};
  const text = cleanText(m.hidden_indexable_content);
  const title = (content && content.title) || (row && row.title) || slug;
  const t = parseTitle(title);
  const f = text ? extractFacts(text, { respondent: t.respondent, attachments: details.attachments }) : null;
  return json({
    slug, base_path: `${PATH_PREFIX}${slug}`, url: `${BASE_URL}${PATH_PREFIX}${slug}`, title,
    claimant: t.claimant || (row && row.claimant), respondent: t.respondent || (row && row.respondent),
    case_numbers: t.caseNumbers.length ? t.caseNumbers : split(row && row.case_numbers, " "),
    categories: m.tribunal_decision_categories || split(row && row.categories, ","),
    country: m.tribunal_decision_country || (row && row.country) || null,
    decision_date: m.tribunal_decision_decision_date || (row && row.decision_date) || null,
    judge: parseJudge(text) || (row && row.judge) || null,
    text, text_length: text.length,
    attachments: (details.attachments || []).map((a) => ({ title: a.title, url: a.url, content_type: a.content_type })),
    first_published_at: content && content.first_published_at, public_updated_at: content && content.public_updated_at,
    public_timestamp: row && row.public_timestamp,
    withdrawn: !!(content && content.withdrawn_notice && Object.keys(content.withdrawn_notice).length),
    analysis: f && {
      outcome: f.outcome > 0 ? OUTCOMES[f.outcome] : null, award: f.award, summary: f.summary,
      claimant_represented: f.claimant_rep, respondent_represented: f.respondent_rep, documents: f.docs,
    },
    detail_fetched: true,
    detail_status: content === null ? "gone" : content === undefined ? "offline" : "ok",
  }, 200, { "cache-control": "public, max-age=300" });
}

async function getStats(env) {
  const meta = await getMeta(env.DB);
  let stats = meta.stats;
  if (!stats) stats = await computeStats(env.DB, config(env), meta);
  return json({ ...stats, state: { last_run: meta.last_run || null, last_daily: meta.last_daily || null, backfill: meta.cursor || null, archive: meta.archive ? { ...meta.archive, failed: (meta.archive.failed || []).length } : null } },
    200, { "cache-control": "public, max-age=30" });
}

/** Decisions published on GOV.UK on one day, with outcome, award and summary (for the daily PDF). */
async function getDigest(env, url) {
  const db = env.DB;
  const since = new Date(Date.now() - 60 * 86400_000).toISOString().slice(0, 10);
  const { results: days } = await db.prepare(
    "SELECT substr(public_timestamp, 1, 10) AS day, count(*) AS n FROM decisions WHERE public_timestamp >= ?1 GROUP BY day ORDER BY day DESC",
  ).bind(since).all();
  let date = url.searchParams.get("date") || "";
  if (!DATE.test(date)) date = (days[0] && days[0].day) || new Date().toISOString().slice(0, 10);
  const next = new Date(Date.parse(`${date}T00:00:00Z`) + 86400_000).toISOString().slice(0, 10);
  const { results } = await db.prepare(`SELECT d.slug, d.title, d.claimant, d.respondent, d.case_numbers, d.categories, d.country,
      d.decision_date, d.public_timestamp, d.judge, d.summary, d.excerpt, d.detail_state,
      f.outcome, f.award, f.claimant_rep, f.respondent_rep, f.respondent_type, f.docs
    FROM decisions d LEFT JOIN facts f ON f.id = d.id
    WHERE d.public_timestamp >= ?1 AND d.public_timestamp < ?2 ORDER BY d.public_timestamp DESC LIMIT 2000`).bind(date, next).all();
  const items = results.map((r) => ({
    ...toItem(r), public_timestamp: r.public_timestamp, summary: r.summary || null,
    outcome: r.outcome > 0 ? OUTCOMES[r.outcome] : null, outcome_code: r.outcome, award: r.award || null,
    claimant_represented: r.claimant_rep, respondent_represented: r.respondent_rep, respondent_type: r.respondent_type,
    documents: r.docs ? JSON.parse(r.docs) : [], downloaded: r.detail_state !== 0,
  }));
  return json({ date, days, items, pending: items.filter((x) => !x.downloaded).length, source: SOURCE },
    200, { "cache-control": "public, max-age=120" });
}

async function getCompanies(env, url) {
  const q = (url.searchParams.get("q") || "").trim().slice(0, 100);
  return json({ items: await companySuggestions(env.DB, q) }, 200, { "cache-control": "public, max-age=600" });
}

async function getCompany(env, url) {
  const name = (url.searchParams.get("name") || "").trim().slice(0, 200);
  const profile = await companyProfile(env.DB, name);
  if (!profile) return json({ detail: "Type more of the company name." }, 400);
  return json({ ...profile, source: SOURCE }, 200, { "cache-control": "public, max-age=600" });
}

async function getAwards(env, url) {
  const r = await listAwards(env.DB, url, url.origin);
  if (r.csv) {
    return new Response(r.csv, { headers: {
      "content-type": "text/csv; charset=utf-8", "cache-control": "public, max-age=600",
      "content-disposition": `attachment; filename="tribunal-awards-${new Date().toISOString().slice(0, 10)}.csv"`,
    } });
  }
  return json(r.body, r.status, r.status === 200 ? { "cache-control": "public, max-age=300" } : {});
}

async function getAnalytics(env) {
  const meta = await getMeta(env.DB);
  const body = await analyticsJson(env.DB, {
    computed_at: meta.analytics_at ? new Date(meta.analytics_at).toISOString() : null,
    govuk_total: meta.stats ? meta.stats.total : null,
    archive: meta.archive ? { done: !!meta.archive.done, month: meta.archive.month, loaded: meta.archive.loaded || 0 } : null,
    outcomes: OUTCOMES,
  });
  return new Response(body, { headers: { "content-type": "application/json; charset=utf-8", "cache-control": "public, max-age=600" } });
}

async function sha256Hex(s) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Bulk import of archive rows by scripts/load_archive.mjs (much faster than the cron loader).
 * Enabled only while IMPORT_TOKEN_SHA256 is set; the token itself is never stored here.
 */
async function importFacts(request, env) {
  const auth = (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!env.IMPORT_TOKEN_SHA256 || !auth || (await sha256Hex(auth)) !== env.IMPORT_TOKEN_SHA256) return json({ detail: "Forbidden" }, 403);
  const body = await request.json();
  const rows = Array.isArray(body.rows) ? body.rows.slice(0, 500) : [];
  const db = env.DB;
  let written = 0;
  if (rows.length) written = rowsWritten(await db.batch(rows.map((r) => db.prepare(FACT_SQL).bind(...factArgs(r)))));
  const meta = await getMeta(db);
  const day = new Date().toISOString().slice(0, 10);
  const ext = meta.external_writes && meta.external_writes.day === day ? meta.external_writes : { day, n: 0 };
  ext.n += written + 2;
  const save = [setMetaStmt(db, "external_writes", ext)];
  if (Array.isArray(body.months_done) && body.months_done.length) {
    save.push(setMetaStmt(db, "archive_skip", [...new Set([...(meta.archive_skip || []), ...body.months_done])].sort()));
  }
  await db.batch(save);
  const workerToday = meta.writes_day === day ? meta.writes_count || 0 : 0;
  return json({ written, external_today: ext.n, worker_today: workerToday, archive: meta.archive || null, skip: (meta.archive_skip || []).length });
}

async function syncStatus(env) {
  const meta = await getMeta(env.DB);
  return json({
    running: !!(meta.lock_until && meta.lock_until > Date.now()),
    progress: meta.progress || null, result: meta.last_run || null, error: meta.last_error || null,
  });
}

export async function handleApi(request, env, ctx) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "");
  const method = request.method;
  try {
    await ensureSchema(env.DB);
    if (path === "/api" || path === "/api/health") return json({ ok: true });
    if (path === "/api/tribunal-decisions" && method === "GET") return await listDecisions(env, url);
    if (path === "/api/tribunal-decisions/stats" && method === "GET") return await getStats(env);
    if (path === "/api/tribunal-decisions/sync" && method === "GET") return await syncStatus(env);
    if (path === "/api/tribunal-decisions/analytics" && method === "GET") return await getAnalytics(env);
    if (path === "/api/tribunal-decisions/import" && method === "POST") return await importFacts(request, env);
    if (path === "/api/tribunal-decisions/digest" && method === "GET") return await getDigest(env, url);
    if (path === "/api/tribunal-decisions/companies" && method === "GET") return await getCompanies(env, url);
    if (path === "/api/tribunal-decisions/company" && method === "GET") return await getCompany(env, url);
    if (path === "/api/tribunal-decisions/awards" && method === "GET") return await getAwards(env, url);
    if (path === "/api/tribunal-decisions/sync" && method === "POST") {
      const meta = await getMeta(env.DB);
      if (meta.lock_until && meta.lock_until > Date.now()) return json({ detail: "A sync is already running." }, 409);
      ctx.waitUntil(runSync(env, "manual").catch((e) => console.error("manual sync failed", e)));
      return json({ started: true });
    }
    const m = /^\/api\/tribunal-decisions\/([^/]+)$/.exec(path);
    if (m && method === "GET") return await getDecision(env, decodeURIComponent(m[1]));
    return json({ detail: "Not found" }, 404);
  } catch (e) {
    console.error(e);
    return json({ detail: "Server error" }, 500);
  }
}
