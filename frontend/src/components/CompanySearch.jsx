// Company search for the decisions page: a name box with suggestions, and a profile of the decisions against
// the chosen employer (outcomes, awards, years, claim types).

import { useEffect, useId, useRef, useState } from "react";
import { Building2, X } from "lucide-react";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { categoryLabel, formatDate, nf } from "@/lib/tribunal";
import { OUTCOME_COLORS, OUTCOME_LABELS, gbp, pct } from "@/lib/insights";

/** Name box with suggestions (employers grouped across spellings, with their number of decisions). */
export function CompanyInput({ value, onSelect, className }) {
  const [draft, setDraft] = useState(value);
  const [items, setItems] = useState([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const listId = useId();
  const box = useRef(null);

  useEffect(() => setDraft(value), [value]);

  useEffect(() => {
    const q = draft.trim();
    if (!open || q.length < 2 || q === value) { setItems([]); return undefined; }
    let live = true;
    const t = setTimeout(() => {
      api.get("/tribunal-decisions/companies", { params: { q } })
        .then(({ data }) => { if (live) { setItems(data.items || []); setActive(-1); } })
        .catch(() => { if (live) setItems([]); });
    }, 200);
    return () => { live = false; clearTimeout(t); };
  }, [draft, open, value]);

  useEffect(() => {
    const close = (e) => { if (box.current && !box.current.contains(e.target)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  const choose = (name) => { setDraft(name); setOpen(false); setItems([]); onSelect(name.trim()); };
  const onKey = (e) => {
    if (e.key === "ArrowDown" && items.length) { e.preventDefault(); setOpen(true); setActive((a) => Math.min(items.length - 1, a + 1)); }
    else if (e.key === "ArrowUp" && items.length) { e.preventDefault(); setActive((a) => Math.max(-1, a - 1)); }
    else if (e.key === "Enter") { e.preventDefault(); choose(active >= 0 && items[active] ? items[active].name : draft); }
    else if (e.key === "Escape") setOpen(false);
  };
  const showList = open && items.length > 0;

  return (
    <div ref={box} className={cn("relative", className)}>
      <Building2 className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
      <input value={draft} onChange={(e) => { setDraft(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)} onKeyDown={onKey}
        placeholder="Company or employer, e.g. Tesco Stores" data-testid="company-input" aria-label="Company or employer"
        role="combobox" aria-expanded={showList} aria-controls={listId} aria-autocomplete="list"
        aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
        className="h-10 w-full rounded-md border border-slate-300 bg-white pl-9 pr-9 text-sm text-slate-900 placeholder:text-slate-400 focus:border-green-800 focus:outline-none focus:ring-2 focus:ring-green-800/30" />
      {draft && (
        <button type="button" onClick={() => { setDraft(""); setItems([]); onSelect(""); }} aria-label="Clear company" data-testid="company-clear"
          className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-slate-400 hover:text-slate-700 focus:outline-none focus:ring-2 focus:ring-green-800">
          <X className="h-4 w-4" />
        </button>
      )}
      {showList && (
        <ul id={listId} role="listbox" data-testid="company-suggestions"
          className="absolute left-0 right-0 z-30 mt-1 max-h-80 overflow-auto rounded-md border border-slate-200 bg-white py-1 shadow-lg">
          {items.map((it, i) => (
            <li key={it.name} id={`${listId}-${i}`} role="option" aria-selected={i === active}
              onMouseDown={(e) => { e.preventDefault(); choose(it.name); }} onMouseEnter={() => setActive(i)}
              data-testid={`company-suggestion-${i}`}
              className={cn("flex cursor-pointer items-center justify-between gap-3 px-3 py-2 text-sm", i === active ? "bg-green-50 text-green-900" : "text-slate-700")}>
              <span className="truncate">{it.name}</span>
              <span className="shrink-0 text-xs tabular-nums text-slate-400">{nf.format(it.count)} {it.count === 1 ? "decision" : "decisions"}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const BAR_ORDER = ["won", "partly won", "lost", "struck out", "withdrawn or settled"];

function OutcomeBar({ outcomes }) {
  const parts = BAR_ORDER.map((k) => ({ k, n: outcomes[k] || 0 })).filter((p) => p.n > 0);
  const known = parts.reduce((s, p) => s + p.n, 0);
  if (!known) return <p className="text-sm text-slate-500">No outcomes read from these judgments yet.</p>;
  return (
    <div>
      <div className="flex h-3 gap-[2px] overflow-hidden rounded" role="img"
        aria-label={parts.map((p) => `${OUTCOME_LABELS[p.k]} ${p.n}`).join(", ")}>
        {parts.map((p) => (
          <div key={p.k} title={`${OUTCOME_LABELS[p.k]}: ${nf.format(p.n)} (${pct(p.n / known)})`}
            style={{ width: `${(p.n / known) * 100}%`, background: OUTCOME_COLORS[p.k], minWidth: 3 }} />
        ))}
      </div>
      <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
        {parts.map((p) => (
          <li key={p.k} className="inline-flex items-center gap-1.5">
            <span className="inline-block h-2 w-2 rounded-sm" style={{ background: OUTCOME_COLORS[p.k] }} />
            {OUTCOME_LABELS[p.k]} <span className="tabular-nums text-slate-900">{nf.format(p.n)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function YearBars({ years }) {
  if (!years.length) return null;
  const max = Math.max(...years.map((y) => y.n));
  return (
    <div>
      <div className="flex h-12 items-end gap-[2px]" role="img" aria-label={years.map((y) => `${y.year}: ${y.n}`).join(", ")}>
        {years.map((y) => (
          <div key={y.year} title={`${y.year}: ${nf.format(y.n)} ${y.n === 1 ? "decision" : "decisions"}`}
            className="flex-1 rounded-t-[3px] bg-green-800/80 hover:bg-green-900" style={{ height: `${Math.max(6, (y.n / max) * 100)}%` }} />
        ))}
      </div>
      <div className="mt-1 flex justify-between text-[11px] tabular-nums text-slate-400">
        <span>{years[0].year}</span>{years.length > 1 && <span>{years[years.length - 1].year}</span>}
      </div>
    </div>
  );
}

const Stat = ({ label, value, sub, testid }) => (
  <div data-testid={testid}>
    <div className="text-[11px] font-medium uppercase tracking-[0.14em] text-slate-500">{label}</div>
    <div className="mt-1 text-2xl font-semibold tabular-nums text-slate-900">{value}</div>
    {sub && <div className="mt-0.5 text-xs text-slate-500">{sub}</div>}
  </div>
);

/** Profile of the decisions against an employer, shown above the results. */
export function CompanyProfile({ name, cats, onCategory }) {
  const [p, setP] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    let live = true;
    setP(null);
    setError(null);
    api.get("/tribunal-decisions/company", { params: { name } })
      .then(({ data }) => { if (live) setP(data); })
      .catch((e) => { if (live) setError(e?.response?.data?.detail || "Could not load the company summary."); });
    return () => { live = false; };
  }, [name]);

  if (error) return <div className="rounded-lg border border-slate-200 bg-white p-4 text-sm text-slate-600">{error}</div>;
  if (!p) return <div className="h-48 animate-pulse rounded-lg border border-slate-200 bg-white" data-testid="company-profile-loading" />;
  if (!p.total) return null;

  const other = p.names.slice(1);
  return (
    <section className="rounded-lg border border-slate-200 bg-white p-5" data-testid="company-profile">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="min-w-0">
          <div className="text-[11px] font-medium uppercase tracking-[0.18em] text-slate-500">Company</div>
          <h2 className="mt-0.5 font-serif text-2xl font-semibold text-slate-900">{p.names[0]?.name || name}</h2>
        </div>
        {p.first_decision && (
          <div className="text-xs text-slate-500">Decisions from {formatDate(p.first_decision)} to {formatDate(p.last_decision)}</div>
        )}
      </div>

      <div className="mt-5 grid grid-cols-2 gap-5 sm:grid-cols-4">
        <Stat testid="company-total" label="Decisions" value={`${nf.format(p.total)}${p.capped ? "+" : ""}`} sub="as respondent" />
        <Stat testid="company-success" label="Claimant success" value={pct(p.claimant_success_rate)}
          sub={p.decided ? `won at least in part, of ${nf.format(p.decided)} decided` : "no decided claims yet"} />
        <Stat testid="company-awards" label="Awards" value={p.awards.n ? gbp(p.awards.total, true) : "–"}
          sub={p.awards.n ? `${nf.format(p.awards.n)} ${p.awards.n === 1 ? "award" : "awards"}, median ${gbp(p.awards.median)}` : "none found"} />
        <Stat testid="company-max" label="Largest award" value={p.awards.max ? gbp(p.awards.max, true) : "–"}
          sub={p.claimant_represented_rate != null ? `claimants represented in ${pct(p.claimant_represented_rate)}` : undefined} />
      </div>

      <div className="mt-6 grid gap-6 md:grid-cols-[1fr_14rem]">
        <div>
          <div className="mb-2 text-xs font-medium text-slate-700">Outcomes</div>
          <OutcomeBar outcomes={p.outcomes} />
        </div>
        <div>
          <div className="mb-2 text-xs font-medium text-slate-700">Decisions per year</div>
          <YearBars years={p.by_year} />
        </div>
      </div>

      {p.categories.length > 0 && (
        <div className="mt-5">
          <div className="mb-2 text-xs font-medium text-slate-700">Most common claim types</div>
          <div className="flex flex-wrap gap-1.5">
            {p.categories.map((c) => {
              const on = cats.includes(c.category);
              return (
                <button key={c.category} onClick={() => onCategory(c.category)} aria-pressed={on} data-testid={`company-category-${c.category}`}
                  className={cn("rounded border px-2 py-0.5 text-[11px] font-medium transition-colors focus:outline-none focus:ring-2 focus:ring-green-800",
                    on ? "border-green-800 bg-green-50 text-green-900" : "border-slate-200 bg-slate-50 text-slate-600 hover:border-green-700 hover:bg-green-50 hover:text-green-900")}>
                  {categoryLabel(c.category)} <span className="tabular-nums text-slate-400">{nf.format(c.n)}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      <p className="mt-5 border-t border-slate-100 pt-3 text-xs leading-relaxed text-slate-500">
        Matches every respondent whose name contains {p.words.map((w) => `“${w}”`).join(" and ")}, so similar names and
        decisions with several respondents are included
        {other.length > 0 && <> (for example {other.slice(0, 3).map((n) => `${n.name} (${nf.format(n.count)})`).join(", ")})</>}.
        Outcomes and awards are read automatically from the judgments and may be wrong; check a judgment before relying on it.
      </p>
    </section>
  );
}
