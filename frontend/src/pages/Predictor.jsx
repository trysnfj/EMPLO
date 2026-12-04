import { useState } from "react";
import { Link } from "react-router-dom";
import { TrendingUp, Info, Lock } from "lucide-react";
import { Nav } from "@/components/Nav";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { PREDICTOR } from "@/constants/testIds";

const PRICE = "£19";

// Claim types follow the jurisdiction categories used on GOV.UK tribunal decisions.
export const CLAIM_TYPES = [
  "Age Discrimination",
  "Breach of Contract",
  "Disability Discrimination",
  "Equal Pay",
  "Holiday Pay",
  "Maternity / Pregnancy Discrimination",
  "Part-Time Workers",
  "Public Interest Disclosure (Whistleblowing)",
  "Race Discrimination",
  "Redundancy Pay",
  "Religion or Belief Discrimination",
  "Sex Discrimination",
  "Sexual Orientation Discrimination",
  "Unfair Dismissal",
  "Unlawful Deduction from Wages",
  "Working Time Regulations",
];

export const INDUSTRIES = [
  "Advertising",
  "Agriculture",
  "Construction",
  "Education",
  "Energy & Utilities",
  "Financial Services",
  "Healthcare",
  "Hospitality",
  "Information Technology",
  "Legal Services",
  "Logistics & Transport",
  "Manufacturing",
  "Media & Entertainment",
  "Public Sector",
  "Real Estate",
  "Retail",
  "Social Care",
  "Telecommunications",
  "Other",
];

const Field = ({ id, label, children }) => (
  <div className="space-y-2">
    <Label htmlFor={id} className="text-sm font-medium text-slate-800">{label}</Label>
    {children}
  </div>
);

export default function Predictor() {
  const [form, setForm] = useState({ claimType: "", salary: "", service: "", industry: "", jobTitle: "" });
  const [consent, setConsent] = useState(false);
  const [error, setError] = useState("");
  const [submitted, setSubmitted] = useState(false);

  const set = (k) => (v) => setForm((f) => ({ ...f, [k]: typeof v === "string" ? v : v.target.value }));

  const validate = () => {
    if (!form.claimType) return "Please select a claim type.";
    const salary = Number(form.salary);
    if (form.salary === "" || !Number.isFinite(salary) || salary < 0) return "Please enter a valid annual salary.";
    const service = Number(form.service);
    if (form.service === "" || !Number.isFinite(service) || service < 0 || service > 60) return "Please enter your length of service in years.";
    if (!form.industry) return "Please select your employer's industry.";
    if (!form.jobTitle.trim()) return "Please enter your job title.";
    if (!consent) return "Please confirm you understand the cancellation terms before continuing.";
    return "";
  };

  const onSubmit = (e) => {
    e.preventDefault();
    const msg = validate();
    setError(msg);
    if (msg) return;
    // Payment checkout and the prediction service are not connected yet.
    setSubmitted(true);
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

          <Field id="claim-type" label="Claim type">
            <Select value={form.claimType} onValueChange={set("claimType")}>
              <SelectTrigger id="claim-type" data-testid={PREDICTOR.claimTypeSelect}>
                <SelectValue placeholder="Select claim type" />
              </SelectTrigger>
              <SelectContent>
                {CLAIM_TYPES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
              </SelectContent>
            </Select>
          </Field>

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
                {INDUSTRIES.map((i) => <SelectItem key={i} value={i}>{i}</SelectItem>)}
              </SelectContent>
            </Select>
          </Field>

          <Field id="job-title" label="Job title">
            <Input id="job-title" placeholder="e.g. Store Manager" maxLength={120}
              value={form.jobTitle} onChange={set("jobTitle")} data-testid={PREDICTOR.jobTitleInput} />
          </Field>

          <div className="flex items-start gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4">
            <Checkbox id="consent" checked={consent} onCheckedChange={(v) => setConsent(v === true)}
              className="mt-0.5" data-testid={PREDICTOR.consentCheckbox} />
            <Label htmlFor="consent" className="text-sm font-normal leading-relaxed text-slate-700">
              I ask for my report to be delivered immediately after payment, and I understand that I will lose my
              14-day right to cancel once it has been delivered. My rights if a report is faulty or not as described
              are not affected.
            </Label>
          </div>

          <p className="text-sm text-slate-600">
            One-off payment of {PRICE}. See our{" "}
            <Link to="/terms" className="font-medium text-green-800 underline underline-offset-2 hover:text-green-900"
              data-testid={PREDICTOR.termsLink}>Terms &amp; Conditions</Link>.
          </p>

          {error && (
            <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900"
              data-testid={PREDICTOR.formError}>{error}</p>
          )}

          {submitted && !error && (
            <div role="status" className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm text-amber-900"
              data-testid={PREDICTOR.pendingNotice}>
              <Info className="mt-0.5 h-4 w-4 shrink-0" />
              Payments and predictions are not live yet. You have not been charged. Your details have not been saved.
            </div>
          )}

          <Button type="submit" size="lg" className="w-full bg-green-800 text-white hover:bg-green-900"
            data-testid={PREDICTOR.submitButton}>
            <Lock className="mr-2 h-4 w-4" /> Predict My Outcome
          </Button>

          <p className="text-center text-xs text-slate-500">
            Based on published Employment Tribunal decisions on GOV.UK. Not legal advice.
          </p>
        </form>
      </main>
    </div>
  );
}
