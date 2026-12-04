// Every award found in the judgments, ranked from the largest down (or the smallest up), with filters and a CSV
// download. Continues the dashboard's "Largest awards" card.

import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowLeft, ChevronLeft, ChevronRight, Download, ArrowDownWideNarrow, ArrowUpNarrowWide } from "lucide-react";
import { API, api } from "@/lib/api";
import { Nav } from "@/components/Nav";
import { cn } from "@/lib/utils";
import { CATEGORY_LABELS, categoryLabel, countryLabel, formatDate, nf, COUNTRIES } from "@/lib/tribunal";
import { OUTCOME_COLORS, OUTCOME_LABELS, gbp } from "@/lib/insights";
import { CompanyInput } from "@/components/CompanySearch";

const PAGE_SIZE = 50;
const FIRST_YEAR = 2016;
const YEARS = Array.from({ length: new Date().getFullYear() - FIRST_YEAR + 1 }, (_, i) => String(new Date().getFullYear() - i));
const CATS = Object.keys(CATEGORY_LABELS).sort((a, b) => categoryLabel(a).localeCompare(categoryLabel(b)));
const KEYS = ["category", "year", "country", "company", "sort"];

const selectCls = "h-10 rounded-md border border-slate-300 bg-white px-2.5 text-sm text-slate-800 focus:border-green-800 focus:outline-none focus:ring-2 focus:ring-green-800/30";

function Pager({ page, pages, onPage }) {
  if (pages <= 1) return null;
  const btn = "inline-flex h-9 items-center rounded-md border border-slate-200 bg-white px-3 text-sm font-medium text-slate-700 hover:border-slate-400 focus:outline-none focus:ring-2 focus:ring-green-800 disabled:pointer-events-none disabled:opacity-40";
  return (
    <nav className="mt-6 flex items-center justify-between gap-3" aria-label="Pagination">
      <button className={btn} disabled={page <= 1} onClick={() => onPage(page - 1)} data-testid="awards-prev"><ChevronLeft className="mr-1 h-4 w-4" /> Previous</button>
      <label className="flex items-center gap-2 text-sm text-slate-600">
        Page
        <select value={page} onChange={(e) => onPage(Number(e.target.value))} className={cn(selectCls, "h-9")} data-testid="awards-page-select">
          {Array.from({ length: pages }, (_, i) => <option key={i + 1} value={i + 1}>{i + 1}</option>)}
        </select>
        of {nf.format(pages)}
      </label>
      <button className={btn} disabled={page >= pages} onClick={() => onPage(page + 1)} data-testid="awards-next">Next <ChevronRight className="ml-1 h-4 w-4" /></button>
    </nav>
  );
}

export default function Awards() {
  const [params, setParams] = useSearchParams();
  const f = Object.fromEntries(KEYS.map((k) => [k, params.get(k) || ""]));
  const page = Math.max(1, parseInt(params.get("page") || "1", 10) || 1);
  const asc = f.sort === "asc";
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const top = useRef(null);

  useEffect(() => { document.title = "All awards · Employment Tribunal data"; }, []);

  const query = useMemo(() => {
    const q = {};
    KEYS.forEach((k) => { if (f[k]) q[k] = f[k]; });
    return q;
  }, [f.category, f.year, f.country, f.company, f.sort]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    let live = true;
    setLoading(true);
    setError(null);
    api.get("/tribunal-decisions/awards", { params: { ...query, page, page_size: PAGE_SIZE } })
      .then(({ data }) => { if (live) setData(data); })
      .catch((e) => { if (live) setError(e?.response?.data?.detail || "Could not load the awards. Please try again."); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [query, page]);

  const update = (patch, keepPage = false) => {
    const next = new URLSearchParams(params);
    Object.entries(patch).forEach(([k, v]) => (v ? next.set(k, v) : next.delete(k)));
    if (!keepPage) next.delete("page");
    setParams(next);
  };
  const goPage = (p) => { update({ page: String(p) }, true); top.current?.scrollIntoView({ behavior: "smooth", block: "start" }); };

  const total = data?.total ?? 0;
  const pages = Math.ceil(total / PAGE_SIZE);
  const csvHref = `${API}/tribunal-decisions/awards?${new URLSearchParams({ ...query, format: "csv" })}`;
  const filtered = KEYS.some((k) => k !== "sort" && f[k]);

  return (
    <div className="min-h-screen bg-slate-50">
      <Nav />
      <div className="border-b border-slate-200 bg-stone-50">
        <div className="mx-auto max-w-7xl px-6 pb-8 pt-10">
          <Link to={`/tribunal-data${f.category ? `?category=${f.category}` : ""}`} className="inline-flex items-center gap-1.5 text-sm text-slate-600 hover:text-slate-900" data-testid="awards-back">
            <ArrowLeft className="h-4 w-4" /> Employment Tribunal data
          </Link>
          <h1 className="mt-3 font-serif text-4xl font-semibold tracking-tight text-slate-900 sm:text-5xl">All awards</h1>
          <p className="mt-3 max-w-3xl text-slate-600" data-testid="awards-summary">
            Every sum a tribunal ordered to be paid to a claimant, as read from the judgments, ranked {asc ? "from the smallest up" : "from the largest down"}.
            {data && <> <span className="font-semibold tabular-nums text-slate-900">{nf.format(total)}</span> {total === 1 ? "award" : "awards"}{filtered ? " match" : ""}, totalling <span className="font-semibold tabular-nums text-slate-900">{gbp(data.total_awarded, true)}</span>.</>}
          </p>

          <div className="mt-6 flex flex-wrap items-center gap-2" data-testid="awards-filters">
            <select value={f.category} onChange={(e) => update({ category: e.target.value })} className={cn(selectCls, "max-w-[16rem]")} aria-label="Claim type" data-testid="awards-category">
              <option value="">All claim types</option>
              {CATS.map((c) => <option key={c} value={c}>{categoryLabel(c)}</option>)}
            </select>
            <select value={f.year} onChange={(e) => update({ year: e.target.value })} className={selectCls} aria-label="Year of decision" data-testid="awards-year">
              <option value="">All years</option>
              {YEARS.map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
            <select value={f.country} onChange={(e) => update({ country: e.target.value })} className={selectCls} aria-label="Jurisdiction" data-testid="awards-country">
              <option value="">England, Wales &amp; Scotland</option>
              {Object.keys(COUNTRIES).map((k) => <option key={k} value={k}>{countryLabel(k)}</option>)}
            </select>
            <CompanyInput value={f.company} onSelect={(name) => update({ company: name })} className="w-full sm:w-72" />
            <div className="inline-flex rounded-md border border-slate-300 bg-white p-0.5 text-sm font-medium" role="radiogroup" aria-label="Order">
              {[["", "Largest first", ArrowDownWideNarrow], ["asc", "Smallest first", ArrowUpNarrowWide]].map(([k, label, Icon]) => (
                <button key={k || "desc"} role="radio" aria-checked={f.sort === k} onClick={() => update({ sort: k })} data-testid={`awards-sort-${k || "desc"}`}
                  className={cn("inline-flex h-8 items-center gap-1.5 rounded px-2.5 transition-colors focus:outline-none focus:ring-2 focus:ring-green-800",
                    f.sort === k ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100")}>
                  <Icon className="h-3.5 w-3.5" /> {label}
                </button>
              ))}
            </div>
            <a href={csvHref} data-testid="awards-csv" download
              className="inline-flex h-10 items-center gap-2 rounded-md bg-green-800 px-4 text-sm font-medium text-white hover:bg-green-900 focus:outline-none focus:ring-2 focus:ring-green-800/40 sm:ml-auto">
              <Download className="h-4 w-4" /> Download CSV
            </a>
          </div>
          {filtered && (
            <button onClick={() => setParams(new URLSearchParams(f.sort ? { sort: f.sort } : {}))} data-testid="awards-clear"
              className="mt-3 text-xs font-medium text-slate-500 underline-offset-2 hover:text-slate-900 hover:underline">Clear filters</button>
          )}
        </div>
      </div>

      <main ref={top} className="mx-auto max-w-7xl scroll-mt-20 px-6 py-8">
        {error && <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-900">{error}</div>}
        {!error && (
          <div className={cn("overflow-x-auto rounded-lg border border-slate-200 bg-white transition-opacity", loading && "opacity-60")}>
            <table className="w-full text-sm" data-testid="awards-table">
              <thead className="border-b border-slate-200 bg-slate-50 text-left text-[11px] font-medium uppercase tracking-[0.12em] text-slate-500">
                <tr>
                  <th scope="col" className="w-10 px-2 py-3 text-right sm:w-16 sm:px-4">Rank</th>
                  <th scope="col" className="w-24 px-2 py-3 text-right sm:w-28 sm:px-4">Award</th>
                  <th scope="col" className="px-2 py-3 sm:px-4">Case</th>
                  <th scope="col" className="hidden w-40 px-4 py-3 md:table-cell">Outcome</th>
                  <th scope="col" className="hidden w-28 px-4 py-3 text-right sm:table-cell">Decided</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {!data && loading && Array.from({ length: 10 }).map((_, i) => (
                  <tr key={i}><td colSpan={5} className="px-4 py-3"><div className="h-4 animate-pulse rounded bg-slate-100" /></td></tr>
                ))}
                {data?.items.map((x) => (
                  <tr key={x.slug} className="align-top hover:bg-slate-50" data-testid={`award-row-${x.rank}`}>
                    <td className="px-2 py-3 text-right tabular-nums text-slate-500 sm:px-4">{nf.format(x.rank)}</td>
                    <td className="px-2 py-3 text-right font-semibold tabular-nums text-slate-900 sm:px-4">{gbp(x.award)}</td>
                    <td className="break-words px-2 py-3 sm:px-4">
                      <Link to={`/decisions/${x.slug}`} className="font-medium text-slate-800 hover:text-green-900 hover:underline">{x.title}</Link>
                      <div className="mt-0.5 text-xs text-slate-500">
                        {x.categories.slice(0, 3).map(categoryLabel).join(" · ")}{x.categories.length > 3 ? ` · +${x.categories.length - 3}` : ""}
                        <span className="sm:hidden"> · {formatDate(x.decision_date, { month: "short", year: "numeric" })}</span>
                      </div>
                    </td>
                    <td className="hidden px-4 py-3 md:table-cell">
                      {x.outcome && (
                        <span className="inline-flex items-center gap-1.5 text-xs text-slate-700">
                          <span className="inline-block h-2 w-2 rounded-sm" style={{ background: OUTCOME_COLORS[x.outcome] }} />{OUTCOME_LABELS[x.outcome] || x.outcome}
                        </span>
                      )}
                    </td>
                    <td className="hidden px-4 py-3 text-right tabular-nums text-slate-600 sm:table-cell">{formatDate(x.decision_date, { month: "short", year: "numeric" })}</td>
                  </tr>
                ))}
                {data && !data.items.length && (
                  <tr><td colSpan={5} className="px-4 py-12 text-center text-slate-500" data-testid="awards-empty">No awards match these filters.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        )}
        {data && <Pager page={page} pages={pages} onPage={goPage} />}
        <p className="mt-6 max-w-3xl text-xs leading-relaxed text-slate-500">
          Awards are read automatically from the judgments of claims won in full or in part, so some are wrong or missing.
          Very large sums are often equal pay or group claims, or include interest; small ones are often a single head of
          claim such as unpaid holiday pay. Check the judgment before relying on a figure. Source: GOV.UK Employment
          Tribunal decisions, Open Government Licence v3.0.
        </p>
      </main>
    </div>
  );
}
