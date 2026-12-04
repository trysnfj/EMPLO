// One compact `facts` row per decision (the archive behind the dashboard). No Workers APIs here,
// so scripts/load_archive.mjs can reuse it from Node.

import { parseTitle, parseJudge } from "./parse.js";
import { extractFacts } from "./extract.js";

export const FACT_SQL = `INSERT INTO facts (id, slug, title, decision_date, country, cats, outcome, award, claimant_rep,
    respondent_rep, respondent_type, docs, judge, heads)
  VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)
  ON CONFLICT(id) DO UPDATE SET slug = excluded.slug, title = excluded.title, decision_date = excluded.decision_date,
    country = excluded.country, cats = excluded.cats, outcome = excluded.outcome, award = excluded.award,
    claimant_rep = excluded.claimant_rep, respondent_rep = excluded.respondent_rep,
    respondent_type = excluded.respondent_type, docs = excluded.docs, judge = excluded.judge, heads = excluded.heads`;

/** One `facts` row. `content` is the Content API item, or null when it could not be fetched. */
export function factRow(base, content, text) {
  const title = (content && content.title) || base.title || "";
  const f = content ? extractFacts(text, { respondent: parseTitle(title).respondent, attachments: content.details?.attachments, cats: (content.details?.metadata?.tribunal_decision_categories) || base.cats || [] })
    : { outcome: -1, award: null, claimant_rep: null, respondent_rep: null, respondent_type: null, docs: [] };
  const m = (content && content.details && content.details.metadata) || {};
  return {
    id: base.id, slug: base.slug, title,
    decision_date: m.tribunal_decision_decision_date || base.decision_date || null,
    country: m.tribunal_decision_country || base.country || null,
    cats: JSON.stringify(m.tribunal_decision_categories || base.cats || []),
    outcome: f.outcome, award: f.award, claimant_rep: f.claimant_rep, respondent_rep: f.respondent_rep,
    respondent_type: f.respondent_type, docs: JSON.stringify(f.docs || []), judge: content ? parseJudge(text) : null,
    heads: f.heads ? JSON.stringify(f.heads) : null,
    summary: f.summary || null,
  };
}
export const factArgs = (r) => [r.id, r.slug, r.title, r.decision_date, r.country, r.cats,
  r.outcome, r.award, r.claimant_rep, r.respondent_rep, r.respondent_type, r.docs, r.judge, r.heads].map((v) => (v === undefined ? null : v));
