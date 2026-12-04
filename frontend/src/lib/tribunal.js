// Helpers for the Employment Tribunal decisions (case law) pages.

// Labels as published in the GOV.UK finder facet (tribunal_decision_categories).
export const CATEGORY_LABELS = {
  "age-discrimination": "Age Discrimination",
  "agency-workers": "Agency Workers",
  "blacklisting-regulations": "Blacklisting Regulations",
  "breach-of-contract": "Breach of Contract",
  "central-arbitration-committee-cac": "Central Arbitration Committee (CAC)",
  "certification-officer": "Certification Officer",
  "contract-of-employment": "Contract of Employment",
  "disability-discrimination": "Disability Discrimination",
  "employment-agencies-act-1973": "Employment Agencies Act 1973",
  "equal-pay-act": "Equal Pay Act",
  "european-material": "European Material",
  "fixed-term-regulations": "Fixed Term Regulations",
  "flexible-working": "Flexible Working",
  "harassment": "Harassment",
  "health-safety": "Health & Safety",
  "human-rights": "Human Rights",
  "improvement-notice": "Improvement Notice",
  "interim-relief": "Interim Relief",
  "jurisdictional-points": "Jurisdictional Points",
  "maternity-and-pregnancy-rights": "Maternity and Pregnancy Rights",
  "national-minimum-wage": "National Minimum Wage",
  "national-security": "National Security",
  "notice-appeal": "Notice Appeal",
  "parental-and-maternity-leave": "Parental and Maternity Leave",
  "part-time-workers": "Part Time Workers",
  "pension": "Pension",
  "practice-and-procedure-issues": "Practice and Procedure Issues",
  "protective-award": "Protective Award",
  "public-interest-disclosure": "Public Interest Disclosure",
  "race-discrimination": "Race Discrimination",
  "redundancy": "Redundancy",
  "religion-or-belief-discrimination": "Religion or Belief Discrimination",
  "renumeration": "Remuneration",
  "reorganisation": "Reorganisation",
  "reserved-forces-act": "Reserved Forces Act",
  "right-to-be-accompanied": "Right To Be Accompanied",
  "rights-on-insolvency": "Rights on Insolvency",
  "sex-discrimination": "Sex Discrimination",
  "sexual-orientation-discrimination-transexualism": "Sexual Orientation Discrimination/Transexualism",
  "statutory-discipline-and-grievance-procedures": "Statutory Discipline and Grievance Procedures",
  "tax": "Tax",
  "temporary-employment": "Temporary Employment",
  "time-limits": "Time Limits",
  "time-off": "Time Off",
  "time-to-train": "Time to Train",
  "trade-union-membership": "Trade Union Membership",
  "trade-union-rights": "Trade Union Rights",
  "transfer-of-undertakings": "Transfer of Undertakings",
  "unfair-dismissal": "Unfair Dismissal",
  "unlawful-deduction-from-wages": "Unlawful Deduction from Wages",
  "victimisation-discrimination": "Victimisation Discrimination",
  "working-time-regulations": "Working Time Regulations",
  "written-pay-statement": "Written Pay Statement",
  "written-statements": "Written Statements",
};

export const COUNTRIES = {
  "england-and-wales": { label: "England & Wales", short: "E&W" },
  scotland: { label: "Scotland", short: "Scot" },
};

export const categoryLabel = (slug) =>
  CATEGORY_LABELS[slug] || (slug || "").replace(/-/g, " ").replace(/^\w/, (c) => c.toUpperCase());

export const countryLabel = (c) => (COUNTRIES[c] ? COUNTRIES[c].label : c || "Unknown");

export function formatDate(iso, opts = { day: "numeric", month: "short", year: "numeric" }) {
  if (!iso) return "—";
  const d = new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-GB", { timeZone: "UTC", ...opts });
}

export function timeAgo(iso) {
  if (!iso) return null;
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 90) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} days ago`;
}

export const nf = new Intl.NumberFormat("en-GB");

/** Words to highlight from a search query (drops negations, keeps quoted phrases whole). */
export function queryTerms(q) {
  if (!q) return [];
  const terms = [];
  const re = /"([^"]+)"|(\S+)/g;
  let m;
  while ((m = re.exec(q))) {
    const t = (m[1] || m[2] || "").trim();
    if (!t || t.startsWith("-") || t.length < 2) continue;
    terms.push(t);
  }
  return terms;
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Regex matching any of the terms (case-insensitive), or null. */
export function termsRegex(terms) {
  const t = terms.filter(Boolean).sort((a, b) => b.length - a.length).map(escapeRe);
  return t.length ? new RegExp(`(${t.join("|")})`, "gi") : null;
}

/** Split text into [{text, hit}] segments for highlighting. */
export function splitHits(text, re) {
  if (!re || !text) return [{ text: text || "", hit: false }];
  const out = [];
  let last = 0;
  text.replace(re, (match, _g, offset) => {
    if (offset > last) out.push({ text: text.slice(last, offset), hit: false });
    out.push({ text: match, hit: true });
    last = offset + match.length;
    return match;
  });
  if (last < text.length) out.push({ text: text.slice(last), hit: false });
  return out;
}

const HEADER_KEYS = /^(Claimants?|Respondents?|Heard (?:at|by|on)|On|Before|Held at|Members?|Judge|Appearances?)\s*:\s*(.+)$/i;
const isHeading = (l) => l.length <= 90 && /[A-Z]/.test(l) && l === l.toUpperCase() && !/^\(?[ivx]+\)?\.?$/i.test(l);

/**
 * Turn PDF-extracted decision text (one visual line per line) into blocks:
 * {type: "meta", rows: [[k, v]]} | {type: "heading", text} | {type: "para", num, text}
 * Repeated page headers ("Case Number: …" + page number) are dropped.
 */
export function formatDecision(raw) {
  const lines = (raw || "").split(/\n/).map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean);
  const blocks = [];
  const meta = [];
  let para = null;
  let seenCaseNo = false;
  let seenNumbered = false;
  let prev = "";

  const flush = () => { if (para) { blocks.push(para); para = null; } };
  const ends = (l) => /[.:;?!”"’)]$/.test(l);
  const isNumbered = (l) => /^\d{1,3}\.(\s|$)/.test(l || "");
  const isFurniture = (l) => /^\d{1,3}$/.test(l) || /^Page \d+( of \d+)?$/i.test(l) || /^\d{4,7}\/\d{4}( Page \d+)?$/i.test(l);

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const next = lines[i + 1] || "";
    // page furniture: running "Case Number: …" headers and page numbers
    if (/^Case (?:Numbers?|No\.?)s?\s*:/i.test(line)) {
      if (!seenCaseNo) meta.push(["Case number", line.split(":").slice(1).join(":").replace(/\s*Page \d+.*$/i, "").trim()]);
      seenCaseNo = true;
      if (/^\d{1,3}$/.test(next)) i += 1;
      continue;
    }
    if (isFurniture(line)) continue;

    const hm = blocks.length < 4 && !para && HEADER_KEYS.exec(line);
    if (hm && meta.length < 14) { meta.push([hm[1], hm[2]]); prev = line; continue; }

    if (isHeading(line)) { flush(); blocks.push({ type: "heading", text: line }); prev = line; continue; }

    const num = /^(\d{1,3})\.\s*(.*)$/.exec(line);
    if (num) {
      flush();
      seenNumbered = true;
      para = { type: "para", num: num[1], text: num[2] };
      prev = line;
      continue;
    }
    const sub = /^(\([a-z0-9ivx]{1,5}\)|[a-z]\.)\s+(.*)$/.exec(line) || /^(\([A-Z]\))\s+(.*)$/.exec(line);
    if (sub) {
      flush();
      para = { type: "para", sub: sub[1], text: sub[2] };
      prev = line;
      continue;
    }

    // short unpunctuated line after a finished sentence, leading into a numbered paragraph -> subheading
    const prevDone = !para || ends(prev) || !prev;
    if (seenNumbered && prevDone && line.length < 70 && !ends(line) && /^[A-Z(]/.test(line)) {
      let text = line;
      let j = i + 1;
      while (j < lines.length && !isNumbered(lines[j]) && !isFurniture(lines[j]) && lines[j].length < 60 && !ends(lines[j])) {
        text += /[–-]$/.test(text) || /^[a-z]/.test(lines[j]) ? ` ${lines[j]}` : ` · ${lines[j]}`;
        j += 1;
      }
      if (isNumbered(lines[j]) || j > i + 1) {
        flush();
        blocks.push({ type: "subheading", text });
        prev = lines[j - 1];
        i = j - 1;
        continue;
      }
    }

    // Before the numbered reasons start, header lines are short and stand alone.
    const breakHere = !para || (ends(prev) && prev.length < 62) || (!seenNumbered && prev.length < 62);
    if (breakHere) {
      flush();
      para = { type: "para", text: line, pre: !seenNumbered && line.length < 62 };
    } else {
      para.text = para.text ? `${para.text}${para.text.endsWith("-") ? "" : " "}${line}` : line;
    }
    prev = line;
  }
  flush();
  return meta.length ? [{ type: "meta", rows: meta }, ...blocks] : blocks;
}

export function citation(d) {
  const cn = (d.case_numbers || []).join(", ");
  const parties = d.claimant && d.respondent ? `${d.claimant} v ${d.respondent}` : d.title;
  const date = d.decision_date ? formatDate(d.decision_date, { day: "numeric", month: "long", year: "numeric" }) : "";
  return `${parties} (Employment Tribunal${d.country ? `, ${countryLabel(d.country)}` : ""}, ${cn}${date ? `, ${date}` : ""})`;
}

/** The employer in a respondent string, for company search: drops "and others" and named individuals after it. */
export function primaryRespondent(r) {
  return String(r || "")
    .replace(/^\(1\)\s*/, "")
    .split(/\s+\(2\)\s+|\s+(?:and|&)\s+(?:(?:Mr|Mrs|Ms|Miss|Mx|Dr)\.?\s)/)[0]
    .replace(/\s*(?:,|and|&)\s*(?:others?|another)\s*$/i, "")
    .trim();
}
