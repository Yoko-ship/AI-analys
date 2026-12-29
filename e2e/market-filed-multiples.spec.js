import { test, expect } from "@playwright/test";
import { openBoard, row } from "./helpers/market-board.js";
import { csvRows, readDownload } from "./helpers/download.js";

// December 2026: «ROE, %» of UZMK, UZIR and others was blank in the file of «Рынок» and a bare dash in the table,
// while their company pages had the figure struck on the filed amount, marked «≠» (company-filed-multiples.spec.js).

const TTM = { kind: "ttm", year: 2026, end: "2026-09-30" }, DAY = { kind: "date", end: "2026-09-30" };
const why = [{ period: "2025-12-31", reason: "SOURCE_NET_PROFIT_MISMATCH" }];
const ok = (value, period = TTM, more = {}) => ({ value, status: "ok", mark: "ok", marks: [], period, ...more });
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
      await expect(at.locator(".fin-cell-period").first()).toHaveText("2026Q3");
      await expect(at).not.toContainText("12 мес. до");
      await expect(at.locator(".market-filed-mark")).toHaveText("≠");
    }
    await expect(cell("LOSS", "pe").locator(".cell-status")).toHaveText("Убыток");
    await expect(cell("LOSS", "pe").locator(".market-filed-mark")).toHaveText("≠");
    // What has no figure keeps its reason, and a sound company has no mark.
    await expect(cell("UTGA", "roe")).toHaveText("Капитал был отрицательным");
    await expect(cell("UTGA", "roa")).toContainText("23,41%");
    await expect(cell("OCBK", "roe")).toHaveText("—Нет данных");
    await expect(cell("HMKB", "roe").locator("strong")).toHaveText("26,63%");
    for (const ticker of ["UTGA", "OCBK", "HMKB"]) await expect(line(page, ticker)).not.toContainText("≠");

    const at = cell("UZIR", "roe"), mark = at.locator(".market-filed-mark"), tip = page.getByRole("tooltip");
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
    await expect(tip).toContainText(`${NOTE} · 12 мес. до сентября 2026`);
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
    await cell("UZMK", "roe").locator(".market-filed-mark").click();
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
  await figure("ROE").locator(".market-filed-mark").click();
  await expect(page.getByRole("tooltip")).toContainText(NOTE);
  expect(await card.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
});

const FULL = { ...ITEMS[1], pe: { ...filed(7.4683), as_filed: { value: 5131800000000 / 687143434000, marks: [], why, period: TTM, calc: [5131800000000, 687143434000] } } };
const SOUND = { ...ITEMS[5], pe: ok(7.5, TTM, { calc: [14381906092500, 1917587479000] }), roe: ok(26.629871712511676, TTM, { average: "five", calc: [1917587479000, 7200888910400] }),
  net_margin: { value: null, status: "not_applicable", mark: "not_applicable", marks: ["not_applicable"], period: TTM } };
const LOST = { ...ITEMS[2], ticker: "BECM", pe: blank("loss", TTM, { calc: [100000000000, -25400000000] }), roe: ok(-7.24) };
const DEAR = { ...ITEMS[5], ticker: "GRBK", pe: { ...ok(612.4), mark: "over_100", marks: ["over_100"], calc: [18322300000000, 29918843893] } };
const UNSOLD = { ...ITEMS[5], ticker: "ORFIP", pe: blank("no_price"), pb: blank("no_price", DAY),
  market_cap_issuer: { status: "incomplete", missing_classes: ["ORFI"], class_inputs: [{ ticker: "ORFI", price_as_of: "2025-10-31", price_age_days: 424, max_price_age_days: 90, usable_for_issuer_cap: false, market_cap: null }] } };
const TOLD = [FULL, SOUND, LOST, DEAR, UNSOLD, ITEMS[4]];
const plain = (text) => text.replace(/[^\S\n]/g, " ");
const PE = "P/E = капитализация эмитента 5 131,8 млрд / чистая прибыль за 12 мес. 687,1 млрд = 7,47× ≠";

for (const width of [1440, 390]) for (const theme of ["dark", "light"]) {
  test(`a press on a figure opens its calculation and nothing else, ${width} ${theme}`, async ({ page }, info) => {
    const { cell, errors } = await open(page, ["pe", "pb", "roe", "netMargin"], { width, theme, items: TOLD });
    const tip = page.getByRole("tooltip"), order = await page.locator(".market-table-wrap .market-ticker-btn").allTextContents();
    for (const [ticker, key, said] of [
      ["UZMK", "pe", [PE, NOTE]],
      ["HMKB", "roe", ["ROE = чистая прибыль за 12 мес. 1 917,6 млрд / средний собственный капитал 7 200,9 млрд × 100% = 26,63%"]],
      ["BECM", "pe", ["чистая прибыль за 12 мес. -25,4 млрд", "убыток, поэтому P/E не считается"]],
      ["GRBK", "pe", ["= 612,4×", "Прибыль за 12 месяцев очень мала"]],
      ["ORFIP", "pe", ["Без свежей цены P/E, P/B и P/S не считаются", "ORFI"]],
      ["OCBK", "roe", ["Баланс компании не сходится"]],
    ]) {
      const figure = cell(ticker, key).locator(".figure-info");
      await figure.scrollIntoViewIfNeeded();
      await figure.click();
      const text = plain(await tip.innerText());
      for (const part of said) expect(text).toContain(part);
      const box = await tip.boundingBox();
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
      if (ticker === "UZMK") await page.screenshot({ path: info.outputPath(`calculation-${width}-${theme}.png`) });
      await page.keyboard.press("Escape");
      await expect(tip).toHaveCount(0);
    }
    await expect(page.locator(".security-drawer")).toHaveCount(0);
    expect(new URL(page.url()).pathname).toBe("/market");
    expect(await page.locator(".market-table-wrap .market-ticker-btn").allTextContents()).toEqual(order);
    // A figure without its amounts is no button; one explanation is open at a time.
    await expect(cell("HMKB", "pb").locator(".figure-info")).toHaveCount(0);
    await cell("UZMK", "pe").locator(".figure-info").focus();
    await page.keyboard.press("Enter");
    await expect(tip).toContainText("P/E =");
    await cell("UZMK", "pe").locator(".market-filed-mark").click();
    await expect(tip).toHaveCount(1);
    await expect(tip).not.toContainText("P/E =");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(errors).toEqual([]);
  });
}

test("the bell and the plus of a row leave the figure of the last column in reach", async ({ page }) => {
  await open(page, ["pe", "roe"], { items: TOLD });
  const row = line(page, "UZMK"), last = row.locator("td:has(+ .market-row-actions)");
  await last.scrollIntoViewIfNeeded();
  await row.locator("td").nth(2).hover();
  const tools = row.locator(".market-row-actions button");
  await expect(row.locator(".market-row-actions > div")).toHaveCSS("opacity", "1");
  await last.locator(".figure-info").click({ timeout: 5000 });
  await expect(page.getByRole("tooltip")).toContainText("ROE");
  const figure = await last.locator(".figure-info").boundingBox(), bell = await tools.first().boundingBox();
  expect(figure.x + figure.width).toBeLessThanOrEqual(bell.x);
  // The head of the row's tools is one with the rest and covers no column's name.
  const heads = page.locator(".market-table-wrap thead th"), colour = (at) => at.evaluate((th) => getComputedStyle(th).backgroundColor);
  expect(await colour(heads.last())).toBe(await colour(heads.nth(2)));
  expect((await heads.last().boundingBox()).x).toBeGreaterThanOrEqual((await heads.nth(-2).boundingBox()).x + (await heads.nth(-2).boundingBox()).width - 1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

async function file(page) {
  const csv = await readDownload((async () => {
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: /Экспорт CSV/ }).click()]);
    return download;
  })());
  const lines = csvRows(csv).map((l) => l.map(plain));
  const at = lines.findIndex((l) => l[0] === "Тикер"), header = lines[at];
  return { header, above: lines.slice(0, at), value: (ticker, label) => lines.slice(at).find((l) => l[0] === ticker)[header.indexOf(label)] };
}

test("the file has the bare figures and their explanation in the same row", async ({ page }) => {
  await open(page);
  const { header, above, value } = await file(page);
  expect(["UZIR", "UZMK", "LOSS", "UTGA", "OCBK", "HMKB"].map((t) => [value(t, "P/E"), value(t, "ROE, %"), value(t, "ROA, %")])).toEqual([
    ["24000", "0,02", "0,01"], ["7,65", "10,88", "5,1"], ["", "-4,2", "-2,1"], ["4", "", "23,41"], ["", "", ""], ["6,2", "26,63", "4,98"]]);
  expect(header.slice(-2)).toEqual(["Примечание", "Расчёт"]);
  // Nothing about a single company is left above the table, away from its row.
  expect(above.filter(([first]) => /^(UZIR|UZMK|LOSS|UTGA|OCBK|HMKB|AGBA) ·/.test(first))).toEqual([]);
  expect(value("UZMK", "Примечание")).toBe(`P/E, ROE, ROA, Чистая маржа: ≠ ${NOTE}`);
  expect(value("UZIR", "Примечание")).toMatch(/P\/E: >100×.*Прибыль за 12 месяцев очень мала/);
  expect(value("LOSS", "Примечание")).toMatch(/P\/E: Убыток.*P\/E не считается/);
  expect(value("UTGA", "Примечание")).toMatch(/ROE: Капитал был отрицательным\. .* \| ROA: Старый отчёт\. /);
  expect(value("OCBK", "Примечание")).toBe("P/E, ROE, ROA, Чистая маржа: Нет данных. Баланс компании не сходится, поэтому показатель не считается.");
  expect(value("HMKB", "Примечание")).toBe("");
});

test("every multiple left empty in the file has its reason beside it, and the rest their calculation", async ({ page }) => {
  await open(page, ["pe", "pb", "roe", "netMargin", "volume"], { items: TOLD });
  const { header, value } = await file(page);
  expect(header.slice(-2)).toEqual(["Примечание", "Расчёт"]);
  expect(value("UZMK", "Расчёт")).toContain(`${PE} (12 мес. до сентября 2026)`);
  expect(value("HMKB", "Расчёт")).toBe("P/E = капитализация эмитента 14 381,9 млрд / чистая прибыль за 12 мес. 1 917,6 млрд = 7,5× (12 мес. до сентября 2026)"
    + " | ROE = чистая прибыль за 12 мес. 1 917,6 млрд / средний собственный капитал 7 200,9 млрд × 100% = 26,63% (12 мес. до сентября 2026)");
  expect(value("GRBK", "P/E")).toBe("612,4");
  expect(value("GRBK", "Примечание")).toContain("P/E: >100×");
  expect(value("ORFIP", "Примечание")).toMatch(/P\/E, P\/B: Нет свежей цены\. .*ORFI/);
  for (const { ticker } of TOLD) for (const label of ["P/E", "P/B", "ROE, %", "Чистая маржа, %"]) {
    if (value(ticker, label) === "") expect(value(ticker, "Примечание"), `${ticker} ${label}`).toContain(label.replace(", %", ""));
  }
  expect(value("HMKB", "Примечание")).toMatch(/^Чистая маржа: не применяется\. /);
});

for (const width of [1440, 390]) test(`a loss of an earlier year is told with that year, in the table and in the file, ${width}`, async ({ page }) => {
  // BECM has no newer profit than that of 2024, KSCM than that of 2021.
  const lost = (ticker, year, calc) => ({ ...LOST, ticker, net_margin: ok(-7), pe: blank("loss", { kind: "last_year", year, end: `${year}-12-31` }, { calc }) });
  const { cell } = await open(page, ["pe", "pb", "roe", "netMargin"], { width, items: [lost("BECM", 2024, [100000000000, -45000000000]), lost("KSCM", 2021), { ...LOST, ticker: "UZMT", net_margin: ok(-7) }] });
  const tip = page.getByRole("tooltip");
  for (const [ticker, said] of [["BECM", "За 2024 год"], ["KSCM", "За 2021 год"], ["UZMT", "За последние 12 месяцев"]]) {
    const figure = cell(ticker, "pe").locator(".figure-info");
    await figure.evaluate((el) => el.scrollIntoView({ block: "center", inline: "center" })); // clear of the pinned ticker on a phone
    await figure.click();
    await expect(tip).toContainText(`${said} у компании убыток, поэтому P/E не считается`);
    if (ticker !== "UZMT") await expect(tip).not.toContainText("12 мес");
    await page.keyboard.press("Escape");
    await expect(tip).toHaveCount(0);
  }
  if (width < 1440) return; // the file is the same whatever the screen
  const { value } = await file(page);
  expect(value("BECM", "Примечание")).toBe("P/E: Убыток. За 2024 год у компании убыток, поэтому P/E не считается.");
  expect(value("KSCM", "Примечание")).toBe("P/E: Убыток. За 2021 год у компании убыток, поэтому P/E не считается.");
  expect(value("UZMT", "Примечание")).toBe("P/E: Убыток. За последние 12 месяцев у компании убыток, поэтому P/E не считается.");
});
