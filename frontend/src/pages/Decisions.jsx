import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import {
  Search, X, Landmark, RefreshCw, ChevronLeft, ChevronRight, Gavel, CalendarDays,
  SlidersHorizontal, ArrowUpRight, Info,
} from "lucide-react";
import { api, CASE_LAW_ONLY } from "@/lib/api";
import { Nav } from "@/components/Nav";
import { cn } from "@/lib/utils";
import {
  categoryLabel, countryLabel, formatDate, nf, queryTerms, termsRegex, splitHits, timeAgo, COUNTRIES,
} from "@/lib/tribunal";
import { OUTCOME_COLORS, OUTCOME_LABELS, gbp } from "@/lib/insights";
import { CompanyInput, CompanyProfile } from "@/components/CompanySearch";

const PAGE_SIZE = 20;
const DATE_PRESETS = [
  { id: "12m", label: "Last 12 months", from: () => isoDaysAgo(365) },
  { id: "3y", label: "Last 3 years", from: () => isoDaysAgo(365 * 3) },
];

function isoDaysAgo(n) {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
}

const Highlight = ({ text, re }) => (
  <>
    {splitHits(text, re).map((s, i) =>
      s.hit ? <mark key={i} className="rounded-sm bg-amber-100 px-0.5 text-slate-900">{s.text}</mark> : <span key={i}>{s.text}</span>
    )}
  </>
);

const Chip = ({ children, onRemove, testid }) => (
  <span className="inline-flex items-center gap-1 rounded-full border border-slate-300 bg-white py-1 pl-3 pr-1.5 text-xs font-medium text-slate-700">
    {children}
    <button onClick={onRemove} data-testid={testid} aria-label="Remove filter"
      className="rounded-full p-0.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 focus:outline-none focus:ring-2 focus:ring-green-800">
      <X className="h-3 w-3" />
    </button>
  </span>
);

const FilterLabel = ({ children }) => (
  <div className="mb-2.5 text-[11px] font-medium uppercase tracking-[0.18em] text-slate-500">{children}</div>
);

function Parties({ d, re }) {
  if (d.claimant && d.respondent) {
    return (
      <>
        <Highlight text={d.claimant} re={re} />
        <span className="mx-1.5 font-serif text-lg italic font-normal text-slate-400">v</span>
        <Highlight text={d.respondent} re={re} />
      </>
    );
  }
  return <Highlight text={d.title} re={re} />;
}

function ResultCard({ d, re, q, onCategory }) {
  const cats = d.categories || [];
  return (
    <article data-testid={`decision-card-${d.slug}`}
      className="group relative rounded-lg border border-slate-200 bg-white p-5 transition-colors duration-200 hover:border-slate-400">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-slate-500">
        {(d.case_numbers || []).slice(0, 2).map((c) => (
          <span key={c} className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-medium text-slate-700">{c}</span>
        ))}
        {(d.case_numbers || []).length > 2 && <span className="font-mono text-[11px]">+{d.case_numbers.length - 2}</span>}
        <span className="inline-flex items-center gap-1">
          <Landmark className="h-3 w-3" /> {countryLabel(d.country)}
        </span>
        {d.judge && <span className="inline-flex items-center gap-1"><Gavel className="h-3 w-3" /> EJ {d.judge}</span>}
        <span className="ml-auto inline-flex items-center gap-1 tabular-nums text-slate-600">
          <CalendarDays className="h-3 w-3" /> {formatDate(d.decision_date)}
        </span>
      </div>

      <h3 className="mt-2.5 text-[17px] font-semibold leading-snug text-slate-900">
        <Link to={`/decisions/${d.slug}`} state={{ from: "search", q }} data-testid={`decision-link-${d.slug}`}
          className="after:absolute after:inset-0 after:content-[''] focus:outline-none group-hover:text-green-900 focus-visible:underline">
          <Parties d={d} re={re} />
        </Link>
      </h3>

      {(d.outcome || d.award) && (
        <div className="mt-2 flex flex-wrap items-center gap-2" data-testid={`card-outcome-${d.slug}`}>
          {d.outcome && (
            <span className="inline-flex items-center gap-1.5 rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[11px] font-medium text-slate-700">
              <span className="inline-block h-2 w-2 rounded-sm" style={{ background: OUTCOME_COLORS[d.outcome] }} />{OUTCOME_LABELS[d.outcome] || d.outcome}
            </span>
          )}
          {d.award && <span className="rounded bg-slate-900 px-1.5 py-0.5 text-[11px] font-semibold text-white">{gbp(d.award)} awarded</span>}
        </div>
      )}
      {d.snippet && (
        <p className="mt-2 text-sm leading-relaxed text-slate-600"><Highlight text={d.snippet} re={re} /></p>
      )}
      {!d.snippet && d.detail_fetched === false && (
        <p className="mt-2 text-xs italic text-slate-400">{CASE_LAW_ONLY ? "Not yet indexed for full-text search. Open to read the decision." : "Full text not downloaded yet."}</p>
      )}

      {cats.length > 0 && (
        <div className="relative z-10 mt-3 flex flex-wrap gap-1.5">
          {cats.slice(0, 4).map((c) => (
            <button key={c} onClick={() => onCategory(c)} data-testid={`card-category-${c}`}
              className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-600 transition-colors hover:border-green-700 hover:bg-green-50 hover:text-green-900 focus:outline-none focus:ring-2 focus:ring-green-800">
              {categoryLabel(c)}
            </button>
          ))}
          {cats.length > 4 && <span className="px-1 py-0.5 text-[11px] text-slate-400">+{cats.length - 4} more</span>}
        </div>
      )}
    </article>
  );
}

function SkeletonCard() {
  return (
    <div className="animate-pulse rounded-lg border border-slate-200 bg-white p-5">
      <div className="h-3 w-40 rounded bg-slate-100" />
      <div className="mt-3 h-5 w-3/4 rounded bg-slate-200" />
      <div className="mt-3 h-3 w-full rounded bg-slate-100" />
      <div className="mt-1.5 h-3 w-5/6 rounded bg-slate-100" />
    </div>
  );
}

function Pager({ page, pages, onPage }) {
  if (pages <= 1) return null;
  const nums = [];
  const lo = Math.max(1, Math.min(page - 2, pages - 4));
  for (let p = lo; p <= Math.min(pages, lo + 4); p += 1) nums.push(p);
  const btn = "inline-flex h-9 min-w-9 items-center justify-center rounded-md border px-3 text-sm font-medium transition-colors focus:outline-none focus:ring-2 focus:ring-green-800 disabled:pointer-events-none disabled:opacity-40";
  return (
    <nav className="mt-8 flex items-center justify-between" aria-label="Pagination">
      <button className={cn(btn, "border-slate-200 bg-white text-slate-700 hover:border-slate-400")} disabled={page <= 1}
        onClick={() => onPage(page - 1)} data-testid="page-prev"><ChevronLeft className="mr-1 h-4 w-4" /> Previous</button>
      <div className="hidden items-center gap-1 sm:flex">
        {nums.map((p) => (
          <button key={p} onClick={() => onPage(p)} data-testid={`page-${p}`} aria-current={p === page ? "page" : undefined}
            className={cn(btn, p === page ? "border-slate-900 bg-slate-900 text-white" : "border-transparent text-slate-600 hover:bg-slate-100")}>{p}</button>
        ))}
        {nums[nums.length - 1] < pages && <span className="px-2 text-sm tabular-nums text-slate-400">of {nf.format(pages)}</span>}
      </div>
      <button className={cn(btn, "border-slate-200 bg-white text-slate-700 hover:border-slate-400")} disabled={page >= pages}
        onClick={() => onPage(page + 1)} data-testid="page-next">Next <ChevronRight className="ml-1 h-4 w-4" /></button>
    </nav>
  );
}

function SyncPanel({ stats, onSynced }) {
  const [status, setStatus] = useState(null);
  const timer = useRef(null);

  const poll = useCallback(async () => {
    try {
      const { data } = await api.get("/tribunal-decisions/sync");
      setStatus(data);
      if (data.running) timer.current = setTimeout(poll, 2500);
      else if (data.result || data.error) onSynced(data);
    } catch { /* ignore */ }
  }, [onSynced]);

  useEffect(() => { api.get("/tribunal-decisions/sync").then(({ data }) => { setStatus(data); if (data.running) poll(); }).catch(() => {}); return () => clearTimeout(timer.current); }, [poll]);

  const start = async () => {
    try {
      await api.post("/tribunal-decisions/sync");
      toast.success("Checking GOV.UK for new decisions…");
      setStatus({ running: true });
      timer.current = setTimeout(poll, 1500);
    } catch (e) {
      toast.error(e?.response?.status === 409 ? "An update is already running." : "Could not start the update.");
    }
  };

  const running = status?.running;
  const p = status?.progress;
  const last = stats?.state?.last_daily?.finished_at || stats?.state?.last_run?.finished_at;
  let line = last ? `New decisions checked ${timeAgo(last)}` : "Updated every morning";
  if (running) {
    line = p?.phase === "detail" ? (p.done != null ? `Downloading decisions ${nf.format(p.done || 0)} / ${nf.format(p.remaining || 0)}` : "Downloading full text…")
      : p?.phase === "list" ? `Listing ${p.window}…` : "Starting…";
  }
  const pct = running && p?.phase === "detail" && p.remaining && p.done != null ? Math.min(100, Math.round((p.done / p.remaining) * 100)) : null;
  const archive = stats?.archive;
  const backfillLine = archive && !archive.done
    ? `Reading the archive for the data dashboard: ${nf.format(archive.loaded || 0)} older decisions so far.` : null;

  return (
    <div className="w-full rounded-lg border border-slate-200 bg-white p-4 sm:w-72" data-testid="sync-panel">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[11px] font-medium uppercase tracking-[0.18em] text-slate-500">Source · GOV.UK</div>
          <div className="mt-0.5 truncate text-sm text-slate-700" data-testid="sync-status-line">{line}</div>
        </div>
        <button onClick={start} disabled={running} data-testid="sync-btn" title="Check GOV.UK for new decisions"
          className="inline-flex h-9 items-center gap-1.5 rounded-md border border-slate-300 px-3 text-sm font-medium text-slate-700 transition-colors hover:border-slate-500 hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-green-800 disabled:opacity-60">
          <RefreshCw className={cn("h-3.5 w-3.5", running && "animate-spin")} /> {running ? "Updating" : "Update"}
        </button>
      </div>
      {pct !== null && (
        <div className="mt-3 h-1 overflow-hidden rounded-full bg-slate-100"><div className="h-full bg-green-800 transition-[width] duration-500" style={{ width: `${pct}%` }} /></div>
      )}
      {stats && stats.pending_details > 0 && !running && (
        <div className="mt-2 text-xs text-slate-500">{nf.format(stats.pending_details)} recent decisions waiting to be read.</div>
      )}
      {backfillLine && !running && <div className="mt-1 text-xs text-slate-500" data-testid="backfill-line">{backfillLine}</div>}
    </div>
  );
}

export default function Decisions() {
  const [params, setParams] = useSearchParams();
  const q = params.get("q") || "";
  const country = params.get("country") || "";
  const judge = params.get("judge") || "";
  const company = params.get("company") || "";
  const from = params.get("from") || "";
  const to = params.get("to") || "";
  const cats = useMemo(() => (params.get("category") || "").split(",").filter(Boolean), [params]);
  const page = Math.max(1, parseInt(params.get("page") || "1", 10));
  const scope = params.get("scope") === "text" || judge ? "text" : "all";

  const [draft, setDraft] = useState(q);
  const [judgeDraft, setJudgeDraft] = useState(judge);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [stats, setStats] = useState(null);
  // FULLTEXT_DAYS=0 on the Worker (Workers Paid): every judgment is searchable, not just the last year.
  const fullAll = stats?.fulltext_days === 0;
  const [catFilter, setCatFilter] = useState("");
  const [showAllCats, setShowAllCats] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const topRef = useRef(null);

  useEffect(() => { document.title = "Employment Tribunal decisions · Case law"; }, []);
  useEffect(() => setDraft(q), [q]);
  useEffect(() => setJudgeDraft(judge), [judge]);

  const update = useCallback((patch, keepPage = false) => {
    const next = new URLSearchParams(params);
    Object.entries(patch).forEach(([k, v]) => {
      if (v === undefined || v === null || v === "" || (Array.isArray(v) && !v.length)) next.delete(k);
      else next.set(k, Array.isArray(v) ? v.join(",") : String(v));
    });
    if (!keepPage) next.delete("page");
    setParams(next);
  }, [params, setParams]);

  const loadStats = useCallback(() => api.get("/tribunal-decisions/stats").then(({ data }) => setStats(data)).catch(() => {}), []);
  useEffect(() => { loadStats(); }, [loadStats]);

  useEffect(() => {
    let live = true;
    setLoading(true);
    setError(null);
    api.get("/tribunal-decisions", {
      params: {
        q: q || undefined, country: country || undefined, judge: judge || undefined, company: company || undefined,
        category: cats.length ? cats.join(",") : undefined,
        decided_from: from || undefined, decided_to: to || undefined, page, page_size: PAGE_SIZE,
        scope: scope === "text" ? "text" : undefined,
      },
    }).then(({ data }) => { if (live) setData(data); })
      .catch((e) => { if (live) setError(e?.response?.data?.detail || "Search failed. Please try again in a moment."); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [q, country, judge, company, cats, from, to, page, scope]);

  const re = useMemo(() => termsRegex(queryTerms(q)), [q]);
  const toggleCat = (c) => update({ category: cats.includes(c) ? cats.filter((x) => x !== c) : [...cats, c] });
  const onSynced = useCallback((s) => {
    loadStats();
    if (s.error) toast.error(`Update failed: ${s.error}`);
    else if (s.result) toast.success(`Update finished: ${nf.format(s.result.new || 0)} new decisions`);
  }, [loadStats]);

  const submit = (e) => { e.preventDefault(); update({ q: draft.trim() }); };
  const goPage = (p) => { update({ page: p }, true); topRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }); };

  const allCats = stats?.by_category || [];
  const visibleCats = allCats
    .filter((c) => !catFilter || categoryLabel(c.category).toLowerCase().includes(catFilter.toLowerCase()))
    .slice(0, showAllCats || catFilter ? undefined : 10);
  const activePreset = DATE_PRESETS.find((p) => from && p.from() === from && !to);
  const hasFilters = !!(q || country || judge || company || from || to || cats.length);
  const total = data?.total ?? 0;
  const pages = Math.ceil(total / PAGE_SIZE);
  const empty = stats && stats.total === 0;

  const filters = (
    <div className="space-y-7">
      <section>
        <FilterLabel>Jurisdiction</FilterLabel>
        <div className="grid grid-cols-3 rounded-md border border-slate-200 bg-white p-0.5 text-xs font-medium" role="radiogroup">
          {[["", "All"], ...Object.entries(COUNTRIES).map(([k, v]) => [k, v.short])].map(([k, label]) => (
            <button key={k || "all"} role="radio" aria-checked={country === k} onClick={() => update({ country: k })} data-testid={`filter-country-${k || "all"}`}
              title={k ? countryLabel(k) : "All jurisdictions"}
              className={cn("rounded px-2 py-1.5 transition-colors focus:outline-none focus:ring-2 focus:ring-green-800",
                country === k ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100")}>
              {label}
            </button>
          ))}
        </div>
        {stats?.by_country && (
          <div className="mt-2 flex justify-between text-[11px] tabular-nums text-slate-400">
            {Object.keys(COUNTRIES).map((k) => <span key={k}>{COUNTRIES[k].short} {nf.format(stats.by_country[k] || 0)}</span>)}
          </div>
        )}
      </section>

      <section>
        <FilterLabel>Decision date</FilterLabel>
        <div className="flex flex-wrap gap-1.5">
          {DATE_PRESETS.map((p) => (
            <button key={p.id} onClick={() => update(activePreset?.id === p.id ? { from: "", to: "" } : { from: p.from(), to: "" })}
              data-testid={`date-preset-${p.id}`}
              className={cn("rounded-full border px-2.5 py-1 text-xs font-medium transition-colors focus:outline-none focus:ring-2 focus:ring-green-800",
                activePreset?.id === p.id ? "border-slate-900 bg-slate-900 text-white" : "border-slate-200 bg-white text-slate-600 hover:border-slate-400")}>
              {p.label}
            </button>
          ))}
        </div>
        <div className="mt-2.5 grid grid-cols-2 gap-2">
          <label className="text-[11px] text-slate-500">From
            <input type="date" value={from} max={to || undefined} onChange={(e) => update({ from: e.target.value })} data-testid="filter-from"
              className="mt-1 block w-full rounded-md border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-800 focus:border-green-800 focus:outline-none focus:ring-1 focus:ring-green-800" />
          </label>
          <label className="text-[11px] text-slate-500">To
            <input type="date" value={to} min={from || undefined} onChange={(e) => update({ to: e.target.value })} data-testid="filter-to"
              className="mt-1 block w-full rounded-md border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-800 focus:border-green-800 focus:outline-none focus:ring-1 focus:ring-green-800" />
          </label>
        </div>
      </section>

      <section>
        <FilterLabel>Employment Judge</FilterLabel>
        <form onSubmit={(e) => { e.preventDefault(); update({ judge: judgeDraft.trim() }); }} className="relative">
          <Gavel className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input value={judgeDraft} onChange={(e) => setJudgeDraft(e.target.value)} onBlur={() => judgeDraft.trim() !== judge && update({ judge: judgeDraft.trim() })}
            placeholder="Surname, e.g. Maidment" data-testid="filter-judge"
            className="w-full rounded-md border border-slate-200 bg-white py-1.5 pl-8 pr-2 text-sm text-slate-800 placeholder:text-slate-400 focus:border-green-800 focus:outline-none focus:ring-1 focus:ring-green-800" />
        </form>
      </section>

      <section>
        <FilterLabel>Claim type</FilterLabel>
        <input value={catFilter} onChange={(e) => setCatFilter(e.target.value)} placeholder="Filter categories…" data-testid="filter-category-search"
          className="mb-2 w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-sm placeholder:text-slate-400 focus:border-green-800 focus:outline-none focus:ring-1 focus:ring-green-800" />
        <ul className="space-y-0.5">
          {visibleCats.map((c) => {
            const on = cats.includes(c.category);
            const max = allCats[0]?.count || 1;
            return (
              <li key={c.category}>
                <button onClick={() => toggleCat(c.category)} data-testid={`filter-category-${c.category}`} aria-pressed={on}
                  className={cn("group relative flex w-full items-center gap-2 overflow-hidden rounded px-2 py-1.5 text-left text-[13px] transition-colors focus:outline-none focus:ring-2 focus:ring-green-800",
                    on ? "bg-green-50 text-green-900" : "text-slate-700 hover:bg-slate-100")}>
                  <span aria-hidden className={cn("absolute inset-y-0 left-0 opacity-60", on ? "bg-green-100" : "bg-slate-100/70")} style={{ width: `${(c.count / max) * 100}%` }} />
                  <span className={cn("relative flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-sm border", on ? "border-green-800 bg-green-800" : "border-slate-300 bg-white")}>
                    {on && <svg viewBox="0 0 12 12" className="h-2.5 w-2.5 text-white"><path d="M2.5 6.2 5 8.5l4.5-5" fill="none" stroke="currentColor" strokeWidth="1.8" /></svg>}
                  </span>
                  <span className="relative min-w-0 flex-1 truncate">{categoryLabel(c.category)}</span>
                  <span className="relative tabular-nums text-[11px] text-slate-400">{nf.format(c.count)}</span>
                </button>
              </li>
            );
          })}
        </ul>
        {!catFilter && allCats.length > 10 && (
          <button onClick={() => setShowAllCats((v) => !v)} data-testid="toggle-all-categories"
            className="mt-2 text-xs font-medium text-green-800 hover:underline focus:outline-none focus:ring-2 focus:ring-green-800">
            {showAllCats ? "Show fewer" : `Show all ${allCats.length}`}
          </button>
        )}
      </section>
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-50">
      <Nav />

      {/* masthead */}
      <div className="border-b border-slate-200 bg-stone-50">
        <div className="mx-auto max-w-7xl px-6 pb-8 pt-10">
          <div className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
            <div className="max-w-3xl">
              <div className="text-xs font-medium uppercase tracking-[0.2em] text-slate-500">Case law</div>
              <h1 className="mt-1 font-serif text-4xl font-semibold tracking-tight text-slate-900 sm:text-5xl">Employment Tribunal decisions</h1>
              <p className="mt-3 text-slate-600">
                {stats ? <><span className="font-semibold tabular-nums text-slate-900" data-testid="total-decisions">{nf.format(stats.total)}</span> first-instance decisions</> : "First-instance decisions"}
                {" "}from England &amp; Wales and Scotland, published on GOV.UK. Search every decision by party, company, case number, claim type or date, or search inside {fullAll ? "every judgment" : "the judgments from the last 12 months"}.
              </p>
            </div>
            <SyncPanel stats={stats} onSynced={onSynced} />
          </div>

          <form onSubmit={submit} className="relative mt-7" data-testid="decision-search-form">
            <Search className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400" />
            <input value={draft} onChange={(e) => setDraft(e.target.value)} data-testid="decision-search-input"
              placeholder={scope === "text" ? 'Words in the judgment, e.g. "selection pool" redundancy' : "A party, case number or subject, e.g. Tesco, 2203456/2024, redundancy"}
              className="h-14 w-full rounded-lg border border-slate-300 bg-white pl-12 pr-36 text-base text-slate-900 placeholder:text-slate-400 focus:border-green-800 focus:outline-none focus:ring-2 focus:ring-green-800/30" />
            {draft && (
              <button type="button" onClick={() => { setDraft(""); update({ q: "" }); }} data-testid="clear-search" aria-label="Clear search"
                className="absolute right-28 top-1/2 -translate-y-1/2 rounded p-1 text-slate-400 transition-colors hover:text-slate-700 focus:outline-none focus:ring-2 focus:ring-green-800">
                <X className="h-4 w-4" />
              </button>
            )}
            <button type="submit" data-testid="decision-search-btn"
              className="absolute right-2 top-1/2 h-10 -translate-y-1/2 rounded-md bg-green-800 px-5 text-sm font-medium text-white transition-colors hover:bg-green-900 focus:outline-none focus:ring-2 focus:ring-green-800 focus:ring-offset-2">
              Search
            </button>
          </form>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <div className="inline-flex rounded-md border border-slate-300 bg-white p-0.5 text-xs font-medium" role="radiogroup" aria-label="What to search" data-testid="search-scope">
              {[["all", `All decisions${stats?.total ? ` (${nf.format(stats.total)})` : ""}`], ["text", fullAll ? "Inside judgments" : "Inside judgments (last 12 months)"]].map(([k, label]) => (
                <button key={k} role="radio" aria-checked={scope === k} disabled={!!judge && k === "all"} onClick={() => update({ scope: k === "text" ? "text" : "" })} data-testid={`scope-${k}`}
                  className={cn("rounded px-3 py-1.5 transition-colors focus:outline-none focus:ring-2 focus:ring-green-800 disabled:opacity-50", scope === k ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100")}>
                  {label}
                </button>
              ))}
            </div>
            <CompanyInput value={company} onSelect={(name) => update({ company: name })} className="w-full sm:ml-auto sm:w-80" />
          </div>
          <p className="mt-2 hidden items-center gap-1.5 text-xs text-slate-500 sm:flex">
            <Info className="h-3.5 w-3.5" /> Use quotes for exact phrases and a minus sign to exclude a word, e.g. <code className="rounded bg-white px-1 text-slate-700">"unfair dismissal" -redundancy</code>
          </p>
          {company ? (
            <p className="mt-1 text-xs text-slate-500" data-testid="coverage-note">
              Showing decisions where {company} is a respondent (the employer), from all {stats?.total ? nf.format(stats.total) : ""} decisions{q ? `, also matching “${q}” anywhere in the judgment` : ""}.
            </p>
          ) : scope === "all" ? (
            <p className="mt-1 text-xs text-slate-500" data-testid="coverage-note">
              Searching GOV.UK's index of every published decision: titles, parties, case numbers and claim types. Every decision opens in full.
            </p>
          ) : (
            <p className="mt-1 text-xs text-slate-500" data-testid="coverage-note">
              Searching the full text of {stats?.with_text ? nf.format(stats.with_text) : "recent"} judgments{fullAll ? "" : " from the last 12 months"}{stats?.pending_details ? ` (${nf.format(stats.pending_details)} more being read)` : ""}.
            </p>
          )}
        </div>
      </div>

      <main ref={topRef} className="mx-auto grid max-w-7xl scroll-mt-20 gap-8 px-6 py-8 lg:grid-cols-[16rem_1fr]">
        {/* filters */}
        <aside>
          <button onClick={() => setFiltersOpen((v) => !v)} data-testid="toggle-filters"
            className="mb-4 inline-flex items-center gap-2 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 lg:hidden">
            <SlidersHorizontal className="h-4 w-4" /> {filtersOpen ? "Hide filters" : "Filters"}
          </button>
          <div className={cn("lg:sticky lg:top-24 lg:block lg:max-h-[calc(100vh-7rem)] lg:overflow-y-auto lg:pr-2", !filtersOpen && "hidden")}>
            {filters}
          </div>
        </aside>

        {/* results */}
        <section aria-live="polite">
          <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-4">
            <div className="mr-2 text-sm text-slate-600" data-testid="result-count">
              {loading ? "Searching…" : <><span className="font-semibold tabular-nums text-slate-900">{nf.format(total)}{data?.total_capped ? "+" : ""}</span> {total === 1 ? "decision" : "decisions"}</>}
              {!loading && <span className="text-slate-400"> · {q ? "most relevant first" : "newest decision first"}</span>}
            </div>
            {q && <Chip onRemove={() => update({ q: "" })} testid="chip-remove-q">“{q}”</Chip>}
            {country && <Chip onRemove={() => update({ country: "" })} testid="chip-remove-country">{countryLabel(country)}</Chip>}
            {judge && <Chip onRemove={() => update({ judge: "" })} testid="chip-remove-judge">EJ {judge}</Chip>}
            {company && <Chip onRemove={() => update({ company: "" })} testid="chip-remove-company">Company: {company}</Chip>}
            {(from || to) && <Chip onRemove={() => update({ from: "", to: "" })} testid="chip-remove-dates">{from ? formatDate(from) : "…"} – {to ? formatDate(to) : "today"}</Chip>}
            {cats.map((c) => <Chip key={c} onRemove={() => toggleCat(c)} testid={`chip-remove-${c}`}>{categoryLabel(c)}</Chip>)}
            {hasFilters && (
              <button onClick={() => setParams(new URLSearchParams())} data-testid="clear-all-filters"
                className="ml-auto text-xs font-medium text-slate-500 underline-offset-2 hover:text-slate-900 hover:underline focus:outline-none focus:ring-2 focus:ring-green-800">
                Clear all
              </button>
            )}
          </div>

          {company && page === 1 && (
            <div className="mt-5">
              <CompanyProfile name={company} cats={cats} onCategory={toggleCat} />
            </div>
          )}

          <div className="mt-5 space-y-3">
            {error && <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-900">{error}</div>}
            {loading && !data && Array.from({ length: 5 }).map((_, i) => <SkeletonCard key={i} />)}
            {!error && data && (
              <div className={cn("space-y-3 transition-opacity duration-200", loading && "opacity-50")}>
                {data.items.map((d) => <ResultCard key={d.slug} d={d} re={re} q={q} onCategory={(c) => !cats.includes(c) && toggleCat(c)} />)}
              </div>
            )}

            {!loading && data && data.items.length === 0 && (
              empty ? (
                <div className="rounded-lg border border-dashed border-slate-300 bg-white p-10" data-testid="empty-dataset">
                  <h2 className="font-serif text-2xl font-semibold text-slate-900">No decisions downloaded yet</h2>
                  {CASE_LAW_ONLY ? (
                    <p className="mt-2 max-w-lg text-sm text-slate-600">
                      The library fills itself from GOV.UK every minute, newest decisions first. Check back in a few minutes, or press <strong>Update</strong> to fetch a batch now.
                    </p>
                  ) : (
                    <>
                      <p className="mt-2 max-w-lg text-sm text-slate-600">
                        Press <strong>Update</strong> to start downloading from GOV.UK. The first full download is about 136,000 decisions and takes a few hours, so it is best run from the server:
                      </p>
                      <pre className="mt-4 overflow-x-auto rounded-md bg-slate-900 px-4 py-3 font-mono text-xs text-slate-100">cd backend &amp;&amp; python tribunal_ingest.py sync --full</pre>
                    </>
                  )}
                </div>
              ) : (
                <div className="rounded-lg border border-slate-200 bg-white p-10 text-center" data-testid="no-results">
                  <h2 className="font-serif text-2xl font-semibold text-slate-900">No matching decisions</h2>
                  <p className="mt-2 text-sm text-slate-600">Try fewer words, remove a filter, or widen the date range.</p>
                  {hasFilters && (
                    <button onClick={() => setParams(new URLSearchParams())} data-testid="no-results-clear"
                      className="mt-4 rounded-full border border-slate-300 px-4 py-1.5 text-sm font-medium text-slate-700 transition-colors hover:border-slate-500">
                      Clear all filters
                    </button>
                  )}
                </div>
              )
            )}
          </div>

          {data && <Pager page={page} pages={pages} onPage={goPage} />}

          <footer className="mt-10 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-4 text-xs text-slate-500">
            <span>Contains public sector information licensed under the{" "}
              <a className="underline underline-offset-2 hover:text-slate-800" href="https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/" target="_blank" rel="noopener noreferrer">Open Government Licence v3.0</a>.
            </span>
            <a href="https://www.gov.uk/employment-tribunal-decisions" target="_blank" rel="noopener noreferrer" data-testid="govuk-finder-link"
              className="inline-flex items-center gap-1 hover:text-slate-800">Browse on GOV.UK <ArrowUpRight className="h-3 w-3" /></a>
          </footer>
        </section>
      </main>
    </div>
  );
}
