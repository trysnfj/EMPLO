import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { Download, ChevronLeft, ChevronRight, CalendarDays, Landmark, Gavel, ArrowUpRight, Loader2 } from "lucide-react";
import { api } from "@/lib/api";
import { Nav } from "@/components/Nav";
import { cn } from "@/lib/utils";
import { categoryLabel, countryLabel, formatDate, nf } from "@/lib/tribunal";
import { OUTCOME_KEYS, OUTCOME_COLORS, OUTCOME_LABELS, gbp } from "@/lib/insights";
import { buildDigestPdf } from "@/lib/digestPdf";

/** The day's summary, shared by the page and the PDF. */
export function summarise(digest) {
  const items = digest.items || [];
  const day = formatDate(digest.date, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const counts = Object.fromEntries(OUTCOME_KEYS.map((k) => [k, 0]));
  let unknown = 0;
  let awardTotal = 0;
  let awardN = 0;
  let largest = null;
  const cats = {};
  const countries = {};
  for (const d of items) {
    if (d.outcome && counts[d.outcome] !== undefined) counts[d.outcome] += 1; else unknown += 1;
    if (d.award) { awardTotal += d.award; awardN += 1; if (!largest || d.award > largest.award) largest = d; }
    for (const c of d.categories || []) cats[c] = (cats[c] || 0) + 1;
    countries[d.country] = (countries[d.country] || 0) + 1;
  }
  const topCats = Object.entries(cats).sort((a, b) => b[1] - a[1]).slice(0, 5);
  const decided = counts.won + counts["partly won"] + counts.lost;
  const lines = [];
  if (items.length) {
    lines.push(`Results: ${OUTCOME_KEYS.filter((k) => counts[k]).map((k) => `${counts[k]} ${OUTCOME_LABELS[k].toLowerCase()}`).join(", ")}${unknown ? `, ${unknown} not identified` : ""}.`);
    if (decided) lines.push(`Of the ${decided} claims decided by the tribunal, the claimant won at least in part in ${Math.round(((counts.won + counts["partly won"]) / decided) * 100)}%.`);
    if (awardN) lines.push(`${awardN} ${awardN === 1 ? "award" : "awards"} totalling ${gbp(awardTotal)}; the largest was ${gbp(largest.award)} in ${largest.title}.`);
    if (topCats.length) lines.push(`Most common claims: ${topCats.map(([c, n]) => `${categoryLabel(c)} (${n})`).join(", ")}.`);
    lines.push(Object.entries(countries).map(([c, n]) => `${n} from ${countryLabel(c)}`).join(", ") + ".");
  }
  const pending = items.filter((d) => !d.downloaded).length;
  if (pending) lines.push(`${pending} ${pending === 1 ? "decision is" : "decisions are"} still being read; refresh later for their results.`);
  return {
    headline: items.length ? `GOV.UK published ${nf.format(items.length)} Employment Tribunal ${items.length === 1 ? "decision" : "decisions"} on ${day}.` : `No decisions were published on ${day}.`,
    lines, counts, unknown, awardTotal, awardN, largest, decided,
  };
}

function OutcomeBadge({ outcome }) {
  if (!outcome) return <span className="rounded border border-slate-200 px-1.5 py-0.5 text-[11px] text-slate-500">Result not identified</span>;
  return (
    <span className="inline-flex items-center gap-1.5 rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[11px] font-medium text-slate-700">
      <span className="inline-block h-2 w-2 rounded-sm" style={{ background: OUTCOME_COLORS[outcome] }} />{OUTCOME_LABELS[outcome]}
    </span>
  );
}

export default function Digest() {
  const [params, setParams] = useSearchParams();
  const date = params.get("date") || "";
  const [digest, setDigest] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    setLoading(true);
    api.get("/tribunal-decisions/digest", { params: { date: date || undefined } })
      .then(({ data }) => { if (live) setDigest(data); })
      .catch(() => { if (live) toast.error("Could not load the digest."); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [date]);
  useEffect(() => { document.title = `Daily digest${digest ? ` ${digest.date}` : ""} · Employment Tribunal decisions`; }, [digest]);

  const s = useMemo(() => (digest ? summarise(digest) : null), [digest]);
  const days = digest?.days || [];
  const idx = days.findIndex((d) => d.day === digest?.date);
  const go = (d) => setParams(d ? { date: d } : {});

  const download = async () => {
    setBusy(true);
    try { await buildDigestPdf(digest, s); } catch (e) { toast.error("Could not create the PDF."); } finally { setBusy(false); }
  };

  return (
    <div className="min-h-screen bg-slate-50">
      <Nav />
      <div className="border-b border-slate-200 bg-stone-50">
        <div className="mx-auto max-w-5xl px-6 pb-8 pt-10">
          <div className="text-xs font-medium uppercase tracking-[0.2em] text-slate-500">Case law · Daily digest</div>
          <div className="mt-1 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <h1 className="font-serif text-4xl font-semibold tracking-tight text-slate-900 sm:text-5xl">
              {digest ? formatDate(digest.date, { weekday: "long", day: "numeric", month: "long" }) : "Daily digest"}
            </h1>
            <button onClick={download} disabled={!digest || !digest.items.length || busy} data-testid="download-pdf"
              className="inline-flex h-11 items-center gap-2 rounded-md bg-green-800 px-5 text-sm font-medium text-white transition-colors hover:bg-green-900 focus:outline-none focus:ring-2 focus:ring-green-800 focus:ring-offset-2 disabled:opacity-50">
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />} Download PDF
            </button>
          </div>
          <div className="mt-5 flex flex-wrap items-center gap-2" data-testid="digest-day-picker">
            <button onClick={() => go(days[idx + 1]?.day)} disabled={idx < 0 || idx >= days.length - 1} aria-label="Previous day"
              className="inline-flex h-9 items-center rounded-md border border-slate-300 bg-white px-2 text-slate-700 hover:border-slate-500 disabled:opacity-40"><ChevronLeft className="h-4 w-4" /></button>
            <select value={digest?.date || ""} onChange={(e) => go(e.target.value)} data-testid="digest-date"
              className="h-9 rounded-md border border-slate-300 bg-white px-2 text-sm focus:border-green-800 focus:outline-none focus:ring-2 focus:ring-green-800/30">
              {days.map((d) => <option key={d.day} value={d.day}>{formatDate(d.day, { weekday: "short", day: "numeric", month: "short", year: "numeric" })} · {d.n} decisions</option>)}
              {digest && !days.some((d) => d.day === digest.date) && <option value={digest.date}>{formatDate(digest.date)}</option>}
            </select>
            <button onClick={() => go(days[idx - 1]?.day)} disabled={idx <= 0} aria-label="Next day"
              className="inline-flex h-9 items-center rounded-md border border-slate-300 bg-white px-2 text-slate-700 hover:border-slate-500 disabled:opacity-40"><ChevronRight className="h-4 w-4" /></button>
            <span className="text-xs text-slate-500">Decisions published on GOV.UK that day. New decisions are added every morning.</span>
          </div>
        </div>
      </div>

      <main className={cn("mx-auto max-w-5xl space-y-8 px-6 py-8 transition-opacity", loading && digest && "opacity-60")}>
        {!digest && loading && <div className="text-sm text-slate-500">Loading…</div>}
        {s && (
          <section className="rounded-lg border border-slate-200 bg-white p-6" data-testid="digest-summary">
            <h2 className="text-lg font-semibold text-slate-900">Summary</h2>
            <p className="mt-2 text-slate-700">{s.headline}</p>
            <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-slate-700">{s.lines.map((l) => <li key={l}>{l}</li>)}</ul>
            {digest.items.length > 0 && (
              <div className="mt-5">
                <div className="flex h-8 w-full gap-[2px] overflow-hidden rounded" role="img" aria-label="Results of the day's decisions">
                  {OUTCOME_KEYS.filter((k) => s.counts[k]).map((k) => (
                    <div key={k} title={`${OUTCOME_LABELS[k]}: ${s.counts[k]}`} className="flex items-center justify-center text-[11px] font-medium"
                      style={{ flex: s.counts[k], background: OUTCOME_COLORS[k], color: k === "withdrawn or settled" || k === "partly won" || k === "struck out" ? "#0b0b0b" : "#fff" }}>
                      {s.counts[k] / digest.items.length > 0.06 ? s.counts[k] : ""}
                    </div>
                  ))}
                  {s.unknown > 0 && <div title={`Not identified: ${s.unknown}`} className="flex items-center justify-center bg-slate-100 text-[11px] text-slate-500" style={{ flex: s.unknown }}>{s.unknown / digest.items.length > 0.06 ? s.unknown : ""}</div>}
                </div>
                <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
                  {OUTCOME_KEYS.map((k) => <span key={k} className="inline-flex items-center gap-1.5"><span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: OUTCOME_COLORS[k] }} />{OUTCOME_LABELS[k]} <span className="tabular-nums text-slate-900">{s.counts[k]}</span></span>)}
                  <span className="inline-flex items-center gap-1.5"><span className="inline-block h-2.5 w-2.5 rounded-sm bg-slate-100" />Not identified <span className="tabular-nums text-slate-900">{s.unknown}</span></span>
                </div>
              </div>
            )}
            <p className="mt-4 text-[11px] text-slate-500">Results, awards and summaries are read automatically from each judgment. Check the judgment before relying on them.</p>
          </section>
        )}

        {digest?.items.map((d, i) => (
          <article key={d.slug} className="rounded-lg border border-slate-200 bg-white p-5" data-testid={`digest-item-${d.slug}`}>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-slate-500">
              <span className="tabular-nums text-slate-400">{i + 1}</span>
              {(d.case_numbers || []).slice(0, 2).map((c) => <span key={c} className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-medium text-slate-700">{c}</span>)}
              <span className="inline-flex items-center gap-1"><Landmark className="h-3 w-3" /> {countryLabel(d.country)}</span>
              {d.judge && <span className="inline-flex items-center gap-1"><Gavel className="h-3 w-3" /> EJ {d.judge}</span>}
              <span className="ml-auto inline-flex items-center gap-1 tabular-nums text-slate-600"><CalendarDays className="h-3 w-3" /> Decided {formatDate(d.decision_date)}</span>
            </div>
            <h3 className="mt-2 text-[17px] font-semibold leading-snug text-slate-900">
              <Link to={`/decisions/${d.slug}`} className="hover:text-green-900 hover:underline">{d.title}</Link>
            </h3>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <OutcomeBadge outcome={d.outcome} />
              {d.award && <span className="rounded bg-slate-900 px-1.5 py-0.5 text-[11px] font-semibold text-white">{gbp(d.award)} awarded</span>}
              {(d.categories || []).slice(0, 4).map((c) => <span key={c} className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] text-slate-600">{categoryLabel(c)}</span>)}
            </div>
            <p className="mt-3 text-sm leading-relaxed text-slate-700">
              {d.summary || d.snippet || (d.downloaded ? "No judgment text was published with this decision." : "Still being read. Open the decision to see it in full.")}
            </p>
            <Link to={`/decisions/${d.slug}`} className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-green-900 hover:underline">Read the decision <ArrowUpRight className="h-3 w-3" /></Link>
          </article>
        ))}
        {digest && !digest.items.length && !loading && <div className="rounded-lg border border-slate-200 bg-white p-6 text-sm text-slate-500">Nothing was published that day.</div>}
      </main>
    </div>
  );
}
