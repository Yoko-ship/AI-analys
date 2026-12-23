import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { csvText, withDecimalMark } from "../frontend/src/lib/csv.js";

test("a Russian or Uzbek file splits into columns in the reader's Excel and its numbers are numbers", () => {
  // The bank comparison of HMKB arrived in Excel as one column of text.
  const rows = [["Банк", "Стоимость риска, %", "Капитал"], ["IPTB", 4.8, 13600], ["HMKB", -2.6, null]];
  for (const lang of ["ru", "uz"]) assert.equal(csvText(rows, lang),
    "\uFEFFБанк;Стоимость риска, %;Капитал\r\nIPTB;4,8;13600\r\nHMKB;-2,6;");
  assert.equal(csvText(rows, "en"),
    '\uFEFFБанк,"Стоимость риска, %",Капитал\r\nIPTB,4.8,13600\r\nHMKB,-2.6,');
});
test("quotes, line breaks and the separator stay inside their cell, zero stays zero", () => {
  assert.equal(csvText([['Кварц; "АО"', 0, "a\nb", NaN, undefined]], "ru"), '\uFEFF"Кварц; ""АО""";0;"a\nb";;');
});
test("a formula stays text, a negative figure is not taken for one", () => {
  assert.equal(csvText([["=HYPERLINK(1)", "@cmd", "-1+2", "-12,3%", "+5", "-1 204,5"]], "ru"),
    "\uFEFF'=HYPERLINK(1);'@cmd;'-1+2;-12,3%;+5;-1 204,5");
});
test("a raw figure at the start of a cell's text gets the reader's decimal mark, a date does not", () => {
  assert.equal(withDecimalMark("6.42 (2025-01-01 – 2025-12-31, Котировка 2026-12-18)", "ru"), "6,42 (2025-01-01 – 2025-12-31, Котировка 2026-12-18)");
  assert.equal(withDecimalMark("-0.1412974055", "uz"), "-0,1412974055");
  assert.equal(withDecimalMark("14.22UZS", "ru"), "14,22UZS");
  assert.equal(withDecimalMark("6.42 (2025)", "en"), "6.42 (2025)");
  for (const text of ["18.12.2026", "2026-11-20", "ROE 1.5", "—"]) assert.equal(withDecimalMark(text, "ru"), text);
});
test("every CSV of the site is written by lib/csv.js, so none falls back to its own separators", () => {
  const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]);
  const own = walk("frontend/src").filter(f => /\.jsx?$/.test(f) && !f.endsWith(path.join("lib", "csv.js")))
    .filter(f => /text\/csv/.test(fs.readFileSync(f, "utf8")));
  assert.deepEqual(own, []);
});
