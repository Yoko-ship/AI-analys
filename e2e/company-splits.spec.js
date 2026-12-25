// The «Сплиты» sub-tab: uzse.uz's own date and coefficient, each source named by
// its link, and a split the prices do not show said to be so.
import { test, expect } from "@playwright/test";

const TICKER = "URTS";
const SECURITY = { name: "UzRTSB", company_name: "UzRTSB", security_type: "stock", last_price: 13399, close_price: 13399, industry: "Finance" };
const UZSE = "https://uzse.uz/isu_infos/STK?isu_cd=UZ7043200003";
const OPENINFO = "https://new-api.openinfo.uz/api/v2/disclosure/facts/86757/";
const FREE_ISSUE = { ex_date: "2024-11-26", ratio: 5, kind: "bonus", factor: 0.2, source: OPENINFO,
  exchange_date: "2024-11-25", exchange_source: UZSE, prices_adjusted: true };
const UNPLACED = { ex_date: "2025-03-03", ratio: 2, kind: "split", factor: 0.5, source: UZSE,
  exchange_date: "2025-03-03", exchange_source: UZSE, prices_adjusted: false };
const MERGED = { ...UNPLACED, ex_date: "2025-06-10", exchange_date: "2025-06-10", ratio: 0.1, factor: 10, prices_adjusted: true };

async function open(page, items, lang = "") {
  await page.addInitScript(() => {
    localStorage.setItem("uz_stock_analyzer_token", "e2e-token");
    sessionStorage.setItem("uz_sponsor_seen", "1");
  });
  await page.route("**/api/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    const json = (body) => route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
    if (path === "/api/securities") return json({ ok: true, securities: { [TICKER]: SECURITY } });
    if (path === `/api/securities/${TICKER}/info`) return json({ ok: true, security: SECURITY });
    if (path === "/api/auth/me") return json({ user: { id: 1, email: "reader@example.com", full_name: "Reader" } });
    if (path === `/api/company/${TICKER}/splits`) return json({ ok: true, ticker: TICKER, items });
    if (path === `/api/company/${TICKER}/financials`) return json({ ok: true, ticker: TICKER, periods: ["2025"],
      standard: "NSBU", organization_type: "industry", income_layout: "commercial",
      series: { net_revenue: { money: true, unit: "UZS", values: { 2025: 1e9 } } } });
    return json({ ok: true, items: [], companies: [], securities: {} });
  });
  await page.goto(`${lang}/company/${TICKER}?tab=financials`);
  await page.getByRole("button", { name: lang ? "Splitlar" : "Сплиты", exact: true }).click();
  return page.locator(".splits-table");
}

for (const width of [1440, 390]) test(`URTS shows the date and coefficient uzse.uz lists (${width})`, async ({ page }) => {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.setViewportSize({ width, height: 900 });
  const table = await open(page, [FREE_ISSUE, UNPLACED]);
  const rows = table.locator("tbody tr");
  await expect(rows).toHaveCount(2);

  await expect(rows.first()).toContainText("25 нояб. 2024");
  await expect(rows.first()).toContainText("1 → 5");
  await expect(rows.first()).toContainText("Бонусная эмиссия");
  await expect(rows.first().getByRole("link", { name: "uzse.uz" })).toHaveAttribute("href", UZSE);
  await expect(rows.first().getByRole("link", { name: "openinfo" })).toHaveAttribute("href", OPENINFO);
  await expect(rows.first()).not.toContainText("не пересчитаны");

  await expect(rows.last()).toContainText("цены до этой даты не пересчитаны");
  await expect(rows.last().getByRole("link")).toHaveText(["uzse.uz ↗"]);
  // Only what the prices are restated by is multiplied together, and one event needs no total.
  await expect(page.locator(".fin-note")).not.toContainText("Итого");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  expect(errors).toEqual([]);
});

test("a consolidation reads as several shares into one and joins the total", async ({ page }) => {
  const table = await open(page, [FREE_ISSUE, MERGED]);
  await expect(table.locator("tbody tr").last()).toContainText("10 → 1");
  await expect(table.locator("tbody tr").last()).toContainText("каждые 10 акций объединены в одну");
  await expect(page.locator(".fin-note strong")).toHaveText("0,5");
});

test("the same in Uzbek", async ({ page }) => {
  const table = await open(page, [FREE_ISSUE, UNPLACED], "/uz");
  await expect(table.locator("tbody tr").last()).toContainText("bu sanagacha narxlar qayta hisoblanmagan");
  await expect(page.locator(".fin-note")).toContainText("uzse.uz");
});
