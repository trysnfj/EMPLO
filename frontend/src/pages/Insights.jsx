import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend, LineChart, Line,
  ScatterChart, Scatter, ReferenceLine, Cell, ZAxis,
} from "recharts";
import { AlertTriangle, Table2, BarChart3, Sparkles, ArrowUpRight, Info, Download, Loader2, ChevronDown } from "lucide-react";
import { api } from "@/lib/api";
import { Nav } from "@/components/Nav";
import { cn } from "@/lib/utils";
import { categoryLabel, formatDate, nf, COUNTRIES } from "@/lib/tribunal";
import {
  OUTCOME_KEYS, OUTCOME_COLORS, OUTCOME_LABELS, RESPONDENT_TYPES, gbp, pct, outcomesByYear, outcomesByYearAll,
  claimsByYear, quantileMap, awardStats, trainModel, predict, featureLabel,
} from "@/lib/insights";
import { explainModel, describeScenario } from "@/lib/modelExplainer";

// dataviz tokens (reference palette): hairline grid, recessive axis, secondary ink
const GRID = "#e7e7e7";
const AXIS = "#c2c2c2";
const INK2 = "#666666";
const BLUE = "#257de0";
const ORANGE = "#f47230";
const SEQ = ["#eef5fe", "#cce3fd", "#9dc8f7", "#6aabf1", "#338ced", "#2370cd", "#1757ac", "#0e3d7e"];
const tick = { fill: INK2, fontSize: 12 };
const thisYear = new Date().getUTCFullYear();

const CAVEATS = [
  "GOV.UK publishes tribunal judgments, not settlements: most claims settle through Acas and never appear here.",
  "Outcomes, awards and representation are read from each judgment's text by rules, not by a person. Most are right; some are not, especially in long or unusual judgments. Open a decision to check.",
  "An award is the total the tribunal ordered the respondent to pay. It is not what was actually paid, and may include interest or several claimants.",
  "Claim types are GOV.UK's labels. A decision often has several, so totals by claim type add up to more than the number of decisions.",
  "The forecast is a logistic regression on these labels. It knows nothing about the facts or evidence of a case and is not legal advice.",
];

function useAnalytics() {
  const [state, setState] = useState({ data: null, error: null });
  useEffect(() => {
    api.get("/tribunal-decisions/analytics").then(({ data }) => setState({ data: data.awards ? { ...data, ...awardStats(data.awards, data.award_edges, data.combo_cats) } : data, error: null }))
      .catch(() => setState({ data: null, error: "Could not load the data. Please try again in a moment." }));
  }, []);
  return state;
}

const Tile = ({ label, value, sub, testid }) => (
  <div className="rounded-lg border border-slate-200 bg-white p-4" data-testid={testid}>
    <div className="text-xs font-medium text-slate-500">{label}</div>
    <div className="mt-1 text-2xl font-semibold text-slate-900">{value}</div>
    {sub && <div className="mt-0.5 text-xs text-slate-500">{sub}</div>}
  </div>
);

function Card({ title, subtitle, table, children, testid, className }) {
  const [showTable, setShowTable] = useState(false);
  return (
    <section className={cn("rounded-lg border border-slate-200 bg-white p-5", className)} data-testid={testid}>
      <div className="mb-4 flex items-start justify-between gap-4">
        <div>
          <h3 className="text-base font-semibold text-slate-900">{title}</h3>
          {subtitle && <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p>}
        </div>
        {table && (
          <button onClick={() => setShowTable((v) => !v)} aria-pressed={showTable} data-noexport=""
            className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-600 hover:border-slate-400 focus:outline-none focus:ring-2 focus:ring-green-800">
            {showTable ? <><BarChart3 className="h-3.5 w-3.5" /> Chart</> : <><Table2 className="h-3.5 w-3.5" /> Table</>}
          </button>
        )}
      </div>
      {showTable && table ? <div className="max-h-96 overflow-auto">{table}</div> : children}
    </section>
  );
}

function DataTable({ head, rows }) {
  return (
    <table className="w-full text-left text-xs">
      <thead className="sticky top-0 bg-white"><tr>{head.map((h, i) => <th key={i} className={cn("border-b border-slate-200 py-1.5 pr-3 font-medium text-slate-500", i && "text-right")}>{h}</th>)}</tr></thead>
      <tbody>{rows.map((r, i) => <tr key={i} className="border-b border-slate-100">{r.map((c, j) => <td key={j} className={cn("py-1.5 pr-3 text-slate-700", j && "text-right tabular-nums")}>{c}</td>)}</tr>)}</tbody>
    </table>
  );
}

function TipBox({ title, rows }) {
  return (
    <div className="rounded-md border border-slate-200 bg-white px-3 py-2 text-xs shadow-sm">
      <div className="mb-1 font-medium text-slate-500">{title}</div>
      {rows.map((r) => (
        <div key={r.label} className="flex items-center gap-2">
          {r.color && <span className="inline-block h-0.5 w-3" style={{ background: r.color }} />}
          <span className="font-semibold tabular-nums text-slate-900">{r.value}</span>
          <span className="text-slate-500">{r.label}</span>
        </div>
      ))}
    </div>
  );
}

// ---------- claims per year heatmap ----------
function Heatmap({ catYear, years, onPick, selected }) {
  const [mode, setMode] = useState("count");
  const m = useMemo(() => claimsByYear(catYear), [catYear]);
  const yearTotals = useMemo(() => {
    const t = {};
    for (const [y, , , n] of catYear || []) t[y] = (t[y] || 0) + n;
    return t;
  }, [catYear]);
  const cats = useMemo(() => {
    const tot = {};
    for (const [k, n] of m) { const c = k.split("|")[0]; tot[c] = (tot[c] || 0) + n; }
    return Object.entries(tot).sort((a, b) => b[1] - a[1]).slice(0, 16).map(([c]) => c);
  }, [m]);
  const val = (c, y) => {
    const n = m.get(`${c}|${y}`) || 0;
    return mode === "share" ? (yearTotals[y] ? n / yearTotals[y] : 0) : n;
  };
  const max = Math.max(1e-9, ...cats.flatMap((c) => years.map((y) => val(c, y))));
  const color = (v) => (v <= 0 ? "#f5f5f5" : SEQ[Math.min(SEQ.length - 1, Math.floor((Math.sqrt(v / max)) * (SEQ.length - 0.01)))]);
  const fmt = (v) => (mode === "share" ? pct(v) : nf.format(v));
  const table = <DataTable head={["Claim type", ...years]} rows={cats.map((c) => [categoryLabel(c), ...years.map((y) => fmt(val(c, y)))])} />;
  return (
    <Card testid="chart-claims-heatmap" title="Claims brought per year, by type"
      subtitle={`Decisions analysed so far, by year of decision. A decision can include several claim types. ${mode === "share" ? "Share of that year's analysed decisions." : "Number of decisions."}`}
      table={table}>
      <div className="mb-3 inline-flex rounded-md border border-slate-200 p-0.5 text-xs font-medium" role="radiogroup" aria-label="Measure">
        {[["count", "Count"], ["share", "Share of year"]].map(([k, l]) => (
          <button key={k} role="radio" aria-checked={mode === k} onClick={() => setMode(k)}
            className={cn("rounded px-2.5 py-1", mode === k ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100")}>{l}</button>
        ))}
      </div>
      <div className="overflow-x-auto">
        <div className="grid min-w-[640px] gap-[2px] text-xs" style={{ gridTemplateColumns: `13rem repeat(${years.length}, minmax(2.6rem, 1fr))` }}>
          <div />
          {years.map((y) => <div key={y} className="pb-1 text-center tabular-nums text-slate-500">{y}{Number(y) === thisYear ? "*" : ""}</div>)}
          {cats.map((c) => (
            <Row key={c} c={c} years={years} val={val} color={color} fmt={fmt} max={max} onPick={onPick} selected={selected === c} />
          ))}
        </div>
      </div>
      <div className="mt-3 flex items-center gap-2 text-[11px] text-slate-500">
        <span>Fewer</span>
        {SEQ.map((s) => <span key={s} className="inline-block h-2.5 w-5" style={{ background: s }} />)}
        <span>More</span>
        <span className="ml-auto">* {thisYear} so far. Click a claim type to focus the charts below.</span>
      </div>
    </Card>
  );
}

function Row({ c, years, val, color, fmt, max, onPick, selected }) {
  return (
    <>
      <button onClick={() => onPick(c)} className={cn("truncate pr-2 text-left text-slate-700 hover:text-green-900 hover:underline focus:outline-none focus:ring-2 focus:ring-green-800", selected && "font-semibold text-slate-900")} title={categoryLabel(c)}>
        {categoryLabel(c)}
      </button>
      {years.map((y) => {
        const v = val(c, y);
        return (
          <div key={y} tabIndex={0} title={`${categoryLabel(c)}, ${y}: ${fmt(v)}`} aria-label={`${categoryLabel(c)}, ${y}: ${fmt(v)}`}
            className="flex h-7 items-center justify-center rounded-[3px] outline-none ring-slate-900 hover:ring-1 focus:ring-2"
            style={{ background: color(v), color: v / max > 0.45 ? "#fff" : "#191919" }}>
            <span className="text-[10px] tabular-nums opacity-0 hover:opacity-100 focus:opacity-100">{fmt(v)}</span>
          </div>
        );
      })}
    </>
  );
}

// ---------- outcomes per year ----------
const MIN_YEAR_N = 20;

function OutcomesChart({ rows, label }) {
  const data = rows.filter((r) => r.total > 0).map((r) => {
    const known = OUTCOME_KEYS.reduce((s, k) => s + (r[k] || 0), 0);
    const o = { year: r.year, known, unknown: r.unknown || 0 };
    for (const k of OUTCOME_KEYS) o[k] = known ? (r[k] || 0) / known : 0;
    for (const k of OUTCOME_KEYS) o[`${k}_n`] = r[k] || 0;
    return o;
  });
  // Shares from a handful of decisions mislead: the chart shows years with at least MIN_YEAR_N (the table shows all).
  const shown = data.filter((d) => d.known >= MIN_YEAR_N);
  const table = <DataTable head={["Year", ...OUTCOME_KEYS.map((k) => OUTCOME_LABELS[k]), "Not classified"]}
    rows={data.map((d) => [d.year, ...OUTCOME_KEYS.map((k) => `${nf.format(d[`${k}_n`])} (${pct(d[k])})`), nf.format(d.unknown)])} />;
  return (
    <Card testid="chart-outcomes" title={`How claims ended, by year${label ? `: ${label}` : ""}`}
      subtitle={`Share of classified decisions. Blue: the claimant won at least part of the claim. Red: lost or struck out. Years with fewer than ${MIN_YEAR_N} decisions are left out.`} table={table}>
      <div className="h-72">
        {shown.length ? <ResponsiveContainer width="100%" height="100%">
          <BarChart data={shown} stackOffset="expand" margin={{ top: 4, right: 8, bottom: 0, left: 4 }} barCategoryGap="18%">
            <CartesianGrid vertical={false} stroke={GRID} />
            <XAxis dataKey="year" tick={tick} tickLine={false} axisLine={{ stroke: AXIS }} />
            <YAxis tickFormatter={(v) => pct(v)} tick={tick} tickLine={false} axisLine={false} width={44} />
            <Tooltip cursor={{ fill: "rgba(0,0,0,0.04)" }} content={({ active, payload, label: y }) => (active && payload?.length ? (
              <TipBox title={`${y} · ${nf.format(payload[0].payload.known)} decisions`}
                rows={[...OUTCOME_KEYS].map((k) => ({ label: OUTCOME_LABELS[k], value: pct(payload[0].payload[k]), color: OUTCOME_COLORS[k] }))} />
            ) : null)} />
            <Legend iconType="square" iconSize={10} wrapperStyle={{ fontSize: 12, color: INK2 }} formatter={(v) => <span style={{ color: INK2 }}>{v}</span>} />
            {OUTCOME_KEYS.map((k) => (
              <Bar key={k} dataKey={k} name={OUTCOME_LABELS[k]} stackId="o" fill={OUTCOME_COLORS[k]} stroke="#fff" strokeWidth={1} isAnimationActive={false} />
            ))}
          </BarChart>
        </ResponsiveContainer> : <Empty text="Not enough decisions yet." />}
      </div>
    </Card>
  );
}

function VolumeChart({ yearRows, years }) {
  const data = years.map((y) => {
    const o = { year: y };
    for (const [yy, country, , n] of yearRows || []) if (yy === y) o[country] = (o[country] || 0) + n;
    return o;
  });
  const table = <DataTable head={["Year", "England & Wales", "Scotland"]} rows={data.map((d) => [d.year, nf.format(d["england-and-wales"] || 0), nf.format(d.scotland || 0)])} />;
  return (
    <Card testid="chart-volume" title="Decisions per year" subtitle="Analysed decisions by year of decision and jurisdiction." table={table}>
      <div className="h-72">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 4, right: 8, bottom: 0, left: -4 }} barCategoryGap="22%">
            <CartesianGrid vertical={false} stroke={GRID} />
            <XAxis dataKey="year" tick={tick} tickLine={false} axisLine={{ stroke: AXIS }} />
            <YAxis tickFormatter={(v) => nf.format(v)} tick={tick} tickLine={false} axisLine={false} width={52} />
            <Tooltip cursor={{ fill: "rgba(0,0,0,0.04)" }} content={({ active, payload, label: y }) => (active && payload?.length ? (
              <TipBox title={y} rows={payload.map((p) => ({ label: p.name, value: nf.format(p.value || 0), color: p.color }))} />
            ) : null)} />
            <Legend iconType="square" iconSize={10} formatter={(v) => <span style={{ color: INK2, fontSize: 12 }}>{v}</span>} />
            <Bar dataKey="england-and-wales" name="England & Wales" stackId="c" fill={BLUE} stroke="#fff" strokeWidth={1} isAnimationActive={false} />
            <Bar dataKey="scotland" name="Scotland" stackId="c" fill={ORANGE} stroke="#fff" strokeWidth={1} radius={[4, 4, 0, 0]} isAnimationActive={false} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </Card>
  );
}

// ---------- compensation ----------
function Compensation({ data, cat, q }) {
  const key = cat || "all";
  const s = q[key];
  const edges = data.award_edges;
  const hist = useMemo(() => {
    const want = cat || "*";
    const b = new Array(edges.length).fill(0);
    for (const [c, i, n] of data.award_hist || []) if (c === want) b[i] += n;
    return b.map((n, i) => ({ i, n, label: i < edges.length - 1 ? `${gbp(edges[i], true)}–${gbp(edges[i + 1], true)}` : `${gbp(edges[i], true)}+` }));
  }, [data, cat, edges]);
  const byYear = useMemo(() => {
    const ys = [];
    for (let y = 2017; y <= thisYear; y += 1) {
      const r = q[cat ? `c|${cat}|${y}` : `y${y}`];
      if (r && r.n >= 5) ys.push({ year: String(y), median: r.p50, p25: r.p25, p75: r.p75, n: r.n });
    }
    return ys;
  }, [q, cat]);
  const byCat = useMemo(() => Object.entries(q).filter(([k, v]) => !k.includes("|") && !/^(all|y\d+|rt\d)$/.test(k) && v.n >= 20)
    .map(([k, v]) => ({ cat: k, label: categoryLabel(k), median: v.p50, n: v.n })).sort((a, b) => b.median - a.median).slice(0, 15), [q]);
  const top = (data.top || []).filter((t) => !cat || (t[4] || "").includes(`"${cat}"`)).slice(0, 10);

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <Tile label="Awards found" value={s ? nf.format(s.n) : "–"} sub="decisions with a sum ordered" testid="tile-awards" />
        <Tile label="Median award" value={gbp(s?.p50)} sub="half were lower, half higher" testid="tile-median-award" />
        <Tile label="Middle half" value={s ? `${gbp(s.p25, true)}–${gbp(s.p75, true)}` : "–"} sub="25th to 75th percentile" />
        <Tile label="1 in 10 above" value={gbp(s?.p90)} sub="90th percentile" />
        <Tile label="Largest" value={gbp(s?.max)} sub={`mean ${gbp(s?.mean)}`} />
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card testid="chart-award-hist" title="Size of awards" subtitle="Number of decisions by total sum ordered to be paid to the claimant (bands widen as amounts grow)."
          table={<DataTable head={["Award band", "Decisions"]} rows={hist.map((h) => [h.label, nf.format(h.n)])} />}>
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={hist} margin={{ top: 4, right: 8, bottom: 30, left: -4 }} barCategoryGap="12%">
                <CartesianGrid vertical={false} stroke={GRID} />
                <XAxis dataKey="label" tick={{ ...tick, fontSize: 10 }} angle={-40} textAnchor="end" interval={0} tickLine={false} axisLine={{ stroke: AXIS }} height={50} />
                <YAxis tick={tick} tickLine={false} axisLine={false} width={44} tickFormatter={(v) => nf.format(v)} />
                <Tooltip cursor={{ fill: "rgba(0,0,0,0.04)" }} content={({ active, payload }) => (active && payload?.length ? (
                  <TipBox title={payload[0].payload.label} rows={[{ label: "decisions", value: nf.format(payload[0].value) }]} />) : null)} />
                <Bar dataKey="n" fill={BLUE} radius={[4, 4, 0, 0]} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
        <Card testid="chart-award-year" title="Median award by year" subtitle="Line: median. Band in the table: 25th–75th percentile. Years with fewer than 5 awards are left out."
          table={<DataTable head={["Year", "Awards", "25th pct", "Median", "75th pct"]} rows={byYear.map((r) => [r.year, nf.format(r.n), gbp(r.p25), gbp(r.median), gbp(r.p75)])} />}>
          <div className="h-72">
            {byYear.length ? (
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={byYear} margin={{ top: 8, right: 12, bottom: 0, left: 4 }}>
                  <CartesianGrid vertical={false} stroke={GRID} />
                  <XAxis dataKey="year" tick={tick} tickLine={false} axisLine={{ stroke: AXIS }} />
                  <YAxis tick={tick} tickLine={false} axisLine={false} width={60} tickFormatter={(v) => gbp(v, true)} />
                  <Tooltip cursor={{ stroke: AXIS }} content={({ active, payload, label: y }) => (active && payload?.length ? (
                    <TipBox title={`${y} · ${nf.format(payload[0].payload.n)} awards`} rows={[
                      { label: "median", value: gbp(payload[0].payload.median), color: BLUE },
                      { label: "25th–75th percentile", value: `${gbp(payload[0].payload.p25)}–${gbp(payload[0].payload.p75)}` }]} />) : null)} />
                  <Line dataKey="median" stroke={BLUE} strokeWidth={2} dot={{ r: 4, fill: BLUE, stroke: "#fff", strokeWidth: 2 }} activeDot={{ r: 5 }} isAnimationActive={false} />
                </LineChart>
              </ResponsiveContainer>
            ) : <Empty text="Not enough awards yet." />}
          </div>
        </Card>
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card testid="chart-award-cat" title="Median award by claim type" subtitle="Claim types with at least 20 awards. A decision with several claim types counts towards each."
          table={<DataTable head={["Claim type", "Awards", "Median"]} rows={byCat.map((r) => [r.label, nf.format(r.n), gbp(r.median)])} />}>
          <div style={{ height: Math.max(160, byCat.length * 26 + 30) }}>
            {byCat.length ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={byCat} layout="vertical" margin={{ top: 0, right: 40, bottom: 0, left: 0 }} barCategoryGap="22%">
                  <CartesianGrid horizontal={false} stroke={GRID} />
                  <XAxis type="number" tick={tick} tickLine={false} axisLine={{ stroke: AXIS }} tickFormatter={(v) => gbp(v, true)} />
                  <YAxis type="category" dataKey="label" tick={{ ...tick, fontSize: 11 }} width={170} tickLine={false} axisLine={false} />
                  <Tooltip cursor={{ fill: "rgba(0,0,0,0.04)" }} content={({ active, payload }) => (active && payload?.length ? (
                    <TipBox title={payload[0].payload.label} rows={[{ label: "median", value: gbp(payload[0].value) }, { label: "awards", value: nf.format(payload[0].payload.n) }]} />) : null)} />
                  <Bar dataKey="median" radius={[0, 4, 4, 0]} isAnimationActive={false}>
                    {byCat.map((r) => <Cell key={r.cat} fill={!cat || r.cat === cat ? BLUE : "#c9ddf5"} />)}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            ) : <Empty text="Not enough awards yet." />}
          </div>
        </Card>
        <Card testid="table-top-awards" title="Largest awards" subtitle={cat ? `Among the 25 largest awards overall, those including ${categoryLabel(cat)}.` : "The largest sums ordered, as read from the judgments."}>
          {top.length ? (
            <ol className="divide-y divide-slate-100 text-sm">
              {top.map(([slug, title, date, award]) => (
                <li key={slug} className="flex items-baseline gap-3 py-2">
                  <span className="w-24 shrink-0 font-semibold tabular-nums text-slate-900">{gbp(award, true)}</span>
                  <Link to={`/decisions/${slug}`} className="min-w-0 flex-1 truncate text-slate-700 hover:text-green-900 hover:underline">{title}</Link>
                  <span className="shrink-0 text-xs tabular-nums text-slate-500">{formatDate(date, { month: "short", year: "numeric" })}</span>
                </li>
              ))}
            </ol>
          ) : <Empty text="None yet." />}
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <p className="text-[11px] text-slate-500">Very large sums are often equal pay or group claims, or include interest. Check the judgment.</p>
            <Link to={`/tribunal-data/awards${cat ? `?category=${cat}` : ""}`} data-noexport="" data-testid="all-awards-link"
              className="inline-flex items-center gap-1 text-sm font-medium text-green-800 hover:underline">
              See all {q?.[cat || "all"]?.n ? `${nf.format(q[cat || "all"].n)} ` : ""}awards, largest to smallest <ArrowUpRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </Card>
      </div>
    </div>
  );
}

const Empty = ({ text }) => <div className="flex h-full items-center justify-center text-sm text-slate-400">{text}</div>;

// ---------- forecast ----------
function Forecast({ model, cat, scenarioRef }) {
  const [form, setForm] = useState({ cats: cat ? [cat] : ["unfair-dismissal"], country: "england-and-wales", crep: "1", rrep: "1", rtype: "1" });
  useEffect(() => { if (cat) setForm((f) => ({ ...f, cats: [cat] })); }, [cat]);

  const x = { cats: form.cats, country: form.country, crep: form.crep === "" ? null : Number(form.crep), rrep: form.rrep === "" ? null : Number(form.rrep), rtype: Number(form.rtype), year: thisYear };
  const out = model && model.ready && form.cats.length ? predict(model, x) : null;
  const scenario = out ? { x, out, description: describeScenario(x, categoryLabel) } : null;
  if (scenarioRef) scenarioRef.current = scenario; // read by the report download
  const explainer = useMemo(() => explainModel(model, categoryLabel, scenario), [model, scenario?.description]); // eslint-disable-line react-hooks/exhaustive-deps
  const catOptions = (model?.space?.cats || []);
  const toggle = (c) => setForm((f) => ({ ...f, cats: f.cats.includes(c) ? f.cats.filter((z) => z !== c) : [...f.cats, c].slice(-5) }));
  const odds = model?.ready ? [...model.odds].filter((o) => o.name !== "year").sort((a, b) => b.beta - a.beta) : [];
  const shownOdds = odds.length > 16 ? [...odds.slice(0, 8), ...odds.slice(-8)] : odds;
  const ev = model?.evaluation;

  if (!model) return <div className="rounded-lg border border-slate-200 bg-white p-6 text-sm text-slate-500">Training the model in your browser…</div>;
  if (!model.ready) return <div className="rounded-lg border border-slate-200 bg-white p-6 text-sm text-slate-500">Not enough decided cases have been analysed yet to train a model ({nf.format(model.total)} so far). Check back once more of the archive has loaded.</div>;

  return (
    <div className="space-y-6">
      <div className="grid gap-6 lg:grid-cols-[1.1fr_1fr]">
        <section className="rounded-lg border border-slate-200 bg-white p-5" data-testid="forecast-form">
          <h3 className="text-base font-semibold text-slate-900">Describe a claim</h3>
          <p className="mt-0.5 text-xs text-slate-500">Things you know before a hearing. Pick up to five claim types.</p>
          <div className="mt-4 flex max-h-44 flex-wrap gap-1.5 overflow-y-auto">
            {catOptions.map((c) => (
              <button key={c} onClick={() => toggle(c)} aria-pressed={form.cats.includes(c)} data-testid={`forecast-cat-${c}`}
                className={cn("rounded border px-2 py-0.5 text-[11px] font-medium transition-colors focus:outline-none focus:ring-2 focus:ring-green-800",
                  form.cats.includes(c) ? "border-slate-900 bg-slate-900 text-white" : "border-slate-200 bg-slate-50 text-slate-600 hover:border-slate-400")}>
                {categoryLabel(c)}
              </button>
            ))}
          </div>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <Select label="Jurisdiction" value={form.country} onChange={(v) => setForm({ ...form, country: v })}
              options={Object.entries(COUNTRIES).map(([k, v]) => [k, v.label || v.short])} />
            <Select label="Claimant" value={form.crep} onChange={(v) => setForm({ ...form, crep: v })}
              options={[["1", "Has a representative"], ["0", "Represents themselves"], ["", "Not known"]]} />
            <Select label="Respondent" value={form.rrep} onChange={(v) => setForm({ ...form, rrep: v })}
              options={[["1", "Has a representative"], ["0", "Unrepresented or not taking part"], ["", "Not known"]]} />
            <Select label="Type of employer" value={form.rtype} onChange={(v) => setForm({ ...form, rtype: v })}
              options={RESPONDENT_TYPES.map((t, i) => [String(i), t]).slice(1).concat([["0", "Other (charity, partnership…)"]])} />
          </div>
        </section>

        <section className="rounded-lg border border-slate-200 bg-white p-5" data-testid="forecast-result">
          <h3 className="text-base font-semibold text-slate-900">Forecast</h3>
          {form.cats.length === 0 ? <p className="mt-3 text-sm text-slate-500">Pick at least one claim type.</p> : out && (
            <>
              <p className="mt-0.5 text-xs text-slate-500">If the claim is decided by the tribunal (not withdrawn, settled or struck out).</p>
              <div className="mt-4 text-xs font-medium text-slate-500">Chance the claimant wins at least part of the claim</div>
              <div className="mt-1 flex items-baseline gap-3">
                <span className="text-5xl font-semibold text-slate-900" data-testid="forecast-probability">{pct(out.p)}</span>
                <span className="text-sm text-slate-500">vs {pct(model.baseRate)} for all decided claims</span>
              </div>
              <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-[#f4c9c9]" aria-hidden>
                <div className="h-full" style={{ width: pct(out.p, 1), background: OUTCOME_COLORS.won }} />
              </div>
              {out.award && (
                <>
                  <div className="mt-6 text-xs font-medium text-slate-500">Typical award if successful</div>
                  <div className="mt-1 flex items-baseline gap-3">
                    <span className="text-3xl font-semibold text-slate-900" data-testid="forecast-award">{gbp(out.award.typical)}</span>
                    <span className="text-sm text-slate-500">usual range {gbp(out.award.low)}–{gbp(out.award.high)}</span>
                  </div>
                </>
              )}
              <div className="mt-6 text-xs font-medium text-slate-500">What moved the forecast</div>
              <ul className="mt-2 space-y-1 text-xs">
                {[...out.contrib].sort((a, b) => Math.abs(b.value) - Math.abs(a.value)).slice(0, 5).map((c) => (
                  <li key={c.name} className="flex items-center gap-2">
                    <span className="w-14 text-right font-semibold tabular-nums" style={{ color: c.value > 0 ? "#1757ac" : "#b52324" }}>{c.value > 0 ? "▲" : "▼"} {Math.abs(c.value).toFixed(2)}</span>
                    <span className="text-slate-700">{featureLabel(c.name, categoryLabel)}</span>
                  </li>
                ))}
              </ul>
              <p className="mt-4 text-[11px] leading-relaxed text-slate-500">A statistical estimate from past published decisions, not legal advice and not a prediction for any particular case. Facts, evidence and the law decide cases.</p>
            </>
          )}
        </section>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card testid="chart-odds" title="What the model learned" subtitle="Effect on the odds of success, holding the other features equal. Right (blue): more likely; left (red): less likely."
          table={<DataTable head={["Feature", "Odds ratio"]} rows={odds.map((o) => [featureLabel(o.name, categoryLabel), o.or.toFixed(2)])} />}>
          <div style={{ height: Math.max(200, shownOdds.length * 24 + 30) }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={shownOdds.map((o) => ({ ...o, label: featureLabel(o.name, categoryLabel) }))} layout="vertical" margin={{ top: 0, right: 16, bottom: 0, left: 0 }} barCategoryGap="20%">
                <CartesianGrid horizontal={false} stroke={GRID} />
                <XAxis type="number" tick={tick} tickLine={false} axisLine={{ stroke: AXIS }} tickFormatter={(v) => `×${Math.exp(v).toFixed(1)}`} />
                <YAxis type="category" dataKey="label" width={225} tick={{ ...tick, fontSize: 11 }} tickLine={false} axisLine={false} />
                <ReferenceLine x={0} stroke={AXIS} />
                <Tooltip cursor={{ fill: "rgba(0,0,0,0.04)" }} content={({ active, payload }) => (active && payload?.length ? (
                  <TipBox title={payload[0].payload.label} rows={[{ label: "odds ratio", value: `×${payload[0].payload.or.toFixed(2)}` }]} />) : null)} />
                <Bar dataKey="beta" isAnimationActive={false}>
                  {shownOdds.map((o) => <Cell key={o.name} fill={o.beta >= 0 ? "#1757ac" : "#b52324"} />)}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
        <Card testid="chart-calibration" title="How well it forecasts" subtitle={ev ? `Trained on decisions before ${ev.testYears[0]}, tested on ${ev.testYears.join(" and ")} (${nf.format(ev.testN)} decisions it had not seen).` : "Not enough years of data for a hold-out test yet."}
          table={ev && <DataTable head={["Predicted", "Actually won", "Decisions"]} rows={ev.calibration.map((b) => [pct(b.predicted), pct(b.observed), nf.format(b.n)])} />}>
          {ev ? (
            <>
              <div className="grid grid-cols-3 gap-3">
                <Tile label="AUC" value={ev.auc != null ? ev.auc.toFixed(2) : "–"} sub="0.5 = guessing, 1 = perfect" />
                <Tile label="Accuracy" value={pct(ev.accuracy)} sub={`always-majority: ${pct(ev.baselineAccuracy)}`} />
                <Tile label="Brier score" value={ev.brier.toFixed(3)} sub={`base rate only: ${ev.brierBaseline.toFixed(3)}`} />
              </div>
              <div className="mt-4 h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <ScatterChart margin={{ top: 8, right: 12, bottom: 16, left: -4 }}>
                    <CartesianGrid stroke={GRID} />
                    <XAxis type="number" dataKey="predicted" domain={[0, 1]} tickFormatter={(v) => pct(v)} tick={tick} tickLine={false} axisLine={{ stroke: AXIS }}
                      label={{ value: "Predicted chance", position: "insideBottom", offset: -10, fill: INK2, fontSize: 11 }} />
                    <YAxis type="number" dataKey="observed" domain={[0, 1]} tickFormatter={(v) => pct(v)} tick={tick} tickLine={false} axisLine={false} width={48} />
                    <ZAxis range={[90, 90]} />
                    <ReferenceLine segment={[{ x: 0, y: 0 }, { x: 1, y: 1 }]} stroke={AXIS} />
                    <Tooltip content={({ active, payload }) => (active && payload?.length ? (
                      <TipBox title={`${nf.format(payload[0].payload.n)} decisions`} rows={[{ label: "predicted", value: pct(payload[0].payload.predicted) }, { label: "actually won", value: pct(payload[0].payload.observed), color: BLUE }]} />) : null)} />
                    <Scatter data={ev.calibration} fill={BLUE} stroke="#fff" strokeWidth={2} isAnimationActive={false} />
                  </ScatterChart>
                </ResponsiveContainer>
              </div>
              <p className="text-[11px] text-slate-500">Dots near the diagonal mean the stated chances match what happened.</p>
            </>
          ) : <Empty text="Waiting for more data." />}
        </Card>
      </div>

      <ModelExplainer sections={explainer} />
    </div>
  );
}

function ModelExplainer({ sections }) {
  if (!sections.length) return null;
  return (
    <details className="group rounded-lg border border-slate-200 bg-white" data-testid="model-explainer">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 p-5 [&::-webkit-details-marker]:hidden">
        <div>
          <h3 className="text-base font-semibold text-slate-900">How the forecast works</h3>
          <p className="mt-0.5 text-xs text-slate-500">The logistic regression explained step by step, with the figures of the model as it stands today.</p>
        </div>
        <ChevronDown className="h-5 w-5 shrink-0 text-slate-500 transition-transform group-open:rotate-180" />
      </summary>
      <div className="gap-10 border-t border-slate-100 p-5 text-sm leading-relaxed text-slate-700 lg:columns-2">
        {sections.map((sec) => (
          <section key={sec.title} className="mb-6 break-inside-avoid">
            <h4 className="mb-1.5 font-semibold text-slate-900">{sec.title}</h4>
            {(sec.paras || []).map((p, i) => (typeof p === "string" ? <p key={i} className="mb-2">{p}</p>
              : <pre key={i} className="mb-2 overflow-x-auto whitespace-pre-wrap rounded-md bg-stone-100 px-3 py-2 font-mono text-[12px] text-slate-800">{p.formula}</pre>))}
            {sec.bullets && <ul className="list-disc space-y-1 pl-5">{sec.bullets.map((b, i) => <li key={i}>{b}</li>)}</ul>}
          </section>
        ))}
      </div>
    </details>
  );
}

const Select = ({ label, value, onChange, options }) => (
  <label className="block text-xs font-medium text-slate-600">
    {label}
    <select value={value} onChange={(e) => onChange(e.target.value)}
      className="mt-1 block h-9 w-full rounded-md border border-slate-300 bg-white px-2 text-sm text-slate-900 focus:border-green-800 focus:outline-none focus:ring-2 focus:ring-green-800/30">
      {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
    </select>
  </label>
);

export default function Insights() {
  const { data, error } = useAnalytics();
  const [cat, setCat] = useState("");
  useEffect(() => { document.title = "Tribunal data · Employment Tribunal decisions"; }, []);

  const years = useMemo(() => {
    const ys = new Set();
    for (const r of data?.cat_year || []) if (r[0] >= "2017") ys.add(r[0]);
    return [...ys].sort();
  }, [data]);
  const q = useMemo(() => quantileMap(data?.award_q), [data]);
  const s = data?.summary || {};
  const catTotals = useMemo(() => {
    const t = {};
    for (const [, c, , n] of data?.cat_year || []) t[c] = (t[c] || 0) + n;
    return Object.entries(t).sort((a, b) => b[1] - a[1]);
  }, [data]);
  const outRows = useMemo(() => (cat ? outcomesByYear(data?.cat_year, cat, years) : outcomesByYearAll(data?.year, years)), [data, cat, years]);
  const scoped = useMemo(() => {
    const t = { won: 0, partly: 0, lost: 0, total: 0 };
    for (const r of outRows) { t.won += r.won || 0; t.partly += r["partly won"] || 0; t.lost += r.lost || 0; t.total += r.total || 0; }
    return t;
  }, [outRows]);
  const decided = scoped.won + scoped.partly + scoped.lost;
  const loaded = s.total || 0;
  const govuk = data?.govuk_total || 0;

  // The forecast model, trained in the browser after first paint (used by the forecast and the report).
  const [model, setModel] = useState(null);
  useEffect(() => {
    if (!data) return undefined;
    const t = setTimeout(() => setModel(trainModel(data.ml, data.award_edges)), 30);
    return () => clearTimeout(t);
  }, [data]);
  const scenarioRef = useRef(null);
  const [report, setReport] = useState(null); // null | { progress } | { error }

  async function downloadReport() {
    setReport({ progress: 0 });
    try {
      const node = (id) => document.querySelector(`[data-testid="${id}"]`);
      const label = cat ? categoryLabel(cat) : "All claim types";
      const success = (s.won || 0) + (s.partly_won || 0);
      const qs = q[cat || "all"];
      // key points, worked out from the same figures as the charts
      const topCats = catTotals.slice(0, 5).map(([c, n]) => `${categoryLabel(c)} (${nf.format(n)})`).join(", ");
      const vol = {};
      for (const [y, country, , n] of data.year || []) { vol[y] = (vol[y] || 0) + n; vol[country] = (vol[country] || 0) + n; }
      const busiest = years.filter((y) => y < String(thisYear)).sort((a, b) => (vol[b] || 0) - (vol[a] || 0))[0];
      const scot = (vol.scotland || 0) / Math.max(1, (vol.scotland || 0) + (vol["england-and-wales"] || 0));
      const outTotals = OUTCOME_KEYS.reduce((o, k) => ({ ...o, [k]: outRows.reduce((t, r) => t + (r[k] || 0), 0) }), {});
      const classified = OUTCOME_KEYS.reduce((t, k) => t + outTotals[k], 0);
      const outcomePoint = classified ? OUTCOME_KEYS.map((k) => `${OUTCOME_LABELS[k].toLowerCase()} ${pct(outTotals[k] / classified)}`).join(", ") : null;
      const forecastSections = explainModel(model, categoryLabel, scenarioRef.current);
      const ev = model?.evaluation;
      await (await import("@/lib/dashboardPdf")).buildDashboardPdf({
        title: "Employment Tribunal data report",
        subtitle: "Claims, outcomes and compensation in Employment Tribunal decisions published on GOV.UK, with a forecasting model trained on past outcomes.",
        filterLabel: label,
        computedAt: data.computed_at,
        coverage: `Covers ${nf.format(loaded)} decisions analysed${govuk ? ` of ${nf.format(govuk)} published on GOV.UK` : ""}${s.first_date ? `, decided ${formatDate(s.first_date, { month: "short", year: "numeric" })} to ${formatDate(s.last_date, { month: "short", year: "numeric" })}` : ""}.${govuk && loaded < govuk * 0.97 ? " The archive is still loading, so earlier years are incomplete." : ""}`,
        kpis: [
          { label: "Decisions on GOV.UK", value: nf.format(govuk || loaded), sub: "England & Wales and Scotland" },
          { label: "Analysed", value: nf.format(loaded), sub: `${nf.format(s.unknown || 0)} with no clear result` },
          { label: "Claimant success at hearing", value: pct(success / Math.max(1, success + (s.lost || 0))), sub: "won or partly won, of claims decided" },
          { label: "Median award", value: gbp(q.all?.p50), sub: `${nf.format(q.all?.n || 0)} awards found` },
          { label: "Total awarded", value: gbp(s.awards_total, true), sub: "sum of awards found" },
          { label: "Forecast model", value: ev?.auc != null ? `AUC ${ev.auc.toFixed(2)}` : model?.ready ? "trained" : "not ready", sub: ev ? `tested on ${nf.format(ev.testN)} unseen decisions` : "logistic regression" },
        ],
        sections: [
          { heading: "Claims by type and year", charts: [
            { node: node("chart-claims-heatmap"), title: "Claims brought per year, by type", points: [`Most common claim types: ${topCats}.`, "A decision can include several claim types, so these counts add up to more than the number of decisions."] },
            { node: node("chart-volume"), title: "Decisions per year", points: [busiest ? `Busiest complete year among those analysed: ${busiest} (${nf.format(vol[busiest] || 0)} decisions).` : null, `Scotland accounts for ${pct(scot)} of the decisions analysed.`].filter(Boolean) },
          ] },
          { heading: `How claims ended${cat ? `: ${label}` : ""}`, charts: [
            { node: node("chart-outcomes"), title: "How claims ended, by year", points: [outcomePoint && `Of ${nf.format(classified)} classified decisions: ${outcomePoint}.`, decided ? `Where the tribunal decided the claim, the claimant succeeded at least in part in ${pct((scoped.won + scoped.partly) / decided)}.` : null].filter(Boolean) },
          ] },
          { heading: `Compensation${cat ? `: ${label}` : ""}`, charts: [
            { node: node("chart-award-hist"), title: "Size of awards", points: qs ? [`${nf.format(qs.n)} awards: median ${gbp(qs.p50)}; half fall between ${gbp(qs.p25)} and ${gbp(qs.p75)}; one in ten is above ${gbp(qs.p90)}. Mean ${gbp(qs.mean)}, pulled up by a few very large awards.`] : [] },
            { node: node("chart-award-year"), title: "Median award by year", points: [] },
            { node: node("chart-award-cat"), title: "Median award by claim type", points: [] },
            { node: node("table-top-awards"), title: "Largest awards", points: [] },
          ] },
        ],
        model: forecastSections,
        modelCharts: model?.ready ? [
          { node: node("forecast-result"), title: "Forecast for the example claim", points: scenarioRef.current ? [`Example claim: ${scenarioRef.current.description}.`] : [] },
          { node: node("chart-odds"), title: "What the model learned", points: ["Bars show each input's weight on the odds scale: right of the line raises the chance of success, left lowers it."] },
          { node: node("chart-calibration"), title: "How well it forecasts", points: [] },
        ] : [],
        caveats: CAVEATS,
        onProgress: (p) => setReport({ progress: p }),
      });
      setReport(null);
    } catch (e) {
      console.error(e);
      setReport({ error: "The report could not be created. Please try again." });
    }
  }

  return (
    <div className="min-h-screen bg-slate-50">
      <Nav />
      <div className="border-b border-slate-200 bg-stone-50">
        <div className="mx-auto max-w-7xl px-6 pb-8 pt-10">
          <div className="text-xs font-medium uppercase tracking-[0.2em] text-slate-500">Case law · Data</div>
          <div className="flex flex-wrap items-end justify-between gap-4">
            <h1 className="mt-1 font-serif text-4xl font-semibold tracking-tight text-slate-900 sm:text-5xl">Employment Tribunal data</h1>
            {data && (
              <div className="flex flex-col items-end gap-1">
                <button onClick={downloadReport} disabled={!!report && !report.error} data-testid="download-report"
                  className="inline-flex h-10 items-center gap-2 rounded-md bg-green-800 px-4 text-sm font-medium text-white hover:bg-green-900 focus:outline-none focus:ring-2 focus:ring-green-800/40 disabled:opacity-70">
                  {report && !report.error ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
                  {report && !report.error ? `Preparing report… ${Math.round((report.progress || 0) * 100)}%` : "Download report (PDF)"}
                </button>
                <span className="text-[11px] text-slate-500">{report?.error || `Charts, key figures and how the forecast works${cat ? ` · ${categoryLabel(cat)}` : ""}`}</span>
              </div>
            )}
          </div>
          <p className="mt-3 max-w-3xl text-slate-600">
            What GOV.UK's published first-instance decisions show about the claims people bring, how they end and what tribunals award, with a forecasting model trained on past outcomes.
          </p>
          {data && govuk > 0 && loaded < govuk * 0.97 && (
            <div className="mt-5 max-w-3xl rounded-lg border border-slate-200 bg-white p-4" data-testid="coverage-banner">
              <div className="flex items-center justify-between text-sm">
                <span className="font-medium text-slate-800">Loading the archive: {nf.format(loaded)} of {nf.format(govuk)} decisions analysed</span>
                <span className="tabular-nums text-slate-500">{pct(loaded / govuk)}</span>
              </div>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-100"><div className="h-full bg-green-800" style={{ width: pct(loaded / govuk, 1) }} /></div>
              <p className="mt-2 text-xs text-slate-500">Every decision is read once and summarised. Figures below cover the decisions analysed so far{s.first_date ? ` (decided ${formatDate(s.first_date, { month: "short", year: "numeric" })} to ${formatDate(s.last_date, { month: "short", year: "numeric" })})` : ""} and update daily.</p>
            </div>
          )}
        </div>
      </div>

      <main className="mx-auto max-w-7xl space-y-10 px-6 py-8">
        {error && <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">{error}</div>}
        {!data && !error && <div className="text-sm text-slate-500">Loading…</div>}
        {data && (
          <>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
              <Tile label="Decisions on GOV.UK" value={nf.format(govuk || loaded)} sub="England & Wales and Scotland" testid="tile-total" />
              <Tile label="Analysed" value={nf.format(loaded)} sub={`${nf.format(s.unknown || 0)} with no clear result`} testid="tile-analysed" />
              <Tile label="Claimant success at hearing" value={pct(((s.won || 0) + (s.partly_won || 0)) / Math.max(1, (s.won || 0) + (s.partly_won || 0) + (s.lost || 0)))} sub="won or partly won, of claims decided" testid="tile-success" />
              <Tile label="Median award" value={gbp(q.all?.p50)} sub={`${nf.format(q.all?.n || 0)} awards found`} />
              <Tile label="Total awarded" value={gbp(s.awards_total, true)} sub="sum of awards found" />
            </div>

            <div className="grid gap-6 lg:grid-cols-[1.6fr_1fr]">
              <Heatmap catYear={data.cat_year} years={years} onPick={(c) => { setCat(c); document.getElementById("focus")?.scrollIntoView({ behavior: "smooth" }); }} selected={cat} />
              <VolumeChart yearRows={data.year} years={years} />
            </div>

            {/* one filter row; it scopes everything below */}
            <div id="focus" className="sticky top-16 z-30 -mx-6 scroll-mt-16 border-y border-slate-200 bg-slate-50/95 px-6 py-3 backdrop-blur" data-testid="filter-row">
              <div className="flex flex-wrap items-center gap-3">
                <label htmlFor="cat" className="text-sm font-medium text-slate-700">Claim type</label>
                <select id="cat" value={cat} onChange={(e) => setCat(e.target.value)} data-testid="filter-category"
                  className="h-9 min-w-[16rem] rounded-md border border-slate-300 bg-white px-2 text-sm focus:border-green-800 focus:outline-none focus:ring-2 focus:ring-green-800/30">
                  <option value="">All claim types</option>
                  {catTotals.map(([c, n]) => <option key={c} value={c}>{categoryLabel(c)} ({nf.format(n)})</option>)}
                </select>
                {cat && <button onClick={() => setCat("")} className="text-sm text-slate-600 underline hover:text-slate-900">Clear</button>}
                <span className="ml-auto text-xs text-slate-500">{cat ? `${nf.format(scoped.total)} decisions · claimant succeeded in ${pct((scoped.won + scoped.partly) / Math.max(1, decided))} of those decided` : "Showing all claim types"}</span>
              </div>
            </div>

            <OutcomesChart rows={outRows} label={cat ? categoryLabel(cat) : ""} />

            <section>
              <h2 className="mb-4 font-serif text-2xl font-semibold text-slate-900">Compensation{cat ? `: ${categoryLabel(cat)}` : ""}</h2>
              <Compensation data={data} cat={cat} q={q} />
            </section>

            <section>
              <div className="mb-4 flex items-center gap-2">
                <Sparkles className="h-5 w-5 text-green-800" />
                <h2 className="font-serif text-2xl font-semibold text-slate-900">Forecast an outcome</h2>
              </div>
              <Forecast model={model} cat={cat} scenarioRef={scenarioRef} />
            </section>

            <section className="rounded-lg border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900" data-testid="caveats">
              <div className="flex items-center gap-2 font-semibold"><AlertTriangle className="h-4 w-4" /> How to read these figures</div>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-[13px] leading-relaxed">
                {CAVEATS.map((c) => <li key={c}>{c}</li>)}
              </ul>
              <p className="mt-3 flex items-center gap-1.5 text-xs"><Info className="h-3.5 w-3.5" /> Data updated {data.computed_at ? formatDate(data.computed_at.slice(0, 10)) : "daily"} · Contains public sector information licensed under the Open Government Licence v3.0. <Link to="/decisions" className="inline-flex items-center gap-0.5 underline">Search the decisions <ArrowUpRight className="h-3 w-3" /></Link></p>
            </section>
          </>
        )}
      </main>
    </div>
  );
}
