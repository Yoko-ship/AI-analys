import test from "node:test";
import assert from "node:assert/strict";

import { reportGrid } from "../frontend/src/lib/reportGrid.js";

const nsbu = (year, quarter, extra = {}) => ({
  report_form: "NSBU", period_type: quarter ? "quarter" : "annual", year, quarter,
  excel_url: `https://openinfo.uz/excel/${year}-${quarter}`, excel_url_form1: null,
  pdf_url: `https://openinfo.uz/reports/to_pdf/${year}-${quarter}`, published_at: `${year + 1}-02-01T00:00:00`, ...extra,
});
const pdf = (form, year, published, extra = {}) => ({
  report_form: form, period_type: "annual", year, quarter: 0, excel_url: null,
  pdf_url: `https://openinfo.uz/media/${form}/${published}.pdf`, published_at: `${published}T00:00:00`, ...extra,
});

test("each filing sits in its year row under its period column, newest year first", () => {
  const grid = reportGrid([nsbu(2025, 1), nsbu(2025, 0), nsbu(2026, 3), nsbu(2019, 4), pdf("MSFO", 2024, "2025-06-20"),
    pdf("Audition", 2022, "2023-07-11")]);
  assert.deepEqual(grid.rows.map((row) => row.year), [2026, 2025, 2024, 2022, 2019]);
  assert.deepEqual(grid.columns, ["nsbu-q1", "nsbu-q3", "nsbu-q4", "nsbu-annual", "msfo", "audit"]);
  const y2025 = grid.rows.find((row) => row.year === 2025);
  assert.deepEqual(y2025.cells["nsbu-q1"].map((file) => [file.kind, file.href]), [["excel", "https://openinfo.uz/excel/2025-1"]]);
  assert.equal(y2025.cells["nsbu-annual"][0].kind, "excel");
  assert.equal(y2025.cells.msfo, undefined);
  assert.equal(grid.rows.find((row) => row.year === 2024).cells.msfo[0].kind, "pdf");
});

test("an audit opinion keeps its own column and is never filed under IFRS", () => {
  const grid = reportGrid([pdf("Audition", 2022, "2023-07-11")]);
  assert.deepEqual(grid.columns, ["audit"]);
});

test("a period column without a single filing is left out", () => {
  const grid = reportGrid([nsbu(2025, 1), nsbu(2025, 2)]);
  assert.deepEqual(grid.columns, ["nsbu-q1", "nsbu-q2"]);
});

test("a generated NSBU PDF is not offered, the original Excel is; a separate balance export is", () => {
  const grid = reportGrid([nsbu(2025, 2, { excel_url_form1: "https://openinfo.uz/excel/form1" })]);
  assert.deepEqual(grid.rows[0].cells["nsbu-q2"].map((file) => file.kind), ["excel", "balance"]);
  const same = reportGrid([nsbu(2025, 2, { excel_url_form1: "https://openinfo.uz/excel/2025-2" })]);
  assert.deepEqual(same.rows[0].cells["nsbu-q2"].map((file) => file.kind), ["excel"]);
});

test("an IFRS quarter names its quarter, or says quarter when the source does not", () => {
  const grid = reportGrid([pdf("MSFO", 2024, "2024-09-01", { period_type: "quarter", quarter: 2 }),
    pdf("MSFO", 2024, "2025-06-20"), pdf("MSFO", 2023, "2023-12-01", { period_type: "quarter", quarter: 0 })]);
  const y2024 = grid.rows.find((row) => row.year === 2024).cells.msfo.map((file) => file.period);
  assert.deepEqual(y2024, ["annual", "q2"]);
  assert.deepEqual(grid.rows.find((row) => row.year === 2023).cells.msfo.map((file) => file.period), ["quarter"]);
});

test("two files of one cell that would read alike carry their publication dates", () => {
  const grid = reportGrid([pdf("MSFO", 2023, "2023-04-03"), pdf("MSFO", 2023, "2023-07-05")]);
  const files = grid.rows[0].cells.msfo;
  assert.deepEqual(files.map((file) => file.published), ["2023-07-05", "2023-04-03"]);
  assert.ok(files.every((file) => file.showDate));
  assert.equal(reportGrid([pdf("MSFO", 2023, "2023-04-03")]).rows[0].cells.msfo[0].showDate, false);
});

test("a filing whose period the source does not state is listed apart, never given a guessed year", () => {
  // AGBA's IFRS packages arrive from openinfo without a reporting year.
  const grid = reportGrid([nsbu(2025, 1), pdf("MSFO", null, "2026-06-22"), pdf("MSFO", null, "2025-06-26"),
    nsbu(2024, null, { period_type: "quarter", quarter: 0 })]);
  assert.deepEqual(grid.rows.map((row) => row.year), [2025]);
  assert.deepEqual(grid.columns, ["nsbu-q1"]);
  assert.deepEqual(grid.unplaced.map((file) => [file.form, file.published]),
    [["MSFO", "2026-06-22"], ["MSFO", "2025-06-26"], ["NSBU", "2025-02-01"]]);
});

test("a file the table already shows is not listed again as yearless", () => {
  // UZTL: openinfo lists the 2022 audit opinion twice, once with its year and once without.
  const href = "https://openinfo.uz/media/audition/АудиторскоеЗаключение35от26042023.PDF";
  const grid = reportGrid([pdf("Audition", 2022, "2023-07-11", { pdf_url: href }),
    pdf("Audition", null, "2023-07-11", { pdf_url: href }), pdf("MSFO", null, "2026-06-15"), pdf("MSFO", null, "2026-06-15"),
    pdf("Audition", 2022, "2023-07-11", { pdf_url: href })]);
  assert.deepEqual(grid.rows[0].cells.audit.map((file) => file.href), [href]);
  assert.deepEqual(grid.unplaced.map((file) => file.published), ["2026-06-15"]);
});

test("each file carries its file name, so look-alike PDFs can be told apart", () => {
  const grid = reportGrid([pdf("MSFO", null, "2021-06-10", { pdf_url: "https://openinfo.uz/media/msfo/SQB_FS_2020_audited_1.pdf" }),
    pdf("MSFO", null, "2021-06-10", { pdf_url: "https://openinfo.uz/media/msfo/UzPSB_IFRS_HY_review_signed_RUS_1.pdf" })]);
  assert.deepEqual(grid.unplaced.map((file) => file.fileName), ["SQB_FS_2020_audited_1.pdf", "UzPSB_IFRS_HY_review_signed_RUS_1.pdf"]);
  assert.equal(reportGrid([pdf("MSFO", null, "2021-06-10", { pdf_url: "https://openinfo.uz/media/msfo/%D0%9C%D0%A1%D0%A4%D0%9E.pdf" })]).unplaced[0].fileName, "МСФО.pdf");
  // openinfo's Excel download address names no file, so there is nothing to show.
  const excel = reportGrid([nsbu(2026, 1, { excel_url: "https://openinfo.uz/reports/accounting-report/123/export-excel?period=1" })]);
  assert.equal(excel.rows[0].cells["nsbu-q1"][0].fileName, "");
});

test("a filing with no file to open is not shown at all", () => {
  const grid = reportGrid([nsbu(2025, 1, { excel_url: null }), pdf("MSFO", 2024, "2025-06-20", { pdf_url: null })]);
  assert.deepEqual(grid, { columns: [], rows: [], unplaced: [] });
  assert.deepEqual(reportGrid(undefined), { columns: [], rows: [], unplaced: [] });
});
