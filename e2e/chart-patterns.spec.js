// Chart patterns on the company chart: off until asked for, drawn per family,
// each listed beside its UZSE record with a verdict that only claims a
// difference from chance when there is one — and absent, with the reason, on
// a security that trades too rarely to have shapes.
import { test, expect } from "@playwright/test";
import { every, minuteTrades, page as feedPage } from "./intraday-feed.js";
import { MEMBER, signIn } from "./member.js";
import { inMenu, periodButton, pickInterval } from "./helpers/chart-controls.js";

// The website shows a chart to a signed-in reader only.
test.beforeEach(({ page }) => signIn(page));

const TICKER = "UNVB";
const SECURITY = { name: "Universal Bank", company_name: "Universal Bank", security_type: "stock",
  last_price: 8200, close_price: 8200, industry: "Banks" };
const CHART_SECURITIES = {
  UNVB: SECURITY,
  UZTL: { name: "Uzbektelecom", company_name: "Uzbektelecom", security_type: "stock",
    last_price: 17207, close_price: 17207, industry: "Telecommunications" },
  SQBN: { name: "SQB", company_name: "SQB", security_type: "stock",
    last_price: 40.95, close_price: 40.95, industry: "Banks" },
  QZSM: { name: "Qizilqumsement", company_name: "Qizilqumsement", security_type: "stock",
    last_price: 1283.44, close_price: 1283.44, industry: "Construction" },
};

const PEER = { ...SECURITY, name: "Aloqabank", company_name: "Aloqabank" };

/** «Ещё» → «Паттерны», which stays unfolded once a pattern is on. */
async function openPatterns(page) {
  await page.getByTestId("chart-more").click();
  if (!await page.locator(".pattern-menu").isVisible()) await page.getByTestId("chart-patterns").click();
  await expect(page.locator(".pattern-menu")).toBeVisible();
}
const family = (page, name) => page.locator(".pattern-menu").getByRole("menuitemcheckbox", { name, exact: true });

function priceHistory(startPrice = 6100) {
  const out = [];
  const end = new Date();
  end.setUTCHours(0, 0, 0, 0);
  let price = startPrice;
  for (let offset = 900; offset >= 0; offset -= 1) {
    const day = new Date(end.getTime() - offset * 864e5);
    if (day.getUTCDay() === 0 || day.getUTCDay() === 6) continue;
    price *= 1 + ((((offset * 37) % 15) - 7) / 1000);
    const open = price * (1 + ((((offset * 17) % 7) - 3) / 1000));
    out.push({ date: day.toISOString().slice(0, 10), open, high: Math.max(open, price) * 1.012,
      low: Math.min(open, price) * 0.988, close: price, value: 10_000_000 });
  }
  return out;
}

function patternsBody(history, status = "AVAILABLE", sensitivity = "medium", ticker = TICKER) {
  const at = (i) => history[history.length - i];
  const top = at(60), neck = at(50), signal = at(40);
  return {
    ok: true, ticker, status, tier: status === "AVAILABLE" ? "full" : "sparse", sensitivity,
    reason: status === "AVAILABLE" ? null : "59% свечей без внутридневного диапазона",
    market_stats: {
      double_top: { signals: 500, decided: 400, hit_rate_pct: 20, chance_pct: 30, avg_return_pct: -4, securities: 50 },
      hammer: { signals: 900, decided: 800, hit_rate_pct: 26, chance_pct: 25.5, avg_return_pct: -1, securities: 50 },
    },
    stats_meta: { securities: 53, generated: "2026-09-25" },
    backtest: { all: { trades: 12, win_rate_pct: 33.3, total_return_pct: -18.2, max_drawdown_pct: -27.5, sharpe: -0.4 },
      chart: { trades: 5, win_rate_pct: 40, total_return_pct: -6.1, max_drawdown_pct: -12.3, sharpe: -0.2 },
      candle: { trades: 7, win_rate_pct: 28.6, total_return_pct: -12.9, max_drawdown_pct: -20.1, sharpe: -0.5 },
      fee_bps: 15, slippage_bps: 20, horizon: 20 },
    cycle: { status: "AVAILABLE", period_sessions: 63, amplitude_pct: 4.2, p_value: 0.41, significant: false,
      next_peak_in: 12, next_trough_in: 43 },
    signals: status !== "AVAILABLE" ? [] : [
      { type: "double_top", family: "chart", direction: "bearish", start_date: top.date, signal_date: signal.date,
        price: signal.close, target: signal.close * 0.9, stop: top.close * 1.05, outcome: "stop",
        points: [{ date: top.date, price: top.high }, { date: neck.date, price: neck.low }],
        lines: [{ role: "neckline", from: { date: neck.date, price: neck.low }, to: { date: signal.date, price: neck.low } }],
        box: { from: top.date, to: signal.date, high: top.high, low: neck.low },
        angles: {} },
      { type: "hammer", family: "candle", direction: "bullish", start_date: at(20).date, signal_date: at(20).date,
        price: at(20).close, target: at(20).close * 1.05, stop: at(20).low, outcome: "horizon",
        points: [], lines: [], angles: {} },
    ],
  };
}

async function mock(page, status, asked = [], ticker = TICKER) {
  const security = CHART_SECURITIES[ticker];
  const history = priceHistory(security.last_price * 6100 / SECURITY.last_price);
  const trades = history.slice(-12).flatMap((x) => minuteTrades(x.date, every(4), security.last_price));
  await page.route("**/api/**", (route) => {
    const p = new URL(route.request().url()).pathname;
    const json = (body, code = 200) => route.fulfill({ status: code, contentType: "application/json", body: JSON.stringify(body) });
    if (p === "/api/securities") return json({ ok: true, securities: { [ticker]: security, ALKB: PEER } });
    if (p === "/api/market/stocks") return json({ stocks: [{ ticker, ...security }, { ticker: "ALKB", ...PEER }] });
    if (p === "/api/quotes/series") return json({ ok: true, series: { ALKB: history.map((x) => [x.date, x.close, x.value]) } });
    if (p === `/api/intraday/${ticker}`) {
      return json({ ...feedPage(route.request().url(), history.at(-1).date, trades), minutes_from: trades[0].day });
    }
    if (p === `/api/price-history/${ticker}`) return json({ ok: true, points: history, adjustments: [] });
    if (p === `/api/company/${ticker}/patterns`) {
      const level = new URL(route.request().url()).searchParams.get("sensitivity") || "medium";
      asked.push(level);
      return json(patternsBody(history, status, level, ticker));
    }
    if (p === `/api/company/${ticker}/metrics`) return json({ ok: true, quality: { candles_enabled: true } });
    if (p === `/api/securities/${ticker}/info`) return json({ ok: true, security });
    if (p === "/api/auth/me") return json({ user: MEMBER });
    return json({});
  });
}

test("patterns are drawn per family and listed with an honest verdict", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const asked = [];
  await mock(page, "AVAILABLE", asked);
  await page.goto(`/company/${TICKER}`);
  const chart = page.locator(".company-price-chart");
  await expect(chart).toBeVisible();
  await expect(chart).toHaveAttribute("data-patterns", "0");
  await expect(page.getByTestId("pattern-list")).toHaveCount(0);

  await openPatterns(page);
  await page.getByRole("menuitemcheckbox", { name: "Фигуры" }).click();
  await expect(chart).toHaveAttribute("data-patterns", "1");
  const list = page.getByTestId("pattern-list");
  await expect(list).toContainText("Двойная вершина");
  // 20 % against 30 % over 400 trades is a real gap: worse than chance.
  await expect(list).toContainText("хуже случайного");
  await expect(list).not.toContainText("Молот");

  await page.getByRole("menuitemcheckbox", { name: "Свечные модели" }).click();
  await expect(chart).toHaveAttribute("data-patterns", "2");
  // 26 % against 25.5 % is noise, and the list must not call it an edge.
  await expect(list).toContainText("Молот");
  await expect(list.locator(".pattern-verdict.same")).toHaveCount(1);
  await page.keyboard.press("Escape");

  // The strategy test quotes the family switched on: both families → "all".
  await expect(page.getByTestId("pattern-backtest")).toContainText("12");
  await expect(page.getByTestId("pattern-backtest")).toContainText("-18,2%");

  // Picking a pattern moves the chart onto it and selects it.
  const range = page.getByTestId("chart-visible-range");
  const before = await range.getAttribute("data-from");
  const row = list.getByRole("button", { name: /Двойная вершина/ });
  await row.click();
  await expect.poll(() => range.getAttribute("data-from")).not.toBe(before);
  await expect(row).toHaveAttribute("aria-pressed", "true");

  // Sensitivity asks the server for that level's patterns and table.
  await openPatterns(page);
  await page.getByRole("menuitemradio", { name: "Высокая" }).click();
  await expect.poll(() => asked.includes("high")).toBe(true);

  // Cycles: the verdict says noise when a random walk explains the peak.
  await page.getByRole("menuitemcheckbox", { name: "Цикличность" }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("pattern-cycle")).toContainText("63");
  await expect(page.getByTestId("pattern-cycle").locator("[data-verdict=noise]")).toBeVisible();

  // The line over the chart takes patterns off, as it does an indicator.
  await page.locator('[data-chip="patterns"]').click();
  await expect(chart).toHaveAttribute("data-patterns", "0");
  await expect(page.getByTestId("pattern-list")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("a thin security gets no patterns and is told why", async ({ page }) => {
  await mock(page, "INSUFFICIENT_LIQUIDITY");
  await page.goto(`/company/${TICKER}`);
  await openPatterns(page);
  await page.getByRole("menuitemcheckbox", { name: "Фигуры" }).click();
  const list = page.getByTestId("pattern-list");
  await expect(list).toContainText("Паттерны не строятся");
  await expect(list).toContainText("59% свечей без внутридневного диапазона");
  await expect(page.locator(".company-price-chart")).toHaveAttribute("data-patterns", "0");
});

// 24.12.2026, QZSM on M5: the figures were greyed out and the button said «· 0», as if none were found.
for (const [on, path, canvas] of [["extended", "/chart/QZSM?type=candle&range=1w&iv=m5", ".ac-canvas"], ["company", "/company/QZSM", ".company-price-chart"]]) {
  for (const viewport of [{ width: 1280, height: 720 }, { width: 390, height: 844 }]) {
    test(`patterns asked for on minutes open the daily ${on} chart at ${viewport.width}px`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport);
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await mock(page, "AVAILABLE", [], "QZSM");
      await page.goto(path);
      if (on === "company") await pickInterval(page, "m5");
      const chart = page.locator(canvas);
      await expect(chart).toHaveAttribute("data-chart-interval", "m5");
      const figures = family(page, "Фигуры"), candles = family(page, "Свечные модели"), cycle = family(page, "Цикличность");
      const list = page.getByTestId("pattern-list");
      await openPatterns(page);
      await cycle.click();
      await expect(page.getByTestId("pattern-cycle")).toContainText("63");
      await cycle.click();
      await expect(page.locator(".pattern-menu-hint")).toHaveText(
        "Фигуры и свечные модели считаются по дневным свечам — при выборе откроется дневной график");
      await expect(page.locator(".pattern-menu").getByText("Высокая")).toBeVisible();

      await figures.click();
      await expect(chart).toHaveAttribute("data-chart-interval", "D");
      await expect(chart).toHaveAttribute("data-chart-type", "candle");
      await expect(chart).toHaveAttribute("data-patterns", "1");
      await expect(list).toContainText("Двойная вершина");
      await expect(periodButton(page, "1Г")).toHaveAttribute("aria-pressed", "true");
      if (on === "extended") await expect(page).toHaveURL(/range=1y.*iv=D/);
      // The menu is still open for the next pick.
      await expect(figures).toHaveAttribute("aria-checked", "true");
      await candles.click();
      await expect(chart).toHaveAttribute("data-patterns", "2");
      await page.screenshot({ path: testInfo.outputPath("patterns-from-minutes.png") });
      await page.keyboard.press("Escape");
      await expect(page.locator(".pattern-menu")).toHaveCount(0);

      // Back on minutes nothing is drawn, and the chart says why instead of a zero.
      await pickInterval(page, "m5");
      await expect(chart).toHaveAttribute("data-chart-interval", "m5");
      await expect(chart).toHaveAttribute("data-patterns", "0");
      await expect(list).toContainText("Паттерны строятся по дневным свечам");
      await openPatterns(page);
      await expect(figures).toHaveAttribute("aria-checked", "false");
      await candles.click();                                  // picks, never switches off
      await expect(chart).toHaveAttribute("data-patterns", "2");
      expect(errors).toEqual([]);
    });
  }
}

test("weeks, bricks and typed dates give way to daily patterns, a comparison does not", async ({ page }) => {
  await mock(page, "AVAILABLE", [], "QZSM");
  const chart = page.locator(".ac-canvas");
  const figures = family(page, "Фигуры");
  for (const [view, interval] of [["type=candle&range=1y&iv=W", "W"], ["type=renko&range=1y&iv=D", "D"]]) {
    await page.goto(`/chart/QZSM?${view}`);
    await expect(chart).toHaveAttribute("data-chart-interval", interval);
    await openPatterns(page);
    await figures.click();
    await expect(chart).toHaveAttribute("data-chart-interval", "D");
    await expect(chart).toHaveAttribute("data-chart-type", "candle");
    await expect(chart).toHaveAttribute("data-patterns", "1");
  }
  const today = new Date().toISOString().slice(0, 10);
  const from = new Date(Date.now() - 200 * 864e5).toISOString().slice(0, 10);
  await page.goto(`/chart/QZSM?type=candle&iv=W&from=${from}&to=${today}`);
  await expect(chart).toHaveAttribute("data-chart-interval", "W");
  await openPatterns(page);
  await figures.click();
  await expect(chart).toHaveAttribute("data-chart-interval", "D");
  await expect(chart).toHaveAttribute("data-patterns", "1");
  await expect(page).toHaveURL(new RegExp(`from=${from}&to=${today}.*iv=D`));

  await page.goto("/chart/QZSM?type=line&range=1y&iv=D&cmp=ALKB");
  await expect(chart).toHaveAttribute("data-series", /cmp:ALKB/);
  await openPatterns(page);
  await expect(figures).toBeDisabled();
  await expect(page.locator(".pattern-menu-hint")).toHaveText("Уберите сравнение, чтобы включить фигуры и свечные модели");
});

// The page scrolling under a still pointer used to count as leaving the menu,
// which closed it between two picks.
test("a menu stays open while the page scrolls under it, and closes on a press elsewhere", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await mock(page, "AVAILABLE", [], "UZTL");
  await page.goto("/chart/UZTL");
  const chart = page.locator(".ac-canvas"), menu = page.getByTestId("chart-menu-more"), open = page.getByTestId("chart-more");
  await expect(chart).toBeVisible();
  await openPatterns(page);
  await family(page, "Фигуры").click();
  await expect(chart).toHaveAttribute("data-patterns", "1");
  await page.evaluate(() => window.scrollBy(0, 240));
  await page.waitForTimeout(300);
  await expect(menu).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 0));
  await family(page, "Свечные модели").click();
  await expect(chart).toHaveAttribute("data-patterns", "2");

  // A press elsewhere, its own button, another menu's button and Escape close it.
  await page.locator("h1").first().click();
  await expect(menu).toHaveCount(0);
  await open.click();
  await expect(menu).toBeVisible();
  await open.click();
  await expect(menu).toHaveCount(0);
  await open.click();
  await page.getByTestId("chart-indicators").click();
  await expect(menu).toHaveCount(0);
  await expect(page.getByTestId("chart-menu-indicators")).toContainText("RSI");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("chart-menu-indicators")).toHaveCount(0);
});

for (const [ticker, path] of [["UZTL", "/chart/UZTL"], ["UNVB", "/company/UNVB"], ["SQBN", "/company/SQBN?tab=history"]]) {
  for (const viewport of [{ width: 1280, height: 720 }, { width: 390, height: 844 }]) {
    test(`patterns survive full screen on ${path} at ${viewport.width}px`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport);
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      const asked = [];
      await mock(page, "AVAILABLE", asked, ticker);
      await page.goto(path);
      const chart = page.locator(".ac-canvas, .company-price-chart"), workspace = page.locator(".price-chart");
      const range = page.getByTestId("chart-visible-range");
      await expect(chart).toBeVisible();
      await openPatterns(page);
      await family(page, "Фигуры").click();
      await family(page, "Свечные модели").click();
      await page.keyboard.press("Escape");
      await expect(chart).toHaveAttribute("data-patterns", "2");
      const selected = page.getByTestId("pattern-list").getByRole("button", { name: /Двойная вершина/ });
      const openedFrom = await range.getAttribute("data-from");
      await selected.click();
      await expect(selected).toHaveAttribute("aria-pressed", "true");
      // The chart reports its range a frame after it moves; read it once it has.
      await expect.poll(() => range.getAttribute("data-from")).not.toBe(openedFrom);
      const focused = await range.evaluate((el) => [el.dataset.from, el.dataset.to]);

      await page.getByTestId("chart-full").click();
      await expect(workspace).toHaveClass(/is-full/);
      // Every pane and the time axis fit inside the visible plot.
      await expect.poll(() => chart.evaluate((el) => Math.abs(el.clientHeight - el.closest(".pc-stage").clientHeight))).toBeLessThanOrEqual(2);
      await expect(chart).toHaveAttribute("data-patterns", "2");
      await page.screenshot({ path: testInfo.outputPath("patterns-fullscreen.png") });
      await page.getByTestId("chart-full").click();
      await expect(workspace).not.toHaveClass(/is-full/);
      await expect.poll(() => range.evaluate((el) => [el.dataset.from, el.dataset.to])).toEqual(focused);
      await expect(selected).toHaveAttribute("aria-pressed", "true");
      await range.getByRole("button", { name: "Сбросить" }).click();
      await expect(range).toHaveAttribute("data-from", openedFrom);
      expect(asked).toEqual(["medium"]);
      expect(errors).toEqual([]);
    });
  }
}
