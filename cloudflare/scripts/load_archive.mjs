#!/usr/bin/env node
// Load the decision archive (facts for the dashboard) into D1 from your machine, much faster than the
// Worker's one-page-a-minute loader. Months are loaded oldest first; each finished month is added to
// meta.archive_skip so the Worker skips it, and the rows written are added to meta.external_writes so
// the Worker stays inside the account's daily D1 write limit.
//
// Rows are sent to the Worker's /api/tribunal-decisions/import endpoint, which is enabled only while the
// Worker has IMPORT_TOKEN_SHA256 (the SHA-256 hex of IMPORT_TOKEN) set; remove that var afterwards.
//
//   IMPORT_TOKEN=... node scripts/load_archive.mjs --url https://<worker>/api/tribunal-decisions/import [--from 2015-01] [--until 2025-11] [--max-writes 60000]
//
// Behind an HTTP proxy run it with NODE_USE_ENV_PROXY=1.

import { slugId, slugFromLink, cleanText } from "../src/parse.js";
import { factRow, factArgs } from "../src/facts.js";

const ARCHIVE_FROM = "2015-01";
const args = Object.fromEntries(process.argv.slice(2).join(" ").split("--").filter(Boolean).map((s) => s.trim().split(/\s+/)));
const MAX_WRITES = Number(args["max-writes"] || 60000);
const RATE = Number(args.rate || 8); // GOV.UK requests per second

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const UA = "EMPLO-CaseLaw/1.0 (archive loader)";
const FIELDS = "link,title,public_timestamp,tribunal_decision_categories,tribunal_decision_country,tribunal_decision_decision_date";

let nextSlot = 0;
async function govuk(url) {
  for (let i = 0; i < 5; i += 1) {
    const wait = nextSlot - Date.now();
    nextSlot = Math.max(Date.now(), nextSlot) + 1000 / RATE;
    if (wait > 0) await sleep(wait);
    try {
      const r = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/json" }, signal: AbortSignal.timeout(30000) });
      if (r.status === 404 || r.status === 410) return null;
      if (r.ok) return await r.json();
      if (r.status === 429) await sleep(10000);
    } catch { /* retry */ }
    await sleep(1000 * 2 ** i);
  }
  throw new Error(`GOV.UK failed: ${url}`);
}

// Rows go to the Worker's import endpoint (the Cloudflare REST API throttles bulk use).
const IMPORT_URL = args.url || process.env.IMPORT_URL;
const IMPORT_TOKEN = process.env.IMPORT_TOKEN;
if (!IMPORT_URL || !IMPORT_TOKEN) { console.error("Set IMPORT_TOKEN and --url https://<worker>/api/tribunal-decisions/import"); process.exit(1); }

async function post(body) {
  for (let i = 0; i < 8; i += 1) {
    try {
      const r = await fetch(IMPORT_URL, { method: "POST", headers: { Authorization: `Bearer ${IMPORT_TOKEN}`, "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(60000) });
      if (r.ok) return await r.json();
      console.error(`import ${r.status}: ${(await r.text()).slice(0, 200)}`);
      if (r.status === 403) process.exit(1);
    } catch (e) { console.error(`import error: ${e}`); }
    await sleep(2000 * 2 ** i);
  }
  throw new Error("import kept failing");
}

let state = await post({ rows: [] });
async function insertFacts(rows, monthsDone) {
  let written = 0;
  for (let i = 0; i < rows.length || (i === 0 && monthsDone.length); i += 250) {
    const chunk = rows.slice(i, i + 250);
    const last = i + 250 >= rows.length;
    state = await post({ rows: chunk, months_done: last ? monthsDone : [] });
    written += state.written;
  }
  return written;
}

function addMonths(ym, n) {
  const [y, m] = ym.split("-").map(Number);
  const t = y * 12 + (m - 1) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
}
const monthEnd = (ym) => new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0)).toISOString().slice(0, 10);

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); }
  }));
  return out;
}

async function loadMonth(ym) {
  const listed = [];
  for (let start = 0; ; start += 1000) {
    const p = new URLSearchParams({ filter_format: "employment_tribunal_decision", order: "public_timestamp", count: "1000", start: String(start), fields: FIELDS,
      filter_tribunal_decision_decision_date: `from:${ym}-01,to:${monthEnd(ym)}` });
    const page = await govuk(`https://www.gov.uk/api/search.json?${p}`);
    listed.push(...page.results);
    if (start + 1000 >= page.total) break;
  }
  const rows = (await mapLimit(listed, 8, async (r) => {
    const slug = slugFromLink(r.link || r._id);
    const base = { id: slugId(slug), slug, title: r.title, decision_date: r.tribunal_decision_decision_date, country: r.tribunal_decision_country, cats: r.tribunal_decision_categories || [] };
    let content;
    try { content = await govuk(`https://www.gov.uk/api/content/employment-tribunal-decisions/${slug}`); } catch { content = undefined; }
    if (content === null) return null;
    return factRow(base, content || null, content ? cleanText(content.details?.metadata?.hidden_indexable_content) : "");
  })).filter(Boolean);
  return { rows, written: await insertFacts(rows, [ym]) };
}

const until = args.until || addMonths(new Date().toISOString().slice(0, 7), -13);
const from = args.from || ARCHIVE_FROM;

for (let ym = from; ym <= until; ym = addMonths(ym, 1)) {
  const a = state.archive;
  if (a && (a.done || a.month < ym)) { console.log(`The Worker has already loaded ${ym} and earlier: stopping.`); break; }
  const used = (state.external_today || 0) + (state.worker_today || 0);
  if (used > MAX_WRITES) { console.log(`Stopping: ${used} rows written today (limit ${MAX_WRITES}). Run again tomorrow.`); break; }
  const t0 = Date.now();
  const { rows, written } = await loadMonth(ym);
  const outcomes = rows.reduce((o, r) => ({ ...o, [r.outcome]: (o[r.outcome] || 0) + 1 }), {});
  console.log(`${ym}: ${rows.length} decisions, ${written} rows written, ${Math.round((Date.now() - t0) / 1000)}s, outcomes ${JSON.stringify(outcomes)}; today ${state.external_today} + worker ${state.worker_today}`);
}
console.log("done");
