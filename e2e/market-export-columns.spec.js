import { test, expect } from "@playwright/test";

// The board's export must carry exactly the columns the reader has on screen —
// a column switched off in «Колонки» is absent from the file, and the file
// follows the board's column order.
import {openBoard, stocks, row} from "./helpers/market-board.js";

for (const [lang, equityLabel, psText, equityText] of [
  ['ru', 'Капитал/Активы', /капитализаци.*выручк/i, /собственн.*капитал.*актив/i],
  ['en', 'Equity/Assets', /capitalisation.*revenue/i, /equity.*assets/i],
  ['uz', 'Kapital/Aktivlar', /kapitalizatsiya.*tushum/i, /kapital.*aktiv/i],
]) {
  test(`mobile column picker explains P/S and Equity/Assets (${lang})`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(language => localStorage.setItem('uz_stock_analyzer_language', language), lang);
    await openBoard(page, ['ps', 'eqAssets']);
    // The same glossary must serve both the header and the picker.
    for (const key of ['ps', 'eqAssets']) {
      await expect(page.locator(`th[data-sort-key="${key}"] .term-info-btn`)).toHaveCount(1);
    }
    await page.locator('.market-secondary > summary').click();
    await page.locator('.market-cols-btn').click();
    const picker = page.locator('.market-cols-dropdown');
    const search = picker.locator('.market-cols-search input');
    for (const [label, description] of [['P/S', psText], [equityLabel, equityText]]) {
      await search.fill(label);
      const option = picker.locator('.market-cols-row').filter({ has: page.getByText(label, { exact: true }) });
      const checkbox = option.getByRole('checkbox');
      await expect(checkbox).toBeChecked();
      await option.locator('.term-info-btn').click();
      const tip = page.getByRole('tooltip');
      await expect(tip).toBeVisible();
      await expect(tip).toContainText(description);
      await expect(checkbox).toBeChecked();
      const box = await tip.boundingBox();
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(390);
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height).toBeLessThanOrEqual(844);
      await page.keyboard.press('Escape');
      await expect(tip).toBeHidden();
    }
    if (lang === 'ru') {
      await search.clear();
      const group = picker.locator('.market-cols-group').filter({ hasText: 'Мультипликаторы' });
      await group.locator('.market-cols-group-head').click();
      // Future columns added to this group must also have a definition.
      for (const option of await group.locator('.market-cols-row:not(.market-cols-all)').all()) {
        await expect(option.locator('.term-info-btn')).toHaveCount(1);
      }
    }
  });
}

async function exportedTable(page) {
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: /Экспорт CSV/ }).click(),
  ]);
  const text = (await (await download.createReadStream()).toArray()).join("");
  const lines = text.replace(/^﻿/, "").split("\r\n");
  const at = lines.findIndex((l) => l.startsWith("Тикер;"));
  return lines.slice(at).map((l) => l.split(";"));
}

test("export carries only the columns shown on the board", async ({ page }) => {
  const errors = await openBoard(page, ["volume", "open", "date"]);
  // Header cells carry a grip, an info mark and a sort arrow around the label, and CSS uppercases it.
  const screen = (await page.locator(".market-table thead th:not(.market-row-actions)").allInnerTexts()).map((t) => t.split("\n").find((l) => /\p{L}{2}/u.test(l)).toLowerCase());
  expect(screen).toHaveLength(2 + 4); // ticker, company + Последняя + three chosen

  let [header, first] = await exportedTable(page);
  expect(header).toEqual(["Тикер", "Компания", "Последняя", "Открытие", "Дата сделки", "Объём"]);
  expect(header.slice(2).map((h) => h.toLowerCase())).toEqual(screen.slice(2));
  expect(first.slice(0, 2)).toEqual(["AGBA", "AGBA issuer"]);
  expect(first).toHaveLength(header.length);

  // Switch one column off in the picker: the next export drops it as well.
  await page.getByRole("button", { name: /Колонки/ }).click();
  await page.getByRole("checkbox", { name: /^Открытие/ }).uncheck();
  await page.keyboard.press("Escape");
  [header] = await exportedTable(page);
  expect(header).toEqual(["Тикер", "Компания", "Последняя", "Дата сделки", "Объём"]);
  expect(header).not.toContain("ISIN");
  expect(header).not.toContain("P/E");
  expect(errors).toEqual([]);
});


for (const admin of [false, true]) test(`incomplete trade statistics stay off the market page (${admin ? "admin" : "visitor"})`, async ({ page }) => {
  await openBoard(page, ["date"], { partial: true, trade_date: "20261105", withheld: [{ ticker: "UZMK", isin: "UZ7021720006" }] },
    "2026-11-06T04:32:43Z", [stocks[0], { ...row("UZMK", 8640, 8799, 107598373.03),
      isin: "UZ7021720006", quantity: 12389, trade_count: null, last_trade_date: "2026-11-05" }], { admin });
  await expect(page.getByTestId("market-last-update").locator("time")).toHaveAttribute("datetime", "2026-11-06T04:32:43Z");
  await expect(page.getByText(/Статистика сделок неполная/)).toHaveCount(0);
  await expect(page.getByText(/Официальные дневные котировки обновляются независимо/)).toHaveCount(0);
  await expect(page.getByText(/сохранены данные с прежней датой/)).toHaveCount(0);
  const stock = page.locator(".market-table tbody tr").filter({ hasText: "UZMK" });
  await expect(stock).toContainText(/8\s*640/);
  await expect(stock).toContainText("05.11.2026");
  await expect(page.locator(".market-table tbody tr")).toHaveCount(2);
  await page.getByRole("button", { name: "Карта", exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByTestId("market-last-update")).toBeVisible();
  await expect(page.getByText(/Статистика сделок неполная/)).toHaveCount(0);
});

test("readers see the successful quote update, not a newer mirror timestamp", async ({ page }) => {
  await openBoard(page, ["date"], null, "2026-11-03T16:31:00Z");
  const status = page.getByTestId("market-last-update");
  await expect(status).toContainText("котировки на");
  await expect(status.locator("time")).toHaveAttribute("datetime", "2026-11-03T16:31:00Z");
  await expect(status).toContainText("21:31"); // Tashkent, independent of browser timezone
  await expect(status).toContainText("2026");
  await page.getByRole("button", { name: "Карта", exact: true }).click();
  await expect(status).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(status).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test("missing collection time is explicit even if the mirror has refreshed", async ({ page }) => {
  await openBoard(page, ["date"]);
  const status = page.getByTestId("market-last-update");
  await expect(status).toContainText("Время обновления котировок неизвестно");
  await expect(status.locator("time")).toHaveCount(0);
});

for (const width of [1024, 1440, 2512]) {
  test(`market filters use available width without a blank column at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 1000 });
    await page.addInitScript(theme => localStorage.setItem('uz_stock_analyzer_theme', theme), width === 1440 ? 'light' : 'dark');
    await openBoard(page, ["volume", "date"]);
    // Measure both groups in one frame, including during the board's entrance.
    const [types, filters] = await page.evaluate(() => ['.market-type-control', '.market-secondary-controls']
      .map(selector => document.querySelector(selector).getBoundingClientRect().toJSON()));
    expect(filters.x - (types.x + types.width)).toBeGreaterThanOrEqual(0);
    expect(filters.x - (types.x + types.width)).toBeLessThanOrEqual(16);
    expect(Math.abs(filters.y - types.y)).toBeLessThanOrEqual(2);
    for (const selector of ['.market-export-btn', '.market-cols-btn']) {
      const box = await page.locator(selector).boundingBox();
      expect(box.x + box.width).toBeLessThanOrEqual(width);
    }
    await page.locator('.market-filterbar').screenshot({ path: testInfo.outputPath(`market-toolbar-${width}.png`) });
  });
}

test("daily changes belong to the latest session, on the screen and in the file", async ({ page }) => {
  const quotes = [
    { ...row("IPTB", 6.51, 6.61, 43157008.81), last_trade_date: "2026-11-19" },
    { ...row("UQEQ", 70000, 75000, 70000), last_trade_date: "2026-11-18", close_date: "2026-11-16" },
    { ...row("TRSBP", 164500, 164500, 164500), last_trade_date: "2026-11-18", close_date: "2026-11-17" },
    { ...row("FIRST", 100, null, 100), last_trade_date: "2026-11-19" },
    // Specification of 28.12.2026, check 12.
    { ...row("ORFI", 573.95, 1250, 1e6), last_trade_date: "2021-07-27", close_date: "2016-10-07" },
  ];
  await openBoard(page, ["change", "date"], null, null, quotes);
  const line = ticker => page.locator(".market-table tbody tr").filter({hasText: ticker});
  for (const ticker of ["UQEQ", "TRSBP", "ORFI"]) {
    await expect(line(ticker)).toContainText("нет сделок");
    await expect(line(ticker)).not.toContainText(/%|закр\./);
  }
  await expect(line("FIRST")).toContainText("Нет данных для сравнения");
  await expect(line("IPTB")).toContainText("-1,51%");
  const [header, ...csv] = await exportedTable(page);
  const change = header.findIndex(label => label.startsWith("Изм.")), date = header.indexOf("Дата сделки");
  const cells = ticker => { const found = csv.find(([name]) => name === ticker); return [found[change], found[date]]; };
  expect(cells("IPTB")).toEqual(["-1,51", "19.11.2026"]);
  expect(cells("UQEQ")).toEqual(["", "18.11.2026"]);
  expect(cells("ORFI")).toEqual(["", "27.07.2021"]);
});

test("BECMP confirmed last trade does not fill unverified session fields", async ({page}) => {
  const stock = {...row("BECMP", 35200, 35300, null), isin: "UZ702845K017",
    last_trade_date: "2026-11-30", last_trade_only: true, trade_count: null, quantity: null};
  await openBoard(page, ["date", "open", "high", "low", "volume"], null, null, [stock]);
  const cells = page.locator(".market-table tbody tr").first().locator("td");
  await expect(cells.filter({hasText: "30.11.2026"})).toHaveCount(1);
  await expect(cells.filter({hasText: /35\s*200/})).toHaveCount(1);
});

test("the file and the order follow the session's range as the cells show it", async ({ page }) => {
  // 23.12.2026: UZPN traded between 7 360 and 10 000 while «Мин.» was blank.
  const live = (ticker, price, hour, prices) => ({ ...row(ticker, price, 900, 9e6), trade_count: null, last_trade_only: true,
    last_trade_date: "2026-12-23", close_date: "2026-12-22", session_deals: hour && { as_of: `2026-12-23T${hour}:00.000000+05:00`,
      trade_count: 4, turnover: 2e6, largest_value: 7e5, largest_qty: 10, ...prices } });
  // DDDD has an official quote without a range: its cell shows the last price.
  const errors = await openBoard(page, ["open", "high", "low"], null, null, [
    live("AAAA", 1000, "11:05", { open: 950, high: 1100, low: 940 }), live("UZPN", 7360, null), live("CCCC", 500, "10:05", { open: null, high: 520, low: 510 }),
    live("BBBB", 700, null), { ...row("DDDD", 800, 790, 1e6), last_trade_date: "2026-12-23", close_date: "2026-12-22" }],
  { tradeStats: { UZUZPN: { trade_date: "20261223", total_value: 8176459, total_qty: 1094, trade_count: 67, vwap: 7473.91,
    open_price: 10000, high_price: 10000, low_price: 7360, close_price: 7360, largest_value: 1e6, largest_qty: 100 } } });
  await page.locator('th[data-sort-key="low"]').getByText("Мин.").click();
  await expect(page.locator(".market-table .market-ticker-btn")).toHaveText(["UZPN", "AAAA", "DDDD", "CCCC", "BBBB"]);
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: /Экспорт CSV/ }).click()]);
  const text = (await (await download.createReadStream()).toArray()).join("");
  const lines = text.split("\r\n").map((l) => l.split(";"));
  const header = lines.find((l) => l[0] === "Тикер");
  const labels = header.slice(3);
  expect(labels).toHaveLength(3);
  const note = lines.find((l) => l[1]?.includes("за текущую сессию по сделкам на 10:05–11:05"));
  expect(note[0]).toBe(labels.join(", "));
  const values = Object.fromEntries(lines.filter((l) => /^[A-Z]{4}$/.test(l[0])).map((l) => [l[0], l.slice(3)]));
  expect(values).toEqual({ AAAA: ["950", "1100", "940"], UZPN: ["10000", "10000", "7360"], CCCC: ["", "520", "500"],
    BBBB: ["", "", ""], DDDD: ["800", "800", "800"] });
  expect(errors).toEqual([]);
});

test("the file carries the session's deals as the cells show them and says when they were read", async ({ page }) => {
  // 23.12.2026: during the session both columns were blank on screen and in the file.
  const live = (ticker, hour, trade_count, turnover, largest_value) => ({ ...row(ticker, 1000, 900, 9e6), trade_count: null, last_trade_only: true,
    last_trade_date: "2026-12-23", close_date: "2026-12-22", session_deals: hour && { as_of: `2026-12-23T${hour}:00.000000+05:00`, trade_count, turnover, largest_value, largest_qty: 10 } });
  const errors = await openBoard(page, ["volume", "avgTrade", "bigTrade"], null, null,
    [live("AAAA", "11:05", 4, 2e6, 7e5), live("BBBB", "10:05", 2, 6e6, 5e6), live("CCCC", null)]);
  await page.locator('th[data-sort-key="bigTrade"]').getByText("Крупнейшая").click();
  await expect(page.locator(".market-table .market-ticker-btn")).toHaveText(["BBBB", "AAAA", "CCCC"]);
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: /Экспорт CSV/ }).click()]);
  const text = (await (await download.createReadStream()).toArray()).join("");
  expect(text).toContain("за текущую сессию по сделкам на 10:05–11:05");
  const lines = text.split("\r\n").map((l) => l.split(";"));
  const header = lines.find((l) => l[0] === "Тикер");
  const values = (ticker) => ["Ср. сумма сделки", "Крупнейшая сделка"].map((label) => lines.find((l) => l[0] === ticker)[header.indexOf(label)]);
  expect([values("AAAA"), values("BBBB"), values("CCCC")]).toEqual([["500000", "700000"], ["3000000", "5000000"], ["", ""]]);
  expect(errors).toEqual([]);

  // Without the two columns the file has nothing for the note to explain.
  await page.getByRole("button", { name: /Колонки/ }).click();
  for (const label of [/^Ср\. сумма сделки/, /^Крупнейшая сделка/]) await page.getByRole("checkbox", { name: label }).uncheck();
  await page.keyboard.press("Escape");
  const [plain] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: /Экспорт CSV/ }).click()]);
  expect((await (await plain.createReadStream()).toArray()).join("")).not.toContain("по сделкам на");
});

test("BVPS stands beside the other multiples, sorts, explains itself and goes to the file", async ({ page }) => {
  const of = (ticker, value) => ({ ticker, multiples: { bvps: { value, status: value == null ? "no_data" : "ok", period: { kind: "date", end: "2026-09-30" } } } });
  const errors = await openBoard(page, ["pb", "bvps"], null, null, [row("HMKB", 60, 59, 1e6), row("UZTL", 9000, 8900, 2e6), row("NONE", 10, 9, 3e6)],
    { multiples: [of("HMKB", 63.29), of("UZTL", 6704.5), of("NONE", null)].map(({ ticker, multiples }) => ({ ticker, ...multiples })) });
  const head = page.locator('th[data-sort-key="bvps"]');
  await expect(head).toContainText("BVPS");
  await expect(head.locator(".term-info-btn")).toHaveCount(1);
  await expect(page.locator(".market-table tbody tr").filter({ hasText: "HMKB" })).toContainText("63,29");
  await head.getByText("BVPS").click();
  const order = page.locator(".market-table .market-ticker-btn");
  await expect(order.last()).toHaveText("NONE");
  await expect(order).toHaveCount(3);
  const [header, ...rows] = await exportedTable(page);
  const at = header.indexOf("BVPS");
  expect(at).toBeGreaterThan(0);
  expect(Object.fromEntries(rows.filter(r => /^[A-Z]{4}$/.test(r[0])).map(r => [r[0], r[at]]))).toMatchObject({ HMKB: "63,29", UZTL: "6704,5" });
  expect(errors).toEqual([]);
});
