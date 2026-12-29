import { test, expect } from "@playwright/test";

// UZMK, December 2026: its profit of 2025 does not follow from its own lines, so P/E, ROE, ROA and the net margin
// of the company page read «— · Нет данных». They are now struck on the filed amount, marked, with a written note.

const TTM = { kind: "ttm", year: 2026, end: "2026-09-30" }, DAY = { kind: "date", end: "2026-09-30" };
const why = [{ line: "F2270", period: "2025-12-31", reason: "SOURCE_NET_PROFIT_MISMATCH" }];
const ok = (value, period = TTM) => ({ value, status: "ok", mark: "ok", marks: [], period });
const dash = (refuted, period = TTM) => ({ value: null, status: "no_financials", mark: "report_error", marks: ["report_error"], refuted, period });
const filed = (value, marks = []) => ({ ...dash("line"), as_filed: { value, marks, why, period: TTM } });

const UZMK = { pe: filed(7.6499), pb: ok(0.79, DAY), ps: ok(0.7649), bvps: ok(8898.49, DAY),
  roe: filed(10.88), roa: filed(5.1), net_margin: filed(9.9984), equity_assets: ok(47.57, DAY) };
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
    for (const [key, label, value] of [["valuation", "P/E", "7,65×"], ["profitability", "ROE", "10,88"], ["profitability", "ROA", "5,1"], ["profitability", "Чистая маржа", "10"]]) {
      const line = row(key, label);
      await expect(line.locator(".company-metric-val")).toHaveText(new RegExp(`^${value.replace(".", "\\.")}0?\\s*≠$`));
      await expect(line).toContainText("12 мес. до 09.2026");
    }
    await expect(row("valuation", "P/B")).toContainText("0,79×");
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
