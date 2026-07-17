import { useNavigate } from "react-router-dom";
import { useState, useEffect } from "react";
import { api } from "@/lib/api";
import { toast } from "sonner";
import { Briefcase, UserX, Scale, Coins, Gavel, FileText, FileSignature, HelpCircle, ShieldCheck, ArrowRight, ListChecks, Search, GitCompare, ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";

const HERO_BG = "https://images.unsplash.com/photo-1552152370-fb05b25ff17d?crop=entropy&cs=srgb&fm=jpg&q=85&w=2400";

const PROBLEMS = [
  { key: "redundancy", q: "Have you been made redundant?", icon: Briefcase },
  { key: "dismissal", q: "Have you been dismissed from your job?", icon: UserX },
  { key: "discrimination", q: "Are you dealing with discrimination at work?", icon: Scale },
  { key: "unpaid", q: "Have you been paid incorrectly?", icon: Coins },
  { key: "challenge", q: "Do you want to challenge a workplace decision?", icon: Gavel },
  { key: "claim_help", q: "Do you need help preparing an employment claim?", icon: FileText },
  { key: "settlement", q: "Do you need to review a settlement agreement?", icon: FileSignature },
  { key: "unsure", q: "Not sure what type of help you need?", icon: HelpCircle },
];

const FEATURES = [
  { icon: ListChecks, t: "Guided intake", d: "A calm, one-question-at-a-time interview that gathers the facts and builds a chronology." },
  { icon: Search, t: "Issue spotting & research", d: "Surfaces potential issues with cautious language, legislation pointers and verifiable sources." },
  { icon: GitCompare, t: "Document comparison", d: "Substantive difference reports across contracts, letters, policies and settlements." },
];

export default function Landing() {
  const nav = useNavigate();
  const [loading, setLoading] = useState(null);
  const [forms, setForms] = useState(null);
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    api.get("/gov-forms").then(({ data }) => setForms(data)).catch(() => {});
    const onScroll = () => setScrolled(window.scrollY > 40);
    window.addEventListener("scroll", onScroll);
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  const start = async (key) => {
    setLoading(key);
    try {
      const { data } = await api.post("/matters", { problem_type: key, client_name: "New client" });
      nav(`/intake/${data.id}`);
    } catch {
      toast.error("Could not start. Please try again.");
      setLoading(null);
    }
  };

  return (
    <div className="relative min-h-screen text-white">
      {/* Fixed immersive background */}
      <div className="fixed inset-0 -z-10">
        <div className="absolute inset-0 bg-cover bg-center" style={{ backgroundImage: `url(${HERO_BG})` }} />
        <div className="absolute inset-0 bg-gradient-to-b from-slate-950/70 via-slate-900/65 to-slate-950/90" />
      </div>

      {/* Nav */}
      <header className={`fixed inset-x-0 top-0 z-40 transition-colors duration-300 ${scrolled ? "bg-slate-950/60 backdrop-blur-xl border-b border-white/10" : ""}`}>
        <div className="mx-auto flex h-20 max-w-7xl items-center justify-between px-6">
          <span className="font-serif text-2xl font-medium tracking-tight text-white">Employment</span>
          <nav className="flex items-center gap-1.5">
            <button data-testid="nav-forms-link" onClick={() => nav("/forms")} className="hidden rounded-full px-4 py-2 text-sm text-white/80 transition-colors hover:bg-white/10 hover:text-white sm:block">Tribunal forms</button>
            <button data-testid="open-dashboard-btn" onClick={() => nav("/app")} className="rounded-full border border-white/25 bg-white/5 px-5 py-2 text-sm font-medium text-white backdrop-blur transition-colors hover:bg-white/15">
              Dashboard
            </button>
          </nav>
        </div>
      </header>

      {/* Hero */}
      <section className="relative flex min-h-screen items-center">
        <div className="mx-auto w-full max-w-7xl px-6 pt-28">
          <div className="max-w-3xl animate-fade-up">
            <div className="mb-6 inline-flex items-center gap-2 rounded-full border border-white/20 bg-white/10 px-3.5 py-1.5 text-xs font-medium text-white/90 backdrop-blur">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-300" /> Supervised legal workflow — supports lawyers, never replaces judgement
            </div>
            <h1 className="font-serif text-5xl font-light leading-[0.95] tracking-tight text-white sm:text-6xl lg:text-7xl">
              Employment claims,<br /><span className="italic text-emerald-200">prepared with clarity.</span>
            </h1>
            <p className="mt-8 max-w-xl text-lg leading-relaxed text-white/75">
              Guided client intake, issue identification, document review, legal research and tribunal form
              preparation — combined into one calm, supervised workflow for employment lawyers.
            </p>
            <div className="mt-10 flex flex-wrap gap-3">
              <Button data-testid="hero-start-btn" size="lg" className="rounded-full bg-emerald-500 px-8 text-slate-950 hover:bg-emerald-400" onClick={() => document.getElementById("problems").scrollIntoView({ behavior: "smooth" })}>
                Start a client intake <ArrowRight className="ml-1.5 h-4 w-4" />
              </Button>
              <Button data-testid="hero-dashboard-btn" size="lg" variant="ghost" className="rounded-full border border-white/25 bg-white/5 px-8 text-white backdrop-blur hover:bg-white/15 hover:text-white" onClick={() => nav("/app")}>
                Open dashboard
              </Button>
            </div>
          </div>
        </div>
        <div className="absolute bottom-8 left-1/2 -translate-x-1/2 text-xs uppercase tracking-[0.3em] text-white/50">Scroll</div>
      </section>

      {/* Problem selector */}
      <section id="problems" className="relative py-24">
        <div className="mx-auto max-w-7xl px-6">
          <div className="mb-2 text-xs font-medium uppercase tracking-[0.25em] text-emerald-300/80">Get started</div>
          <h2 className="font-serif text-4xl font-light tracking-tight text-white sm:text-5xl">
            Have you recently experienced<br className="hidden sm:block" /> a problem at work?
          </h2>
          <p className="mt-4 max-w-xl text-white/70">Choose what best describes your situation. We'll ask a few simple questions and prepare everything for your lawyer to review.</p>
          <div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {PROBLEMS.map((p) => {
              const Icon = p.icon;
              return (
                <button
                  key={p.key}
                  data-testid={`problem-card-${p.key}`}
                  disabled={loading}
                  onClick={() => start(p.key)}
                  className="group flex flex-col items-start rounded-2xl border border-white/15 bg-white/10 p-6 text-left backdrop-blur-md transition-colors duration-200 hover:-translate-y-1.5 hover:border-emerald-300/40 hover:bg-white/20 focus:outline-none focus:ring-2 focus:ring-emerald-300 disabled:opacity-50"
                  style={{ transitionProperty: "transform, background-color, border-color" }}
                >
                  <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-white/15 text-emerald-200 transition-colors group-hover:bg-emerald-400 group-hover:text-slate-950">
                    <Icon className="h-5 w-5" />
                  </span>
                  <span className="mt-5 text-base font-medium leading-snug text-white">{p.q}</span>
                  <span className="mt-3 inline-flex items-center gap-1 text-sm font-medium text-emerald-200">
                    {loading === p.key ? "Starting…" : "Begin"} <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* Tribunal forms panel */}
      <section className="relative border-t border-white/10 py-24">
        <div className="mx-auto max-w-7xl px-6">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <div className="mb-2 text-xs font-medium uppercase tracking-[0.25em] text-emerald-300/80">Official sources</div>
              <h2 className="font-serif text-4xl font-light tracking-tight text-white sm:text-5xl">Employment tribunal forms</h2>
              <p className="mt-4 max-w-xl text-white/70">Official forms and guidance from HM Courts &amp; Tribunals Service. Links open on GOV.UK.</p>
            </div>
            <Button data-testid="all-forms-btn" variant="ghost" className="rounded-full border border-white/25 bg-white/5 text-white backdrop-blur hover:bg-white/15 hover:text-white" onClick={() => nav("/forms")}>
              View all forms &amp; guidance <ArrowRight className="ml-1 h-4 w-4" />
            </Button>
          </div>
          <div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {(forms?.forms || []).slice(0, 6).map((f) => (
              <a key={f.ref} href={f.url} target="_blank" rel="noopener noreferrer" data-testid={`home-form-${f.ref}`}
                className={`group flex items-start gap-3 rounded-2xl border bg-white/10 p-5 backdrop-blur-md transition-colors duration-200 hover:-translate-y-1.5 hover:bg-white/20 ${f.primary ? "border-emerald-300/40 ring-1 ring-emerald-300/20" : "border-white/15 hover:border-white/30"}`}
                style={{ transitionProperty: "transform, background-color, border-color" }}>
                <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${f.primary ? "bg-emerald-400 text-slate-950" : "bg-white/15 text-emerald-200"}`}><FileText className="h-5 w-5" /></span>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="rounded bg-white/15 px-1.5 py-0.5 font-mono text-xs font-medium text-white/80">{f.ref}</span>
                    {f.primary && <span className="rounded bg-emerald-400/20 px-1.5 py-0.5 text-xs font-medium text-emerald-200">MVP focus</span>}
                  </div>
                  <h3 className="mt-1.5 text-sm font-medium leading-snug text-white">{f.title}</h3>
                  <span className="mt-2 inline-flex items-center gap-1 text-xs text-emerald-200">Open on GOV.UK <ExternalLink className="h-3 w-3" /></span>
                </div>
              </a>
            ))}
          </div>
        </div>
      </section>

      {/* Features */}
      <section className="relative border-t border-white/10 py-24">
        <div className="mx-auto max-w-7xl px-6">
          <div className="grid gap-10 md:grid-cols-3">
            {FEATURES.map((f) => {
              const Icon = f.icon;
              return (
                <div key={f.t}>
                  <span className="flex h-12 w-12 items-center justify-center rounded-xl border border-white/15 bg-white/10 text-emerald-200 backdrop-blur"><Icon className="h-5 w-5" /></span>
                  <h3 className="mt-5 font-serif text-2xl font-light text-white">{f.t}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-white/70">{f.d}</p>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      <footer className="relative border-t border-white/10 py-12">
        <div className="mx-auto max-w-7xl px-6 text-sm text-white/55">
          <p className="max-w-3xl">This service supports legal professionals and does not replace professional judgement or constitute legal advice. Potential issues are shown for consideration, not as guaranteed outcomes. Limitation periods and legal authorities must be independently verified by a qualified lawyer.</p>
        </div>
      </footer>
    </div>
  );
}
