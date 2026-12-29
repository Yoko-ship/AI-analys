import { test, expect } from "@playwright/test";

// UZMK, December 2026: its profit of 2025 does not follow from its own lines, so P/E, ROE, ROA and the net margin
// of the company page read «— · Нет данных». They are now struck on the filed amount, marked, with a written note.

const TTM = { kind: "ttm", year: 2026, end: "2026-09-30" }, DAY = { kind: "date", end: "2026-09-30" };
const why = [{ line: "F2270", period: "2025-12-31", reason: "SOURCE_NET_PROFIT_MISMATCH" }];
const ok = (value, period = TTM, more = {}) => ({ value, status: "ok", mark: "ok", marks: [], period, ...more });
const dash = (refuted, period = TTM) => ({ value: null, status: "no_financials", mark: "report_error", marks: ["report_error"], refuted, period });
const filed = (value, marks = [], more = {}) => ({ ...dash("line"), average: "two", as_filed: { value, marks, why, period: TTM, ...more } });
// The amounts of UZMK on 30.12.2026: both classes at their last price, the profit as its reports file it.
const CAP = 5131800000000, PROFIT = 687143434000, parts = [284061318000, 591932505000, 188850389000];

const struck = (over, under, times = 1) => filed(over / under * times, [], { calc: [over, under], ...(over === CAP || over === PROFIT ? { parts } : {}) });
const UZMK = { pe: struck(CAP, PROFIT), pb: ok(0.79, DAY), ps: ok(0.7649), bvps: ok(8898.49, DAY),
  roe: struck(PROFIT, 6240500000000, 100), roa: struck(PROFIT, 13880000000000, 100), net_margin: struck(PROFIT, 6872531865000, 100), equity_assets: ok(47.57, DAY, { calc: [5920973000000, 12446864000000] }) };
const SOUND = { pe: ok(6.2), pb: ok(1.1, DAY), ps: ok(0.9), bvps: ok(500, DAY), roe: ok(12), roa: ok(6), net_margin: ok(8), equity_assets: ok(60, DAY) };
const BROKEN = { ...SOUND, pe: ok(6.2), pb: dash("balance", DAY), roe: dash("balance"), roa: dash("balance"), equity_assets: dash("balance", DAY) };
const NOTE = "≠ В отчёте за 2025 год прибыль до налога минус налог не равна чистой прибыли. Посчитано по сумме из отчёта, в сравнении компаний не участвует.";

async function openRail(page, multiples, { width = 1440, theme = "dark", warnings = false } = {}) {
  await page.setViewportSize({ width, height: 900 });
  await page.addInitScript((look) => {
    localStorage.setItem("uz_stock_analyzer_token", "member");
    localStorage.setItem("uz_stock_analyzer_theme", look);
    sessionStorage.setItem("uz_sponsor_seen", "1");
  }, theme);
  const security = { name: "UZMK", company_name: "UZMK", security_type: "stock", last_price: 7900, close_price: 8400 };
  await page.route("**/api/**", (route) => {
    const p = new URL(route.request().url()).pathname;
    const json = (body) => route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
    if (p === "/api/securities") return json({ ok: true, securities: { UZMK: security } });
    if (p === "/api/market/stocks") return json({ stocks: [{ ticker: "UZMK", isin: "UZ7021720006", name: "UZMK", last_price: 7900, close_price: 8400, last_trade_date: "2026-12-29" }] });
    if (p === "/api/securities/UZMK/info") return json({ ok: true, security });
    if (p === "/api/auth/me") return json({ user: { id: 1, email: "member@example.com" } });
    if (p === "/api/site/switches") return json({ valuation: false, metrics: "new", warnings });
    if (p === "/api/market/multiples") return json({ ok: true, items: [{ ticker: "UZMK", ...multiples }] });
    return json({});
  });
  await page.goto("/company/UZMK");
  const block = (key) => page.locator(`[data-block="${key}"]`).first();
  await expect(block("profitability")).toBeVisible();
  return { valuation: block("valuation"), returns: block("profitability"), row: (key, label) => block(key).locator(".company-metric-row").filter({ hasText: label }) };
}

for (const width of [1440, 390]) for (const theme of ["dark", "light"]) {
  test(`figures struck on the filed profit are shown with ≠ and a note, ${width} ${theme}`, async ({ page }, info) => {
    const { valuation, returns, row } = await openRail(page, UZMK, { width, theme });
    for (const [key, label, value] of [["valuation", "P/E", "7,47×"], ["profitability", "ROE", "11,01"], ["profitability", "ROA", "4,95"], ["profitability", "Чистая маржа", "10"]]) {
      const line = row(key, label);
      await expect(line.locator(".company-metric-val")).toHaveText(new RegExp(`^${value.replace(".", "\\.")}0?\\s*≠$`));
      await expect(line.locator(".co-metric-period")).toHaveText("· 2026Q3");
      await expect(line.locator(".company-metric-val [title]")).toHaveAttribute("title", /12 мес\. до сентября 2026/);
    }
    await expect(row("valuation", "P/B")).toContainText("0,79×");
    await expect(row("valuation", "P/B").locator(".co-metric-period")).toHaveText("· 2026Q3");
    await expect(row("valuation", "P/B").locator(".company-metric-val [title]")).toHaveAttribute("title", "на 30.09.2026");
    for (const block of [valuation, returns]) await expect(block).not.toContainText(/12 мес\. до|на 30\.09\.2026/);
    await expect(valuation.locator(".company-metric-val", { hasText: "≠" })).toHaveCount(1);
    await expect(returns.locator(".company-metric-val", { hasText: "≠" })).toHaveCount(3);
    for (const block of [valuation, returns]) {
      await expect(block.locator(".keystat-note")).toHaveText(NOTE);
      expect(await block.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      expect(await block.evaluate((el) => [...el.querySelectorAll(".company-metric-val, .keystat-note")].every((x) => x.getBoundingClientRect().right <= el.getBoundingClientRect().right + 0.5))).toBe(true);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await valuation.screenshot({ path: info.outputPath(`valuation-${width}-${theme}.png`) });
    await returns.screenshot({ path: info.outputPath(`returns-${width}-${theme}.png`) });
  });
}

test("a balance that does not add up still leaves a dash", async ({ page }) => {
  const { returns, row } = await openRail(page, BROKEN);
  await expect(row("profitability", "ROE")).toContainText("— · Нет данных");
  await expect(row("valuation", "P/B")).toContainText("— · Нет данных");
  await expect(returns).not.toContainText("≠");
});

test("a company whose report adds up has no mark and no note", async ({ page }) => {
  const { valuation, returns, row } = await openRail(page, SOUND);
  await expect(row("valuation", "P/E")).toContainText("6,2");
  for (const block of [valuation, returns]) {
    await expect(block).not.toContainText("≠");
    await expect(block.locator(".keystat-note")).toHaveCount(0);
  }
});

test("a loss as filed is the word, and these months stand before an earlier year's figure", async ({ page }) => {
  const year = { value: 5.5, status: "ok", mark: "sound_year", marks: ["sound_year"], refuted: "line", instead: "2026-09-30", period: { kind: "last_year", year: 2024, end: "2024-12-31" } };
  const { row } = await openRail(page, { ...UZMK, pe: filed(null, ["loss"]), roe: { ...year, as_filed: filed(10.88).as_filed } }, { warnings: true });
  await expect(row("valuation", "P/E").locator(".company-metric-val")).toHaveText(/^Убыток\s*≠$/);
  await expect(row("profitability", "ROE")).toContainText("10,88");
  await expect(row("profitability", "ROE")).not.toContainText("2024");
});

// December 2026: the figures stood with a note but without the amounts they were divided from.
const plain = (text) => text.replace(/[^\S\n]/g, " ");
const TOLD = [
  ["valuation", "P/E", "P/E = капитализация эмитента 5 131,8 млрд / чистая прибыль за 12 мес. 687,1 млрд = 7,47× ≠"],
  ["profitability", "ROE", "ROE = чистая прибыль за 12 мес. 687,1 млрд / средний собственный капитал 6 240,5 млрд × 100% = 11,01% ≠"],
  ["profitability", "ROA", "ROA = чистая прибыль за 12 мес. 687,1 млрд / средние активы 13 880 млрд × 100% = 4,95% ≠"],
  ["profitability", "Чистая маржа", "Чистая маржа = чистая прибыль за 12 мес. 687,1 млрд / выручка за 12 мес. 6 872,5 млрд × 100% = 10% ≠"],
];
const MONTHS = "284 061,3 (2025 год) + 591 932,5 (9 месяцев 2026) − 188 850,4 (9 месяцев 2025) = 687 143,4 млн сум";

for (const width of [1440, 390]) for (const theme of ["dark", "light"]) {
  test(`a press on a figure opens its calculation, ${width} ${theme}`, async ({ page }, info) => {
    const { row } = await openRail(page, UZMK, { width, theme });
    const tip = page.getByRole("tooltip");
    for (const [key, label, formula] of TOLD) {
      const figure = row(key, label).getByRole("button");
      await figure.scrollIntoViewIfNeeded();
      await figure.click();
      const said = plain(await tip.innerText());
      for (const text of [formula, MONTHS, "Период: 12 мес. до сентября 2026", NOTE]) expect(said).toContain(text);
      await expect(tip).toHaveCSS("opacity", "1");
      const box = await tip.boundingBox();
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height).toBeLessThanOrEqual(900);
      if (label === "P/E") await page.screenshot({ path: info.outputPath(`calculation-${width}-${theme}.png`) });
      await figure.click();
      await expect(tip).toHaveCount(0);
    }
    // The keyboard does the same, Esc closes, and another figure takes the place of the first.
    const pe = row("valuation", "P/E").getByRole("button"), share = row("profitability", "Капитал/Активы").getByRole("button");
    await pe.focus();
    await page.keyboard.press("Enter");
    await expect(tip).toContainText("P/E =");
    await page.keyboard.press("Escape");
    await expect(tip).toHaveCount(0);
    await pe.click();
    await share.click();
    await expect(tip).toHaveCount(1);
    await expect(tip).toContainText("Капитал/Активы =");
    expect(plain(await tip.innerText())).toContain("5 921 млрд / активы 12 446,9 млрд × 100% = 47,57%");
    await expect(tip).not.toContainText("≠");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
}

test("a figure whose amounts are not known promises no calculation, and one left out tells why", async ({ page }) => {
  const { row } = await openRail(page, { ...BROKEN, pe: { ...dash(undefined), mark: "loss", marks: ["loss"], calc: [CAP, -20000000000] } });
  await expect(row("valuation", "P/S").getByRole("button")).toHaveCount(0);
  await row("valuation", "P/E").getByRole("button").click();
  expect(plain(await page.getByRole("tooltip").innerText())).toMatch(/чистая прибыль за 12 мес\. -20 млрд[^]*убыток, поэтому P\/E не считается/);
  await row("valuation", "P/B").getByRole("button").click();
  await expect(page.getByRole("tooltip")).toContainText("Баланс компании не сходится");
});
