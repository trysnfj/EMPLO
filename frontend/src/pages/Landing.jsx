import { useNavigate } from "react-router-dom";
import { useState, useEffect, useRef } from "react";
import { api } from "@/lib/api";
import { toast } from "sonner";
import { Briefcase, UserX, Scale, Coins, Gavel, FileText, FileSignature, HelpCircle, ShieldCheck, ArrowRight, ListChecks, Search, GitCompare, ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";

const INK = "#203727";
const CREAM = "#fbfff4";
const HERO_IMG = "https://static.prod-images.emergentagent.com/jobs/24a9988c-9f50-4232-8b87-cdd4daf87c63/images/e0b3a0d3c13982bf0874ffd9834b737535bc03c45370cc23c3f715426b2ad45e.png";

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

function Reveal({ children, delay = 0, className = "" }) {
  const ref = useRef(null);
  const [vis, setVis] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setVis(true); io.disconnect(); } }, { threshold: 0.12 });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return <div ref={ref} style={{ transitionDelay: `${delay}ms` }} className={`reveal ${vis ? "is-visible" : ""} ${className}`}>{children}</div>;
}

export default function Landing() {
  const nav = useNavigate();
  const [loading, setLoading] = useState(null);
  const [forms, setForms] = useState(null);
  const [scrolled, setScrolled] = useState(false);
  const [y, setY] = useState(0);

  useEffect(() => {
    api.get("/gov-forms").then(({ data }) => setForms(data)).catch(() => {});
    let raf = null;
    const onScroll = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => { setY(window.scrollY); setScrolled(window.scrollY > 40); raf = null; });
    };
    window.addEventListener("scroll", onScroll, { passive: true });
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

  const startRespondent = async () => {
    setLoading("respondent");
    try {
      const { data } = await api.post("/matters", { problem_type: "respondent_response", party: "respondent", client_name: "Respondent" });
      nav(`/intake/${data.id}`);
    } catch {
      toast.error("Could not start. Please try again.");
      setLoading(null);
    }
  };

  return (
    <div className="relative min-h-screen overflow-x-hidden" style={{ background: CREAM, color: INK }}>
      {/* Animated organic background (EverSwap-style: cream + forest green) */}
      <div className="pointer-events-none fixed inset-0 -z-10" style={{ transform: `translateY(${y * 0.15}px)` }}>
        <div className="blob-a absolute -left-32 top-[-8%] h-[42rem] w-[42rem] rounded-full blur-3xl" style={{ background: "radial-gradient(circle, rgba(32,55,39,0.20), transparent 70%)" }} />
        <div className="blob-b absolute right-[-12rem] top-[18%] h-[46rem] w-[46rem] rounded-full blur-3xl" style={{ background: "radial-gradient(circle, rgba(74,122,90,0.22), transparent 70%)" }} />
        <div className="blob-c absolute left-[20%] top-[60%] h-[40rem] w-[40rem] rounded-full blur-3xl" style={{ background: "radial-gradient(circle, rgba(32,55,39,0.16), transparent 70%)" }} />
      </div>

      {/* Nav */}
      <header className={`fixed inset-x-0 top-0 z-40 transition-colors duration-300 ${scrolled ? "border-b backdrop-blur-xl" : ""}`} style={scrolled ? { background: "rgba(251,255,244,0.75)", borderColor: "rgba(32,55,39,0.1)" } : {}}>
        <div className="mx-auto flex h-20 max-w-7xl items-center justify-between px-6" style={{ color: scrolled ? INK : "#ffffff" }}>
          <span className="font-serif text-2xl font-medium tracking-tight">Employment</span>
          <nav className="flex items-center gap-1.5">
            <button data-testid="nav-forms-link" onClick={() => nav("/forms")} className="hidden rounded-full px-4 py-2 text-sm transition-colors hover:bg-white/15 sm:block">Tribunal forms</button>
            <button data-testid="open-dashboard-btn" onClick={() => nav("/app")} className="rounded-full border px-5 py-2 text-sm font-medium transition-colors hover:bg-white/15" style={{ borderColor: scrolled ? "rgba(32,55,39,0.25)" : "rgba(255,255,255,0.4)" }}>
              Dashboard
            </button>
          </nav>
        </div>
      </header>

      {/* Hero */}
      <section className="relative flex min-h-screen items-center overflow-hidden">
        <div className="absolute inset-0 -z-0">
          <div className="absolute inset-0 bg-cover bg-center" style={{ backgroundImage: `url(${HERO_IMG})`, transform: `translateY(${y * 0.25}px) scale(1.1)` }} />
          <div className="absolute inset-0" style={{ background: "linear-gradient(to bottom, rgba(20,34,24,0.35) 0%, rgba(20,34,24,0.15) 40%, rgba(251,255,244,0.0) 62%, rgba(251,255,244,0.85) 90%, #fbfff4 100%)" }} />
        </div>
        <div className="relative z-10 mx-auto w-full max-w-7xl px-6 pt-28" style={{ transform: `translateY(${y * -0.12}px)`, opacity: Math.max(0, 1 - y / 700) }}>
          <div className="max-w-3xl animate-fade-up">
            <div className="mb-6 inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-xs font-medium text-white" style={{ borderColor: "rgba(255,255,255,0.3)", background: "rgba(255,255,255,0.12)", backdropFilter: "blur(8px)" }}>
              <ShieldCheck className="h-3.5 w-3.5" /> Supervised legal workflow — supports lawyers, never replaces judgement
            </div>
            <h1 className="font-serif text-5xl font-light leading-[0.95] tracking-tight text-white sm:text-6xl lg:text-7xl" style={{ textShadow: "0 2px 24px rgba(20,34,24,0.35)" }}>
              Employment claims,<br /><span className="italic" style={{ color: "#e7f3ea" }}>prepared with clarity.</span>
            </h1>
            <p className="mt-8 max-w-xl text-lg leading-relaxed text-white/90" style={{ textShadow: "0 1px 12px rgba(20,34,24,0.4)" }}>
              Guided client intake, issue identification, document review, legal research and tribunal form
              preparation — combined into one calm, supervised workflow for employment lawyers.
            </p>
            <div className="mt-10 flex flex-wrap gap-3">
              <Button data-testid="hero-start-btn" size="lg" className="rounded-full px-8 hover:opacity-90" style={{ background: CREAM, color: INK }} onClick={() => document.getElementById("problems").scrollIntoView({ behavior: "smooth" })}>
                Start a client intake <ArrowRight className="ml-1.5 h-4 w-4" />
              </Button>
              <Button data-testid="hero-dashboard-btn" size="lg" variant="ghost" className="rounded-full border px-8 text-white hover:bg-white/15 hover:text-white" style={{ borderColor: "rgba(255,255,255,0.4)" }} onClick={() => nav("/app")}>
                Open dashboard
              </Button>
            </div>
          </div>
        </div>
        <div className="absolute bottom-8 left-1/2 z-10 -translate-x-1/2 text-xs uppercase tracking-[0.3em] text-white/70">Scroll</div>
      </section>

      {/* Problem selector */}
      <section id="problems" className="relative py-24">
        <div className="mx-auto max-w-7xl px-6">
          <Reveal>
            <div className="mb-2 text-xs font-medium uppercase tracking-[0.25em]" style={{ color: "rgba(32,55,39,0.55)" }}>Get started</div>
            <h2 className="font-serif text-4xl font-light tracking-tight sm:text-5xl">
              Have you recently experienced<br className="hidden sm:block" /> a problem at work?
            </h2>
            <p className="mt-4 max-w-xl" style={{ color: "rgba(32,55,39,0.7)" }}>Choose what best describes your situation. We'll ask a few simple questions and prepare everything for your lawyer to review.</p>
          </Reveal>
          <div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {PROBLEMS.map((p, i) => {
              const Icon = p.icon;
              return (
                <Reveal key={p.key} delay={i * 70}>
                  <button
                    data-testid={`problem-card-${p.key}`}
                    disabled={loading}
                    onClick={() => start(p.key)}
                    className="group flex h-full w-full flex-col items-start rounded-2xl border bg-white/60 p-6 text-left backdrop-blur-md transition-colors duration-200 hover:-translate-y-1.5 hover:bg-white focus:outline-none focus:ring-2 focus:ring-[#203727] disabled:opacity-50"
                    style={{ borderColor: "rgba(32,55,39,0.1)", transitionProperty: "transform, background-color, border-color" }}
                  >
                    <span className="flex h-11 w-11 items-center justify-center rounded-xl transition-colors group-hover:bg-[#203727] group-hover:text-[#fbfff4]" style={{ background: "rgba(32,55,39,0.08)", color: INK }}>
                      <Icon className="h-5 w-5" />
                    </span>
                    <span className="mt-5 text-base font-medium leading-snug">{p.q}</span>
                    <span className="mt-3 inline-flex items-center gap-1 text-sm font-medium" style={{ color: "#4a7a5a" }}>
                      {loading === p.key ? "Starting…" : "Begin"} <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
                    </span>
                  </button>
                </Reveal>
              );
            })}
          </div>
        </div>
      </section>

      {/* Respondent intake — parallel journey for employers */}
      <section className="relative border-t py-24" style={{ borderColor: "rgba(32,55,39,0.1)" }}>
        <div className="mx-auto max-w-7xl px-6">
          <Reveal>
            <div className="overflow-hidden rounded-3xl border bg-white/60 p-10 backdrop-blur-md sm:p-14" style={{ borderColor: "rgba(32,55,39,0.12)" }}>
              <div className="grid items-center gap-8 lg:grid-cols-2">
                <div>
                  <div className="mb-2 text-xs font-medium uppercase tracking-[0.25em]" style={{ color: "rgba(32,55,39,0.55)" }}>For employers</div>
                  <h2 className="font-serif text-4xl font-light tracking-tight sm:text-5xl">Responding to a claim?</h2>
                  <p className="mt-4 max-w-lg" style={{ color: "rgba(32,55,39,0.7)" }}>
                    If your organisation has received an employment tribunal claim (form ET1), start a respondent intake.
                    We'll gather your response details, flag the 28-day deadline, and prepare draft wording for the
                    response form (ET3) — in parallel to the claimant journey.
                  </p>
                  <div className="mt-8">
                    <Button data-testid="respondent-intake-btn" size="lg" disabled={loading} className="rounded-full px-8 hover:opacity-90" style={{ background: INK, color: CREAM }} onClick={startRespondent}>
                      {loading === "respondent" ? "Starting…" : "Start a respondent intake"} <ArrowRight className="ml-1.5 h-4 w-4" />
                    </Button>
                  </div>
                </div>
                <div className="grid gap-3">
                  {[
                    { t: "Confirm respondent details", d: "Organisation name, address and contact." },
                    { t: "State your position", d: "Whether you resist all, part or none of the claim." },
                    { t: "Draft ET3 grounds of resistance", d: "AI-drafted wording from your facts, fully editable." },
                  ].map((x, i) => (
                    <div key={i} className="flex items-start gap-3 rounded-2xl border bg-white/70 p-4" style={{ borderColor: "rgba(32,55,39,0.1)" }}>
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg" style={{ background: "rgba(32,55,39,0.08)", color: INK }}><Scale className="h-4 w-4" /></span>
                      <div><p className="text-sm font-medium">{x.t}</p><p className="text-xs" style={{ color: "rgba(32,55,39,0.6)" }}>{x.d}</p></div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </Reveal>
        </div>
      </section>

      {/* Tribunal forms panel */}
      <section className="relative border-t py-24" style={{ borderColor: "rgba(32,55,39,0.1)" }}>
        <div className="mx-auto max-w-7xl px-6">
          <Reveal>
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <div className="mb-2 text-xs font-medium uppercase tracking-[0.25em]" style={{ color: "rgba(32,55,39,0.55)" }}>Official sources</div>
                <h2 className="font-serif text-4xl font-light tracking-tight sm:text-5xl">Employment tribunal forms</h2>
                <p className="mt-4 max-w-xl" style={{ color: "rgba(32,55,39,0.7)" }}>Official forms and guidance from HM Courts &amp; Tribunals Service. Links open on GOV.UK.</p>
              </div>
              <Button data-testid="all-forms-btn" variant="ghost" className="rounded-full border hover:bg-[#203727]/8" style={{ borderColor: "rgba(32,55,39,0.25)", color: INK }} onClick={() => nav("/forms")}>
                View all forms &amp; guidance <ArrowRight className="ml-1 h-4 w-4" />
              </Button>
            </div>
          </Reveal>
          <div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {(forms?.forms || []).slice(0, 6).map((f, i) => (
              <Reveal key={f.ref} delay={i * 70}>
                <a href={f.url} target="_blank" rel="noopener noreferrer" data-testid={`home-form-${f.ref}`}
                  className="group flex h-full items-start gap-3 rounded-2xl border bg-white/60 p-5 backdrop-blur-md transition-colors duration-200 hover:-translate-y-1.5 hover:bg-white"
                  style={{ borderColor: f.primary ? "rgba(74,122,90,0.5)" : "rgba(32,55,39,0.1)", transitionProperty: "transform, background-color, border-color" }}>
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl" style={f.primary ? { background: INK, color: CREAM } : { background: "rgba(32,55,39,0.08)", color: INK }}><FileText className="h-5 w-5" /></span>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="rounded px-1.5 py-0.5 font-mono text-xs font-medium" style={{ background: "rgba(32,55,39,0.08)", color: "rgba(32,55,39,0.8)" }}>{f.ref}</span>
                      {f.primary && <span className="rounded px-1.5 py-0.5 text-xs font-medium" style={{ background: "rgba(74,122,90,0.18)", color: "#3c6349" }}>MVP focus</span>}
                    </div>
                    <h3 className="mt-1.5 text-sm font-medium leading-snug">{f.title}</h3>
                    <span className="mt-2 inline-flex items-center gap-1 text-xs" style={{ color: "#4a7a5a" }}>Open on GOV.UK <ExternalLink className="h-3 w-3" /></span>
                  </div>
                </a>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* Features */}
      <section className="relative border-t py-24" style={{ borderColor: "rgba(32,55,39,0.1)" }}>
        <div className="mx-auto max-w-7xl px-6">
          <div className="grid gap-10 md:grid-cols-3">
            {FEATURES.map((f, i) => {
              const Icon = f.icon;
              return (
                <Reveal key={f.t} delay={i * 90}>
                  <span className="flex h-12 w-12 items-center justify-center rounded-xl border" style={{ borderColor: "rgba(32,55,39,0.12)", background: "rgba(255,255,255,0.5)", color: INK }}><Icon className="h-5 w-5" /></span>
                  <h3 className="mt-5 font-serif text-2xl font-light">{f.t}</h3>
                  <p className="mt-2 text-sm leading-relaxed" style={{ color: "rgba(32,55,39,0.7)" }}>{f.d}</p>
                </Reveal>
              );
            })}
          </div>
        </div>
      </section>

      <footer className="relative border-t py-12" style={{ borderColor: "rgba(32,55,39,0.1)" }}>
        <div className="mx-auto max-w-7xl px-6 text-sm" style={{ color: "rgba(32,55,39,0.55)" }}>
          <p className="max-w-3xl">This service supports legal professionals and does not replace professional judgement or constitute legal advice. Potential issues are shown for consideration, not as guaranteed outcomes. Limitation periods and legal authorities must be independently verified by a qualified lawyer.</p>
        </div>
      </footer>
    </div>
  );
}
