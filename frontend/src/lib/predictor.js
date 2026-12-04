// Turns the predictor form into a forecast, using the same data and model as the Tribunal data
// dashboard (lib/insights.js). Pure functions, so they can be tested without a browser.

import { trainModel, predict, awardStats, quantileMap, outcomeName, featureLabel } from "@/lib/insights";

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

// Employer industry -> respondent type as read from judgments
// (0 Other, 1 Company, 2 Public sector, 3 NHS & health, 4 Education, 5 Individual).
export const INDUSTRIES = [
  ["Advertising", 1], ["Agriculture", 1], ["Charity / Non-profit", 0], ["Construction", 1], ["Education", 4],
  ["Energy & Utilities", 1], ["Financial Services", 1], ["Healthcare / NHS", 3], ["Hospitality", 1],
  ["Information Technology", 1], ["Legal Services", 1], ["Logistics & Transport", 1], ["Manufacturing", 1],
  ["Media & Entertainment", 1], ["Public Sector / Government", 2], ["Real Estate", 1], ["Retail", 1],
  ["Social Care", 1], ["Telecommunications", 1], ["Other", 0],
];

const NEEDS_TWO_YEARS = new Set(["unfair-dismissal", "redundancy"]);

/**
 * Representation is not asked on the form, so the forecast is averaged over the representation
 * mixes seen in decisions with this claim type (weighted by how often each occurs).
 */
function representationMix(ml, cat) {
  const w = new Map();
  let total = 0;
  for (const list of Object.values(ml || {})) {
    for (const [cats, , crep, rrep, , , n] of list || []) {
      if (!cats || !cats.includes(`"${cat}"`)) continue;
      const k = `${crep}|${rrep}`;
      w.set(k, (w.get(k) || 0) + n);
      total += n;
    }
  }
  const mix = [...w].map(([k, n]) => {
    const [c, r] = k.split("|");
    const v = (s) => (s === "null" || s === "undefined" ? null : Number(s));
    return { crep: v(c), rrep: v(r), weight: n / total };
  });
  return mix.length ? mix : [{ crep: null, rrep: null, weight: 1 }];
}

/** Outcome mix for one claim type across all years (every outcome, not just decided cases). */
function outcomeMix(catYear, cat) {
  const out = { total: 0, counts: {} };
  for (const [, c, o, n] of catYear || []) {
    if (c !== cat) continue;
    const k = outcomeName(o);
    if (!k) continue; // outcome not readable from the judgment
    out.counts[k] = (out.counts[k] || 0) + n;
    out.total += n;
  }
  return out;
}

export function prepare(data) {
  const model = trainModel(data.ml, data.award_edges);
  const quant = quantileMap(awardStats(data.awards, data.award_edges).award_q);
  return { data, model, quant };
}

/**
 * form: { cat, salary, service, rtype, country }
 * Returns null when the model is not ready.
 */
export function forecast(prep, form, categoryLabel = (c) => c) {
  const { data, model, quant } = prep;
  if (!model || !model.ready) return null;

  const mix = representationMix(data.ml, form.cat);
  let p = 0;
  let award = null;
  const contrib = new Map();
  for (const m of mix) {
    const out = predict(model, { cats: [form.cat], country: form.country || "england-and-wales", crep: m.crep, rrep: m.rrep, rtype: form.rtype });
    p += m.weight * out.p;
    if (out.award) {
      award = award || { typical: 0, low: 0, high: 0 };
      // geometric average, since the award model works on a log scale
      award.typical += m.weight * Math.log(out.award.typical);
      award.low += m.weight * Math.log(out.award.low);
      award.high += m.weight * Math.log(out.award.high);
    }
    for (const c of out.contrib) {
      if (c.name.startsWith("claimant:") || c.name.startsWith("respondent:")) continue; // averaged over, not chosen
      contrib.set(c.name, (contrib.get(c.name) || 0) + m.weight * c.value);
    }
  }
  if (award) award = { typical: Math.exp(award.typical), low: Math.exp(award.low), high: Math.exp(award.high) };

  const factors = [...contrib].map(([name, value]) => ({ name, label: featureLabel(name, categoryLabel), value }))
    .filter((f) => Math.abs(f.value) > 0.02).sort((a, b) => Math.abs(b.value) - Math.abs(a.value));

  const weeklyPay = form.salary > 0 ? form.salary / 52 : null;
  const awards = quant[form.cat] || null;
  const notes = [];
  if (NEEDS_TWO_YEARS.has(form.cat) && form.service < 2) {
    notes.push(form.cat === "redundancy"
      ? "A statutory redundancy payment usually needs at least 2 years' continuous service."
      : "Ordinary unfair dismissal claims usually need at least 2 years' service. Some dismissals (for example for whistleblowing, pregnancy or health and safety reasons) do not, and the government has legislated to shorten this period, so check the current rule.");
  }

  return {
    p,
    baseRate: model.baseRate,
    award,
    awardWeeks: award && weeklyPay ? { typical: award.typical / weeklyPay, low: award.low / weeklyPay, high: award.high / weeklyPay } : null,
    awards, // published awards for this claim type: { n, p25, p50, p75, p90, max, mean }
    outcomes: outcomeMix(data.cat_year, form.cat),
    factors,
    evaluation: model.evaluation,
    notes,
    asOf: data.computed_at || null,
  };
}
