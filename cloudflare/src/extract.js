// Heuristic extraction of structured facts from Employment Tribunal judgment text.
//
// GOV.UK publishes the text but not the result, so outcome, award and representation are read
// from the "JUDGMENT" section with rules calibrated on a random sample of decisions. They are
// labels for aggregate analysis, not a substitute for reading the decision.

export const OUTCOMES = ["unknown", "won", "partly won", "lost", "struck out", "withdrawn or settled"];
export const OUTCOME = { unknown: 0, won: 1, partial: 2, lost: 3, struck: 4, withdrawn: 5 };
export const RESPONDENT_TYPES = ["Other", "Company", "Public sector", "NHS & health", "Education", "Individual"];

const MAX_AWARD = 5_000_000;
const flat = (s) => s.replace(/\s+/g, " ").trim();

// Lines that open a dispositive section: "JUDGMENT", "RESERVED JUDGMENT", "JUDGMENT ON REMEDY",
// "JUDGMENT OF THE EMPLOYMENT TRIBUNAL", "The judgment of the Tribunal is that:".
const HEADING = /^[ \t]*(?:(?:[A-Z0-9]+ ){0,3}JUDGMENT(?: [A-Z ]{0,40})?(?:[ \t]+\d{1,3})?|(?:It is the |The )(?:unanimous |majority )?(?:reserved )?[Jj]udge?ment of the (?:Employment )?[Tt]ribunal (?:is|that)\b.*)[ \t]*$/gm;
const SECTION_END = /\n[ \t]*(?:REASONS|Reasons\b|WRITTEN REASONS|Notes?\b|NOTE\b|(?:Regional )?Employment Judge\b[^\n]{0,40}(?:\n|$)|Signed\b|Date(?:d)?\b|JUDGMENT SENT|Judgment sent|Sent to the parties|Approved by|Recoupment\b|NOTICE\b|GUIDANCE NOTE|AND ENTERED|\d{1,2}(?:st|nd|rd|th)? [A-Z][a-z]+ \d{4}[ \t]*\n|\d{1,2}\/\d{1,2}\/\d{2,4}[ \t]*\n)/;
// "JUDGMENT having been sent to the parties ... the following reasons are provided" opens reasons, not a judgment.
const REASONS_ONLY = /^\s*JUDGMENT\s+having\s+been\s+sent/i;

/** The dispositive parts of the text (each JUDGMENT heading up to REASONS / the judge's signature). */
export function judgmentSections(text) {
  if (!text) return [];
  const out = [];
  for (const m of text.matchAll(HEADING)) {
    if (REASONS_ONLY.test(text.slice(m.index, m.index + 60))) continue;
    const rest = text.slice(m.index + m[0].length, m.index + m[0].length + 6000);
    const lead = /judge?ment of the/i.test(m[0]) ? m[0].replace(/^[\s\S]*?Tribunal (?:is|that)(?: that| as follows)?:?-?/i, "") : "";
    const end = SECTION_END.exec(rest);
    // "£. 200.47" (PDF text) would otherwise read as the end of a sentence.
    const body = flat(lead + " " + (end ? rest.slice(0, end.index) : rest.slice(0, 2500))).replace(/£\s*\.\s*(?=\d)/g, "£");
    if (body.length > 15) out.push(body);
  }
  // Short orders with no heading (e.g. a one-paragraph withdrawal) are all judgment.
  if (!out.length && text.length < 1500) out.push(flat(text));
  return out;
}

// Split a section into clauses: numbered items, sentences and semicolon lists.
function clauses(section) {
  return section
    .split(/(?<=[.;])(?<!\b(?:s|ss|reg|para|art|no|r|sch|Ltd|Mr|Mrs|Ms|Dr)\.)\s+(?=[(\dA-Z•])|\s(?=\(?\d{1,2}(?:\.\d+)*[.)]\s)|\s•\s/)
    .map((c) => c.trim())
    .filter((c) => c.length > 3);
}

const RE = {
  withdrawn: /withdraw|withdrew|\bsettle(?:d|ment)\b|\bcot3\b|dismissed on withdrawal/i,
  strikeApp: /application[^.]{0,80}(?:strike|struck)|(?:strike|struck)[^.]{0,40}(?:refused|is not granted|rejected)|not (?:be )?struck[- ]out/i,
  struck: /struck[- ]out|strike[- ]out|strikes[- ]out/i,
  notWin: /\bnot (?:well[- ]?founded|unfairly dismissed|wrongfully dismissed|entitled)|(?:was|were|is|are) not (?:an? )?(?:employee|worker|disabled)|did not (?:directly |indirectly )?(?:discriminate|harass|victimise|subject)|no (?:monetary )?award|\bfails?\b|\bfail\b|does not succeed|do not succeed|unsuccessful|time[- ]barred|out of time|no jurisdiction|without jurisdiction|lacks? jurisdiction|want of jurisdiction|\b(?<!un)fairly dismissed\b|(?:is|are|be|stands?) dismissed|dismisses/i,
  win: /well[- ]?founded|\bsucceeds?\b|\bsucceed\b|\bsuccessful\b|\bupheld\b|ordered to pay|(?:shall|must|will|is to|are to|to) pay (?:to )?the claimant|pay to the claimant|(?:shall|must|will|is to|are to) pay (?:compensation|damages|the (?:agreed )?sum|a (?:total )?sum|an award)[^.]{0,40} to the claimant|(?:was|were) (?:the )?victims? of (?:unlawful |direct |indirect )?(?:discrimination|harassment|victimisation)|awards? (?:to )?the claimant|is awarded|(?:was|were) (?:automatically )?unfairly dismissed|(?:was|were) wrongfully dismissed|unlawfully (?:discriminated|deducted|made)|made (?:an )?unauthori[sz]ed deductions?|(?:is|are) entitled to (?:a |an )?(?:payment|compensation|redundancy|declaration|award|protective award)|protective award|declaration that/i,
  claimantPays: /claimant (?:shall|must|is ordered to|is to|will) pay|pay (?:to )?the respondent|deposit/i,
};

function classify(c) {
  if (RE.withdrawn.test(c) && !/unless|should not/i.test(c)) return "withdrawn";
  if (RE.strikeApp.test(c)) return null;
  if (RE.claimantPays.test(c)) return null;
  if (RE.struck.test(c) && !/\bresponse\b/i.test(c)) return "struck";
  const notWin = RE.notWin.test(c);
  const win = RE.win.test(c.replace(/not (?:well[- ]?founded|unfairly dismissed|wrongfully dismissed|entitled)/gi, ""));
  if (win && !notWin) return "win";
  if (RE.struck.test(c)) return "struck";
  if (notWin && !win) return "lost";
  if (win && notWin) return /\b(?:but|save that|except|otherwise)\b/i.test(c) ? "mixed" : "lost";
  return null;
}

// Amounts as written in judgments, including the forms that PDF text extraction produces:
// "£19, 402", "£1 ,080", "£6 609", "£12.346.95" (dots for thousands), "£10.380", "£8,772.531" (stray digit).
const MONEY_RUN = /£\.?\s?(\d[\d\s,.]{0,24})/g;
export function parseAmount(run) {
  const m = run.match(/^\d+|[\s,.]+\d+/g);
  if (!m) return null;
  let int = m[0];
  let dec = "";
  let grouped = false;
  for (let i = 1; i < m.length; i += 1) {
    const sep = m[i].replace(/\d+$/, "");
    const g = m[i].slice(sep.length);
    const s = sep.replace(/\s/g, "");
    const last = i === m.length - 1;
    // "£1,1541": a comma straight after the first digits but not three digits after it is a typo, not a sum.
    if (i === 1 && s === "," && !/\s/.test(sep) && g.length !== 3) return null;
    if (s === "," || (s === "" && sep.length === 1)) {
      // thousands: comma (with stray spaces) or one space, followed by exactly three digits
      if (g.length !== 3 || int.length > (grouped ? 99 : 3) || (s === "" && grouped === false && int.length > 3)) break;
      int += g; grouped = true;
    } else if (s === ".") {
      if (g.length <= 2 && sep.length === 1) { dec = g; break; } // pence
      if (g.length === 3 && sep.length === 1) {
        // "£12.346.95" or "£10.380": thousands; "£8,772.531": pence with a stray digit
        if (grouped && (last || /,/.test(m.slice(1, i).join("")))) { dec = g.slice(0, 2); break; }
        if (int.length <= 3) { int += g; grouped = true; continue; }
      }
      break;
    } else break;
  }
  const v = Number(int) + (dec ? Number(dec.padEnd(2, "0")) / 100 : 0);
  return Number.isFinite(v) ? v : null;
}
// "loss £ 1 One week's loss of pay ... 245.99": a row number in an award table, not a sum.
const rowNumber = (s, m) => /^£\.?\s/.test(m[0]) && /^\d{1,2}\s+$/.test(m[1]) && /^[A-Z]/.test(s.slice(m.index + m[0].length));
export const amountsIn = (s) => [...s.matchAll(MONEY_RUN)].filter((m) => !rowNumber(s, m))
  .map((m) => ({ value: parseAmount(m[1]), index: m.index, end: m.index + m[0].length }))
  .filter((a) => a.value != null && a.value >= 1 && a.value <= MAX_AWARD);
const money = (s) => amountsIn(s).map((a) => a.value);

// Heads of loss. Keys are short because they are stored per decision; labels live in the frontend.
export const HEADS = [
  ["itf", /injur(?:y|ies) to (?:(?:her|his|their|the claimant'?s?) )?feelings/i],
  ["psy", /psychiatric|personal injur|injury to (?:(?:her|his|their) )?health/i],
  ["agg", /aggravated/i],
  ["exe", /exemplary/i],
  ["basic", /basic award/i],
  ["red", /redundancy pay/i],
  ["prot", /protective award/i],
  ["notice", /notice|wrongful(?:ly)? dismiss/i],
  ["contract", /breach of contract|contractual|damages for breach/i],
  ["hol", /holiday|annual leave|untaken leave|accrued leave/i],
  ["wages", /deduction|arrears|wages|salary|minimum wage|underpa(?:id|yment)|unpaid (?:pay|shifts|hours|overtime)/i],
  ["fin", /compensatory award|statutory rights|(?:loss|losses) of (?:earnings|income|pay|pension|benefits)|lost (?:earnings|income|pay)|financial loss|past loss|future loss|pecuniary/i],
  ["particulars", /particulars|written statement|section 38|s\.? ?38\b|itemised pay/i],
  ["ud", /unfair(?:ly)? dismiss/i],
  ["uplift", /uplift|acas code/i],
  ["interest", /\binterest\b/i],
];
const NOT_A_PAYMENT = /per (?:hour|week|month|annum|day)|an hour|a week|hourly|weekly|gross (?:weekly )?pay of|week'?s pay|salary of|(?:is|was|were) earning|earnings of|wages? (?:was|were|of)|rate of|deposit|costs|preparation time|tribunal fees?|fee of|issue fee|hearing fee|exemption|threshold|statutory (?:cap|maximum|limit)|capped at|limit of/i;
const CONNECTOR_AFTER = /^\s*(?:\((?:gross|net)\)\s*)?(?:gross|net)?\s*(?:in respect of|in relation to|by way of|for|as|being|in|representing|towards)\b/i;
const TOTAL_WORD = /\btotal\b|sub-?total|totalling|aggregate|prescribed element|grand sum|making (?:an? |the )?(?:award|total|sum)|bringing (?:the|it|this)|giving (?:an? |the )?(?:award|total|sum)|(?:payable|due) (?:is|of)\b(?=[^£]{0,20}$)/gi;
const SUB_TOTAL = /total (?:interest|award|compensation|sum|amount|payable)/i;
const BREAKDOWN_AFTER = /^\s*[,(]?\s*(?:which|that)?\s*(?:is )?(?:compris|made up|consist|calculated|broken down|as follows|in total)/i;

/** Is the amount at the end of `before` a total (rather than one head)? */
function isTotal(before, after) {
  if (BREAKDOWN_AFTER.test(after) || SUB_TOTAL.test(before.slice(-40))) return true;
  let t = -1;
  for (const m of before.matchAll(TOTAL_WORD)) t = m.index;
  if (t < 0) return false;
  return !HEADS.some(([, re]) => { const g = new RegExp(re.source, "gi"); return [...before.matchAll(g)].some((m) => m.index > t); });
}

function headFor(before, after) {
  // "Interest on injury to feelings £1,869", "uplift on the compensatory award £3,479"
  const lead = /\b(interest|uplift)\s+(?:on|in respect of|applied to|to)\b[^£]*$/i.exec(before);
  if (lead) return lead[1].toLowerCase() === "interest" ? "interest" : "uplift";
  if (CONNECTOR_AFTER.test(after)) {
    let best = null;
    for (const [k, re] of HEADS) { const m = re.exec(after.slice(0, 70)); if (m && (!best || m.index < best.i)) best = { k, i: m.index }; }
    if (best) return best.k;
  }
  // The nearest head named before the amount; "unfair dismissal" only when nothing more specific is named
  // ("a basic award for unfair dismissal of £5,100" is a basic award).
  let best = null;
  let general = null;
  for (const [k, re] of HEADS) {
    const g = new RegExp(re.source, "gi");
    for (const m of before.matchAll(g)) {
      if (k === "ud") { general = k; continue; }
      if (!best || m.index > best.i) best = { k, i: m.index };
    }
  }
  return best ? best.k : general;
}

/** £ per head of loss (e.g. { itf: 10000, interest: 1028 }), from the judgment sections of a won claim. */
export function awardHeads(sections) {
  const seen = new Map(); // head -> Set of amounts (judgments are often repeated in the text)
  for (const s of sections) {
    for (const c of clauses(s)) {
      const k = classify(c);
      if (k === "lost" || k === "struck" || k === "withdrawn") continue;
      if (RE.claimantPays.test(c)) continue;
      const clean = c.replace(/\((?!gross|net)[^)]*\)/gi, (x) => " ".repeat(x.length));
      const amounts = amountsIn(clean);
      if (!amounts.length) continue;
      let prevHead = null;
      amounts.forEach((a, i) => {
        const before = clean.slice(i ? amounts[i - 1].end : 0, a.index);
        const after = clean.slice(a.end, i + 1 < amounts.length ? amounts[i + 1].index : a.end + 90);
        if (NOT_A_PAYMENT.test(before.slice(-40)) || NOT_A_PAYMENT.test(after.slice(0, 25))) return;
        if (isTotal(before, after)) { prevHead = null; return; } // totals are not a head
        if (/(?:\bx|×|\*)\s*$/i.test(before) || /^\s*(?:x\b|×|\*|=)/i.test(after)) return; // working, e.g. "4 x £334.61 = £1,338.44"
        // A line in a breakdown that names no head ("19 December 2021 to 9 January 2022 £1,110") belongs to
        // the head of the line before it.
        const head = headFor(before, after) || prevHead || "other";
        prevHead = head === "other" ? null : head;
        if (!seen.has(head)) seen.set(head, new Set());
        seen.get(head).add(Math.round(a.value));
      });
    }
  }
  const out = {};
  for (const [h, set] of seen) {
    const v = [...set].sort((x, y) => x - y);
    const top = v[v.length - 1];
    const rest = v.slice(0, -1).reduce((x, y) => x + y, 0);
    // one amount that adds up the others under the same head ("loss of statutory rights £400, net loss
    // £15,239 ... compensatory award £15,639") is their sum, not a further amount
    out[h] = v.length > 2 && Math.abs(top - rest) <= Math.max(2, top * 0.02) ? top : v.reduce((x, y) => x + y, 0);
  }
  // An unlabelled ("other") or general unfair dismissal ("ud") amount that repeats a named head, or adds up
  // some of them, is a restatement (a sub-total), not a further head.
  const near = (x, y) => Math.abs(x - y) <= Math.max(2, y * 0.02);
  for (const weak of ["other", "ud"]) {
    if (!out[weak]) continue;
    const named = Object.entries(out).filter(([h]) => h !== "other" && h !== "ud").map(([, v]) => v).slice(0, 12);
    const sums = new Set([0]);
    for (const v of named) for (const t of [...sums]) sums.add(t + v);
    sums.delete(0);
    const keep = [...seen.get(weak)].filter((v) => ![...sums].some((t) => near(v, t)));
    if (keep.length) out[weak] = keep.reduce((x, y) => x + y, 0); else delete out[weak];
  }
  return out;
}

// A judgment that orders one unlabelled sum on a single-claim case: the claim type says what it was for.
const HEAD_BY_CATEGORY = {
  "unlawful-deduction-from-wages": "wages", "working-time-regulations": "hol", redundancy: "red",
  "protective-award": "prot", "national-minimum-wage": "wages", "written-pay-statement": "particulars",
  "written-statements": "particulars",
};
const namedSum = (h) => Object.entries(h || {}).filter(([k]) => k !== "other").reduce((x, [, v]) => x + v, 0);

/** Amounts in a clause that are sums ordered to be paid (not rates, caps, fees or working figures). */
function payments(clause) {
  const list = amountsIn(clause);
  return list.filter((a, i) => {
    const before = clause.slice(i ? list[i - 1].end : 0, a.index);
    const after = clause.slice(a.end, i + 1 < list.length ? list[i + 1].index : a.end + 90);
    if (NOT_A_PAYMENT.test(before.slice(-40)) || NOT_A_PAYMENT.test(after.slice(0, 25))) return false;
    return !(/(?:\bx|×|\*)\s*$/i.test(before) || /^\s*(?:x\b|×|\*|=)/i.test(after));
  }).map((a) => a.value);
}

/** Outcome and total award from the judgment sections. */
export function outcomeAndAward(sections, debug) {
  const n = { win: 0, lost: 0, struck: 0, withdrawn: 0, mixed: 0 };
  const payAmounts = new Set();
  const totals = [];
  for (const s of sections) {
    for (const c of clauses(s)) {
      const k = classify(c);
      if (debug) debug.push([k, c.slice(0, 120)]);
      if (k) n[k] += 1;
      if (RE.claimantPays.test(c) || /deposit|costs? of|towards (?:the )?(?:claimant's )?costs/i.test(c)) continue;
      const amounts = payments(c.replace(/\([^)]*\)/g, " "));
      if (!amounts.length) continue;
      if (/\btotal\b|in total|totalling|aggregate|monetary award/i.test(c)) totals.push(Math.max(...amounts));
      else if (k === "win" && /\bpay\b|award|compensation|sum of/i.test(c)) amounts.forEach((a) => payAmounts.add(a));
    }
  }
  let outcome = OUTCOME.unknown;
  if (n.win && (n.lost || n.struck || n.mixed)) outcome = OUTCOME.partial;
  else if (n.mixed) outcome = OUTCOME.partial;
  else if (n.win) outcome = OUTCOME.won;
  else if (n.lost) outcome = OUTCOME.lost;
  else if (n.struck) outcome = OUTCOME.struck;
  else if (n.withdrawn) outcome = OUTCOME.withdrawn;
  let award = null;
  if (outcome === OUTCOME.won || outcome === OUTCOME.partial) {
    let vals = [...payAmounts];
    // "£10,358 made up of £7,089 and £3,269": keep the total, drop its parts.
    const top = Math.max(0, ...vals);
    const rest = vals.filter((v) => v !== top).reduce((a, b) => a + b, 0);
    if (vals.length > 2 && Math.abs(top - rest) <= Math.max(1, top * 0.01)) vals = [top];
    const sum = vals.reduce((a, b) => a + b, 0);
    award = totals.length ? Math.max(...totals, 0) : sum;
    if (totals.length && sum > award && payAmounts.size === 1) award = sum;
    award = award > 0 && award <= MAX_AWARD ? Math.round(award) : null;
  }
  return { outcome, award };
}

const ABSENT = "(?:in person|did not attend|didn't attend|did not appear|no attendance|no appearance|not present|not represented|unrepresented|absent|did not enter a response|no response|not in attendance|neither present nor represented)";
const PRESENT = "(?:mr|ms|mrs|miss|mx|dr|professor|prof|sir|counsel|solicitor|advocate|barrister|represented by|representative|trade union|union|consultant|lay representative|citizens advice)";

/** Claimant / respondent representation from the header: 1 represented, 0 not, null unknown. */
export function representation(text) {
  const head = flat((text || "").slice(0, 4000)).toLowerCase();
  const j = head.search(/\bjudgment\b/);
  const h = j > 0 ? head.slice(0, Math.max(j, 400)) : head;
  const at = h.search(/representation|appearances|in attendance|for the claimant|attendance/);
  const seg = at >= 0 ? h.slice(at) : "";
  const side = (who) => {
    if (new RegExp(`${who}s?\\s*[:\\-–]?\\s*${ABSENT}`).test(seg) || new RegExp(`${who}\\s+${ABSENT}`).test(h)) return 0;
    if (new RegExp(`${who}s?\\s*[:\\-–]?\\s*${PRESENT}\\b`).test(seg)) return 1;
    if (new RegExp(`${who}\\s+represented by`).test(h)) return 1;
    return null;
  };
  let claimant = side("claimant");
  let respondent = side("respondent");
  if (respondent === null && /rule 21|failed to (?:present|enter) (?:a )?(?:valid )?response|no response (?:has been|was) (?:presented|received)/.test(flat((text || "").slice(0, 6000)).toLowerCase())) respondent = 0;
  return { claimant, respondent };
}

export function respondentType(name) {
  const s = ` ${(name || "").toLowerCase()} `;
  if (/\bnhs\b|health board|hospital|ambulance|foundation trust|clinical commissioning|integrated care|healthcare trust|public health/.test(s)) return 3;
  if (/universit|college|school|academy|educat|multi academy|learning trust/.test(s)) return 4;
  if (/council|borough|county|ministry|department for|department of|secretary of state|home office|revenue|police|constabulary|fire and rescue|fire & rescue|government|authority|commission|civil service|crown|parliament|hm |his majesty|her majesty|cabinet office|dwp|hmrc|probation|prison/.test(s)) return 2;
  if (/\b(?:ltd|limited|plc|llp|llc|inc|group|holdings|corporation|company|co\.|lp)\b/.test(s)) return 1;
  if (/\bt\/a\b|trading as|^ (?:mr|mrs|ms|miss|dr) /.test(s) || /^ [a-z]\.? [a-z'-]+ $/.test(s)) return 5;
  return 0;
}

const DOC_TYPES = [
  ["withdrawal", /withdraw/], ["strike out", /strike|struck/], ["default judgment", /rule 21|rule 22|default/],
  ["remedy", /remedy/], ["reconsideration", /reconsider/], ["preliminary", /preliminary|open hearing/],
  ["costs", /costs|preparation time|wasted/], ["correction", /correct/], ["reasons", /reasons|full/],
  ["dismissal", /dismissal|rule 52|rule 51/], ["judgment", /judg|decision|final/],
];
/** Kinds of document published for the decision, from the attachment titles. */
export function docTypes(attachments) {
  const out = new Set();
  for (const a of attachments || []) {
    const t = String(a.title || a || "").toLowerCase();
    const tail = t.includes(" - ") ? t.slice(t.lastIndexOf(" - ") + 3) : t.slice(-40);
    const hit = DOC_TYPES.find(([, re]) => re.test(tail));
    out.add(hit ? hit[0] : "other");
  }
  return [...out];
}

function cleanSummary(sections) {
  const seen = new Set();
  const parts = [];
  for (const s of sections) {
    const t = s
      .replace(/(?:JUDGMENT SENT|AND ENTERED ON THE REGISTER|FOR THE TRIBUNAL OFFICE|For Secretary of the Tribunals|For the Tribunal Office)[\s\S]*$/i, "")
      .replace(/_{3,}|\.{4,}|…{2,}/g, " ")
      .replace(/\b\d{4,7}\/\d{4} Page \d+\b/g, "")
      .replace(/\s+/g, " ").trim();
    if (t.length > 25 && !seen.has(t) && !/^[\d\s\w,.]{0,30}\d{4}$/.test(t)) { seen.add(t); parts.push(t); }
  }
  const out = parts.join(" … ");
  return out.length > 900 ? `${out.slice(0, out.lastIndexOf(" ", 890))} …` : out;
}

/** Everything the analytics need from one decision. */
export function extractFacts(text, { respondent, attachments, cats } = {}) {
  const sections = judgmentSections(text);
  const { outcome, award } = outcomeAndAward(sections);
  let { award: total } = { award };
  let heads = outcome === OUTCOME.won || outcome === OUTCOME.partial ? awardHeads(sections) : null;
  if (heads) {
    const keys = Object.keys(heads);
    if (keys.length === 1 && keys[0] === "other" && cats && cats.length === 1 && HEAD_BY_CATEGORY[cats[0]]) {
      heads = { [HEAD_BY_CATEGORY[cats[0]]]: heads.other };
    }
    // A stated "total" can be a sub-total (e.g. "Total interest"): the named heads are then the better total.
    const named = namedSum(heads);
    if (named > (total || 0) * 1.05 && named <= MAX_AWARD) total = Math.round(named);
  }
  const rep = representation(text);
  const summary = sections.length ? cleanSummary(sections) : null;
  return {
    outcome, award: total, heads, claimant_rep: rep.claimant, respondent_rep: rep.respondent,
    respondent_type: respondentType(respondent), docs: docTypes(attachments), summary,
  };
}
