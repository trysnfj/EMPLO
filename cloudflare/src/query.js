// Builds FTS5 MATCH expressions from user input (no Workers APIs, so it is unit-testable in Node).

export const ftsWord = (w) => `"${w.replace(/"/g, '""')}"`;

/** User query -> FTS5 expression: words AND-ed, "quoted phrases" kept, -word excluded. */
export function ftsQuery(q) {
  const pos = [];
  const neg = [];
  const re = /(-?)"([^"]*)"|(\S+)/g;
  let m;
  while ((m = re.exec(q || ""))) {
    let raw = m[2] !== undefined ? m[2] : m[3];
    let isNeg = m[1] === "-";
    if (m[3] !== undefined && raw.startsWith("-")) { isNeg = true; raw = raw.slice(1); }
    const words = raw.toLowerCase().split(/[^\p{L}\p{N}']+/u).map((w) => w.replace(/^'+|'+$/g, "")).filter(Boolean);
    if (!words.length) continue;
    const phrase = ftsWord(words.join(" "));
    (isNeg ? neg : pos).push(phrase);
  }
  if (!pos.length) return null;
  return `{title body} : (${pos.join(" AND ")})${neg.map((n) => ` NOT {title body} : ${n}`).join("")}`;
}
