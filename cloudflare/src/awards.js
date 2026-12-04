// /api/tribunal-decisions/awards: every award found in the judgments, ranked, with filters, as JSON pages or CSV.
// Reads the facts_awarded partial index (awards in decisions the claimant won at least in part), so a page reads
// only the awarded slice of the archive.

import { OUTCOMES, RESPONDENT_TYPES } from "./extract.js";
import { companyMatch } from "./company.js";

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const CSV_MAX = 50000;

function filters(p) {
  const where = ["f.award > 0", "f.outcome IN (1, 2)"];
  const args = [];
  const bind = (v) => { args.push(v); return `?${args.length}`; };
  const cat = (p.get("category") || "").trim();
  if (/^[a-z0-9-]{2,80}$/.test(cat)) where.push(`f.cats LIKE ${bind(`%"${cat}"%`)}`);
  const country = p.get("country") || "";
  if (country === "england-and-wales" || country === "scotland") where.push(`f.country = ${bind(country)}`);
  const year = p.get("year") || "";
  if (/^\d{4}$/.test(year)) where.push(`f.decision_date >= ${bind(`${year}-01-01`)} AND f.decision_date <= ${bind(`${year}-12-31`)}`);
  const from = p.get("decided_from") || "";
  const to = p.get("decided_to") || "";
  if (DATE.test(from)) where.push(`f.decision_date >= ${bind(from)}`);
  if (DATE.test(to)) where.push(`f.decision_date <= ${bind(to)}`);
  const min = parseInt(p.get("min") || "", 10);
  const max = parseInt(p.get("max") || "", 10);
  if (min > 0) where.push(`f.award >= ${bind(min)}`);
  if (max > 0) where.push(`f.award <= ${bind(max)}`);
  const company = (p.get("company") || "").trim().slice(0, 200);
  const cm = company ? companyMatch(company) : null;
  if (cm) where.push(`f.id IN (SELECT rowid FROM respondents_fts WHERE respondents_fts MATCH ${bind(cm)})`);
  return { sql: where.join(" AND "), args, company: company && !cm ? "too-short" : null };
}

const csvCell = (v) => {
  const s = v == null ? "" : String(v);
  return /[",\n\r]/.test(s) || /^[=+\-@]/.test(s) ? `"${(/^[=+\-@]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"` : s;
};

export async function listAwards(db, url, origin) {
  const p = url.searchParams;
  const f = filters(p);
  if (f.company) return { status: 400, body: { detail: "Type more of the company name." } };
  const asc = p.get("sort") === "asc";
  const order = `ORDER BY f.award ${asc ? "ASC" : "DESC"}, f.decision_date DESC`;
  const csv = p.get("format") === "csv";
  const pageSize = csv ? CSV_MAX : Math.max(1, Math.min(200, parseInt(p.get("page_size") || "50", 10) || 50));
  const page = csv ? 1 : Math.max(1, parseInt(p.get("page") || "1", 10) || 1);
  const cols = "f.slug, f.title, f.decision_date, f.award, f.outcome, f.cats, f.country, f.respondent_type, f.claimant_rep, f.respondent_rep";
  const listSql = `SELECT ${cols} FROM facts f INDEXED BY facts_awarded WHERE ${f.sql} ${order} LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`;
  const [list, agg] = await db.batch([
    db.prepare(listSql).bind(...f.args),
    db.prepare(`SELECT count(*) AS n, sum(f.award) AS total FROM facts f INDEXED BY facts_awarded WHERE ${f.sql}`).bind(...f.args),
  ]);
  const total = agg.results[0].n || 0;
  const items = list.results.map((r, i) => ({
    rank: asc ? total - ((page - 1) * pageSize + i) : (page - 1) * pageSize + i + 1,
    slug: r.slug, title: r.title, decision_date: r.decision_date, award: r.award,
    outcome: OUTCOMES[r.outcome] || null, categories: r.cats ? JSON.parse(r.cats) : [], country: r.country,
    respondent_type: RESPONDENT_TYPES[r.respondent_type] || null,
    claimant_represented: r.claimant_rep, respondent_represented: r.respondent_rep,
  }));

  if (csv) {
    const yn = (v) => (v === 1 ? "yes" : v === 0 ? "no" : "");
    const head = ["Rank", "Award (GBP)", "Case", "Decision date", "Outcome", "Claim types", "Jurisdiction", "Respondent type", "Claimant represented", "Respondent represented", "Link"];
    const lines = [head.join(",")];
    for (const x of items) {
      lines.push([x.rank, x.award, x.title, x.decision_date, x.outcome, x.categories.join("; "), x.country, x.respondent_type,
        yn(x.claimant_represented), yn(x.respondent_represented), `${origin}/decisions/${x.slug}`].map(csvCell).join(","));
    }
    lines.push("", csvCell("Source: GOV.UK Employment Tribunal decisions (Open Government Licence v3.0). Awards are read automatically from the judgments and may be wrong; check the judgment."));
    return { csv: `﻿${lines.join("\r\n")}\r\n` };
  }
  return { status: 200, body: { total, total_awarded: agg.results[0].total || 0, page, page_size: pageSize, sort: asc ? "asc" : "desc", items } };
}
