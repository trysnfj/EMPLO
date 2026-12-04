// /api/tribunal-decisions* — same response shapes as the FastAPI backend, so the React pages work unchanged.

import { ensureSchema, getMeta } from "./db.js";
import { BASE_URL, PATH_PREFIX, slugId, parseTitle, parseJudge, cleanText } from "./parse.js";
import { runSync, computeStats, config, contentUrl } from "./sync.js";
import { ftsQuery, ftsWord } from "./query.js";

const COUNT_CAP = 1000;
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

async function listDecisions(env, url) {
  const db = env.DB;
  const p = url.searchParams;
  const q = (p.get("q") || "").trim();
  const country = p.get("country") || "";
  const judge = (p.get("judge") || "").trim();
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
  } else if (cats.length) {
    from_ = "decision_categories c0 JOIN decisions d ON d.id = c0.id";
    where.push(`c0.category = ${bind(cats[0])}`);
    dateCol = "c0.decision_date";
  }
  const extraCats = useFts ? cats : cats.slice(1);
  for (const c of extraCats) {
    where.push(`EXISTS (SELECT 1 FROM decision_categories c WHERE c.category = ${bind(c)} AND c.decision_date = d.decision_date AND c.id = d.id)`);
  }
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
  return json({ total, total_capped: capped, page, page_size: pageSize, items: res[0].results.map(toItem), source: SOURCE },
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
    detail_fetched: true,
    detail_status: content === null ? "gone" : content === undefined ? "offline" : "ok",
  }, 200, { "cache-control": "public, max-age=300" });
}

async function getStats(env) {
  const meta = await getMeta(env.DB);
  let stats = meta.stats;
  if (!stats) stats = await computeStats(env.DB, config(env));
  return json({ ...stats, state: { last_run: meta.last_run || null, backfill: meta.cursor || null } },
    200, { "cache-control": "public, max-age=30" });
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
