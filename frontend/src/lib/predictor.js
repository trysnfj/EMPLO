// Turns the predictor form into a forecast, using the same data and model as the Tribunal data
// dashboard (lib/insights.js). Pure functions, so they can be tested without a browser.

import { trainModel, predict, outcomeName, featureLabel, rowCats } from "@/lib/insights";

// Form claim types -> GOV.UK tribunal_decision_categories.
export const CLAIM_TYPES = [
  ["Age Discrimination", "age-discrimination"],
  ["Breach of Contract", "breach-of-contract"],
  ["Disability Discrimination", "disability-discrimination"],
  ["Equal Pay", "equal-pay-act"],
  ["Holiday Pay / Working Time", "working-time-regulations"],
  ["Maternity / Pregnancy", "maternity-and-pregnancy-rights"],
  ["Part-Time Workers", "part-time-workers"],
  ["Public Interest Disclosure (Whistleblowing)", "public-interest-disclosure"],
  ["Race Discrimination", "race-discrimination"],
  ["Redundancy Pay", "redundancy"],
  ["Religion or Belief Discrimination", "religion-or-belief-discrimination"],
  ["Sex Discrimination", "sex-discrimination"],
  ["Sexual Orientation Discrimination", "sexual-orientation-discrimination-transexualism"],
  ["Unfair Dismissal", "unfair-dismissal"],
  ["Unlawful Deduction from Wages", "unlawful-deduction-from-wages"],
  ["Victimisation", "victimisation-discrimination"],
];
export const MAX_CLAIMS = 4;

// Employer industry -> respondent type as read from judgments
// (0 Other, 1 Company, 2 Public sector, 3 NHS & health, 4 Education, 5 Individual).
export const INDUSTRIES = [
  ["Advertising", 1], ["Agriculture", 1], ["Charity / Non-profit", 0], ["Construction", 1], ["Education", 4],
  ["Energy & Utilities", 1], ["Financial Services", 1], ["Healthcare / NHS", 3], ["Hospitality", 1],
  ["Information Technology", 1], ["Legal Services", 1], ["Logistics & Transport", 1], ["Manufacturing", 1],
  ["Media & Entertainment", 1], ["Public Sector / Government", 2], ["Real Estate", 1], ["Retail", 1],
  ["Social Care", 1], ["Telecommunications", 1], ["Other", 0],
];

// Heads of loss as stored by the Worker (cloudflare/src/extract.js, HEADS).
export const HEAD_LABELS = {
  itf: "Injury to feelings",
  psy: "Psychiatric or personal injury",
  agg: "Aggravated damages",
  exe: "Exemplary damages",
  basic: "Basic award",
  fin: "Financial loss (incl. compensatory award)",
  ud: "Unfair dismissal award (not itemised)",
  red: "Redundancy payment",
  prot: "Protective award",
  notice: "Notice pay / wrongful dismissal",
  contract: "Breach of contract damages",
  hol: "Holiday pay",
  wages: "Unpaid wages / deductions",
  particulars: "Written particulars / payslips",
  uplift: "ACAS Code uplift",
  interest: "Interest",
  other: "Not itemised in the judgment",
};

const NEEDS_TWO_YEARS = new Set(["unfair-dismissal", "redundancy"]);
const includesAll = (have, want) => want.every((c) => have.includes(c));

/** Nearest-rank percentiles, as on the dashboard. */
export function quartiles(values) {
  const s = [...values].sort((a, b) => a - b);
  const c = s.length;
  if (!c) return null;
  const at = (r) => s[Math.max(1, r) - 1];
  return { n: c, p25: at(Math.floor((c + 3) / 4)), p50: at(Math.floor((c + 1) / 2)), p75: at(Math.floor((3 * c + 3) / 4)) };
}

export function prepare(data) {
  const names = data.combo_cats || [];
  const model = trainModel(data.ml, data.award_edges);
  const awards = (data.awards || []).map(([award, catsJson, , , heads]) => {
    let h = null;
    if (heads) { try { h = typeof heads === "string" ? JSON.parse(heads) : heads; } catch { h = null; } }
    return { award, cats: rowCats(catsJson, names), heads: h };
  });
  const combos = data.combo ? data.combo.map(([catsJson, outcome, n]) => ({ cats: rowCats(catsJson, names), outcome, n })) : null;
  return { data, model, awards, combos };
}

/** Representation is not asked on the form: average over the mixes seen in decisions with these claims. */
function representationMix(ml, cats) {
  const w = new Map();
  let total = 0;
  for (const list of Object.values(ml || {})) {
    for (const [catsJson, , crep, rrep, , , n] of list || []) {
      if (!catsJson || !cats.every((c) => catsJson.includes(`"${c}"`))) continue;
      const k = `${crep}|${rrep}`;
      w.set(k, (w.get(k) || 0) + n);
      total += n;
    }
  }
  if (!total) return [{ crep: null, rrep: null, weight: 1 }];
  return [...w].map(([k, n]) => {
    const [c, r] = k.split("|");
    const v = (s) => (s === "null" || s === "undefined" ? null : Number(s));
    return { crep: v(c), rrep: v(r), weight: n / total };
  });
}

/** Outcome mix of decisions that included all the chosen claim types. */
function outcomeMix(prep, cats) {
  const out = { total: 0, counts: {} };
  const add = (o, n) => {
    const k = outcomeName(o);
    if (!k) return; // outcome not readable from the judgment
    out.counts[k] = (out.counts[k] || 0) + n;
    out.total += n;
  };
  if (prep.combos) {
    for (const r of prep.combos) if (includesAll(r.cats, cats)) add(r.outcome, r.n);
  } else if (cats.length === 1) {
    for (const [, c, o, n] of prep.data.cat_year || []) if (c === cats[0]) add(o, n);
  }
  return out;
}

/** Award quartiles, and per head of loss: how often it was awarded and how much. */
function awardFigures(prep, cats) {
  const rows = prep.awards.filter((r) => includesAll(r.cats, cats));
  const total = quartiles(rows.map((r) => r.award));
  const itemised = rows.filter((r) => r.heads && Object.keys(r.heads).length);
  const by = {};
  for (const r of itemised) for (const [h, v] of Object.entries(r.heads)) if (v > 0) (by[h] = by[h] || []).push(v);
  const heads = Object.entries(by).map(([key, vals]) => ({ key, label: HEAD_LABELS[key] || key, share: vals.length / itemised.length, ...quartiles(vals) }))
    .filter((h) => h.n >= 3)
    .sort((a, b) => (a.key === "other") - (b.key === "other") || b.share - a.share);
  return { total, heads, itemised: itemised.length };
}

/**
 * form: { cats: [slug, ...], salary, service, rtype, country }
 * Returns null when the model is not ready.
 */
export function forecast(prep, form, categoryLabel = (c) => c) {
  const { data, model } = prep;
  if (!model || !model.ready) return null;
  const cats = form.cats;

  const mix = representationMix(data.ml, cats);
  let p = 0;
  const contrib = new Map();
  for (const m of mix) {
    const out = predict(model, { cats, country: form.country || "england-and-wales", crep: m.crep, rrep: m.rrep, rtype: form.rtype });
    p += m.weight * out.p;
    for (const c of out.contrib) {
      if (c.name.startsWith("claimant:") || c.name.startsWith("respondent:")) continue; // averaged over, not chosen
      contrib.set(c.name, (contrib.get(c.name) || 0) + m.weight * c.value);
    }
  }
  const factors = [...contrib].map(([name, value]) => ({ name, label: featureLabel(name, categoryLabel), value }))
    .filter((f) => Math.abs(f.value) > 0.02).sort((a, b) => Math.abs(b.value) - Math.abs(a.value));

  const notes = [];
  if (cats.includes("unfair-dismissal") && form.service < 2) {
    notes.push("Ordinary unfair dismissal claims usually need at least 2 years' service. Some dismissals (for example for whistleblowing, pregnancy or health and safety reasons) do not, and the government has legislated to shorten this period, so check the current rule.");
  }
  if (cats.includes("redundancy") && form.service < 2) notes.push("A statutory redundancy payment usually needs at least 2 years' continuous service.");

  return {
    p,
    baseRate: model.baseRate,
    awards: awardFigures(prep, cats),
    outcomes: outcomeMix(prep, cats),
    factors,
    evaluation: model.evaluation,
    notes,
    asOf: data.computed_at || null,
  };
}

export { NEEDS_TWO_YEARS };
