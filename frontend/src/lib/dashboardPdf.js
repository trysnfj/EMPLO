// Downloadable dashboard report (A4 PDF, built in the browser): key figures, each chart as shown on the
// page with a few key points, and an explanation of the forecasting model.

import { formatDate } from "@/lib/tribunal";
import { pdfSafe } from "@/lib/digestPdf";

const INK = [25, 25, 25];
const INK2 = [102, 102, 102];
const ACCENT = [22, 101, 52]; // the site's green

const EXPORT_WIDTH = 720; // px: every chart is captured at this width so the report looks consistent
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Render a dashboard card to a PNG data URL. The card is laid out at EXPORT_WIDTH for the capture (its charts
 * redraw at that width) and restored afterwards; elements marked data-noexport (Table buttons) are left out.
 */
// Web fonts are not available inside the captured image, so while a card is captured it is set in the same
// system font the PDF text uses: the text is laid out and drawn with one font and wraps as on screen.
const EXPORT_CSS = "[data-exporting], [data-exporting] * { font-family: Helvetica, Arial, sans-serif !important; }";

async function capture(node) {
  const { toPng } = await import("html-to-image");
  const prev = node.getAttribute("style");
  const style = document.createElement("style");
  style.textContent = EXPORT_CSS;
  document.head.appendChild(style);
  node.setAttribute("data-exporting", "");
  try {
    Object.assign(node.style, { width: `${EXPORT_WIDTH}px`, maxWidth: "none", minWidth: `${EXPORT_WIDTH}px`, flex: "none" });
    await wait(400); // let the charts' ResizeObservers redraw
    const opts = {
      pixelRatio: 2, backgroundColor: "#ffffff", cacheBust: true, skipFonts: true,
      filter: (n) => !(n.dataset && n.dataset.noexport !== undefined),
    };
    await toPng(node, opts); // the first render warms up; the second is the clean one
    const url = await toPng(node, opts);
    const { width, height } = node.getBoundingClientRect();
    return { url, width, height };
  } finally {
    if (prev == null) node.removeAttribute("style"); else node.setAttribute("style", prev);
    node.removeAttribute("data-exporting");
    style.remove();
  }
}

/**
 * @param report {
 *   title, subtitle, filterLabel, computedAt, coverage: string, kpis: [{label, value, sub}],
 *   sections: [{ heading?, charts: [{ node, title, points: [string] }] }],
 *   model: explainModel() sections, modelCharts: [{ node, title, points }], caveats: [string], onProgress
 * }
 */
export async function buildDashboardPdf(report) {
  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF({ unit: "pt", format: "a4" });
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const M = 44;
  const width = W - M * 2;
  const bottom = H - M - 14;
  let y = M;

  const newPage = () => { doc.addPage(); y = M; };
  const ensure = (h) => { if (y + h > bottom) newPage(); };
  const text = (s, { size = 10, bold = false, italic = false, color = INK, gap = 4, indent = 0, font = "helvetica" } = {}) => {
    doc.setFont(font, bold ? (italic ? "bolditalic" : "bold") : italic ? "italic" : "normal");
    doc.setFontSize(size);
    doc.setTextColor(...color);
    const lines = doc.splitTextToSize(pdfSafe(s), width - indent);
    const lh = size * 1.35;
    for (const line of lines) { ensure(lh); doc.text(line, M + indent, y + size); y += lh; }
    y += gap;
  };
  const bullet = (s, opts = {}) => {
    const size = opts.size || 10;
    doc.setFont("helvetica", "normal"); doc.setFontSize(size);
    const lines = doc.splitTextToSize(pdfSafe(s), width - 14);
    ensure(size * 1.35);
    doc.setTextColor(...INK2); doc.text("•", M + 3, y + size);
    doc.setTextColor(...INK);
    for (const line of lines) { ensure(size * 1.35); doc.text(line, M + 14, y + size); y += size * 1.35; }
    y += opts.gap ?? 2;
  };
  const heading = (s) => {
    ensure(60);
    y += 6;
    doc.setFillColor(...ACCENT); doc.rect(M, y + 2, 3, 16, "F");
    text(s, { size: 15, bold: true, gap: 8, indent: 10 });
  };

  // ---- cover ----
  doc.setFillColor(...ACCENT); doc.rect(0, 0, W, 6, "F");
  y = M + 6;
  text("EMPLOYMENT TRIBUNAL DATA", { size: 8.5, color: INK2, gap: 4 });
  text(report.title, { size: 22, bold: true, gap: 6 });
  text(report.subtitle, { size: 11, color: INK2, gap: 10 });
  const meta = [`Report created ${formatDate(new Date().toISOString().slice(0, 10))}`,
    report.computedAt ? `data updated ${formatDate(report.computedAt.slice(0, 10))}` : null,
    `claim type: ${report.filterLabel}`].filter(Boolean).join("  ·  ");
  text(meta, { size: 9, color: INK2, gap: 4 });
  if (report.coverage) text(report.coverage, { size: 9, color: INK2, gap: 12 });

  // key figures: a grid of tiles
  const cols = 3;
  const tw = (width - (cols - 1) * 10) / cols;
  const th = 58;
  report.kpis.forEach((k, i) => {
    const c = i % cols;
    if (c === 0) { ensure(th + 10); if (i) y += th + 10; }
    const x = M + c * (tw + 10);
    doc.setDrawColor(226); doc.setLineWidth(0.7); doc.roundedRect(x, y, tw, th, 4, 4, "S");
    doc.setFont("helvetica", "normal"); doc.setFontSize(8.5); doc.setTextColor(...INK2); doc.text(pdfSafe(k.label), x + 10, y + 16);
    doc.setFont("helvetica", "bold"); doc.setFontSize(16); doc.setTextColor(...INK); doc.text(pdfSafe(k.value), x + 10, y + 36);
    if (k.sub) { doc.setFont("helvetica", "normal"); doc.setFontSize(7.5); doc.setTextColor(...INK2); doc.text(doc.splitTextToSize(pdfSafe(k.sub), tw - 20)[0], x + 10, y + 49); }
  });
  y += th + 18;

  // contents
  const toc = [...report.sections.map((s) => s.heading).filter(Boolean), "How the forecast works", "How to read these figures"];
  text("Contents", { size: 11, bold: true, gap: 3 });
  toc.forEach((t, i) => text(`${i + 1}.  ${t}`, { size: 10, color: INK2, gap: 1 }));
  y += 8;

  // ---- charts ----
  const total = report.sections.reduce((s, x) => s + x.charts.length, 0) + (report.modelCharts || []).length;
  let done = 0;
  const chart = async (c) => {
    let img = null;
    try { img = c.node ? await capture(c.node) : null; } catch (e) { console.warn("capture failed", c.title, e); }
    done += 1;
    report.onProgress?.(done / total);
    const ratio = img ? img.height / img.width : 0;
    let w = width;
    let h = w * ratio;
    const maxH = bottom - M - 60;
    if (h > maxH) { h = maxH; w = h / ratio; }
    ensure(h + 30 + (c.points?.length ? 40 : 0));
    if (img) {
      doc.addImage(img.url, "PNG", M + (width - w) / 2, y, w, h, undefined, "FAST");
      y += h + 8;
    } else {
      text(`[${c.title}: chart not available]`, { size: 9, color: INK2 });
    }
    for (const p of c.points || []) bullet(p, { size: 9.5 });
    y += 10;
  };
  for (const s of report.sections) {
    if (s.heading) { newPage(); heading(s.heading); }
    for (const c of s.charts) await chart(c);
  }

  // ---- the model ----
  newPage();
  heading("How the forecast works");
  text("The dashboard's forecast is a logistic regression, a standard statistical model for yes/no outcomes, trained in your browser on the decisions analysed so far. This section explains it step by step with the figures of the model as it stands today.", { size: 10, color: INK2, gap: 8 });
  for (const sec of report.model) {
    ensure(50);
    text(sec.title, { size: 12, bold: true, gap: 4 });
    for (const p of sec.paras || []) {
      if (typeof p === "string") { text(p, { size: 10, gap: 5 }); continue; }
      // a formula block
      const lines = p.formula.split("\n");
      const bh = lines.length * 13 + 12;
      ensure(bh + 8);
      y += 2;
      doc.setFillColor(245, 245, 244); doc.roundedRect(M, y, width, bh, 3, 3, "F");
      doc.setFont("courier", "normal"); doc.setFontSize(9.5); doc.setTextColor(...INK);
      lines.forEach((l, i) => doc.text(pdfSafe(l), M + 10, y + 16 + i * 13));
      y += bh + 8;
    }
    for (const b of sec.bullets || []) bullet(b, { size: 10 });
    y += 8;
  }
  for (const c of report.modelCharts || []) await chart(c);

  // ---- caveats ----
  heading("How to read these figures");
  for (const c of report.caveats) bullet(c, { size: 10, gap: 3 });
  y += 6;
  text("Source: Employment Tribunal decisions published on GOV.UK. Contains public sector information licensed under the Open Government Licence v3.0. Outcomes, awards and representation are read automatically from the judgments and may be wrong; check a judgment before relying on it.", { size: 8.5, color: INK2 });

  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p += 1) {
    doc.setPage(p);
    doc.setFont("helvetica", "normal"); doc.setFontSize(8); doc.setTextColor(...INK2);
    doc.text(pdfSafe(`${report.title}  ·  page ${p} of ${pages}`), W - M, H - 22, { align: "right" });
  }
  const stamp = new Date().toISOString().slice(0, 10);
  doc.save(`tribunal-data-report-${stamp}.pdf`);
}
