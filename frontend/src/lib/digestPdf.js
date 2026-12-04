// Builds the daily digest PDF in the browser (jsPDF, text only, A4).

import { categoryLabel, countryLabel, formatDate } from "@/lib/tribunal";
import { OUTCOME_LABELS, gbp } from "@/lib/insights";

// The standard PDF fonts only cover Windows-1252: fold accents and replace anything else.
const CP1252_EXTRA = "€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ£";
export function pdfSafe(s) {
  return String(s || "")
    .normalize("NFKD").replace(/[̀-ͯ]/g, "")
    .replace(/[‐-‒]/g, "-").replace(/ /g, " ")
    .split("").map((ch) => (ch.charCodeAt(0) < 256 || CP1252_EXTRA.includes(ch) ? ch : "?")).join("");
}

export async function buildDigestPdf(digest, summary) {
  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF({ unit: "pt", format: "a4" });
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const M = 48;
  const width = W - M * 2;
  let y = M;
  const ink = [25, 25, 25];
  const ink2 = [102, 102, 102];

  const ensure = (h) => { if (y + h > H - M) { doc.addPage(); y = M; } };
  const text = (s, { size = 10, bold = false, color = ink, gap = 4, indent = 0 } = {}) => {
    doc.setFont("helvetica", bold ? "bold" : "normal");
    doc.setFontSize(size);
    doc.setTextColor(...color);
    const lines = doc.splitTextToSize(pdfSafe(s), width - indent);
    const lh = size * 1.32;
    for (const line of lines) { ensure(lh); doc.text(line, M + indent, y + size); y += lh; }
    y += gap;
  };
  const rule = () => { ensure(10); doc.setDrawColor(220); doc.setLineWidth(0.5); doc.line(M, y, W - M, y); y += 10; };

  const day = formatDate(digest.date, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  text("Employment Tribunal decisions", { size: 9, color: ink2, gap: 2 });
  text(`Daily digest: ${day}`, { size: 20, bold: true, gap: 8 });
  text(summary.headline, { size: 11, gap: 6 });
  for (const line of summary.lines) text(`• ${line}`, { size: 10, gap: 2, indent: 6 });
  y += 6;
  text("Outcomes, awards and summaries are read automatically from each judgment and may be wrong. Read the judgment before relying on it. Source: GOV.UK, Open Government Licence v3.0.", { size: 8, color: ink2, gap: 10 });
  rule();

  digest.items.forEach((d, i) => {
    ensure(80);
    text(`${i + 1}. ${d.title}`, { size: 12, bold: true, gap: 3 });
    const meta = [
      d.decision_date && `Decided ${formatDate(d.decision_date)}`, countryLabel(d.country), d.judge && `Employment Judge ${d.judge}`,
    ].filter(Boolean).join("  ·  ");
    text(meta, { size: 9, color: ink2, gap: 2 });
    if (d.categories?.length) text(`Claims: ${d.categories.map(categoryLabel).join(", ")}`, { size: 9, color: ink2, gap: 3 });
    const res = [d.outcome ? `Result: ${OUTCOME_LABELS[d.outcome] || d.outcome}` : "Result: not identified", d.award ? `Award: ${gbp(d.award)}` : null].filter(Boolean).join("   ");
    text(res, { size: 10, bold: true, gap: 3 });
    text(d.summary || d.snippet || (d.downloaded ? "No judgment text was published with this decision." : "Not yet downloaded: see GOV.UK."), { size: 9.5, gap: 3 });
    doc.setTextColor(23, 87, 172);
    doc.setFontSize(8.5);
    ensure(12);
    doc.textWithLink(pdfSafe(`gov.uk/employment-tribunal-decisions/${d.slug}`), M, y + 8.5, { url: `https://www.gov.uk/employment-tribunal-decisions/${d.slug}` });
    y += 18;
    if (i < digest.items.length - 1) rule();
  });

  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p += 1) {
    doc.setPage(p);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(...ink2);
    doc.text(pdfSafe(`Daily digest ${digest.date}  ·  page ${p} of ${pages}`), W - M, H - 24, { align: "right" });
  }
  doc.save(`tribunal-decisions-${digest.date}.pdf`);
}
