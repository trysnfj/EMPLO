// Company search: decisions by respondent name (the employer), name suggestions and a company profile.
// Respondent names are indexed in respondents_fts (schema.sql), which triggers keep in step with `decisions`.

import { OUTCOMES } from "./extract.js";
import { ftsWord } from "./query.js";

// Words that do not tell companies apart ("Tesco Stores Ltd" and "Tesco Stores Limited" are the same employer).
const NOISE = new Set(["ltd", "limited", "plc", "llp", "the", "and", "of", "t", "a", "c", "o"]);

/** The words of a company name, lower case, without legal suffixes and joining words. */
export function companyWords(name) {
  return String(name || "")
    .toLowerCase()
    .replace(/['’]s\b/g, "")
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w && !NOISE.has(w))
    .slice(0, 12);
}

/**
 * FTS5 expression matching respondents that contain every word of `name`. Words of 5 letters or more also match
 * longer forms ("sainsbury" finds "Sainsburys", "store" finds "Stores"); while typing, the last word is a prefix.
 */
export function companyMatch(name, { prefix = false } = {}) {
  const words = companyWords(name).map((w) => (w.length > 5 && w.endsWith("s") ? w.slice(0, -1) : w));
  if (!words.length) return null;
  return words.map((w, i) => ((prefix && i === words.length - 1) || w.length >= 5 ? `${ftsWord(w)}*` : ftsWord(w))).join(" AND ");
}

/** One key per employer for grouping name variants ("Tesco Stores Limited", "Tesco Stores Ltd and others"). */
export function companyKey(name) {
  return String(name || "")
    .toLowerCase()
    .replace(/\s*(?:,|and|&)\s*(?:others?|another)\s*$/i, "")
    .replace(/\blimited\b/g, "ltd")
    .replace(/^the\s+/, "")
    .replace(/['’]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .split(" ")
    .map((w) => (w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w)) // Sainsburys / Sainsbury's, Store / Stores
    .join(" ");
}

/** Group respondent names by employer: [{ name (the most common spelling), count }], largest first. */
export function groupNames(names, limit = 8) {
  const groups = new Map();
  for (const raw of names) {
    if (!raw) continue;
    const k = companyKey(raw);
    if (!k) continue;
    let g = groups.get(k);
    if (!g) { g = { count: 0, spellings: new Map() }; groups.set(k, g); }
    g.count += 1;
    const clean = raw.replace(/\s*(?:,|and|&)\s*(?:others?|another)\s*$/i, "").trim();
    g.spellings.set(clean, (g.spellings.get(clean) || 0) + 1);
  }
  return [...groups.values()]
    .map((g) => ({ name: [...g.spellings.entries()].sort((a, b) => b[1] - a[1])[0][0], count: g.count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    .slice(0, limit);
}

/** Name suggestions while typing. */
export async function companySuggestions(db, q) {
  const match = companyMatch(q, { prefix: true });
  if (!match || q.trim().length < 2) return [];
  const { results } = await db.prepare(
    "SELECT d.respondent FROM (SELECT rowid FROM respondents_fts WHERE respondents_fts MATCH ?1 LIMIT 3000) r JOIN decisions d ON d.id = r.rowid",
  ).bind(match).all();
  return groupNames(results.map((r) => r.respondent));
}

const PROFILE_CAP = 25000;

function median(sorted) {
  if (!sorted.length) return null;
  const m = sorted.length >> 1;
  return sorted.length % 2 ? sorted[m] : Math.round((sorted[m - 1] + sorted[m]) / 2);
}

/** Summary of every decision against an employer: outcomes, awards, years, claim types, name variants. */
export async function companyProfile(db, name) {
  const match = companyMatch(name);
  if (!match) return null;
  const { results } = await db.prepare(`SELECT d.respondent, d.decision_date, d.categories, f.outcome, f.award, f.claimant_rep
    FROM (SELECT rowid FROM respondents_fts WHERE respondents_fts MATCH ?1 LIMIT ${PROFILE_CAP + 1}) r
    JOIN decisions d ON d.id = r.rowid LEFT JOIN facts f ON f.id = d.id`).bind(match).all();
  const capped = results.length > PROFILE_CAP;
  const rows = results.slice(0, PROFILE_CAP);

  const outcomes = Object.fromEntries(OUTCOMES.map((o) => [o, 0]));
  const years = new Map();
  const cats = new Map();
  const awards = [];
  let first = null;
  let last = null;
  let represented = 0;
  let repKnown = 0;
  for (const r of rows) {
    const o = r.outcome > 0 ? OUTCOMES[r.outcome] : "unknown";
    outcomes[o] += 1;
    if (r.award > 0 && (r.outcome === 1 || r.outcome === 2)) awards.push(r.award);
    const d = r.decision_date || "";
    if (d) {
      const y = d.slice(0, 4);
      years.set(y, (years.get(y) || 0) + 1);
      if (!first || d < first) first = d;
      if (!last || d > last) last = d;
    }
    for (const c of (r.categories || "").split(",")) if (c) cats.set(c, (cats.get(c) || 0) + 1);
    if (r.claimant_rep === 0 || r.claimant_rep === 1) { repKnown += 1; represented += r.claimant_rep; }
  }
  awards.sort((a, b) => a - b);
  const won = outcomes.won + outcomes["partly won"];
  const decided = won + outcomes.lost;
  return {
    query: name,
    words: companyWords(name),
    total: rows.length,
    capped,
    first_decision: first,
    last_decision: last,
    outcomes,
    decided,
    claimant_success_rate: decided ? won / decided : null,
    awards: {
      n: awards.length,
      total: awards.reduce((s, a) => s + a, 0),
      median: median(awards),
      max: awards.length ? awards[awards.length - 1] : null,
    },
    claimant_represented_rate: repKnown ? represented / repKnown : null,
    by_year: [...years.entries()].sort().map(([year, n]) => ({ year, n })),
    categories: [...cats.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([category, n]) => ({ category, n })),
    names: groupNames(rows.map((r) => r.respondent), 6),
  };
}
