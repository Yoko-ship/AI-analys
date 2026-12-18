// The issuer's filed documents as a year × period table: one row per reporting
// year, one column per NSBU period, IFRS and the auditor's report. A document
// whose period the source does not state is listed apart rather than placed
// under a guessed year: openinfo leaves the year off most IFRS packages, and
// the lag between a year and its publication varies.

export const REPORT_COLUMNS = ["nsbu-q1", "nsbu-q2", "nsbu-q3", "nsbu-q4", "nsbu-annual", "msfo", "audit"];

function columnOf(report) {
  const quarter = Number(report.quarter) || 0;
  if (report.report_form === "MSFO") return "msfo";
  if (report.report_form === "Audition") return "audit";
  if (report.report_form !== "NSBU") return null;
  if (report.period_type === "annual") return "nsbu-annual";
  return quarter >= 1 && quarter <= 4 ? `nsbu-q${quarter}` : null;
}

function periodOf(report) {
  const quarter = Number(report.quarter) || 0;
  if (report.period_type !== "quarter") return "annual";
  return quarter ? `q${quarter}` : "quarter";
}

function fileNameOf(href) {
  const name = String(href || "").split(/[?#]/)[0].split("/").filter(Boolean).pop() || "";
  // An export address such as …/export-excel names no file.
  if (!/\.[a-z0-9]{2,5}$/i.test(name)) return "";
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
}

function filesOf(report) {
  const base = {
    form: report.report_form, year: Number(report.year) || null, period: periodOf(report),
    published: String(report.published_at || "").slice(0, 10) || null, showDate: false,
  };
  const files = [];
  if (report.excel_url) files.push({ ...base, kind: "excel", href: report.excel_url });
  if (report.excel_url_form1 && report.excel_url_form1 !== report.excel_url) {
    files.push({ ...base, kind: "balance", href: report.excel_url_form1 });
  }
  // openinfo renders any NSBU filing as /reports/to_pdf; it is not the issuer's document.
  if (report.pdf_url && !report.pdf_url.includes("/reports/to_pdf")) files.push({ ...base, kind: "pdf", href: report.pdf_url });
  return files.map((file) => ({ ...file, fileName: fileNameOf(file.href) }));
}

const newestFirst = (a, b) => String(b.published || "").localeCompare(String(a.published || ""));
const PERIOD_ORDER = ["annual", "q4", "q3", "q2", "q1", "quarter"];
const byPeriodThenDate = (a, b) => PERIOD_ORDER.indexOf(a.period) - PERIOD_ORDER.indexOf(b.period) || newestFirst(a, b);

export function reportGrid(reports) {
  const years = new Map();
  const used = new Set();
  const unplaced = [];
  for (const report of reports || []) {
    const files = filesOf(report);
    const column = columnOf(report);
    const year = Number(report.year) || null;
    if (!files.length) continue;
    if (!column || !year) {
      unplaced.push(...files);
      continue;
    }
    used.add(column);
    const cells = years.get(year) || {};
    const held = new Set((cells[column] || []).map((file) => file.href));
    cells[column] = [...(cells[column] || []), ...files.filter((file) => !held.has(file.href))];
    years.set(year, cells);
  }
  const rows = [...years.entries()].sort(([a], [b]) => b - a).map(([year, cells]) => {
    for (const files of Object.values(cells)) {
      files.sort(byPeriodThenDate);
      // Two files that would read alike («год · PDF» twice) are told apart by date.
      const seen = new Map();
      for (const file of files) seen.set(`${file.kind}:${file.period}`, (seen.get(`${file.kind}:${file.period}`) || 0) + 1);
      for (const file of files) file.showDate = seen.get(`${file.kind}:${file.period}`) > 1;
    }
    return { year, cells };
  });
  // openinfo can list one file twice, with its year and without: the table already shows it.
  const placed = new Set(rows.flatMap((row) => Object.values(row.cells).flat().map((file) => file.href)));
  const apart = unplaced.filter((file) => !placed.has(file.href) && placed.add(file.href));
  return { columns: REPORT_COLUMNS.filter((column) => used.has(column)), rows, unplaced: apart.sort(newestFirst) };
}
