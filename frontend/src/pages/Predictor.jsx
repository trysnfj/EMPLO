import { useState } from "react";
import { Link } from "react-router-dom";
import { TrendingUp, Info, Loader2, ArrowUpRight, AlertTriangle, ArrowUp, ArrowDown, Check } from "lucide-react";
import { Nav } from "@/components/Nav";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { PREDICTOR } from "@/constants/testIds";
import { api } from "@/lib/api";
import { categoryLabel, nf, formatDate } from "@/lib/tribunal";
import { OUTCOME_COLORS, OUTCOME_LABELS, gbp, pct } from "@/lib/insights";
import { CLAIM_TYPES, INDUSTRIES, MAX_CLAIMS, prepare, forecast } from "@/lib/predictor";
import { cn } from "@/lib/utils";

// The analytics payload and the fitted model are shared across submissions on this page.
let prepared = null;
async function loadModel() {
  if (prepared) return prepared;
  const { data } = await api.get("/tribunal-decisions/analytics");
  await new Promise((r) => setTimeout(r, 0)); // let the loading state paint before fitting
  prepared = prepare(data);
  return prepared;
}

const Field = ({ id, label, children }) => (
  <div className="space-y-2">
    <Label htmlFor={id} className="text-sm font-medium text-slate-800">{label}</Label>
    {children}
  </div>
);

export default function Predictor() {
  const [form, setForm] = useState({ claims: [], salary: "", service: "", industry: "", jobTitle: "" });
  const [error, setError] = useState("");
  const [status, setStatus] = useState("idle"); // idle | loading | done | error
  const [result, setResult] = useState(null);

  const set = (k) => (v) => setForm((f) => ({ ...f, [k]: typeof v === "string" ? v : v.target.value }));
  const toggleClaim = (slug) => setForm((f) => {
    if (f.claims.includes(slug)) return { ...f, claims: f.claims.filter((c) => c !== slug) };
    if (f.claims.length >= MAX_CLAIMS) return f;
    return { ...f, claims: [...f.claims, slug] };
  });

  const validate = () => {
    if (!form.claims.length) return "Please select at least one claim type.";
    const salary = Number(form.salary);
    if (form.salary === "" || !Number.isFinite(salary) || salary < 0) return "Please enter a valid annual salary.";
    const service = Number(form.service);
    if (form.service === "" || !Number.isFinite(service) || service < 0 || service > 60) return "Please enter your length of service in years.";
    if (!form.industry) return "Please select your employer's industry.";
    if (!form.jobTitle.trim()) return "Please enter your job title.";
    return "";
  };

  const onSubmit = async (e) => {
    e.preventDefault();
    const msg = validate();
    setError(msg);
    if (msg) return;
    setStatus("loading");
    try {
      const prep = await loadModel();
      const rtype = INDUSTRIES.find(([name]) => name === form.industry)[1];
      const out = forecast(prep, { cats: form.claims, rtype, salary: Number(form.salary), service: Number(form.service) }, categoryLabel);
      if (!out) throw new Error("model not ready");
      setResult({ ...out, cats: form.claims, industry: form.industry, salary: Number(form.salary) });
      setStatus("done");
      setTimeout(() => document.getElementById("predictor-result")?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
    } catch {
      setStatus("error");
    }
  };

  return (
    <div className="min-h-screen bg-stone-50">
      <Nav />
      <main className="mx-auto max-w-2xl px-6 py-10">
        <Breadcrumb>
          <BreadcrumbList>
            <BreadcrumbItem>
              <BreadcrumbLink asChild>
                <Link to="/" data-testid={PREDICTOR.breadcrumbHome}>Home</Link>
              </BreadcrumbLink>
            </BreadcrumbItem>
            <BreadcrumbSeparator />
            <BreadcrumbItem>
              <BreadcrumbPage>Tribunal Outcome Predictor</BreadcrumbPage>
            </BreadcrumbItem>
          </BreadcrumbList>
        </Breadcrumb>

        <div className="mt-8 flex items-center gap-2 text-xs font-medium uppercase tracking-[0.2em] text-slate-500">
          <TrendingUp className="h-4 w-4" /> Published decisions
        </div>
        <h1 className="mt-2 font-serif text-4xl font-semibold tracking-tight text-slate-900 sm:text-5xl">
          Tribunal Outcome Predictor
        </h1>
        <p className="mt-3 text-base leading-relaxed text-slate-600">
          See what tribunal outcomes look like for cases similar to yours.
        </p>

        <form onSubmit={onSubmit} noValidate className="mt-8 space-y-6 rounded-xl border border-slate-200 bg-white p-6 sm:p-8">
          <h2 className="font-serif text-2xl font-semibold text-slate-900">Tell us about your case</h2>

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium text-slate-800">Claim type</legend>
            <p className="text-sm text-slate-500">Select all that apply (up to {MAX_CLAIMS}).</p>
            <div className="grid gap-2 sm:grid-cols-2" data-testid={PREDICTOR.claimTypeSelect}>
              {CLAIM_TYPES.map(([label, slug]) => {
                const on = form.claims.includes(slug);
                const full = !on && form.claims.length >= MAX_CLAIMS;
                return (
                  <label key={slug}
                    className={cn("flex cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2 text-sm transition-colors",
                      on ? "border-green-800 bg-green-50 text-slate-900" : "border-slate-200 text-slate-700 hover:border-slate-400",
                      full && "cursor-not-allowed opacity-50")}>
                    <input type="checkbox" className="sr-only" checked={on} disabled={full}
                      onChange={() => toggleClaim(slug)} data-testid={`${PREDICTOR.claimOption}-${slug}`} />
                    <span className={cn("flex h-4 w-4 shrink-0 items-center justify-center rounded border",
                      on ? "border-green-800 bg-green-800 text-white" : "border-slate-300 bg-white")}>
                      {on && <Check className="h-3 w-3" />}
                    </span>
                    {label}
                  </label>
                );
              })}
            </div>
          </fieldset>

          <div className="grid gap-6 sm:grid-cols-2">
            <Field id="salary" label="Annual salary (£)">
              <Input id="salary" type="number" inputMode="decimal" min="0" step="1" placeholder="e.g. 35000"
                value={form.salary} onChange={set("salary")} data-testid={PREDICTOR.salaryInput} />
            </Field>
            <Field id="service" label="Length of service (years)">
              <Input id="service" type="number" inputMode="decimal" min="0" max="60" step="0.5" placeholder="e.g. 4.5"
                value={form.service} onChange={set("service")} data-testid={PREDICTOR.serviceInput} />
            </Field>
          </div>

          <Field id="industry" label="Employer industry">
            <Select value={form.industry} onValueChange={set("industry")}>
              <SelectTrigger id="industry" data-testid={PREDICTOR.industrySelect}>
                <SelectValue placeholder="Select industry" />
              </SelectTrigger>
              <SelectContent>
                {INDUSTRIES.map(([i]) => <SelectItem key={i} value={i}>{i}</SelectItem>)}
              </SelectContent>
            </Select>
          </Field>

          <Field id="job-title" label="Job title">
            <Input id="job-title" placeholder="e.g. Store Manager" maxLength={120}
              value={form.jobTitle} onChange={set("jobTitle")} data-testid={PREDICTOR.jobTitleInput} />
          </Field>

          {error && (
            <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900"
              data-testid={PREDICTOR.formError}>{error}</p>
          )}

          {status === "error" && (
            <div role="alert" className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-900"
              data-testid={PREDICTOR.loadError}>
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              We couldn't load the tribunal data just now. Please try again in a moment.
            </div>
          )}

          <Button type="submit" size="lg" disabled={status === "loading"} className="w-full bg-green-800 text-white hover:bg-green-900"
            data-testid={PREDICTOR.submitButton}>
            {status === "loading" ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Analysing decisions…</> : "Predict My Outcome"}
          </Button>

          <p className="text-center text-xs text-slate-500">
            Based on published Employment Tribunal decisions on GOV.UK. Not legal advice.
          </p>
        </form>

        {status === "done" && result && <Result r={result} />}
      </main>
    </div>
  );
}

const OUTCOME_ORDER = ["won", "partly won", "withdrawn or settled", "struck out", "lost"];
const DARK_TEXT = new Set(["partly won", "withdrawn or settled", "struck out"]);

function OutcomeBar({ outcomes }) {
  const parts = OUTCOME_ORDER.map((k) => ({ k, n: outcomes.counts[k] || 0 })).filter((x) => x.n > 0);
  return (
    <div>
      <div className="flex h-7 w-full gap-0.5" role="img"
        aria-label={parts.map((x) => `${OUTCOME_LABELS[x.k]} ${pct(x.n / outcomes.total)}`).join(", ")}>
        {parts.map((x) => {
          const share = x.n / outcomes.total;
          return (
            <div key={x.k} title={`${OUTCOME_LABELS[x.k]}: ${pct(share)} (${nf.format(x.n)} decisions)`}
              className="flex items-center rounded px-1.5 text-xs font-medium"
              style={{ width: `${share * 100}%`, background: OUTCOME_COLORS[x.k], color: DARK_TEXT.has(x.k) ? "#0f172a" : "#ffffff" }}>
              {share >= 0.09 ? pct(share) : ""}
            </div>
          );
        })}
      </div>
      <ul className="mt-3 grid gap-x-6 gap-y-1.5 text-sm sm:grid-cols-2">
        {OUTCOME_ORDER.map((k) => (
          <li key={k} className="flex items-center gap-2 text-slate-700">
            <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: OUTCOME_COLORS[k] }} />
            <span className="flex-1">{OUTCOME_LABELS[k]}</span>
            <span className="tabular-nums text-slate-900">{pct((outcomes.counts[k] || 0) / outcomes.total)}</span>
            <span className="w-16 text-right tabular-nums text-xs text-slate-500">{nf.format(outcomes.counts[k] || 0)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

const Section = ({ title, children, testId }) => (
  <section className="border-t border-slate-200 pt-6" data-testid={testId}>
    <h3 className="text-xs font-medium uppercase tracking-[0.2em] text-slate-500">{title}</h3>
    <div className="mt-3">{children}</div>
  </section>
);

const listLabel = (cats) => {
  const names = cats.map((c) => categoryLabel(c));
  return names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
};

function HeadsTable({ heads, itemised, weekly }) {
  return (
    <div data-testid={PREDICTOR.resultHeads}>
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
            <th className="py-2 pr-3 font-medium">Head of loss</th>
            <th className="py-2 pr-3 text-right font-medium">Awarded in</th>
            <th className="py-2 pr-3 text-right font-medium">Median</th>
            <th className="py-2 text-right font-medium">Middle half</th>
          </tr>
        </thead>
        <tbody>
          {heads.map((h) => (
            <tr key={h.key} className={cn("border-b border-slate-100", h.key === "other" && "text-slate-500")}>
              <td className="py-2 pr-3">{h.label}</td>
              <td className="py-2 pr-3 text-right tabular-nums">{pct(h.share)}</td>
              <td className="py-2 pr-3 text-right tabular-nums text-slate-900"
                title={weekly ? `About ${Math.max(1, Math.round(h.p50 / weekly))} weeks of your gross pay` : undefined}>{gbp(h.p50)}</td>
              <td className="py-2 text-right tabular-nums">{gbp(h.p25)} – {gbp(h.p75)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-2 text-xs text-slate-500">
        From {nf.format(itemised)} awards whose judgment we could break down. "Awarded in" is the share of those awards that included
        the head; amounts are for that head alone. Heads awarded in fewer than 3 cases are not shown.
      </p>
    </div>
  );
}

function Result({ r }) {
  const label = listLabel(r.cats);
  const several = r.cats.length > 1;
  const a = r.awards.total;
  const weekly = r.salary > 0 ? r.salary / 52 : null;
  const scope = several ? "decisions that included all of these claims" : "decisions that included this claim type";
  return (
    <div id="predictor-result" data-testid={PREDICTOR.result}
      className="mt-8 scroll-mt-24 space-y-6 rounded-xl border border-slate-200 bg-white p-6 sm:p-8">
      <div>
        <div className="text-xs font-medium uppercase tracking-[0.2em] text-slate-500">Your result</div>
        <h2 className="mt-1 font-serif text-3xl font-semibold text-slate-900">{label} · {r.industry}</h2>
      </div>

      <div data-testid={PREDICTOR.resultChance}>
        <div className="font-serif text-6xl font-semibold tracking-tight text-slate-900">{pct(r.p)}</div>
        <p className="mt-2 text-slate-700">
          Estimated chance of winning at least part of the {several ? "claims" : "claim"} <strong>if {several ? "they are" : "it is"} decided at a hearing</strong>.
          Across all decided claims the figure is {pct(r.baseRate)}.
        </p>
        {r.factors.length > 0 && (
          <ul className="mt-3 space-y-1 text-sm text-slate-600">
            {r.factors.slice(0, 4).map((f) => (
              <li key={f.name} className="flex items-center gap-1.5">
                {f.value > 0 ? <ArrowUp className="h-3.5 w-3.5 text-[#1757ac]" /> : <ArrowDown className="h-3.5 w-3.5 text-[#b52324]" />}
                {f.label} {f.value > 0 ? "raises" : "lowers"} the estimate
              </li>
            ))}
          </ul>
        )}
      </div>

      {r.notes.length > 0 && (
        <div data-testid={PREDICTOR.resultNotes} className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm text-amber-900">
          <Info className="mt-0.5 h-4 w-4 shrink-0" />
          <div className="space-y-1">{r.notes.map((n) => <p key={n}>{n}</p>)}</div>
        </div>
      )}

      <Section title={several ? "How decisions with these claims ended" : `How ${label.toLowerCase()} decisions ended`} testId={PREDICTOR.resultOutcomes}>
        {r.outcomes.total >= 10 ? (
          <>
            <OutcomeBar outcomes={r.outcomes} />
            <p className="mt-3 text-xs text-slate-500">
              {nf.format(r.outcomes.total)} published {scope}, since 2015.
              Most claims settle through ACAS before a judgment is published, so these are not all claims.
            </p>
          </>
        ) : <p className="text-sm text-slate-600">Fewer than 10 published {scope}, so we can't show how they ended. Try fewer claim types.</p>}
      </Section>

      <Section title="Awards when the claimant won" testId={PREDICTOR.resultAwards}>
        {a && a.n >= 10 ? (
          <>
            <div className="grid grid-cols-3 gap-4">
              {[["Lower quarter", a.p25], ["Median", a.p50], ["Upper quarter", a.p75]].map(([k, v]) => (
                <div key={k}>
                  <div className="text-xs text-slate-500">{k}</div>
                  <div className="text-2xl font-semibold tabular-nums text-slate-900">{gbp(v)}</div>
                </div>
              ))}
            </div>
            <p className="mt-3 text-sm text-slate-700">
              Total awarded across every head of claim in the case. Half of the {nf.format(a.n)} awards in {scope} were between {gbp(a.p25)} and {gbp(a.p75)}.
              {weekly ? ` On your salary the median is about ${Math.max(1, Math.round(a.p50 / weekly))} weeks' gross pay.` : ""}
            </p>
          </>
        ) : <p className="text-sm text-slate-600">Too few awards in {scope} to give a reliable range.</p>}
      </Section>

      <Section title="What the awards were for" testId={PREDICTOR.resultHeads}>
        {r.awards.itemised >= 10 && r.awards.heads.length ? (
          <HeadsTable heads={r.awards.heads} itemised={r.awards.itemised} weekly={weekly} />
        ) : (
          <p className="text-sm text-slate-600">
            Not enough itemised awards yet. We are reading the head-by-head breakdown out of past judgments; check back soon.
          </p>
        )}
      </Section>

      <Link to={`/decisions?category=${r.cats.join(",")}`} data-testid={PREDICTOR.similarLink}
        className="inline-flex items-center gap-1 text-sm font-medium text-green-800 underline underline-offset-2 hover:text-green-900">
        Read similar decisions <ArrowUpRight className="h-4 w-4" />
      </Link>

      <details className="rounded-lg bg-slate-50 p-4 text-sm text-slate-600">
        <summary className="cursor-pointer font-medium text-slate-800">About this estimate</summary>
        <div className="mt-2 space-y-2">
          <p>
            Outcomes and awards are read automatically from the text of published judgments on GOV.UK, so some will be wrong.
            The chance is a statistical model fitted to {nf.format(r.evaluation ? r.evaluation.trainN + r.evaluation.testN : 0)} decided claims
            using claim types, country, representation and the kind of employer.
            {r.evaluation && ` Tested on ${r.evaluation.testYears.join(" and ")} decisions it had not seen, it ranked winners above losers ${pct(r.evaluation.auc)} of the time.`}
          </p>
          <p>
            Award totals cover everything ordered in the judgment: for example basic and compensatory awards, injury to feelings,
            psychiatric injury, interest and uplifts. Costs and tribunal fees are not included. When remedy was decided at a separate
            hearing, the award is in a later judgment.
          </p>
          <p>
            We assumed the claim is in England &amp; Wales, and averaged over whether you and your employer have a lawyer.
            Salary is used only to express awards in weeks of pay. Job title and exact length of service are not recorded in the data, so they don't change the estimate.
          </p>
          {r.asOf && <p>Data last updated {formatDate(r.asOf)}.</p>}
          <p>This is general information, not legal advice. ACAS offers free advice, and early conciliation is required before most claims.</p>
        </div>
      </details>
    </div>
  );
}
