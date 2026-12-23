import test from "node:test";
import assert from "node:assert/strict";
import { amountDigits, workbook } from "../frontend/src/lib/xlsx.js";
import { readWorkbook } from "../e2e/helpers/xlsx.js";

const table = {
  title: 'Hamkorbank · Сравнение "A" & <B>', subtitle: "НСБУ · 2025", notes: ["Нет данных — пустая ячейка."],
  columns: [{ title: "Банк" }, { title: "Стоимость риска, %", type: "number", digits: 1 }, { title: "Активы", type: "number" }, { title: "Решение", type: "date" }],
  rows: [
    { cells: ["HMKB", 2.6, 43114.828277, "2026-06-20"], tone: "own" },
    { cells: ["=1+1", -20.84, 250, null] },
    { cells: ["SQBN", ">100", null, null], tone: "median" },
  ],
};

test("numbers are numbers, dates are dates, missing cells are empty and a formula is text", () => {
  const { values, rows, files } = readWorkbook(workbook(table));
  assert.deepEqual(values.slice(0, 2).map(r => r[0]), [table.title, "НСБУ · 2025"]);
  assert.deepEqual(values.at(-1), ["Нет данных — пустая ячейка."], "notes stay out of the frozen rows");
  const head = values.findIndex(r => r[0] === "Банк");
  assert.deepEqual(values[head], ["Банк", "Стоимость риска, %", "Активы", "Решение"]);
  // 20 June 2026 is day 46193 of Excel's calendar.
  assert.deepEqual(values[head + 1], ["HMKB", 2.6, 43114.828277, 46193]);
  assert.deepEqual(values[head + 2], ["=1+1", -20.84, 250, null]);
  assert.deepEqual(values[head + 3], ["SQBN", ">100", null, null]);
  assert.ok(!files["xl/worksheets/sheet1.xml"].includes("<f>"));
  assert.match(rows[head + 1][1].format, /^#,##0\.0;/);
  assert.match(rows[head + 1][2].format, /^#,##0;/, "one scale for the column: the smallest amount is 250");
  assert.equal(rows[head + 1][3].format, "dd.mm.yyyy");
  assert.notEqual(rows[head + 1][0].fill, rows[head + 2][0].fill, "the reader's own issuer stands out");
});
test("the heading stays in view, the table filters and prints on one page's width", () => {
  const { sheet, files, values } = readWorkbook(workbook(table));
  const head = values.findIndex(r => r[0] === "Банк") + 1;
  // Row numbers of the sheet: blank rows are not written, so find the header by its own row.
  const headRow = +/<autoFilter ref="A(\d+):D(\d+)"\/>/.exec(sheet)[1];
  assert.ok(headRow >= head);
  assert.match(sheet, new RegExp(`<pane [^>]*topLeftCell="B${headRow + 1}"[^>]*state="frozen"`));
  assert.match(sheet, /fitToWidth="1" fitToHeight="1"/, "a short table keeps its notes on its page");
  const long = readWorkbook(workbook({ ...table, rows: Array(60).fill(table.rows[0]) }));
  assert.match(long.sheet, /fitToWidth="1" fitToHeight="0"/);
  assert.match(files["xl/workbook.xml"], new RegExp(`Print_Titles[^>]*>[^<]*\\$${headRow}:\\$${headRow}<`));
});
test("a column gets the decimals of its smallest amount; zero decides nothing", () => {
  assert.equal(amountDigits([43114.8, 250, 0, null]), 0);
  assert.equal(amountDigits([4500, -23.14]), 1);
  assert.equal(amountDigits([4500, 2.31]), 2);
  assert.equal(amountDigits([0, null]), 0);
});
test("characters XML cannot hold do not break the file", () => {
  const { values } = readWorkbook(workbook({ title: "a\u0000b\u000bc", columns: [{ title: "x" }], rows: [] }));
  assert.equal(values[0][0], "abc");
});
test("the tab carries the table's own name, without what Excel forbids there", () => {
  const { files } = readWorkbook(workbook({ ...table, tab: "Доход: 2025/2026 [НСБУ] и ещё много слов в названии" }));
  const name = /<sheet name="([^"]*)"/.exec(files["xl/workbook.xml"])[1];
  assert.equal(name, "Доход 2025 2026 НСБУ и ещё");
  assert.ok(name.length <= 31);
});
test("an Uzbek tab keeps its apostrophe and the names that point at it stay valid", () => {
  const { files } = readWorkbook(workbook({ ...table, tab: "'To'lovlar tarixi'" }));
  assert.match(files["xl/workbook.xml"], /<sheet name="To'lovlar tarixi"/);
  assert.match(files["xl/workbook.xml"], /'To''lovlar tarixi'!\$A\$/);
});
test("an amount too small for its column reads 0, not -0,00", () => {
  const { rows } = readWorkbook(workbook({ title: "T", columns: [{ title: "A" }, { title: "B", type: "number" }], rows: [{ cells: ["x", -0.002419] }, { cells: ["y", -0.02] }] }));
  assert.deepEqual(rows.slice(-2).map(r => r[1].value), [-0.002419, -0.02]);
  assert.equal(rows.at(-2)[1].format, "0;0;0");
  assert.match(rows.at(-1)[1].format, /^#,##0\.00;/);
});
test("an empty table is still a workbook with its headings", () => {
  const { values } = readWorkbook(workbook({ title: "T", columns: [{ title: "A" }, { title: "B", type: "number" }], rows: [] }));
  assert.deepEqual(values.at(-1), ["A", "B"]);
});
