import { test, expect } from "@playwright/test";

// ТЗ 12.10.2026, задача 3: six cards had no «За период» block at all. The block
// was drawn only when the window's high stood above its low, so a year with ONE
// session (ORFIP, PLSTP) lost its turnover, volume and VWAP with the range bar,
// and a year with none (DRBK, INFB) said nothing about why the block was missing.

const metric = (value) => ({ value, status: value == null ? "no_data" : "ok" });
const windowOf = (points, close, turnover, volume, day) => ({
  code: "1y", label: "за 12 мес.", points,
  vwap: metric(volume ? turnover / volume : null),
  min_close: metric(close), max_close: metric(close), mean_close: metric(close),
  turnover: metric(points ? turnover : null), volume: metric(points ? volume : null),
  first_date: day, last_date: day,
});

async function openCard(page, ticker, window, { quote = {}, tradeStats = {} } = {}) {
  await page.setViewportSize({ width: 1280, height: 900 });
  // A company's page is open to members only.
  await page.addInitScript(() => localStorage.setItem("uz_stock_analyzer_token", "member"));
  await page.route("**/api/**", (route) => {
    const p = new URL(route.request().url()).pathname;
    const json = (body, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    const security = { name: ticker, company_name: ticker, security_type: "stock", last_price: 1000, close_price: 1000 };
    if (p === "/api/securities") return json({ ok: true, securities: { [ticker]: security } });
    if (p === "/api/market/stocks") return json({ stocks: [{ ticker, isin: "UZ0000000009", name: ticker,
      last_price: 1000, close_price: 1000, last_trade_date: "2026-09-11", ...quote }] });
    if (p === "/api/market/trade-stats") return json({ ok: true, stats: tradeStats });
    if (p === `/api/company/${ticker}/metrics`) return json({ ok: true, window, absolute: {}, quality: { candles_enabled: false } });
    if (p === `/api/securities/${ticker}/info`) return json({ ok: true, security });
    if (p === "/api/auth/me") return json({ user: { id: 1, email: "member@example.com" } });
    return json({});
  });
  await page.goto(`/company/${ticker}`);
  return page.locator('[data-block="year"]').first();
}

test("a year with one session still states what traded in it", async ({ page }) => {
  // ORFIP: one session in the year, 11.09.2026.
  const block = await openCard(page, "ORFIP", windowOf(1, 1000, 250000, 250, "2026-09-11"));
  await expect(block).toBeVisible();
  await expect(block).toContainText("За год");
  await expect(block).toContainText("Средняя цена");
  await expect(block).toContainText("Оборот");
});

test("a year with no session says so instead of vanishing", async ({ page }) => {
  // DRBK: last trade 31.10.2019.
  const block = await openCard(page, "DRBK", windowOf(0, null, null, null, null));
  await expect(block).toBeVisible();
  await expect(block).toContainText("Сделок за год не было");
});

// 23.12.2026: UZPN's last print stood without the day's range beside 67 counted trades.
for (const [name, extra, open, range] of [
  ["the deals read so far", { quote: { session_deals: { as_of: "2026-12-23T11:05:00.000000+05:00", trade_count: 20, turnover: 2e6,
    largest_value: 5e5, largest_qty: 50, open: 10000, high: 10000, low: 8000, source: "uzse.uz" }, last_price: 8500 } }, /10\s*000/, /8\s*000.*10\s*000/],
  ["the day's statistics", { tradeStats: { UZ7005950009: { trade_date: "20261223", total_value: 8176459, total_qty: 1094, trade_count: 67,
    vwap: 7473.91, open_price: 10000, high_price: 10000, low_price: 7360, close_price: 7360 } } }, /10\s*000/, /7\s*360.*10\s*000/],
]) test(`the day's range on the page comes from ${name} until the official quote`, async ({ page }) => {
  await openCard(page, "UZPN", windowOf(1, 7360, 8176459, 1094, "2026-12-23"), { ...extra, quote: { isin: "UZ7005950009", last_price: 7360,
    close_price: 9200, last_trade_date: "2026-12-23", close_date: "2026-12-22", open: null, high: null, low: null, last_trade_only: true, ...extra.quote } });
  const stat = (label) => page.locator(".company-metric-row").filter({ hasText: label }).first();
  await expect(stat("Открытие")).toContainText(open);
  await expect(page.locator('[data-block="session"] .keystat-range')).toContainText(range);
});

test('audit: HMKB net margin stays on one line with its full reporting basis', async ({page},info) => {
  await openCard(page,'HMKB',windowOf(1,105,102437743,985220,'2026-10-28'));
  await page.route('**/api/market/multiples?**',route=>route.fulfill({json:{ok:true,items:[{ticker:'HMKB',
    net_margin:{value:16.86,status:'ok',base_period:'2025A + 9M2026 − 9M2025'}}]}}));
  await page.reload();
  await page.locator('[data-block="profitability"] > summary').click();
  const row=page.locator('.company-metric-row').filter({hasText:'Чистая маржа'});
  await expect(row).toContainText('16,86');
  for(const width of [1440,1280,1024,390]){
    await page.setViewportSize({width,height:900});
    const lines=await row.locator('.company-metric-val').evaluate(el=>{const r=document.createRange();r.selectNodeContents(el);return new Set([...r.getClientRects()].map(r=>Math.round(r.y))).size;});
    expect(lines).toBe(1);
    await expect(row.locator('.company-metric-val [title]').first()).toHaveAttribute('title',/2025A \+ 9M2026 − 9M2025/);
    await row.screenshot({path:info.outputPath(`hmkb-margin-${width}.png`)});
  }
});

test('audit: HMKB identity uses its short name and keeps the legal name available',async({page})=>{
  await openCard(page,'HMKB',windowOf(1,105,102437743,985220,'2026-10-28'));
  const legal='Chet el kapitali ishtirokidagi "Hamkorbank" aksiyadorlik tijorat banki';
  await page.route('**/api/securities/HMKB/info?**',route=>route.fulfill({json:{ok:true,security:{company_name:legal,name:legal,security_type:'stock'}}}));
  await page.reload();await page.setViewportSize({width:390,height:844});
  await expect(page.locator('.company-page-title h1')).toHaveText('Hamkorbank');
  await page.getByText('Полное наименование',{exact:true}).click();
  await expect(page.locator('.company-legal-name')).toContainText(legal);
  await expect(page.locator('.company-page-price .primary-btn')).toHaveCount(0);
});
