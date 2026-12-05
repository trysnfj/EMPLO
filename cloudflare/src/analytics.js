import { withRetry } from "./db.js";
// Dashboard aggregates over the `facts` table (the whole GOV.UK archive).
//
// Everything is computed inside D1 with SQL and written straight into `meta` as JSON text
// (keys "an_*"), so the Worker never parses or builds large objects: the free plan allows
// only ~10ms of CPU per invocation. The /analytics endpoint splices the stored JSON together.

import { CATEGORIES } from "./categories.js";

export const AWARD_EDGES = [0, 500, 1000, 2000, 3000, 5000, 7500, 10000, 15000, 20000, 30000, 50000,
  75000, 100000, 150000, 250000, 500000, 1000000];
const FIRST_YEAR = 2015;

const bucketSql = (col) => `CASE ${AWARD_EDGES.slice(1).map((e, i) => `WHEN ${col} < ${e} THEN ${i}`).join(" ")} ELSE ${AWARD_EDGES.length - 1} END`;
const AWARDED = "award > 0 AND outcome IN (1, 2)";
const put = (key, select) => `INSERT INTO meta(key, value) SELECT '${key}', v FROM (${select}) WHERE true
  ON CONFLICT(key) DO UPDATE SET value = excluded.value`;
const year = "substr(decision_date, 1, 4)";

// Reading a row costs the same whether it comes from a table, an index or an intermediate result
// (D1 counts them all, and the free plan allows 5M a day), so the archive is scanned once: one
// statement groups every decision into a compact cube per half year ("cube_YYYYa|b" in meta), and
// the dashboard aggregates are derived from those few cube rows. Award figures read only awarded
// decisions, through the partial index facts_awarded. One recompute reads ~N + 10x the awards.
const CUBE_KEY = `'cube_' || CASE WHEN decision_date >= '${FIRST_YEAR}' THEN substr(decision_date, 1, 4) ELSE '0000' END
  || CASE WHEN substr(decision_date, 6, 2) <= '06' THEN 'a' ELSE 'b' END`;
const CUBE = `c AS (
    SELECT substr(m.key, 6, 4) AS y, json_extract(j.value, '$[0]') AS cats, json_extract(j.value, '$[1]') AS country,
      json_extract(j.value, '$[2]') AS crep, json_extract(j.value, '$[3]') AS rrep, json_extract(j.value, '$[4]') AS rtype,
      json_extract(j.value, '$[5]') AS outcome, json_extract(j.value, '$[6]') AS n, json_extract(j.value, '$[7]') AS aw,
      json_extract(j.value, '$[8]') AS asum, json_extract(j.value, '$[9]') AS bsum
    FROM meta AS m, json_each(m.value, '$.rows') AS j WHERE m.key LIKE 'cube\\_%' ESCAPE '\\')`;
const sumIf = (cond, col = "n") => `sum(CASE WHEN ${cond} THEN ${col} ELSE 0 END)`;

// cats JSON text -> "[i,j]" with indexes into CATEGORIES (an unknown slug stays a quoted string).
const catCodes = (col) => CATEGORIES.reduce((sql, c, i) => `replace(${sql}, '"${c}"', '${i}')`, col);

export function analyticsSql() {
  return [
    `DELETE FROM meta WHERE key IN ('an_award_q', 'an_award_hist')`, // replaced by an_awards
    // 1. the one full scan
    `DELETE FROM meta WHERE key LIKE 'cube\\_%' ESCAPE '\\'`,
    `INSERT INTO meta(key, value) SELECT k, json_object('first', min(mn), 'last', max(mx),
        'rows', json_group_array(json_array(cats, country, crep, rrep, rtype, outcome, n, aw, asum, bsum))) FROM (
      SELECT ${CUBE_KEY} AS k, cats, country, claimant_rep AS crep, respondent_rep AS rrep, respondent_type AS rtype, outcome,
        count(*) AS n, sum(${AWARDED}) AS aw, sum(CASE WHEN ${AWARDED} THEN award ELSE 0 END) AS asum,
        sum(CASE WHEN ${AWARDED} THEN ${bucketSql("award")} ELSE 0 END) AS bsum,
        min(decision_date) AS mn, max(decision_date) AS mx
      FROM facts GROUP BY k, cats, country, crep, rrep, rtype, outcome) WHERE true GROUP BY k
      ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    // 2. aggregates from the cube
    put("an_summary", `WITH ${CUBE} SELECT json_object(
        'total', sum(n), 'fetched', ${sumIf("outcome >= 0")}, 'pending', ${sumIf("outcome IS NULL OR outcome < 0")},
        'won', ${sumIf("outcome = 1")}, 'partly_won', ${sumIf("outcome = 2")}, 'lost', ${sumIf("outcome = 3")},
        'struck_out', ${sumIf("outcome = 4")}, 'withdrawn', ${sumIf("outcome = 5")}, 'unknown', ${sumIf("outcome = 0")},
        'awards', sum(aw), 'awards_total', sum(asum),
        'first_date', (SELECT min(json_extract(value, '$.first')) FROM meta WHERE key LIKE 'cube\\_%' ESCAPE '\\'),
        'last_date', (SELECT max(json_extract(value, '$.last')) FROM meta WHERE key LIKE 'cube\\_%' ESCAPE '\\'),
        'claimant_rep_known', ${sumIf("crep IS NOT NULL")}, 'claimant_represented', ${sumIf("crep = 1")}) AS v FROM c`),
    put("an_cat_year", `WITH ${CUBE} SELECT json_group_array(json_array(y, cat, outcome, n, awards, award_sum)) AS v FROM (
        SELECT y, j2.value AS cat, outcome, sum(n) AS n, sum(aw) AS awards, sum(asum) AS award_sum
        FROM c, json_each(c.cats) AS j2 WHERE y >= '${FIRST_YEAR}' GROUP BY y, cat, outcome)`),
    put("an_year", `WITH ${CUBE} SELECT json_group_array(json_array(y, country, outcome, n, awards, award_sum)) AS v FROM (
        SELECT y, country, outcome, sum(n) AS n, sum(aw) AS awards, sum(asum) AS award_sum
        FROM c WHERE y >= '${FIRST_YEAR}' GROUP BY y, country, outcome)`),
    // Outcomes per exact combination of claim types (the predictor sums every combination that includes
    // the ones a user picks). ["[i,j]" indexes into combo_cats, outcome, n]
    put("an_combo", `WITH ${CUBE} SELECT json_group_array(json_array(${catCodes("cats")}, outcome, n)) AS v FROM (
        SELECT cats, outcome, sum(n) AS n FROM c WHERE y >= '${FIRST_YEAR}' AND outcome >= 0 GROUP BY cats, outcome)`),
    put("an_rep", `WITH ${CUBE} SELECT json_group_array(json_array(crep, rrep, rtype, outcome, n)) AS v FROM (
        SELECT crep, rrep, rtype, outcome, sum(n) AS n FROM c WHERE outcome >= 0 GROUP BY crep, rrep, rtype, outcome)`),
    // Training rows for the forecast (outcomes won, partly won, lost), one meta row per year.
    `DELETE FROM meta WHERE key LIKE 'an\\_ml\\_%' ESCAPE '\\'`,
    `INSERT INTO meta(key, value) WITH ${CUBE} SELECT 'an_ml_' || y, json_group_array(json_array(cats, country, crep, rrep, rtype, outcome, n, awards, bsum)) FROM (
        SELECT y, cats, country, crep, rrep, rtype, outcome, sum(n) AS n, sum(aw) AS awards, sum(bsum) AS bsum
        FROM c WHERE y >= '${FIRST_YEAR}' AND outcome IN (1, 2, 3) GROUP BY y, cats, country, crep, rrep, rtype, outcome) WHERE true GROUP BY y
      ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    // 3. award figures: the awarded decisions themselves, read through the partial index. Percentiles
    //    and histograms are worked out in the browser (window functions in D1 re-read rows many times).
    // [award, cats ("[i,j]", see combo_cats), year, respondent type, heads of loss (JSON text or null)]
    put("an_awards", `SELECT json_group_array(json_array(award, ${catCodes("cats")}, ${year}, respondent_type, heads)) AS v FROM (
        SELECT award, cats, decision_date, respondent_type, heads FROM facts INDEXED BY facts_awarded WHERE ${AWARDED})`),
    put("an_top", `SELECT json_group_array(json_array(slug, title, decision_date, award, cats)) AS v FROM (
        SELECT slug, title, decision_date, award, cats FROM facts INDEXED BY facts_awarded WHERE ${AWARDED} ORDER BY award DESC LIMIT 25)`),
  ];
}

export async function computeAnalytics(db) {
  const started = Date.now();
  await withRetry(() => db.batch(analyticsSql().map((s) => db.prepare(s))));
  return { ms: Date.now() - started };
}

/** The stored aggregates as one JSON document, built by splicing raw strings (no parsing). */
export async function analyticsJson(db, extra) {
  const { results } = await db.prepare("SELECT key, value FROM meta WHERE key LIKE 'an\\_%' ESCAPE '\\'").all();
  const parts = [];
  const ml = [];
  for (const r of results) {
    if (!r.value || r.value === "null") continue;
    const name = r.key.slice(3);
    if (name.startsWith("ml_")) ml.push(`"${name.slice(3)}":${r.value}`);
    else parts.push(`"${name}":${r.value}`);
  }
  parts.push(`"ml":{${ml.join(",")}}`);
  parts.push(`"award_edges":${JSON.stringify(AWARD_EDGES)}`);
  parts.push(`"combo_cats":${JSON.stringify(CATEGORIES)}`);
  for (const [k, v] of Object.entries(extra || {})) parts.push(`${JSON.stringify(k)}:${JSON.stringify(v)}`);
  return `{${parts.join(",")}}`;
}
