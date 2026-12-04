// Parsing helpers shared by sync and API (ported from backend/tribunal_ingest.py).

export const BASE_URL = "https://www.gov.uk";
export const PATH_PREFIX = "/employment-tribunal-decisions/";

const CASE_NO_RE = /\b\d{4,7}\s*\/\s*\d{4}\b/g;
const JUDGE_RE = /Employment[ \t]+Judge[ \t]+([A-Z][A-Za-z'\-.]*(?:[ \t]+[A-Z][A-Za-z'\-.]*){0,3})/g;
const JUDGE_STOP = new Set(["Ms", "Mr", "Mrs", "Miss", "Dr", "Members", "Member", "Sitting", "Alone", "Date", "Dated",
  "Sent", "Signed", "On", "JUDGMENT", "REASONS", "Approved", "Employment"]);

/** 52-bit FNV-1a hash of a slug: a stable integer id that fits in a JS number and SQLite rowid. */
export function slugId(slug) {
  let h = 0xcbf29ce484222325n;
  for (const b of new TextEncoder().encode(slug)) {
    h ^= BigInt(b);
    h = (h * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return Number(h & 0xfffffffffffffn) || 1;
}

export const slugFromLink = (link) => (link.startsWith(PATH_PREFIX) ? link.slice(PATH_PREFIX.length) : link.split("/").pop());

export function parseTitle(title = "") {
  const caseNumbers = (title.match(CASE_NO_RE) || []).map((c) => c.replace(/\s+/g, ""));
  const parties = title.includes(":") ? title.slice(0, title.lastIndexOf(":")) : title;
  const m = parties.split(/\s+v\.?\s+/);
  return m.length >= 2
    ? { claimant: m[0].trim(), respondent: m.slice(1).join(" v ").trim(), caseNumbers }
    : { claimant: null, respondent: null, caseNumbers };
}

export function parseJudge(text) {
  if (!text) return null;
  const found = [...text.matchAll(JUDGE_RE)];
  if (!found.length) return null;
  const tokens = [];
  for (const tok of found[found.length - 1][1].split(/\s+/)) {
    if (JUDGE_STOP.has(tok.replace(/[.:,]+$/, ""))) break;
    tokens.push(tok);
  }
  return tokens.length && tokens[tokens.length - 1].replace(/\.$/, "").length > 1 ? tokens.join(" ") : null;
}

/** A short excerpt from the start of the judgment itself (after the header block). */
export function makeExcerpt(text, len = 320) {
  if (!text) return null;
  const flat = text.replace(/\s+/g, " ").trim();
  const marks = [/The (?:unanimous |majority )?judgment of the (?:Employment )?Tribunal is/i, /\bJUDGMENT\b/, /\bDECISION\b/];
  let start = 0;
  for (const re of marks) {
    const m = re.exec(flat);
    if (m) { start = m.index; break; }
  }
  const out = flat.slice(start, start + len);
  return (start > 0 ? "…" : "") + out + (start + len < flat.length ? "…" : "");
}

export function cleanText(raw) {
  return (raw || "").replace(/\r\n/g, "\n").trim();
}
