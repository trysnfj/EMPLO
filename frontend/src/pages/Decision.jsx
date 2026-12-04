import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { toast } from "sonner";
import {
  Building2,
  ArrowLeft, ArrowUpRight, FileDown, Copy, Check, Search, ChevronUp, ChevronDown, Landmark, Gavel,
  CalendarDays, Globe, AlertTriangle, X,
} from "lucide-react";
import { api } from "@/lib/api";
import { OUTCOME_COLORS, OUTCOME_LABELS, gbp } from "@/lib/insights";
import { Nav } from "@/components/Nav";
import { cn } from "@/lib/utils";
import {
  categoryLabel, countryLabel, formatDate, formatDecision, citation, splitHits, termsRegex, queryTerms, nf, primaryRespondent,
} from "@/lib/tribunal";

function MetaCell({ icon: Icon, label, children, testid }) {
  return (
    <div className="bg-white px-5 py-4" data-testid={testid}>
      <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-[0.18em] text-slate-500">
        <Icon className="h-3.5 w-3.5" /> {label}
      </div>
      <div className="mt-1.5 text-[15px] font-medium text-slate-900">{children}</div>
    </div>
  );
}

/** Renders decision blocks, numbering every search hit so it can be scrolled to. */
function DecisionBody({ blocks, re, activeHit }) {
  let hit = 0;
  const render = (text) =>
    splitHits(text, re).map((s, i) => {
      if (!s.hit) return <span key={i}>{s.text}</span>;
      const n = hit;
      hit += 1;
      return (
        <mark key={i} data-hit={n}
          className={cn("rounded-sm px-0.5 text-slate-900", n === activeHit ? "bg-amber-300 ring-2 ring-amber-400" : "bg-amber-100")}>
          {s.text}
        </mark>
      );
    });

  return (
    <div className="decision-text">
      {blocks.map((b, i) => {
        if (b.type === "meta") {
          return (
            <dl key={i} className="mb-8 grid grid-cols-[auto_1fr] gap-x-6 gap-y-1.5 rounded-md border border-slate-200 bg-slate-50 px-5 py-4 text-sm">
              {b.rows.map(([k, v], j) => (
                <div key={j} className="contents">
                  <dt className="text-slate-500">{k}</dt>
                  <dd className="text-slate-900">{render(v)}</dd>
                </div>
              ))}
            </dl>
          );
        }
        if (b.type === "subheading") {
          return (
            <h4 key={i} className="mb-3 mt-7 font-sans text-[15px] font-semibold text-slate-900">{render(b.text)}</h4>
          );
        }
        if (b.type === "heading") {
          return (
            <h3 key={i} id={`h-${i}`} className="mb-3 mt-9 scroll-mt-24 text-xs font-semibold uppercase tracking-[0.2em] text-slate-900 first:mt-0">
              {render(b.text)}
            </h3>
          );
        }
        if (b.pre) {
          return <p key={i} className="mb-1 font-sans text-sm leading-relaxed text-slate-600">{render(b.text)}</p>;
        }
        return (
          <p key={i} className={cn("relative mb-4 font-serif text-[19px] leading-[1.65] text-slate-800", (b.num || b.sub) && "pl-10")}>
            {b.num && <span className="absolute left-0 top-[3px] font-sans text-xs font-semibold tabular-nums text-slate-400">{b.num}.</span>}
            {b.sub && <span className="absolute left-2 top-[3px] font-sans text-xs font-medium text-slate-400">{b.sub}</span>}
            {render(b.text)}
          </p>
        );
      })}
    </div>
  );
}

export default function Decision() {
  const { slug } = useParams();
  const nav = useNavigate();
  const loc = useLocation();
  const fromSearch = loc.state?.from;
  const [d, setD] = useState(null);
  const [err, setErr] = useState(null);
  const [find, setFind] = useState(loc.state?.q && !/^\s*\d{4,7}\s*\/\s*\d{4}\s*$/.test(loc.state.q) ? loc.state.q : "");
  const [active, setActive] = useState(0);
  const [hitCount, setHitCount] = useState(0);
  const [copied, setCopied] = useState(false);
  const bodyRef = useRef(null);
  const findRef = useRef(null);

  useEffect(() => {
    setD(null); setErr(null);
    api.get(`/tribunal-decisions/${slug}`).then(({ data }) => setD(data))
      .catch((e) => setErr(e?.response?.status === 404 ? "This decision is not in the library." : "Could not load the decision."));
  }, [slug]);

  useEffect(() => {
    if (d) document.title = `${d.claimant && d.respondent ? `${d.claimant} v ${d.respondent}` : d.title} · Case law`;
  }, [d]);
  const blocks = useMemo(() => formatDecision(d?.text), [d]);
  const headings = useMemo(() => blocks.map((b, i) => ({ ...b, i })).filter((b) => b.type === "heading"), [blocks]);
  const re = useMemo(() => termsRegex(queryTerms(find)), [find]);

  useEffect(() => {
    setActive(0);
    const n = bodyRef.current ? bodyRef.current.querySelectorAll("mark[data-hit]").length : 0;
    setHitCount(n);
  }, [re, blocks]);

  useEffect(() => {
    const el = bodyRef.current?.querySelector(`mark[data-hit="${active}"]`);
    if (el && hitCount) el.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [active, hitCount]);

  useEffect(() => {
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "f" && findRef.current) {
        e.preventDefault();
        findRef.current.focus();
        findRef.current.select();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const step = (dir) => hitCount && setActive((a) => (a + dir + hitCount) % hitCount);

  const copyCitation = async () => {
    try {
      await navigator.clipboard.writeText(`${citation(d)}. ${d.url}`);
      setCopied(true);
      toast.success("Citation copied");
      setTimeout(() => setCopied(false), 1800);
    } catch { toast.error("Could not copy to clipboard"); }
  };

  const back = () => (fromSearch ? nav(-1) : nav("/decisions"));

  if (err) {
    return (
      <div className="min-h-screen bg-slate-50"><Nav />
        <main className="mx-auto max-w-3xl px-6 py-16">
          <h1 className="font-serif text-3xl font-semibold text-slate-900">{err}</h1>
          <Link to="/decisions" className="mt-4 inline-flex items-center gap-1.5 text-sm font-medium text-green-800 hover:underline" data-testid="back-to-decisions">
            <ArrowLeft className="h-4 w-4" /> Back to decisions
          </Link>
        </main>
      </div>
    );
  }

  if (!d) {
    return (
      <div className="min-h-screen bg-slate-50"><Nav />
        <main className="mx-auto max-w-7xl animate-pulse px-6 py-10">
          <div className="h-3 w-32 rounded bg-slate-200" />
          <div className="mt-5 h-10 w-2/3 rounded bg-slate-200" />
          <div className="mt-8 h-24 rounded bg-white" />
          <div className="mt-8 space-y-3">{Array.from({ length: 8 }).map((_, i) => <div key={i} className="h-4 rounded bg-slate-200/70" />)}</div>
        </main>
      </div>
    );
  }

  const pdfs = (d.attachments || []).filter((a) => a.url);
  const hasText = !!(d.text && d.text.trim());

  return (
    <div className="min-h-screen bg-slate-50">
      <Nav />

      <header className="border-b border-slate-200 bg-stone-50">
        <div className="mx-auto max-w-7xl px-6 pb-8 pt-6">
          <button onClick={back} data-testid="back-btn"
            className="inline-flex items-center gap-1.5 rounded text-sm font-medium text-slate-600 transition-colors hover:text-slate-900 focus:outline-none focus:ring-2 focus:ring-green-800">
            <ArrowLeft className="h-4 w-4" /> {fromSearch ? "Back to results" : "All decisions"}
          </button>

          <div className="mt-6 flex flex-wrap items-center gap-2">
            {(d.case_numbers || []).map((c) => (
              <span key={c} className="rounded bg-white px-2 py-0.5 font-mono text-xs font-medium text-slate-700 ring-1 ring-slate-200">{c}</span>
            ))}
            {d.withdrawn && <span className="rounded bg-red-50 px-2 py-0.5 text-xs font-medium text-red-800 ring-1 ring-red-200">Withdrawn on GOV.UK</span>}
            {d.detail_status === "gone" && <span className="rounded bg-red-50 px-2 py-0.5 text-xs font-medium text-red-800 ring-1 ring-red-200">No longer on GOV.UK</span>}
          </div>

          <h1 className="mt-3 max-w-5xl font-serif text-4xl font-semibold leading-[1.1] tracking-tight text-slate-900 sm:text-5xl" data-testid="decision-title">
            {d.claimant && d.respondent ? (
              <>{d.claimant} <span className="font-normal italic text-slate-400">v</span> {d.respondent}</>
            ) : d.title}
          </h1>

          <div className="mt-6 flex flex-wrap gap-2">
            <a href={d.url} target="_blank" rel="noopener noreferrer" data-testid="govuk-link"
              className="inline-flex h-9 items-center gap-1.5 rounded-md bg-green-800 px-4 text-sm font-medium text-white transition-colors hover:bg-green-900 focus:outline-none focus:ring-2 focus:ring-green-800 focus:ring-offset-2">
              View on GOV.UK <ArrowUpRight className="h-4 w-4" />
            </a>
            {pdfs.map((a, i) => (
              <a key={a.url} href={a.url} target="_blank" rel="noopener noreferrer" data-testid={`pdf-link-${i}`} title={a.title}
                className="inline-flex h-9 max-w-xs items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 text-sm font-medium text-slate-700 transition-colors hover:border-slate-500 focus:outline-none focus:ring-2 focus:ring-green-800">
                <FileDown className="h-4 w-4 shrink-0" />
                <span className="truncate">{pdfs.length > 1 ? (a.title || "").split(" - ").pop() || `PDF ${i + 1}` : "Original PDF"}</span>
              </a>
            ))}
            <button onClick={copyCitation} data-testid="copy-citation"
              className="inline-flex h-9 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 text-sm font-medium text-slate-700 transition-colors hover:border-slate-500 focus:outline-none focus:ring-2 focus:ring-green-800">
              {copied ? <Check className="h-4 w-4 text-green-700" /> : <Copy className="h-4 w-4" />} Copy citation
            </button>
            {d.respondent && (
              <Link to={`/decisions?company=${encodeURIComponent(primaryRespondent(d.respondent))}`} data-testid="company-link"
                className="inline-flex h-9 max-w-sm items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 text-sm font-medium text-slate-700 transition-colors hover:border-slate-500 focus:outline-none focus:ring-2 focus:ring-green-800">
                <Building2 className="h-4 w-4 shrink-0" /> <span className="truncate">Other decisions against {primaryRespondent(d.respondent)}</span>
              </Link>
            )}
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-7xl px-6">
        <div className="-mt-px grid grid-cols-2 gap-px overflow-hidden rounded-b-lg border border-t-0 border-slate-200 bg-slate-200 md:grid-cols-4">
          <MetaCell icon={CalendarDays} label="Decision date" testid="meta-decision-date">{formatDate(d.decision_date, { day: "numeric", month: "long", year: "numeric" })}</MetaCell>
          <MetaCell icon={Landmark} label="Jurisdiction" testid="meta-country">{countryLabel(d.country)}</MetaCell>
          <MetaCell icon={Gavel} label="Employment Judge" testid="meta-judge">
            {d.judge ? <Link to={`/decisions?judge=${encodeURIComponent(d.judge)}`} className="hover:text-green-900 hover:underline" data-testid="judge-link">{d.judge}</Link> : <span className="text-slate-400">Not identified</span>}
          </MetaCell>
          <MetaCell icon={Globe} label="Published" testid="meta-published">{formatDate(d.first_published_at || d.public_timestamp)}</MetaCell>
        </div>
      </div>

      <main className="mx-auto grid max-w-7xl gap-10 px-6 py-10 lg:grid-cols-[15rem_1fr]">
        <aside className="order-2 lg:order-1">
          <div className="space-y-8 lg:sticky lg:top-24">
            {hasText && (
              <section>
                <div className="mb-2 text-[11px] font-medium uppercase tracking-[0.18em] text-slate-500">Find in decision</div>
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input ref={findRef} value={find} onChange={(e) => setFind(e.target.value)} data-testid="find-input"
                    onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); step(e.shiftKey ? -1 : 1); } if (e.key === "Escape") setFind(""); }}
                    placeholder={'Words, or "exact phrase"'}
                    className="w-full rounded-md border border-slate-200 bg-white py-1.5 pl-8 pr-7 text-sm placeholder:text-slate-400 focus:border-green-800 focus:outline-none focus:ring-1 focus:ring-green-800" />
                  {find && (
                    <button onClick={() => setFind("")} aria-label="Clear" data-testid="find-clear"
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-slate-400 hover:text-slate-700"><X className="h-3.5 w-3.5" /></button>
                  )}
                </div>
                {find.trim().length >= 2 && (
                  <div className="mt-2 flex items-center justify-between text-xs text-slate-500">
                    <span data-testid="find-count" className="tabular-nums">{hitCount ? `${active + 1} of ${nf.format(hitCount)}` : "No matches"}</span>
                    <span className="flex gap-1">
                      <button onClick={() => step(-1)} disabled={!hitCount} data-testid="find-prev" aria-label="Previous match"
                        className="rounded border border-slate-200 bg-white p-1 hover:border-slate-400 disabled:opacity-40"><ChevronUp className="h-3.5 w-3.5" /></button>
                      <button onClick={() => step(1)} disabled={!hitCount} data-testid="find-next" aria-label="Next match"
                        className="rounded border border-slate-200 bg-white p-1 hover:border-slate-400 disabled:opacity-40"><ChevronDown className="h-3.5 w-3.5" /></button>
                    </span>
                  </div>
                )}
              </section>
            )}

            {headings.length > 1 && (
              <section>
                <div className="mb-2 text-[11px] font-medium uppercase tracking-[0.18em] text-slate-500">Contents</div>
                <ol className="space-y-0.5 border-l border-slate-200">
                  {headings.slice(0, 18).map((h) => (
                    <li key={h.i}>
                      <a href={`#h-${h.i}`} data-testid={`toc-${h.i}`}
                        onClick={(e) => { e.preventDefault(); document.getElementById(`h-${h.i}`)?.scrollIntoView({ behavior: "smooth" }); }}
                        className="-ml-px block truncate border-l border-transparent py-1 pl-3 text-xs capitalize text-slate-600 transition-colors hover:border-slate-900 hover:text-slate-900">
                        {h.text.toLowerCase()}
                      </a>
                    </li>
                  ))}
                </ol>
              </section>
            )}

            {(d.categories || []).length > 0 && (
              <section>
                <div className="mb-2 text-[11px] font-medium uppercase tracking-[0.18em] text-slate-500">Claim type</div>
                <div className="flex flex-wrap gap-1.5">
                  {d.categories.map((c) => (
                    <Link key={c} to={`/decisions?category=${c}`} data-testid={`category-link-${c}`}
                      className="rounded border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-700 transition-colors hover:border-green-700 hover:bg-green-50 hover:text-green-900">
                      {categoryLabel(c)}
                    </Link>
                  ))}
                </div>
              </section>
            )}
          </div>
        </aside>

        <article className="order-1 min-w-0 lg:order-2">
          <div className="mb-6 flex items-start gap-2.5 rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>Text extracted from the published PDF. Layout and numbering may differ from the original, so check the PDF before you quote or cite it. First-instance decisions do not bind other tribunals.</span>
          </div>

          {d.analysis && (d.analysis.outcome || d.analysis.award || d.analysis.summary) && (
            <section className="mb-6 rounded-lg border border-slate-200 bg-white p-5" data-testid="decision-analysis">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-medium uppercase tracking-[0.16em] text-slate-500">At a glance</span>
                {d.analysis.outcome && (
                  <span className="inline-flex items-center gap-1.5 rounded border border-slate-200 px-1.5 py-0.5 text-xs font-medium text-slate-800">
                    <span className="inline-block h-2 w-2 rounded-sm" style={{ background: OUTCOME_COLORS[d.analysis.outcome] }} />{OUTCOME_LABELS[d.analysis.outcome] || d.analysis.outcome}
                  </span>
                )}
                {d.analysis.award && <span className="rounded bg-slate-900 px-1.5 py-0.5 text-xs font-semibold text-white">{gbp(d.analysis.award)} awarded</span>}
                {d.analysis.claimant_represented != null && <span className="text-xs text-slate-500">Claimant {d.analysis.claimant_represented ? "represented" : "in person"}</span>}
              </div>
              {d.analysis.summary && <p className="mt-3 text-sm leading-relaxed text-slate-700">{d.analysis.summary}</p>}
              <p className="mt-2 text-[11px] text-slate-500">Read automatically from the judgment: check the text below.</p>
            </section>
          )}

          <div ref={bodyRef} className="rounded-lg border border-slate-200 bg-white px-6 py-8 sm:px-12 sm:py-12" data-testid="decision-body">
            {hasText ? (
              <div className="mx-auto max-w-[68ch]"><DecisionBody blocks={blocks} re={re} activeHit={active} /></div>
            ) : (
              <div className="text-center">
                <h2 className="font-serif text-2xl font-semibold text-slate-900">Full text not downloaded yet</h2>
                <p className="mt-2 text-sm text-slate-600">Run an update to fetch it, or read the original on GOV.UK.</p>
              </div>
            )}
          </div>

          <p className="mt-4 text-xs text-slate-500">
            Source: <a href={d.url} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2 hover:text-slate-800">{d.url.replace("https://", "")}</a>.
            {" "}Contains public sector information licensed under the Open Government Licence v3.0.
          </p>
        </article>
      </main>
    </div>
  );
}
