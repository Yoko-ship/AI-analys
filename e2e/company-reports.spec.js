// The company «Отчёты» tab: the issuer's filings as one year × period table
// instead of a long list of rows, with documents whose period the source does
// not state listed apart by publication date.
import { test, expect } from "@playwright/test";

const TICKER = "UZTL";
const SECURITY = { name: "O'zbektelekom", company_name: "O'zbektelekom", security_type: "stock",
  last_price: 20696, close_price: 20696, industry: "Telecom" };

const nsbu = (year, quarter, published) => ({
  report_form: "NSBU", period_type: quarter ? "quarter" : "annual", year, quarter, title: `НСБУ · ${year}${quarter ? ` Q${quarter}` : ""}`,
  excel_url: `https://openinfo.uz/reports/excel/${year}-${quarter}`, excel_url_form1: null,
  pdf_url: `https://openinfo.uz/reports/to_pdf/${year}-${quarter}`, published_at: `${published}T00:00:00`,
});
const pdf = (form, year, published, extra = {}) => ({
  report_form: form, period_type: "annual", year, quarter: 0, title: "Годовой отчет", excel_url: null,
  pdf_url: `https://openinfo.uz/media/${form.toLowerCase()}/${published}.pdf`, published_at: `${published}T00:00:00`, ...extra,
});
// UZTL's filings as openinfo lists them: three quarters a year, the annual,
// two Q4 filings, IFRS by year and quarter, audit opinions, and one IFRS
// package that arrives without a reporting year.
const REPORTS = [
  ...[2026, 2025, 2024, 2023, 2022, 2021, 2020, 2019].flatMap((year) => [1, 2, 3].map((q) => nsbu(year, q, `${year}-${String(q * 3 + 1).padStart(2, "0")}-28`))),
  ...[2025, 2024, 2023, 2022, 2021, 2020, 2019].map((year) => nsbu(year, 0, `${year + 1}-03-30`)),
  nsbu(2020, 4, "2021-02-10"), nsbu(2019, 4, "2020-02-10"),
  pdf("MSFO", 2024, "2025-06-20"), pdf("MSFO", 2024, "2024-09-13", { period_type: "quarter", quarter: 2 }), pdf("MSFO", 2019, "2020-06-30"),
  pdf("Audition", 2022, "2023-07-11"), pdf("Audition", 2021, "2022-07-06"),
  pdf("MSFO", null, "2026-06-22"),
  // openinfo lists this opinion a second time without its year.
  pdf("Audition", null, "2023-07-11"),
];

async function mock(page, reports = (route) => route.fulfill({ json: { ok: true, ticker: TICKER, reports: REPORTS, ratios: {} } })) {
  await page.addInitScript(() => {
    localStorage.setItem("uz_stock_analyzer_token", "e2e-token");
    sessionStorage.setItem("uz_sponsor_seen", "1");
  });
  await page.route("**/api/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    const json = (body) => route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
    if (path === `/api/catalog/company/${TICKER}/reports`) return reports(route);
    if (path === "/api/securities") return json({ ok: true, securities: { [TICKER]: SECURITY } });
    if (path === `/api/securities/${TICKER}/info`) return json({ ok: true, security: SECURITY });
    if (path === "/api/auth/me") return json({ user: { id: 1, email: "reader@example.com", full_name: "Reader" } });
    return json({});
  });
}

test("filings read as a year × period table, not a list of rows", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await mock(page);
  await page.goto(`/company/${TICKER}?tab=reports`);
  const table = page.getByRole("table", { name: "Отчёты по годам" });
  await expect(table).toBeVisible();
  await expect(page.locator(".company-report-row")).toHaveCount(0);

  const headers = await table.locator("thead th").allInnerTexts();
  expect(headers.map((h) => h.trim())).toEqual(["Год", "НСБУ · Q1", "НСБУ · Q2", "НСБУ · Q3", "НСБУ · Q4", "НСБУ · год", "МСФО", "Аудиторское заключение"]);
  const years = await table.locator("tbody th[scope=row]").allInnerTexts();
  expect(years).toEqual(["2026", "2025", "2024", "2023", "2022", "2021", "2020", "2019"]);

  const row = (year) => table.locator("tbody tr").filter({ has: page.locator(`th:text-is("${year}")`) });
  const cell = (year, column) => row(year).locator("td").nth(column);
  await expect(cell(2025, 0).getByRole("link", { name: /Excel/ })).toHaveAttribute("href", "https://openinfo.uz/reports/excel/2025-1");
  await expect(cell(2026, 4)).toHaveText("—");
  await expect(cell(2020, 3).getByRole("link", { name: /Excel/ })).toBeVisible();
  await expect(cell(2024, 5).getByRole("link")).toHaveText(["год · PDF", "Q2 · PDF"]);
  await expect(cell(2022, 6).getByRole("link")).toHaveText(["год · PDF"]);
  // A generated NSBU PDF is not the issuer's document.
  await expect(table.locator('a[href*="/reports/to_pdf"]')).toHaveCount(0);

  const apart = page.getByRole("region", { name: "Год не указан в источнике" });
  await expect(apart).toContainText("22.06.2026");
  await expect(apart.getByRole("link", { name: /МСФО/ })).toHaveAttribute("href", "https://openinfo.uz/media/msfo/2026-06-22.pdf");
  // The 2022 opinion is already in its row; it is not listed again as yearless.
  await expect(apart.getByRole("link")).toHaveCount(1);
  expect(errors).toEqual([]);
});

test("on desktop nothing hides, so nothing fades", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mock(page);
  await page.goto(`/company/${TICKER}?tab=reports`);
  await expect(page.getByRole("table", { name: "Отчёты по годам" })).toBeVisible();
  await expect(page.locator(".company-reports-scroll")).not.toHaveClass(/has-hidden-right/);
});

test("on a phone the table scrolls in its own box and the page stays put", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mock(page);
  await page.goto(`/company/${TICKER}?tab=reports`);
  const table = page.getByRole("table", { name: "Отчёты по годам" });
  await expect(table).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const wrap = page.locator(".company-reports-table-wrap");
  expect(await wrap.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
  // The right edge fades while columns still hide there, and stops at the end.
  const panel = page.locator(".company-reports-scroll");
  await expect(panel).toHaveClass(/has-hidden-right/);
  // The year stays in view while the columns scroll under it.
  await wrap.evaluate((el) => { el.scrollLeft = el.scrollWidth; });
  await expect(panel).not.toHaveClass(/has-hidden-right/);
  const year = table.locator("tbody th[scope=row]").first();
  const box = await year.boundingBox();
  const wrapBox = await wrap.boundingBox();
  expect(Math.round(box.x)).toBeGreaterThanOrEqual(Math.round(wrapBox.x) - 1);
});

test("while loading or after a failure the tab never claims there are no reports", async ({ page }) => {
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  await mock(page, async (route) => { await held; return route.fulfill({ status: 500, body: "{}" }); });
  await page.goto(`/company/${TICKER}?tab=reports`);
  await expect(page.getByText("Загружаем отчёты…")).toBeVisible();
  await expect(page.getByText("Отчётов не найдено")).toHaveCount(0);
  release();
  await expect(page.getByRole("button", { name: "Повторить" })).toBeVisible();
  await expect(page.getByText("Отчётов не найдено")).toHaveCount(0);
});

test("a company with no filings says so", async ({ page }) => {
  await mock(page, (route) => route.fulfill({ json: { ok: true, ticker: TICKER, reports: [], ratios: {} } }));
  await page.goto(`/company/${TICKER}?tab=reports`);
  await expect(page.getByText("Отчётов не найдено")).toBeVisible();
  await expect(page.getByRole("table", { name: "Отчёты по годам" })).toHaveCount(0);
});
