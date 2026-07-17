import { useNavigate } from "react-router-dom";
import { useState } from "react";
import { api } from "@/lib/api";
import { toast } from "sonner";
import { Scale, Briefcase, UserX, FileText, Gavel, Coins, FileSignature, HelpCircle, ShieldCheck, ArrowRight, ListChecks, Search, GitCompare } from "lucide-react";
import { Button } from "@/components/ui/button";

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

  const start = async (key) => {
    setLoading(key);
    try {
      const { data } = await api.post("/matters", { problem_type: key, client_name: "New client" });
      nav(`/intake/${data.id}`);
    } catch (e) {
      toast.error("Could not start. Please try again.");
      setLoading(null);
    }
  };

  return (
    <div className="min-h-screen bg-stone-50">
      <header className="mx-auto flex max-w-7xl items-center justify-between px-6 py-6">
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-md bg-green-800 text-white"><Scale className="h-5 w-5" /></span>
          <span className="font-serif text-2xl font-semibold tracking-tight text-slate-900">ClaimPath</span>
          <span className="text-xs font-medium uppercase tracking-[0.2em] text-slate-400">Employment</span>
        </div>
        <Button data-testid="open-dashboard-btn" variant="outline" className="rounded-full" onClick={() => nav("/app")}>
          Lawyer dashboard <ArrowRight className="ml-1 h-4 w-4" />
        </Button>
      </header>

      {/* Hero */}
      <section className="relative mx-auto max-w-7xl px-6 pb-8 pt-8 lg:pt-16">
        <div className="grid items-center gap-12 lg:grid-cols-2">
          <div className="animate-fade-up">
            <div className="mb-5 inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-medium text-slate-600">
              <ShieldCheck className="h-3.5 w-3.5 text-green-700" /> Supervised legal workflow — supports lawyers, never replaces judgement
            </div>
            <h1 className="font-serif text-4xl font-semibold leading-none tracking-tight text-slate-900 sm:text-5xl lg:text-6xl">
              Employment claims,<br />prepared with clarity.
            </h1>
            <p className="mt-6 max-w-lg text-base leading-relaxed text-slate-600">
              ClaimPath combines guided client intake, issue identification, document review, legal research and
              tribunal form preparation into one supervised workflow for employment lawyers.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Button data-testid="hero-start-btn" size="lg" className="rounded-full bg-green-800 px-7 hover:bg-green-900" onClick={() => document.getElementById("problems").scrollIntoView({ behavior: "smooth" })}>
                Start a client intake
              </Button>
              <Button data-testid="hero-dashboard-btn" size="lg" variant="ghost" className="rounded-full" onClick={() => nav("/app")}>
                Open lawyer dashboard
              </Button>
            </div>
          </div>
          <div className="relative animate-fade-in">
            <div className="overflow-hidden rounded-2xl border border-slate-200 shadow-2xl shadow-slate-200/50">
              <img src="https://images.unsplash.com/photo-1706689656095-168768dc20a5?crop=entropy&cs=srgb&fm=jpg&ixid=M3w3NDk1Nzl8MHwxfHNlYXJjaHw0fHxjYWxtJTIwbW9kZXJuJTIwb2ZmaWNlJTIwZGVza3xlbnwwfHx8fDE3ODQxODY3MDd8MA&ixlib=rb-4.1.0&q=85" alt="Calm office" className="h-[420px] w-full object-cover" />
            </div>
          </div>
        </div>
      </section>

      {/* Problem selector */}
      <section id="problems" className="mx-auto max-w-7xl px-6 py-16">
        <div className="mb-2 text-xs font-medium uppercase tracking-[0.2em] text-slate-400">Get started</div>
        <h2 className="font-serif text-3xl font-semibold tracking-tight text-slate-900 sm:text-4xl">
          Have you recently experienced a problem at work?
        </h2>
        <p className="mt-3 max-w-xl text-slate-600">Choose what best describes your situation. We'll ask a few simple questions and prepare everything for your lawyer to review.</p>
        <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {PROBLEMS.map((p) => {
            const Icon = p.icon;
            return (
              <button
                key={p.key}
                data-testid={`problem-card-${p.key}`}
                disabled={loading}
                onClick={() => start(p.key)}
                className="group flex flex-col items-start rounded-xl border border-slate-200 bg-white p-6 text-left transition-colors duration-200 hover:border-green-700 hover:-translate-y-1 hover:shadow-lg focus:outline-none focus:ring-2 focus:ring-green-800 focus:ring-offset-2 disabled:opacity-50"
                style={{ transitionProperty: "transform, box-shadow, border-color" }}
              >
                <span className="flex h-11 w-11 items-center justify-center rounded-lg bg-green-50 text-green-800 transition-colors group-hover:bg-green-800 group-hover:text-white">
                  <Icon className="h-5 w-5" />
                </span>
                <span className="mt-4 text-base font-medium leading-snug text-slate-900">{p.q}</span>
                <span className="mt-3 inline-flex items-center gap-1 text-sm font-medium text-green-800">
                  {loading === p.key ? "Starting…" : "Begin"} <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Features */}
      <section className="border-t border-slate-200 bg-white py-16">
        <div className="mx-auto max-w-7xl px-6">
          <div className="grid gap-8 md:grid-cols-3">
            {FEATURES.map((f) => {
              const Icon = f.icon;
              return (
                <div key={f.t}>
                  <span className="flex h-11 w-11 items-center justify-center rounded-lg bg-slate-900 text-white"><Icon className="h-5 w-5" /></span>
                  <h3 className="mt-4 text-xl font-medium text-slate-900">{f.t}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-slate-600">{f.d}</p>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      <footer className="border-t border-slate-200 bg-stone-50 py-10">
        <div className="mx-auto max-w-7xl px-6 text-sm text-slate-500">
          <p className="max-w-3xl">ClaimPath supports legal professionals and does not replace professional judgement or constitute legal advice. Potential issues are shown for consideration, not as guaranteed outcomes. Limitation periods and legal authorities must be independently verified by a qualified lawyer.</p>
        </div>
      </footer>
    </div>
  );
}
