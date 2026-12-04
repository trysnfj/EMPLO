// Data shaping and the forecasting model for the tribunal dashboard.
//
// The Worker sends grouped training rows (claim types, jurisdiction, representation, respondent
// type, outcome, count). The model is fitted here in the browser: a regularised logistic
// regression for "does the claimant succeed (at least in part)?" and a weighted linear model on
// the log scale for the award. Both are evaluated on the most recent years held out of training.

export const OUTCOME_KEYS = ["won", "partly won", "withdrawn or settled", "struck out", "lost"];
// Diverging: claimant success (blue) <-> claimant failure (red), neutral gray midpoint.
// Validated with the dataviz validator (CVD and normal-vision separation pass for adjacent pairs).
export const OUTCOME_COLORS = {
  won: "#1757ac", "partly won": "#6aabf1", "withdrawn or settled": "#d9d9d9", "struck out": "#f47b7b", lost: "#b52324",
};
export const OUTCOME_LABELS = {
  won: "Claimant won", "partly won": "Partly won", "withdrawn or settled": "Withdrawn or settled", "struck out": "Struck out", lost: "Claimant lost",
};
const CODE = { 1: "won", 2: "partly won", 3: "lost", 4: "struck out", 5: "withdrawn or settled" };
export const outcomeName = (code) => CODE[code] || null;

export const RESPONDENT_TYPES = ["Other", "Company", "Public sector", "NHS & health", "Education", "Individual"];

export const gbp = (v, compact = false) => (v == null || Number.isNaN(v) ? "–" : new Intl.NumberFormat("en-GB", {
  style: "currency", currency: "GBP", maximumFractionDigits: 0, ...(compact && v >= 10000 ? { notation: "compact", maximumFractionDigits: 1 } : {}),
}).format(v));
export const pct = (v, digits = 0) => (v == null || Number.isNaN(v) ? "–" : `${(v * 100).toFixed(digits)}%`);

/** cat_year rows -> per year totals and outcome mix, optionally for one claim type. */
export function outcomesByYear(catYear, cat, years) {
  const by = {};
  for (const [y, c, o, n, awards, sum] of catYear || []) {
    if (cat && c !== cat) continue;
    if (!cat) continue; // whole-dataset figures come from `year` (no double counting across claim types)
    const r = (by[y] = by[y] || { year: y, total: 0, awards: 0, award_sum: 0 });
    r.total += n; r.awards += awards || 0; r.award_sum += sum || 0;
    const k = outcomeName(o);
    if (k) r[k] = (r[k] || 0) + n; else r.unknown = (r.unknown || 0) + n;
  }
  return years.map((y) => by[y] || { year: y, total: 0 });
}

export function outcomesByYearAll(yearRows, years) {
  const by = {};
  for (const [y, , o, n, awards, sum] of yearRows || []) {
    const r = (by[y] = by[y] || { year: y, total: 0, awards: 0, award_sum: 0 });
    r.total += n; r.awards += awards || 0; r.award_sum += sum || 0;
    const k = outcomeName(o);
    if (k) r[k] = (r[k] || 0) + n; else r.unknown = (r.unknown || 0) + n;
  }
  return years.map((y) => by[y] || { year: y, total: 0 });
}

/** Distinct decisions per claim type per year (from cat_year, summing outcomes). */
export function claimsByYear(catYear) {
  const m = new Map();
  for (const [y, c, , n] of catYear || []) {
    const k = `${c}|${y}`;
    m.set(k, (m.get(k) || 0) + n);
  }
  return m;
}

/**
 * Award percentiles and histograms from the awarded decisions ([award, cats JSON, year, respondent type]).
 * Keys as quantileMap expects: a claim type, "all", "yYYYY", "rtN" and "c|<claim type>|YYYY".
 * Percentiles use the nearest rank: p25 is the ceil(n/4)th smallest award, and so on.
 */
/** Claim types of an award or combo row: "[i,j]" indexes into `names` (combo_cats), or slugs in older data. */
export function rowCats(catsJson, names = []) {
  let cats = [];
  try { cats = JSON.parse(catsJson || "[]"); } catch { /* none */ }
  return cats.map((c) => (typeof c === "number" ? names[c] : c)).filter(Boolean);
}

export function awardStats(awards, edges, names = []) {
  const groups = new Map();
  const hist = new Map();
  const add = (k, v) => { let g = groups.get(k); if (!g) groups.set(k, (g = [])); g.push(v); };
  const bump = (cat, b) => hist.set(`${cat}\u0000${b}`, (hist.get(`${cat}\u0000${b}`) || 0) + 1);
  const bucket = (v) => { let i = 0; while (i < edges.length - 1 && v >= edges[i + 1]) i += 1; return i; };
  for (const [award, catsJson, year, rtype] of awards || []) {
    const cats = rowCats(catsJson, names);
    const b = bucket(award);
    add("all", award); bump("*", b);
    if (year) add(`y${year}`, award);
    if (rtype != null) add(`rt${rtype}`, award);
    for (const c of cats) { add(c, award); bump(c, b); if (year) add(`c|${c}|${year}`, award); }
  }
  const at = (s, r) => s[Math.max(1, r) - 1];
  const q = [...groups].map(([k, v]) => {
    const s = v.sort((x, y) => x - y);
    const c = s.length;
    return [k, c, at(s, Math.floor((c + 3) / 4)), at(s, Math.floor((c + 1) / 2)), at(s, Math.floor((3 * c + 3) / 4)),
      at(s, Math.floor((9 * c + 9) / 10)), s[c - 1], Math.trunc(s.reduce((a, x) => a + x, 0) / c)];
  });
  const h = [...hist].map(([k, n]) => { const [cat, b] = k.split("\u0000"); return [cat, Number(b), n]; });
  return { award_q: q, award_hist: h };
}

export function quantileMap(rows) {
  const m = {};
  for (const [k, n, p25, p50, p75, p90, max, mean] of rows || []) m[k] = { n, p25, p50, p75, p90, max, mean };
  return m;
}

// ---------- model ----------

const sigmoid = (z) => 1 / (1 + Math.exp(-z));

function solve(A, b) {
  // Gaussian elimination with partial pivoting (A is small: features x features).
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c += 1) {
    let p = c;
    for (let r = c + 1; r < n; r += 1) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    const d = M[c][c] || 1e-12;
    for (let r = 0; r < n; r += 1) {
      if (r === c) continue;
      const f = M[r][c] / d;
      if (f) for (let k = c; k <= n; k += 1) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((row, i) => row[n] / (row[i] || 1e-12));
}

/**
 * The features a user can know before a hearing. The year of the decision is deliberately not one of them:
 * with uneven coverage across years it learned spurious trends and, extrapolated to recent years, inflated
 * every forecast (it adds no predictive value on its own). Years are used only to test on unseen years.
 */
export function buildFeatureSpace(rows, maxCats = 28) {
  const counts = {};
  for (const r of rows) for (const c of r.cats) counts[c] = (counts[c] || 0) + r.n;
  const cats = Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, maxCats).map(([c]) => c);
  const names = ["(baseline)", ...cats.map((c) => `cat:${c}`), "cat:other", "scotland",
    "claimant:represented", "claimant:unknown", "respondent:absent", "respondent:unknown",
    ...RESPONDENT_TYPES.slice(1).map((t, i) => `rtype:${i + 1}`), "multiple claims"];
  const index = Object.fromEntries(names.map((n, i) => [n, i]));
  return { cats, names, index };
}

export function encode(space, x) {
  const v = new Float64Array(space.names.length);
  const I = space.index;
  v[0] = 1;
  let other = 0;
  for (const c of x.cats) { if (I[`cat:${c}`] !== undefined) v[I[`cat:${c}`]] = 1; else other = 1; }
  v[I["cat:other"]] = other;
  v[I.scotland] = x.country === "scotland" ? 1 : 0;
  v[I["claimant:represented"]] = x.crep === 1 ? 1 : 0;
  v[I["claimant:unknown"]] = x.crep == null ? 1 : 0;
  v[I["respondent:absent"]] = x.rrep === 0 ? 1 : 0;
  v[I["respondent:unknown"]] = x.rrep == null ? 1 : 0;
  if (x.rtype > 0 && I[`rtype:${x.rtype}`] !== undefined) v[I[`rtype:${x.rtype}`]] = 1;
  v[I["multiple claims"]] = x.cats.length > 1 ? 1 : 0;
  return v;
}

/** Grouped binomial logistic regression by Newton's method with an L2 penalty. */
export function fitLogistic(X, n, w, lambda = 1, iters = 12) {
  const p = X[0].length;
  let beta = new Float64Array(p);
  for (let it = 0; it < iters; it += 1) {
    const g = new Float64Array(p);
    const H = Array.from({ length: p }, () => new Float64Array(p));
    for (let i = 0; i < X.length; i += 1) {
      const x = X[i];
      let z = 0;
      for (let j = 0; j < p; j += 1) z += x[j] * beta[j];
      const mu = sigmoid(z);
      const r = w[i] - n[i] * mu;
      const s = n[i] * mu * (1 - mu);
      for (let j = 0; j < p; j += 1) {
        if (!x[j]) continue;
        g[j] += x[j] * r;
        const sj = s * x[j];
        for (let k = j; k < p; k += 1) if (x[k]) H[j][k] += sj * x[k];
      }
    }
    for (let j = 0; j < p; j += 1) {
      if (j > 0) { g[j] -= lambda * beta[j]; H[j][j] += lambda; }
      for (let k = 0; k < j; k += 1) H[j][k] = H[k][j];
      H[j][j] += 1e-9;
    }
    const step = solve(H.map((r) => Array.from(r)), Array.from(g));
    let maxStep = 0;
    beta = beta.map((b, j) => { maxStep = Math.max(maxStep, Math.abs(step[j])); return b + step[j]; });
    if (maxStep < 1e-6) break;
  }
  return beta;
}

/** Weighted ridge regression (award on the log scale). */
export function fitLinear(X, y, wts, lambda = 1) {
  const p = X[0].length;
  const A = Array.from({ length: p }, () => new Array(p).fill(0));
  const b = new Array(p).fill(0);
  for (let i = 0; i < X.length; i += 1) {
    const x = X[i];
    for (let j = 0; j < p; j += 1) {
      if (!x[j]) continue;
      b[j] += wts[i] * x[j] * y[i];
      for (let k = j; k < p; k += 1) if (x[k]) A[j][k] += wts[i] * x[j] * x[k];
    }
  }
  for (let j = 0; j < p; j += 1) { for (let k = 0; k < j; k += 1) A[j][k] = A[k][j]; if (j > 0) A[j][j] += lambda; A[j][j] += 1e-9; }
  return solve(A, b);
}

const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i += 1) s += a[i] * b[i]; return s; };

/** Area under the ROC curve for grouped predictions (pairs of groups, ties count half). */
function auc(preds) {
  const s = [...preds].sort((a, b) => a.p - b.p);
  let pos = 0, neg = 0, rankSum = 0, rank = 1;
  for (let i = 0; i < s.length;) {
    let j = i; let tn = 0; let tw = 0;
    while (j < s.length && s[j].p === s[i].p) { tn += s[j].n; tw += s[j].w; j += 1; }
    const avgRank = rank + (tn - 1) / 2;
    rankSum += avgRank * tw;
    pos += tw; neg += tn - tw; rank += tn; i = j;
  }
  if (!pos || !neg) return null;
  return (rankSum - (pos * (pos + 1)) / 2) / (pos * neg);
}

/** Parse grouped rows from the API: {year: [[cats, country, crep, rrep, rtype, outcome, n, awards, bsum]]}. */
export function trainingRows(ml) {
  const rows = [];
  const cache = new Map();
  for (const [year, list] of Object.entries(ml || {})) {
    for (const [cats, country, crep, rrep, rtype, outcome, n, awards, bsum] of list || []) {
      let c = cache.get(cats);
      if (!c) { try { c = JSON.parse(cats || "[]"); } catch { c = []; } cache.set(cats, c); }
      rows.push({ year: Number(year), cats: c, country, crep, rrep, rtype, outcome, n, awards: awards || 0, bsum: bsum || 0 });
    }
  }
  return rows;
}

/** Collapse rows by features (outcome becomes success counts). */
function groupRows(rows) {
  const m = new Map();
  for (const r of rows) {
    const k = `${r.year}|${r.cats.join(",")}|${r.country}|${r.crep}|${r.rrep}|${r.rtype}`;
    let g = m.get(k);
    if (!g) { g = { ...r, n: 0, w: 0, awards: 0, bsum: 0 }; m.set(k, g); }
    g.n += r.n;
    if (r.outcome === 1 || r.outcome === 2) g.w += r.n;
    g.awards += r.awards; g.bsum += r.bsum;
  }
  return [...m.values()];
}

/**
 * Fit and evaluate. The last two years with data are held out for testing; the final model is
 * refitted on everything.
 */
export function trainModel(ml, edges) {
  const rows = groupRows(trainingRows(ml));
  const total = rows.reduce((s, r) => s + r.n, 0);
  if (total < 200) return { ready: false, total };
  const years = [...new Set(rows.map((r) => r.year))].sort();
  const testYears = years.length > 3 ? years.slice(-2) : [];
  const space = buildFeatureSpace(rows);
  const X = rows.map((r) => encode(space, r));
  const n = rows.map((r) => r.n);
  const w = rows.map((r) => r.w);

  let evaluation = null;
  if (testYears.length) {
    const tr = rows.map((r, i) => i).filter((i) => !testYears.includes(rows[i].year));
    const te = rows.map((r, i) => i).filter((i) => testYears.includes(rows[i].year));
    const b = fitLogistic(tr.map((i) => X[i]), tr.map((i) => n[i]), tr.map((i) => w[i]));
    const trainRate = tr.reduce((s, i) => s + w[i], 0) / tr.reduce((s, i) => s + n[i], 0);
    const preds = te.map((i) => ({ p: sigmoid(dot(X[i], b)), n: n[i], w: w[i] }));
    const N = preds.reduce((s, r) => s + r.n, 0);
    const W = preds.reduce((s, r) => s + r.w, 0);
    let brier = 0, brierBase = 0, correct = 0, ll = 0;
    for (const r of preds) {
      brier += r.w * (1 - r.p) ** 2 + (r.n - r.w) * r.p ** 2;
      brierBase += r.w * (1 - trainRate) ** 2 + (r.n - r.w) * trainRate ** 2;
      correct += r.p >= 0.5 ? r.w : r.n - r.w;
      ll += r.w * Math.log(Math.max(r.p, 1e-9)) + (r.n - r.w) * Math.log(Math.max(1 - r.p, 1e-9));
    }
    const baseCorrect = Math.max(W, N - W);
    // calibration: deciles of predicted probability
    const sorted = [...preds].sort((a, b2) => a.p - b2.p);
    const bins = [];
    let acc = { n: 0, w: 0, ps: 0 };
    const per = N / 8;
    for (const r of sorted) {
      acc.n += r.n; acc.w += r.w; acc.ps += r.p * r.n;
      if (acc.n >= per) { bins.push({ predicted: acc.ps / acc.n, observed: acc.w / acc.n, n: acc.n }); acc = { n: 0, w: 0, ps: 0 }; }
    }
    if (acc.n) bins.push({ predicted: acc.ps / acc.n, observed: acc.w / acc.n, n: acc.n });
    evaluation = {
      testYears, trainN: tr.reduce((s, i) => s + n[i], 0), testN: N,
      auc: auc(preds), accuracy: correct / N, baselineAccuracy: baseCorrect / N,
      brier: brier / N, brierBaseline: brierBase / N, logLoss: -ll / N, calibration: bins,
    };
  }

  const beta = fitLogistic(X, n, w);
  // award model: mean bucket index per group (log scale), weighted by the number of awards
  const ai = rows.map((r, i) => i).filter((i) => rows[i].awards > 0);
  let award = null;
  if (ai.length > 20) {
    const yv = ai.map((i) => rows[i].bsum / rows[i].awards);
    const wt = ai.map((i) => rows[i].awards);
    const gamma = fitLinear(ai.map((i) => X[i]), yv, wt, 2);
    let ss = 0, sw = 0;
    ai.forEach((i, k) => { const e = yv[k] - dot(X[i], gamma); ss += wt[k] * e * e; sw += wt[k]; });
    award = { gamma, sd: Math.sqrt(ss / sw), n: sw };
  }
  const odds = space.names.slice(1).map((name, j) => ({ name, beta: beta[j + 1], or: Math.exp(beta[j + 1]) }));
  return { ready: true, total, years, space, beta, award, odds, evaluation, edges, baseRate: w.reduce((a, b) => a + b, 0) / total };
}

/** Bucket index (log scale) -> £, interpolating geometrically inside the bucket. */
export function bucketToGbp(idx, edges) {
  const i = Math.max(0, Math.min(edges.length - 2, Math.floor(idx)));
  const lo = Math.max(edges[i], 100);
  const hi = edges[i + 1];
  const f = Math.max(0, Math.min(1, idx - i));
  return lo * (hi / lo) ** f;
}

export function predict(model, x) {
  const v = encode(model.space, x);
  const z = dot(v, model.beta);
  const out = { p: sigmoid(z) };
  // contributions relative to the baseline, for the explanation
  out.contrib = model.space.names.map((name, j) => ({ name, value: v[j] * model.beta[j] })).filter((c) => c.value && c.name !== "(baseline)");
  if (model.award) {
    const m = dot(v, model.award.gamma) + 0.5;
    out.award = {
      typical: bucketToGbp(m, model.edges),
      low: bucketToGbp(m - model.award.sd, model.edges),
      high: bucketToGbp(m + model.award.sd, model.edges),
    };
  }
  return out;
}

export const featureLabel = (name, categoryLabel) => {
  if (name.startsWith("cat:")) return name === "cat:other" ? "Other claim types" : categoryLabel(name.slice(4));
  if (name.startsWith("rtype:")) return `Respondent: ${RESPONDENT_TYPES[Number(name.slice(6))]}`;
  return {
    scotland: "Scotland", "claimant:represented": "Claimant represented", "claimant:unknown": "Claimant representation unknown",
    "respondent:absent": "Respondent unrepresented or absent", "respondent:unknown": "Respondent representation unknown",
    "multiple claims": "More than one claim type",
  }[name] || name;
};
