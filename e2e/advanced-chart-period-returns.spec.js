import { test, expect } from "@playwright/test";

// 1 день … 5 лет — the period returns strip under the advanced chart.

const TICKER = "UNVB";
const SECURITY = {
  name: "Universal Bank",
  company_name: "Universal Bank",
  security_type: "stock",
  industry: "Banks",
};
const USER = { id: 99, full_name: "E2E Investor", email: "e2e@test.uz", created_at: "2026-07-01T10:00:00Z" };
const NOW = Date.UTC(2026, 9, 15, 12, 0, 0); // Thu 15.10.2026

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(NOW);
  await page.addInitScript(() => {
    localStorage.setItem("uz_track_internal", "1");
    localStorage.setItem("uz_stock_analyzer_token", "e2e-token");
  });
});

// Weekday sessions for two years. Every 9th session does not trade: the
// exchange repeats the previous close with zero quantity and turnover.
function priceHistory() {
  const out = [];
  const end = new Date(NOW);
  end.setUTCHours(0, 0, 0, 0);
  let price = 1000;
  let n = 0;
  for (let offset = 730; offset >= 0; offset -= 1) {
    const day = new Date(end.getTime() - offset * 864e5);
    if (day.getUTCDay() === 0 || day.getUTCDay() === 6) continue;
    n += 1;
    const carried = n % 9 === 0 && offset !== 0;
    if (!carried) price = Math.round(price * (1 + ((((offset * 37) % 15) - 7) / 1000)) * 100) / 100;
    out.push({
      date: day.toISOString().slice(0, 10),
      open: carried ? null : price * 0.998,
      high: carried ? null : price * 1.01,
      low: carried ? null : price * 0.99,
      close: price,
      volume: carried ? 0 : 100 + (offset % 13) * 10,
      value: carried ? 0 : (100 + (offset % 13) * 10) * price,
    });
  }
  return out;
}

async function mockApi(page, history) {
  await page.route("**/api/**", (route) => {
    const p = new URL(route.request().url()).pathname;
    const json = (body, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (p === "/api/securities") return json({ ok: true, securities: { [TICKER]: SECURITY } });
    if (p === `/api/price-history/${TICKER}`) return json({ ok: true, points: history, adjustments: [], as_of: "2026-10-15" });
    if (p === `/api/company/${TICKER}/metrics`) return json({ ok: true, quality: { candles_enabled: true } });
    if (p === `/api/securities/${TICKER}/info`) return json({ ok: true, security: SECURITY });
    if (p === "/api/auth/me") return json({ user: USER });
    if (p === "/api/profile") return json({ ok: true, user: USER, stats: {}, preferences: { language: "ru" }, favorites: [], recent_analyses: [], security: {} });
    return json({});
  });
}

const SHOTS = process.env.PERIOD_RETURNS_SHOTS || "";

// The board's rule, restated independently: last close at or before the cutoff.
function expectedReturn(history, cutoff) {
  const last = history.at(-1).close;
  const base = [...history].reverse().find((p) => p.date <= cutoff);
  return base ? (last / base.close - 1) * 100 : null;
}

const parsePill = async (cell) => {
  const pill = cell.locator(".ac-return-pill");
  const text = (await pill.innerText()).replace(/[▲▼%\s]/g, "").replace(",", ".");
  if (text === "—") return null;
  const cls = await pill.getAttribute("class");
  return Number(text) * (cls.includes("down") ? -1 : 1);
};

test("the strip under the chart states each period's return by the board's rule, and picks the period", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const history = priceHistory();
  await mockApi(page, history);
  await page.goto(`/chart/${TICKER}?range=1y`);

  const strip = page.getByTestId("period-returns");
  await expect(strip).toBeVisible();
  // Directly under the chart.
  const plot = await page.locator(".ac-plot").boundingBox();
  const box = await strip.boundingBox();
  expect(box.y).toBeGreaterThan(plot.y + plot.height - 1);
  expect(box.y - (plot.y + plot.height)).toBeLessThan(40);

  const cells = strip.locator(".ac-return");
  await expect(cells).toHaveText([/1 день/, /1 неделя/, /1 месяц/, /3 месяца/, /6 месяцев/, /1 год/, /3 года/, /5 лет/]);

  const cutoffs = { "1d": "2026-10-14", "1w": "2026-10-08", "1m": "2026-09-15", "3m": "2026-07-15",
    "6m": "2026-04-15", "1y": "2025-10-15" };
  for (const [key, cutoff] of Object.entries(cutoffs)) {
    const shown = await parsePill(strip.locator(`[data-period="${key}"]`));
    const want = expectedReturn(history, cutoff);
    expect(Math.abs(shown - want), key).toBeLessThan(Math.abs(want) >= 100 ? 0.06 : 0.006);
  }
  // Two years of history: no 3- or 5-year return is invented.
  await expect(strip.locator('[data-period="3y"] .ac-return-pill')).toHaveText("—");
  await expect(strip.locator('[data-period="5y"] .ac-return-pill')).toHaveText("—");

  // The selected period's cell is the chart's «за период».
  await expect(strip.locator('[data-period="1y"]')).toHaveClass(/is-active/);
  const header = (await page.locator(".ac-window-change").innerText()).replace(/[^\d,.\-−+]/g, "").replace(",", ".").replace("−", "-");
  expect(Math.abs(Number(header) - expectedReturn(history, cutoffs["1y"]))).toBeLessThan(0.06);

  // A cell is the period button.
  await strip.locator('[data-period="3m"]').click();
  await expect(page).toHaveURL(/range=3m/);
  await expect(strip.locator('[data-period="3m"]')).toHaveClass(/is-active/);
  await expect(page.locator(".ac-range-btn.active")).toHaveText("3М");

  // Full screen is for the drawing.
  await page.getByRole("button", { name: "Развернуть график на весь экран" }).click();
  await expect(strip).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(strip).toBeVisible();
  expect(errors).toEqual([]);
  // Last: a full-page capture resizes the viewport under the page.
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/period-returns-desktop.png`, fullPage: true });
});

test("on a phone the strip folds into two rows without widening the page", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockApi(page, priceHistory());
  await page.goto(`/chart/${TICKER}?range=1y`);
  const strip = page.getByTestId("period-returns");
  await expect(strip).toBeVisible();
  const tops = await strip.locator(".ac-return").evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
  expect(new Set(tops).size).toBe(2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  if (SHOTS) {
    await strip.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${SHOTS}/period-returns-phone.png` });
  }
});
