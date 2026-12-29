import { test, expect } from "@playwright/test";
import { openBoard, row } from "./helpers/market-board.js";
import { readDownload } from "./helpers/download.js";

// December 2026: «ROE, %» of UZMK, UZIR and others was blank in the file of «Рынок» and a bare dash in the table,
// while their company pages had the figure struck on the filed amount, marked «≠» (company-filed-multiples.spec.js).

const TTM = { kind: "ttm", year: 2026, end: "2026-09-30" }, DAY = { kind: "date", end: "2026-09-30" };
const why = [{ period: "2025-12-31", reason: "SOURCE_NET_PROFIT_MISMATCH" }];
const ok = (value, period = TTM) => ({ value, status: "ok", mark: "ok", marks: [], period });
const blank = (mark, period = TTM, more = {}) => ({ value: null, status: "no_financials", mark, marks: [mark], period, ...more });
const filed = (value, marks = []) => ({ ...blank("report_error", TTM, { refuted: "line" }), as_filed: { value, marks, why, period: TTM } });
const old = (value) => ({ value, status: "ok", mark: "old_report", marks: ["old_report"], period: { kind: "year", year: 2023, end: "2023-12-31" } });
const broken = blank("report_error", TTM, { refuted: "balance" });

const ITEMS = [
  { ticker: "UZIR", pe: filed(24000, ["over_100"]), pb: ok(3, DAY), ps: ok(1.2), roe: filed(0.02), roa: filed(0.01), net_margin: filed(0.01), equity_assets: ok(40, DAY) },
  { ticker: "UZMK", pe: filed(7.6499), pb: ok(0.79, DAY), ps: ok(0.76), roe: filed(10.88), roa: filed(5.1), net_margin: filed(9.9984), equity_assets: ok(47.57, DAY) },
  { ticker: "LOSS", pe: filed(null, ["loss"]), pb: ok(1, DAY), ps: ok(1), roe: filed(-4.2), roa: filed(-2.1), net_margin: filed(-3), equity_assets: ok(50, DAY) },
  { ticker: "UTGA", pe: ok(4), pb: ok(1, DAY), ps: ok(1), roe: blank("negative_average"), roa: old(23.41), net_margin: ok(4), equity_assets: ok(20, DAY) },
  { ticker: "OCBK", pe: broken, pb: broken, ps: broken, roe: broken, roa: broken, net_margin: broken, equity_assets: { ...broken, period: DAY } },
  { ticker: "HMKB", pe: ok(6.2), pb: ok(1.1, DAY), ps: ok(0.9), roe: ok(26.63), roa: ok(4.98), net_margin: ok(8), equity_assets: ok(60, DAY) },
  { ticker: "AGBA", pe: ok(9), pb: ok(1.1, DAY), ps: ok(0.9), roe: ok(1.71), roa: ok(0.21), net_margin: ok(8), equity_assets: ok(60, DAY) },
];
const NOTE = "В отчёте за 2025 год прибыль до налога минус налог не равна чистой прибыли. Посчитано по сумме из отчёта, в сравнении компаний не участвует.";
const line = (page, ticker) => page.locator(".market-table-wrap tbody tr").filter({ has: page.getByText(ticker, { exact: true }) });

async function open(page, cols = ["pe", "roe", "roa", "netMargin"], { width = 1440, theme = "dark", lang = "ru", items = ITEMS, warnings = false } = {}) {
  await page.setViewportSize({ width, height: 900 });
  await page.addInitScript(([look, language]) => {
    localStorage.setItem("uz_stock_analyzer_theme", look);
    localStorage.setItem("uz_stock_analyzer_language", language);
  }, [theme, lang]);
  const errors = await openBoard(page, cols, null, null, items.map(({ ticker }) => row(ticker, 1000, 990, 1e6)), { multiples: items });
  if (warnings) {
    await page.route("**/api/site/switches", (route) => route.fulfill({ json: { metrics: "new", warnings: true } }));
    await page.reload();
  }
  await expect(line(page, items[0].ticker)).toBeVisible();
  // Cells of the row in the order the board shows them.
  const keys = await page.locator(".market-table-wrap thead th").evaluateAll((all) => all.map((th) => th.dataset.sortKey));
  return { errors, cell: (ticker, key) => line(page, ticker).locator("td").nth(keys.indexOf(key)) };
}

for (const width of [1440, 390]) for (const theme of ["dark", "light"]) {
  test(`the table shows the figure struck on the filed amount with ≠, ${width} ${theme}`, async ({ page }, info) => {
    const { cell, errors } = await open(page, undefined, { width, theme });
    for (const [ticker, key, text] of [["UZIR", "roe", "0,02%"], ["UZIR", "roa", "0,01%"], ["UZIR", "pe", ">100×"], ["UZMK", "pe", "7,65×"], ["UZMK", "roe", "10,88%"], ["UZMK", "netMargin", "10%"]]) {
      const at = cell(ticker, key);
      await expect(at.locator("strong")).toHaveText(text);
      await expect(at).toContainText("12 мес. до 09.2026");
      await expect(at.getByRole("button")).toHaveText("≠");
    }
    await expect(cell("LOSS", "pe").locator(".cell-status")).toHaveText("Убыток");
    await expect(cell("LOSS", "pe").getByRole("button")).toHaveText("≠");
    // What has no figure keeps its reason, and a sound company has no mark.
    await expect(cell("UTGA", "roe")).toHaveText("Капитал был отрицательным");
    await expect(cell("UTGA", "roa")).toContainText("23,41%");
    await expect(cell("OCBK", "roe")).toHaveText("—Нет данных");
    await expect(cell("HMKB", "roe").locator("strong")).toHaveText("26,63%");
    for (const ticker of ["UTGA", "OCBK", "HMKB"]) await expect(line(page, ticker)).not.toContainText("≠");

    const at = cell("UZIR", "roe"), mark = at.getByRole("button"), tip = page.getByRole("tooltip");
    await mark.scrollIntoViewIfNeeded();
    if (width === 1440) {
      await mark.hover();
      await expect(tip).toContainText(NOTE);
      await page.mouse.move(2, 2);
      await expect(tip).toHaveCount(0);
      await mark.focus();
      await expect(tip).toContainText(NOTE);
      await page.keyboard.press("Escape");
    }
    await mark.click();
    await expect(tip).toContainText(NOTE);
    const box = await tip.boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    await expect(page.locator(".security-drawer")).toHaveCount(0); // the reason, not the row, was asked for
    await page.screenshot({ path: info.outputPath(`filed-${width}-${theme}.png`) });
    await page.keyboard.press("Escape");

    expect(await at.evaluate((td) => [...td.querySelectorAll("*")].every((x) => {
      const inner = x.getBoundingClientRect(), outer = td.getBoundingClientRect();
      return inner.left >= outer.left - 0.5 && inner.right <= outer.right + 0.5 && inner.bottom <= outer.bottom + 0.5;
    }))).toBe(true);
    const height = (ticker) => line(page, ticker).evaluate((tr) => tr.getBoundingClientRect().height);
    expect(await height("UZMK") - await height("HMKB")).toBeLessThanOrEqual(20);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(errors).toEqual([]);
  });
}

for (const [lang, words] of [["uz", /2025-yil hisobotida.*taqqoslashda qatnashmaydi/], ["en", /In the report for 2025.*left out of comparisons/]]) {
  test(`the reason is told in ${lang}`, async ({ page }) => {
    const { cell } = await open(page, undefined, { lang });
    await cell("UZMK", "roe").getByRole("button").click();
    await expect(page.getByRole("tooltip")).toContainText(words);
    await expect(page.getByRole("tooltip")).not.toContainText(/[а-яё]/i);
  });
}

test("a figure as filed is ranked nowhere, whatever stands behind it", async ({ page }) => {
  // With the owner's warnings on, the value behind ≠ may be an earlier year's, which the cell does not show.
  const year = { value: 99, status: "ok", mark: "sound_year", marks: ["sound_year"], refuted: "line", instead: "2026-09-30", period: { kind: "last_year", year: 2024, end: "2024-12-31" } };
  const items = ITEMS.map((item) => item.ticker === "UZMK" ? { ...item, ...Object.fromEntries(["pe", "roe"].map((key) => [key, { ...year, as_filed: item[key].as_filed }])) } : item);
  const { cell } = await open(page, ["pe", "roe"], { items, warnings: true });
  await expect(cell("UZMK", "roe").locator("strong")).toHaveText("10,88%");
  const tickers = page.locator(".market-table-wrap .market-ticker-btn");
  const ranked = { roe: ["AGBA", "HMKB"], pe: ["UTGA", "HMKB", "AGBA"] };
  for (const [key, label] of [["roe", "ROE"], ["pe", "P/E"]]) {
    const seen = [];
    for (let press = 0; press < 2; press += 1) {
      await page.locator(`.market-table-wrap th[data-sort-key="${key}"]`).getByText(label, { exact: true }).click();
      await expect.poll(async () => (await tickers.allTextContents()).slice(0, ranked[key].length).sort()).toEqual([...ranked[key]].sort());
      seen.push((await tickers.allTextContents()).slice(0, ranked[key].length).join());
    }
    expect(seen.sort()).toEqual([ranked[key].join(), [...ranked[key]].reverse().join()].sort());
  }
});

test("the side card has the cell of the table", async ({ page }) => {
  await open(page);
  await line(page, "UZMK").locator("td").nth(2).click();
  const card = page.locator(".security-drawer"), figure = (label) => card.locator("dl > div").filter({ has: page.getByText(label, { exact: true }) });
  await expect(figure("ROE")).toContainText("10,88%");
  await expect(figure("ROE")).toContainText("≠");
  await figure("ROE").getByRole("button").click();
  await expect(page.getByRole("tooltip")).toContainText(NOTE);
  expect(await card.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
});

test("the file has the bare figures and one line of explanation a company", async ({ page }) => {
  await open(page);
  const csv = await readDownload((async () => {
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: /Экспорт CSV/ }).click()]);
    return download;
  })());
  const lines = csv.replace(/^﻿/, "").split("\r\n").map((l) => l.split(";"));
  const at = lines.findIndex((l) => l[0] === "Тикер"), header = lines[at];
  const value = (ticker, label) => lines.slice(at).find((l) => l[0] === ticker)[header.indexOf(label)];
  expect(["UZIR", "UZMK", "LOSS", "UTGA", "OCBK", "HMKB"].map((t) => [value(t, "P/E"), value(t, "ROE, %"), value(t, "ROA, %")])).toEqual([
    ["", "0,02", "0,01"], ["7,65", "10,88", "5,1"], ["", "-4,2", "-2,1"], ["4", "", "23,41"], ["", "", ""], ["6,2", "26,63", "4,98"]]);
  const notes = (ticker) => lines.slice(0, at).filter((l) => l[0].startsWith(`${ticker} ·`));
  expect(notes("UZMK")).toEqual([["UZMK · P/E, ROE, ROA, Чистая маржа", `≠ ${NOTE}`]]);
  // A cell left empty in the file still says what the table says there.
  expect(notes("UZIR").map((l) => l[1]).join()).toContain(">100×");
  expect(notes("LOSS").map((l) => l[1]).join()).toContain("Убыток");
  expect(notes("UTGA").map((l) => l[1])).toEqual(["Капитал был отрицательным", "Старый отчёт"]);
  expect(notes("OCBK").map((l) => l[1])).toEqual(["Нет данных"]);
  expect(notes("HMKB")).toEqual([]);
});
