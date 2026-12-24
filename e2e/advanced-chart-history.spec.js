import { test, expect } from "@playwright/test";
import { drawn, every, minuteTrades, page as feedPage, plotColours, qzsmTrades, rolled, weekdays, withHours } from "./intraday-feed.js";
import { MEMBER, signIn } from "./member.js";

// The website shows a chart to a signed-in reader only.
test.beforeEach(({ page }) => signIn(page));

const TICKER = "UNVB";
const SECURITY = {
  name: "Universal Bank",
  company_name: "Universal Bank",
  security_type: "stock",
  last_price: 8200,
  close_price: 8200,
  industry: "Banks",
};

// The fixtures and the page share one fixed "now". Built from the real clock,
// the sessions on screen moved with the weekday (weekends are skipped), and on
// some days two different views rounded to the same turnover, so the pan
// assertion failed on Fridays whatever the code did.
const NOW = Date.UTC(2026, 9, 15, 12, 0, 0);

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(NOW);
});

function priceHistory() {
  const out = [];
  const end = new Date(NOW);
  end.setUTCHours(0, 0, 0, 0);
  let price = 6100;
  for (let offset = 1450; offset >= 0; offset -= 1) {
    const day = new Date(end.getTime() - offset * 864e5);
    if (day.getUTCDay() === 0 || day.getUTCDay() === 6) continue;
    price *= 1 + ((((offset * 37) % 15) - 7) / 1000);
    const open = price * (1 + ((((offset * 17) % 7) - 3) / 1000));
    out.push({
      date: day.toISOString().slice(0, 10),
      open,
      high: Math.max(open, price) * 1.012,
      low: Math.min(open, price) * 0.988,
      close: price,
      // One genuine-looking spike keeps the regression honest: ordinary
      // sessions still need to remain visible next to the largest turnover.
      value: offset % 47 === 0 ? 0 : offset === 300 ? 1_600_000_000 : 10_000_000 + (offset % 31) * 500_000,
    });
  }
  return out;
}

test("candle history zooms with the wheel, pans by mouse, and resets", async ({ page }, testInfo) => {
  const runtimeErrors = [];
  page.on("pageerror", (error) => runtimeErrors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") runtimeErrors.push(message.text());
  });
  const history = priceHistory();
  await page.route("**/api/**", (route) => {
    const url = new URL(route.request().url());
    const p = url.pathname;
    const json = (body, status = 200) => route.fulfill({
      status,
      contentType: "application/json",
      body: JSON.stringify(body),
    });
    if (p === "/api/securities") return json({ ok: true, securities: { [TICKER]: SECURITY } });
    if (p === `/api/price-history/${TICKER}`) return json({ ok: true, points: history, adjustments: [] });
    if (p === `/api/company/${TICKER}/metrics`) return json({ ok: true, quality: { candles_enabled: true } });
    if (p === `/api/securities/${TICKER}/info`) return json({ ok: true, security: SECURITY });
    if (p === "/api/auth/me") return json({ user: MEMBER });
    return json({});
  });

  await page.goto(`/chart/${TICKER}?type=candle&range=1y`);
  const chart = page.locator(".ac-canvas");
  const range = page.getByTestId("ac-visible-range");
  // The canvas has no DOM per bar; the wrapper states what is drawn on it.
  const bars = async () => Number(await chart.getAttribute("data-visible-bars"));
  await expect(chart).toBeVisible();
  await expect(range).toContainText("Колесо: вверх — приблизить");
  const advancedTools = page.getByTestId("advanced-chart-tool-strip");
  await expect(advancedTools).toBeVisible();
  await expect(advancedTools.locator("button")).toHaveCount(7);

  // Volume has its own pane under the price.
  await expect(chart).toHaveAttribute("data-series", /(^|,)volume(,|$)/);
  await expect(chart).toHaveAttribute("data-panes", "2");

  const chartWorkspace = page.locator(".advanced-chart");
  await page.getByRole("button", { name: "Развернуть график на весь экран" }).click();
  await expect(chartWorkspace).toHaveClass(/is-fullscreen/);
  await expect(advancedTools).toBeVisible();
  await expect(page.locator(".topbar")).toBeHidden();
  const fullscreenBox = await chartWorkspace.boundingBox();
  const viewport = page.viewportSize();
  expect(fullscreenBox).not.toBeNull();
  expect(Math.abs(fullscreenBox.width - viewport.width)).toBeLessThanOrEqual(1);
  expect(Math.abs(fullscreenBox.height - viewport.height)).toBeLessThanOrEqual(1);
  await page.keyboard.press("Escape");
  await expect.poll(() => page.evaluate(() => document.fullscreenElement === null)).toBe(true);
  await expect(chartWorkspace).not.toHaveClass(/is-fullscreen/);
  await expect(page.locator("body")).not.toHaveCSS("overflow", "hidden");

  const initial = await range.evaluate((el) => ({
    from: el.dataset.from,
    to: el.dataset.to,
  }));
  await expect(chart).toHaveAttribute("data-chart-type", "candle");
  const initialCandles = await bars();
  expect(initialCandles).toBeGreaterThan(150);
  const initialVolume = await chart.getAttribute("data-volume-title");
  expect(initialVolume).toMatch(/^Объём · .+ сум$/);

  const box = await chart.boundingBox();
  expect(box).not.toBeNull();
  await page.mouse.move(box.x + box.width * 0.55, box.y + box.height * 0.45);
  await page.mouse.wheel(0, -320);

  await expect.poll(bars).toBeLessThan(initialCandles);
  await expect(page.getByRole("button", { name: "Сбросить" })).toBeVisible();
  // The volume heading is the turnover of the bars in view, so a zoom
  // restates it, not only a range button.
  await expect(chart).toHaveAttribute("data-volume-title", /^Объём · .+ сум$/);
  await expect.poll(() => chart.getAttribute("data-volume-title")).not.toBe(initialVolume);
  const zoomedVolume = await chart.getAttribute("data-volume-title");

  const zoomed = await range.evaluate((el) => ({
    from: el.dataset.from,
    to: el.dataset.to,
  }));
  expect(zoomed.from).not.toBe(initial.from);

  // Pull the plotted paper to the right: the viewport moves to older sessions.
  await page.mouse.move(box.x + box.width * 0.45, box.y + box.height * 0.45);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.70, box.y + box.height * 0.45, { steps: 8 });
  await page.mouse.up();

  await expect.poll(async () => range.getAttribute("data-from")).not.toBe(zoomed.from);
  const pannedFrom = await range.getAttribute("data-from");
  expect(pannedFrom < zoomed.from).toBeTruthy();
  // Dragging onto older sessions — the one with the 1.6 bn spike among them
  // or not — is a different set of bars, and the heading says so.
  await expect.poll(() => chart.getAttribute("data-volume-title")).not.toBe(zoomedVolume);
  const desktopShot = testInfo.outputPath("candle-history-desktop.png");
  await page.screenshot({ path: desktopShot, fullPage: true });
  await testInfo.attach("candle-history-desktop", { path: desktopShot, contentType: "image/png" });

  await page.getByRole("button", { name: "Сбросить" }).click();
  await expect(range).toHaveAttribute("data-from", initial.from);
  await expect(range).toHaveAttribute("data-to", initial.to);
  await expect.poll(bars).toBe(initialCandles);
  await expect(chart).toHaveAttribute("data-volume-title", initialVolume);

  // Line/area/baseline use the same movable viewport as candles. This was
  // previously wired only to candle mode, leaving the line frozen in place.
  await page.locator('.ac-type-btn[aria-label="Линия"]').click();
  await expect(chart).toHaveAttribute("data-chart-type", "line");
  const lineFrom = await range.getAttribute("data-from");
  const lineBox = await chart.boundingBox();
  await page.mouse.move(lineBox.x + lineBox.width * 0.4, lineBox.y + lineBox.height * 0.45);
  await page.mouse.down();
  await page.mouse.move(lineBox.x + lineBox.width * 0.7, lineBox.y + lineBox.height * 0.45, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => range.getAttribute("data-from")).not.toBe(lineFrom);

  // The compact expanded-view strip remains interactive: drawing mode owns
  // pointer clicks instead of accidentally starting the history-pan gesture.
  const drawTool = advancedTools.getByRole("button", { name: "Линия тренда" });
  await advancedTools.getByRole("button", { name: "Сравнить" }).click();
  await expect(advancedTools.locator(".ac-menu")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(advancedTools.locator(".ac-menu")).toHaveCount(0);
  await drawTool.click();
  await page.mouse.move(lineBox.x + lineBox.width * 0.30, lineBox.y + lineBox.height * 0.35);
  await page.waitForTimeout(50);
  await page.mouse.click(lineBox.x + lineBox.width * 0.30, lineBox.y + lineBox.height * 0.35);
  await page.mouse.move(lineBox.x + lineBox.width * 0.68, lineBox.y + lineBox.height * 0.55);
  await page.waitForTimeout(50);
  await page.mouse.click(lineBox.x + lineBox.width * 0.68, lineBox.y + lineBox.height * 0.55);
  await expect(chart).toHaveAttribute("data-trend-points", "2");
  await page.getByRole("button", { name: /^Аккаунт и настройки/ }).click();
  await page.locator('.account-menu .theme-chips [data-theme-option="light"]').click();
  await page.keyboard.press("Escape");
  await expect(page.locator("body")).toHaveAttribute("data-theme", "light");
  const lightShot = testInfo.outputPath("candle-history-light.png");
  await page.screenshot({ path: lightShot, fullPage: false });
  await testInfo.attach("candle-history-light", { path: lightShot, contentType: "image/png" });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await expect(chart).toBeVisible();
  await expect(range).toBeVisible();
  await expect(page.locator(".advanced-chart")).not.toHaveClass(/rail-open/);
  await page.locator(".ac-rail-toggle").click();
  await expect(page.locator(".advanced-chart")).toHaveClass(/rail-open/);
  await page.locator(".ac-rail-toggle").click();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
  const mobileShot = testInfo.outputPath("candle-history-mobile.png");
  await page.screenshot({ path: mobileShot, fullPage: true });
  await testInfo.attach("candle-history-mobile", { path: mobileShot, contentType: "image/png" });
  expect(runtimeErrors).toEqual([]);
});

test("advanced chart menu renders every extended chart type", async ({ page }) => {
  const history = priceHistory();
  await page.route("**/api/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    const json = (body, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (path === "/api/securities") return json({ ok: true, securities: { [TICKER]: SECURITY } });
    if (path === `/api/price-history/${TICKER}`) return json({ ok: true, points: history, adjustments: [] });
    if (path === `/api/company/${TICKER}/metrics`) return json({ ok: true, quality: { candles_enabled: true } });
    if (path === `/api/securities/${TICKER}/info`) return json({ ok: true, security: SECURITY });
    if (path === "/api/auth/me") return json({ user: MEMBER });
    return json({});
  });
  await page.goto(`/chart/${TICKER}?type=line&range=1y`);
  const tools = page.getByTestId("advanced-chart-tool-strip");
  const choose = async (name) => {
    await tools.getByRole("button", { name: "Вид графика" }).click();
    await tools.getByRole("button", { name, exact: true }).click();
  };
  await tools.getByRole("button", { name: "Вид графика" }).click();
  await expect(tools.locator(".ac-menu-item")).toHaveCount(10);
  await tools.getByRole("button", { name: "Вид графика" }).click();
  const chart = page.locator(".ac-canvas");
  for (const [name, type] of [["Бары", "bars"], ["Колонки", "columns"], ["Хейкин Аши", "heikin_ashi"],
    ["Ренко", "renko"], ["Каги", "kagi"], ["Крестики-нолики", "point_figure"]]) {
    await choose(name);
    await expect(chart).toHaveAttribute("data-chart-type", type);
    await expect(chart.locator("canvas").first()).toBeVisible();
    if (type !== "bars" && type !== "columns") await expect(page.locator(".ac-synthetic-note")).toBeVisible();
  }
});

test("advanced chart interval rolls sessions up into weeks and months", async ({ page }) => {
  const history = priceHistory();
  await page.route("**/api/**", (route) => {
    const p = new URL(route.request().url()).pathname;
    const json = (body, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (p === "/api/securities") return json({ ok: true, securities: { [TICKER]: SECURITY } });
    if (p === `/api/price-history/${TICKER}`) return json({ ok: true, points: history, adjustments: [] });
    if (p === `/api/company/${TICKER}/metrics`) return json({ ok: true, quality: { candles_enabled: true } });
    if (p === `/api/securities/${TICKER}/info`) return json({ ok: true, security: SECURITY });
    if (p === "/api/auth/me") return json({ user: MEMBER });
    return json({});
  });

  await page.goto(`/chart/${TICKER}?type=candle&range=1y`);
  const interval = page.getByTestId("advanced-chart-interval");
  await expect(interval).toHaveText("D");
  const chart = page.locator(".ac-canvas");
  const bars = async () => Number(await chart.getAttribute("data-visible-bars"));
  await expect.poll(bars).toBeGreaterThan(200);

  await interval.click();
  await page.locator(".ac-menu-item", { hasText: "Неделя" }).click();
  await expect(interval).toHaveText("W");
  await expect(page).toHaveURL(/iv=W/);
  await expect(chart).toHaveAttribute("data-chart-interval", "W");
  // The visible range is reported a frame after the new bars land.
  await expect.poll(bars).toBeLessThanOrEqual(56);
  const weekly = await bars();
  expect(weekly).toBeGreaterThanOrEqual(50);

  await interval.click();
  await page.locator(".ac-menu-item", { hasText: "Месяц" }).click();
  await expect(interval).toHaveText("M");
  await expect(chart).toHaveAttribute("data-chart-interval", "M");
  await expect.poll(bars).toBeLessThanOrEqual(14);
  const monthly = await bars();
  expect(monthly).toBeGreaterThanOrEqual(12);

  // The choice is in the link, so a reload keeps it.
  await page.reload();
  await expect(page.getByTestId("advanced-chart-interval")).toHaveText("M");
});

test("advanced chart draws the same hourly 1Д and 1Н bars as the company chart", async ({ page }) => {
  const history = priceHistory();
  // Seven hourly bars on each of the last two sessions.
  const sessions = history.slice(-2).map((p) => p.date);
  const bars = sessions.flatMap((day) => [10, 11, 12, 13, 14, 15, 16].map((h, i) => ({
    date: `${day}T${String(h).padStart(2, "0")}:00`,
    open: 8000 + i, high: 8010 + i, low: 7990 + i, close: 8005 + i, volume: 100, value: 800_000,
  })));
  const requested = [];
  await page.route("**/api/**", (route) => {
    const p = new URL(route.request().url()).pathname;
    requested.push(p);
    const json = (body, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (p === "/api/securities") return json({ ok: true, securities: { [TICKER]: SECURITY } });
    if (p === `/api/price-history/${TICKER}`) return json({ ok: true, points: history, adjustments: [] });
    if (p === `/api/intraday/${TICKER}`) return json({ ok: true, points: bars });
    if (p === `/api/company/${TICKER}/metrics`) return json({ ok: true, quality: { candles_enabled: true } });
    if (p === `/api/securities/${TICKER}/info`) return json({ ok: true, security: SECURITY });
    if (p === "/api/auth/me") return json({ user: MEMBER });
    return json({});
  });

  await page.goto(`/chart/${TICKER}?type=candle&range=1d`);
  await expect(page.getByRole("button", { name: "1Д", exact: true })).toHaveClass(/active/);
  const chart = page.locator(".ac-canvas");
  await expect(chart).toHaveAttribute("data-visible-bars", "7");
  await expect(page.getByTestId("advanced-chart-interval")).toHaveText("1ч");
  await expect(page.getByTestId("advanced-chart-interval")).toBeEnabled();
  await expect(page.getByTestId("ac-visible-range")).toHaveAttribute("data-from", `${sessions[1]}T10:00`);
  expect(requested).toContain(`/api/intraday/${TICKER}`);

  // 1Н: the hourly bars of both banked sessions, and no daily candles among them.
  await page.getByRole("button", { name: "1Н", exact: true }).click();
  await expect(chart).toHaveAttribute("data-visible-bars", "14");
  await expect(chart).toHaveAttribute("data-chart-interval", "H");
});

test("«Час» draws the stored hourly bars on a longer range, on both charts", async ({ page }) => {
  const history = priceHistory();
  // Seven hourly bars on each of the last ten sessions: all the bank holds.
  const bars = history.slice(-10).flatMap((p) => [10, 11, 12, 13, 14, 15, 16].map((h, i) => ({
    date: `${p.date}T${String(h).padStart(2, "0")}:00`,
    open: 8000 + i, high: 8010 + i, low: 7990 + i, close: 8005 + i, volume: 100, value: 800_000,
  })));
  const asked = [];
  await page.route("**/api/**", (route) => {
    const url = new URL(route.request().url());
    const p = url.pathname;
    const json = (body, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (p === "/api/securities") return json({ ok: true, securities: { [TICKER]: SECURITY } });
    if (p === `/api/price-history/${TICKER}`) return json({ ok: true, points: history, adjustments: [] });
    if (p === `/api/intraday/${TICKER}`) { asked.push(url.searchParams.get("days")); return json({ ok: true, points: bars }); }
    if (p === `/api/company/${TICKER}/metrics`) return json({ ok: true, quality: { candles_enabled: true } });
    if (p === `/api/securities/${TICKER}/info`) return json({ ok: true, security: SECURITY });
    if (p === "/api/auth/me") return json({ user: MEMBER });
    return json({});
  });

  await page.goto(`/chart/${TICKER}?type=candle&range=3m`);
  const interval = page.getByTestId("advanced-chart-interval");
  await interval.click();
  await page.locator(".ac-menu-item", { hasText: "Час" }).click();
  const chart = page.locator(".ac-canvas");
  await expect(chart).toHaveAttribute("data-chart-interval", "H");
  await expect(interval).toHaveText("1ч");
  await expect(page).toHaveURL(/iv=H/);
  await expect(chart).toHaveAttribute("data-visible-bars", "70");
  await expect(page.getByTestId("ac-hourly-note")).toContainText("Часовые бары");
  await expect(page.getByRole("button", { name: "3М", exact: true })).toHaveClass(/active/);   // the period fits, so it stays
  expect(asked).toContain("60");

  // The URL must reopen the same hourly candles, including on another device.
  await page.reload();
  await expect(chart).toHaveAttribute("data-chart-interval", "H");
  await expect(chart).toHaveAttribute("data-chart-type", "candle");
  await expect(chart).toHaveAttribute("data-visible-bars", "70");

  await page.goto(`/company/${TICKER}`);
  await page.getByTestId("company-chart-intervals").getByRole("button", { name: /Час/ }).click();
  const company = page.locator(".company-price-chart");
  await expect(company).toHaveAttribute("data-chart-interval", "H");
  await expect(company).toHaveAttribute("data-visible-bars", "70");
  await expect(page.getByTestId("cpc-hourly-note")).toContainText("Часовые бары");
});

test("the advanced chart offers the same minute candles and keeps them in the link", async ({ page }) => {
  const history = priceHistory();
  const trades = history.slice(-6).flatMap((p) => minuteTrades(p.date, every(4), 8000));
  const last = history.at(-1).date;
  const asked = [];
  await page.route("**/api/**", (route) => {
    const url = new URL(route.request().url());
    const p = url.pathname;
    const json = (body, status = 200) => route.fulfill({ status, json: body });
    if (p === "/api/securities") return json({ ok: true, securities: { [TICKER]: SECURITY, ALKB: { ...SECURITY, name: "Aloqabank" } } });
    if (p === "/api/market/stocks") return json({ stocks: [{ ticker: TICKER, ...SECURITY }, { ticker: "ALKB", ...SECURITY, name: "Aloqabank" }] });
    if (p === `/api/price-history/${TICKER}`) return json({ ok: true, points: history, adjustments: [] });
    if (p === "/api/quotes/series") return json({ ok: true, series: { ALKB: history.map((x) => [x.date, x.close, x.value]) } });
    if (p === `/api/intraday/${TICKER}`) {
      const interval = Number(url.searchParams.get("interval"));
      asked.push([interval, Number(url.searchParams.get("days"))]);
      return json({ ok: true, interval, minutes_from: "2026-10-08", points: rolled(trades, interval) });
    }
    if (p === `/api/company/${TICKER}/metrics`) return json({ ok: true, quality: { candles_enabled: true } });
    if (p === `/api/securities/${TICKER}/info`) return json({ ok: true, security: SECURITY });
    if (p === "/api/auth/me") return json({ user: MEMBER });
    return json({});
  });
  await page.goto(`/chart/${TICKER}?type=candle&range=1d`);
  const chart = page.locator(".ac-canvas");
  const interval = page.getByTestId("advanced-chart-interval");
  const item = (name) => page.locator(".ac-company-tools .ac-menu-item", { hasText: name });
  const bars = async () => Number(await chart.getAttribute("data-visible-bars"));
  const today = trades.filter((t) => t.day === last);
  await expect.poll(bars).toBe(7);
  await interval.click();
  await expect(page.locator(".ac-company-tools .ac-menu-item")).toHaveCount(10);
  for (const name of ["День", "Неделя", "Месяц"]) await expect(item(name)).toBeEnabled();
  await item("5 минут").first().click();
  await expect(interval).toHaveText("M5");
  await expect(page).toHaveURL(/iv=m5/);
  await expect.poll(bars).toBe(drawn(today, 5, [last]));
  await expect(page.getByTestId("ac-minute-note")).toContainText("8 окт. 2026");

  await page.reload();
  await expect(interval).toHaveText("M5");
  await expect.poll(bars).toBe(drawn(today, 5, [last]));
  await page.getByRole("button", { name: "1Н", exact: true }).click();
  await expect(chart).toHaveAttribute("data-chart-interval", "m5");
  await expect.poll(bars).toBeGreaterThan(drawn(today, 5, [last]));

  // A period M5 cannot show says what can, and changes nothing.
  const quarter = page.getByRole("button", { name: "3М", exact: true });
  await expect(quarter).toHaveAttribute("aria-disabled", "true");
  await quarter.click({ force: true });                                // greyed out, but it answers why
  await expect(page.getByTestId("chart-hint")).toHaveText("Для M5 — до 1 месяца. Выберите 1ч или D");
  await expect(chart).toHaveAttribute("data-chart-interval", "m5");
  await expect(page.getByRole("button", { name: "1Н", exact: true })).toHaveClass(/active/);
  await interval.click();
  await item("1 минута").click();
  await expect(chart).toHaveAttribute("data-chart-interval", "m1");
  await page.getByTestId("advanced-chart-tool-strip").getByRole("button", { name: "Сравнить" }).click();
  await item("Aloqabank").click();
  await expect(chart).toHaveAttribute("data-chart-interval", "D");
  await expect(interval).toBeDisabled();
  await expect(page.getByTestId("ac-compare-daily")).toContainText("дневным ценам");
  await item("Aloqabank").click();
  await expect(chart).toHaveAttribute("data-chart-interval", "m1");       // and the pick returns after it
});

for (const [market, says] of [
  [{ from: null, complete: false }, "Минутные данные ещё загружаются"],
  [{ from: "2026-10-13", complete: false }, "Минутные данные пока загружены с 13 окт. 2026"],
  [{ from: "2026-08-17", complete: true }, "По этой бумаге нет минутных данных. Выберите 1ч или D."],
]) test(`the advanced chart tells an unloaded minute history from an empty one: ${says}`, async ({ page }) => {
  const history = priceHistory();
  const hours = minuteTrades(history.at(-1).date, every(60), 8000);
  await page.route("**/api/**", (route) => {
    const url = new URL(route.request().url());
    const json = (body) => route.fulfill({ json: body });
    if (url.pathname === "/api/auth/me") return json({ user: MEMBER });
    if (url.pathname === "/api/securities") return json({ ok: true, securities: { [TICKER]: SECURITY } });
    if (url.pathname === `/api/price-history/${TICKER}`) return json({ ok: true, points: history, adjustments: [] });
    if (url.pathname === `/api/intraday/${TICKER}`) return json(url.searchParams.get("interval") === "60"
      ? { ok: true, minutes_from: null, points: rolled(hours, 60) }
      : { ok: true, minutes_from: null, market_minutes: market, points: [] });
    if (url.pathname === `/api/company/${TICKER}/metrics`) return json({ ok: true, quality: { candles_enabled: true } });
    return json({ ok: true });
  });
  await page.goto(`/chart/${TICKER}?type=candle&range=1m&iv=m5`);
  await expect(page.locator(".ac-state")).toContainText(says);
  await expect(page.locator(".ac-canvas")).toHaveCount(0);
  await page.getByTestId("advanced-chart-interval").click();
  await page.locator(".ac-company-tools .ac-menu-item", { hasText: "Час" }).click();
  await expect(page.locator(".ac-canvas")).toHaveAttribute("data-visible-bars", String(hours.length));
});

test("the advanced chart draws a share with one or two trades at every interval", async ({ page }) => {
  const history = priceHistory();
  let trades = [...minuteTrades(history.at(-9).date, [615, 911], 900), ...minuteTrades(history.at(-3).date, [703], 900)];
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/api/**", (route) => {
    const url = new URL(route.request().url());
    const json = (body) => route.fulfill({ json: body });
    if (url.pathname === "/api/auth/me") return json({ user: MEMBER });
    if (url.pathname === "/api/securities") return json({ ok: true, securities: { [TICKER]: SECURITY, BECMP: { ...SECURITY, name: "Bekobodsement" } } });
    if (url.pathname === "/api/price-history/BECMP") return json({ ok: true, adjustments: [],
      points: history.filter((p) => trades.some((t) => t.day === p.date)).map((p) => ({ ...p, value: 900 })) });
    if (url.pathname === "/api/intraday/BECMP") return json({ ok: true, minutes_from: history.at(-9).date, points: rolled(trades, Number(url.searchParams.get("interval"))) });
    if (url.pathname === "/api/company/BECMP/metrics") return json({ ok: true, quality: { candles_enabled: true } });
    return json({ ok: true });
  });
  const chart = page.locator(".ac-canvas");
  const days = [history.at(-9).date, history.at(-3).date];
  for (const range of ["1d", "1w"]) {
    await page.goto(`/chart/BECMP?type=candle&range=${range}&iv=m1`);
    await expect(chart).toHaveAttribute("data-visible-bars", String(drawn(trades, 1, days.slice(-1))));
    for (const [name, key, size] of [["3 минуты", "m3", 3], ["5 минут", "m5", 5], ["10 минут", "m10", 10], ["15 минут", "m15", 15], ["30 минут", "m30", 30], ["Час", "H", 60], ["1 минута", "m1", 1]]) {
      await page.getByTestId("advanced-chart-interval").click();
      const items = page.locator(".ac-company-tools .ac-menu-item");
      await expect(items).toHaveCount(10);
      await items.filter({ hasText: new RegExp(`(^|\\D)${name}`) }).click();
      await expect(chart).toHaveAttribute("data-chart-interval", key);
      await expect(chart).toHaveAttribute("data-visible-bars", String(drawn(trades, size, days.slice(-1))));
    }
  }
  // One trade in all the stored days still draws, as candles and as a line.
  trades = trades.slice(-1);
  await page.goto("/chart/BECMP?type=candle&range=1m&iv=m5");
  const alone = String(drawn(trades, 5, days.slice(-1), { firstDay: days[1] }));
  await expect(chart).toHaveAttribute("data-visible-bars", alone);
  await page.goto("/chart/BECMP?type=line&range=1m&iv=m5");
  await expect(chart).toHaveAttribute("data-visible-bars", alone);
  expect(errors).toEqual([]);
});

test("the advanced chart fills a month with hours where minutes are not loaded", async ({ page }) => {
  const history = priceHistory();
  const last = history.at(-1).date;
  const today = minuteTrades(last, every(4), 8000);
  const hours = history.slice(-30).flatMap((p) => minuteTrades(p.date, every(60), 8000));
  await page.route("**/api/**", (route) => {
    const url = new URL(route.request().url());
    const json = (body) => route.fulfill({ json: body });
    if (url.pathname === "/api/auth/me") return json({ user: MEMBER });
    if (url.pathname === "/api/securities") return json({ ok: true, securities: { [TICKER]: SECURITY } });
    if (url.pathname === `/api/price-history/${TICKER}`) return json({ ok: true, points: history, adjustments: [] });
    if (url.pathname === `/api/intraday/${TICKER}`) return json({ ok: true, minutes_from: last,
      market_minutes: { from: last, complete: true }, points: withHours(today, hours, Number(url.searchParams.get("interval"))) });
    if (url.pathname === `/api/company/${TICKER}/metrics`) return json({ ok: true, quality: { candles_enabled: true } });
    return json({ ok: true });
  });
  await page.goto(`/chart/${TICKER}?type=candle&range=1m&iv=m5`);
  const bars = async () => Number(await page.locator(".ac-canvas").getAttribute("data-visible-bars"));
  await expect.poll(bars).toBeGreaterThan(drawn(today, 5, [last]) + 15 * 7);
  const note = page.getByTestId("ac-minute-note");
  await expect(note).toContainText("Дни без минутных данных показаны часовыми свечами.");
  await expect(note).not.toContainText("загружаются");
  await page.getByRole("button", { name: "1Д", exact: true }).click();
  await expect.poll(bars).toBe(drawn(today, 5, [last]));
});

// 23.12.2026, UZTLP on 1Г at M1: only that day was drawn, the rest of the year was blank.
test("a year asked of a minute interval opens on its last day and goes back by hours", async ({ page }, testInfo) => {
  const history = priceHistory();
  const last = history.at(-1).date;
  const today = minuteTrades(last, every(10), 11900);
  const hours = history.slice(-15).flatMap((p) => minuteTrades(p.date, every(60), 11900));
  let down = false;
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/api/**", (route) => {
    const url = new URL(route.request().url());
    const json = (body) => route.fulfill({ json: body });
    if (url.pathname === "/api/auth/me") return json({ user: MEMBER });
    if (url.pathname === "/api/securities") return json({ ok: true, securities: { UZTLP: { ...SECURITY, name: "O'zbektelekom" } } });
    if (url.pathname === "/api/price-history/UZTLP") return json({ ok: true, points: history, adjustments: [] });
    if (url.pathname === "/api/intraday/UZTLP") return json(down ? { ok: false, points: [] } : { ok: true, minutes_from: last,
      market_minutes: { from: last, complete: false }, points: withHours(today, hours, Number(url.searchParams.get("interval"))) });
    if (url.pathname === "/api/company/UZTLP/metrics") return json({ ok: true, quality: { candles_enabled: true } });
    return json({ ok: true });
  });
  await page.goto("/chart/UZTLP?type=line&range=1y&iv=m1");
  const chart = page.locator(".ac-canvas");
  const range = page.getByTestId("ac-visible-range");
  const from = async () => String(await range.getAttribute("data-from"));
  await expect.poll(from).toBe(`${last}T10:00`);
  await expect(page.getByRole("button", { name: "1Г", exact: true })).not.toHaveClass(/active/);
  const note = page.getByTestId("ac-minute-note");
  await expect(note).toContainText("с 15 окт. 2026");
  await expect(note).toContainText("Дни без минутных данных показаны часовыми свечами");
  const box = await chart.boundingBox();
  await page.mouse.move(box.x + box.width * 0.1, box.y + box.height * 0.3);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.8, box.y + box.height * 0.3, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => (await from()).slice(0, 10) < last).toBe(true);
  // A candle on the left is an hour of its day, never the day itself.
  await page.mouse.move(box.x + box.width * 0.1, box.y + box.height * 0.3);
  await expect(page.locator(".ac-tt-date")).toContainText(/\d\d\.10\.2026 \d\d:00–\d\d:00/);
  await page.screenshot({ path: testInfo.outputPath("uztlp-m1-hours.png") });
  await chart.focus();
  await page.keyboard.press("Home");
  await expect.poll(from).toBe(`${history.at(-15).date}T10:00`);
  // A read that failed is said, not covered with daily candles.
  down = true;
  await page.reload();
  await expect(page.locator(".ac-state")).toContainText("Не удалось загрузить бары");
  expect(errors).toEqual([]);
});

// 24.12.2026, UZNF: M5 pressed over M1 candles, and only «Загрузка баров…» came of it.
async function openStuck(page, stuck, { history = priceHistory(), trades = history.slice(-12).flatMap((p) => minuteTrades(p.date, every(4), 642)) } = {}) {
  const asked = [];
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    const json = (body) => route.fulfill({ json: body });
    if (url.pathname === "/api/auth/me") return json({ user: MEMBER });
    if (url.pathname === "/api/securities") return json({ ok: true, securities: { UZNF: SECURITY } });
    if (url.pathname === "/api/price-history/UZNF") return json({ ok: true, points: history, adjustments: [] });
    if (url.pathname === "/api/company/UZNF/metrics") return json({ ok: true, quality: { candles_enabled: true } });
    if (url.pathname !== "/api/intraday/UZNF") return json({ ok: true });
    asked.push(Number(url.searchParams.get("interval")));
    if (stuck(asked)) return undefined;                    // never answered
    return json({ ...feedPage(url, history.at(-1).date, trades), minutes_from: trades[0].day });
  });
  const chart = page.locator(".ac-canvas");
  return { chart, trades, asked, days: history.slice(-12).map((p) => p.date),
    bars: async () => Number(await chart.getAttribute("data-visible-bars")),
    pick: async (name) => {
      await page.getByTestId("advanced-chart-interval").click();
      await page.locator(".ac-company-tools .ac-menu-item").filter({ hasText: new RegExp(`(^|\\D)${name}`) }).click();
    } };
}

test("the extended chart draws minutes on screen at any minute interval without waiting", async ({ page }) => {
  const { chart, trades, days, bars, pick } = await openStuck(page, (asked) => asked.at(-1) !== 1);
  await page.goto("/chart/UZNF?type=candle&range=auto&iv=m1");
  await expect.poll(bars).toBe(drawn(trades, 1, days.slice(-1)));
  for (const [name, size, count] of [["5 минут", 5, 2], ["3 минуты", 3, 1], ["10 минут", 10, 3], ["15 минут", 15, 5], ["30 минут", 30, 10], ["1 минута", 1, 1]]) {
    await pick(name);
    await expect(chart).toHaveAttribute("data-chart-interval", `m${size}`);
    await expect.poll(bars).toBe(drawn(trades, size, days.slice(-count)));
    // Ten days fill M30, so the page before them is read ahead, under the finished chart.
    if (size !== 30) await expect(page.getByTestId("chart-loading-older")).toHaveCount(0);
  }
});

test("the extended chart opens a short morning with the traded day before it", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-12-24T05:20:00Z"));        // 10:20 in Tashkent
  const history = weekdays("2026-12-24", 60).map((date) => ({ date, open: 6.4, high: 6.5, low: 6.3, close: 6.43, value: 1000 }));
  const trades = history.slice(-12).flatMap((p) => minuteTrades(p.date, p.date === "2026-12-24" ? [600, 604, 619] : every(4), 642));
  const { chart, bars, pick } = await openStuck(page, () => false, { history, trades });
  const from = () => page.getByTestId("ac-visible-range").getAttribute("data-from");
  await page.goto("/chart/UZNF?type=candle&iv=m1&range=auto");
  for (const [name, size] of [["1 минута", 1], ["3 минуты", 3]]) {
    if (size > 1) await pick(name);
    await expect(chart).toHaveAttribute("data-chart-interval", `m${size}`);
    await expect.poll(from).toBe("2026-12-23T10:00");
    await expect.poll(bars).toBe(drawn(trades, size, ["2026-12-23", "2026-12-24"], { openDay: "2026-12-24" }));
    await expect(chart).toHaveAttribute("data-at-end", "true");
  }
  await page.getByRole("button", { name: "1Д", exact: true }).click();
  await expect.poll(from).toBe("2026-12-24T10:00");
});

// QZSM, 24.12.2026 on M5: every candle that traded at an unchanged price was grey, its volume too.
test("the extended chart keeps the colour of the last move between two of them", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.clock.setFixedTime(new Date("2026-12-24T12:00:00Z"));
  const history = weekdays("2026-12-24", 60).map((date) => ({ date, open: 1280, high: 1290, low: 1220, close: 1283.44, value: 1000 }));
  const days = history.slice(-4).map((p) => p.date);
  const trades = qzsmTrades("2026-12-24", days.slice(0, -1));
  const { chart, bars } = await openStuck(page, () => false, { history, trades });
  for (const type of ["candle", "bars", "heikin_ashi"]) {
    await page.goto(`/chart/UZNF?type=${type}&iv=m5&range=auto`);
    await expect.poll(bars).toBe(drawn(trades, 5, days.slice(-2)));
    await page.mouse.move(0, 0);
    await expect.poll(async () => { const { red, green } = await plotColours(chart); return red > 50 && green > 50; }).toBe(true);
    await page.screenshot({ path: testInfo.outputPath(`qzsm-m5-${type}.png`) });
    expect((await plotColours(chart)).grey, type).toBe(0);
  }
});

test("the extended chart asks once more for bars that never come, then offers to retry", async ({ page }) => {
  await page.clock.install({ time: NOW });
  let down = true;
  const { chart, trades, days, asked, bars } = await openStuck(page, () => down);
  await page.goto("/chart/UZNF?type=candle&range=auto&iv=m5");
  await expect.poll(() => asked.length).toBe(1);
  const state = page.locator(".ac-state");
  await expect(state).toContainText("Загрузка");
  await page.clock.runFor(10_100);
  await expect.poll(() => asked.length).toBe(2);
  await page.clock.runFor(10_100);
  await expect(state).toContainText("Не удалось загрузить бары.");
  down = false;
  await state.getByRole("button", { name: "Повторить", exact: true }).click();
  await expect(chart).toHaveAttribute("data-chart-interval", "m5");
  await expect.poll(bars).toBe(drawn(trades, 5, days.slice(-2)));
  expect(asked.length).toBe(3);
});

test("expanding the company chart carries its interval over", async ({ page }) => {
  const history = priceHistory();
  const trades = minuteTrades(history.at(-1).date, every(4), 8000);
  await page.addInitScript(() => localStorage.setItem("uz_stock_analyzer_token", "member"));
  await page.route("**/api/**", (route) => {
    const url = new URL(route.request().url());
    const json = (body) => route.fulfill({ json: body });
    if (url.pathname === "/api/auth/me") return json({ user: { id: 1, email: "member@example.test" } });
    if (url.pathname === "/api/securities") return json({ ok: true, securities: { [TICKER]: SECURITY } });
    if (url.pathname === `/api/price-history/${TICKER}`) return json({ ok: true, points: history, adjustments: [] });
    if (url.pathname === `/api/intraday/${TICKER}`) return json({ ok: true, minutes_from: "2026-10-08", points: rolled(trades, Number(url.searchParams.get("interval"))) });
    if (url.pathname === `/api/company/${TICKER}/metrics`) return json({ ok: true, quality: { candles_enabled: true } });
    return json({ ok: true });
  });
  await page.goto(`/company/${TICKER}`);
  await page.locator(".company-chart-ranges").getByRole("button", { name: "1Д", exact: true }).click();
  await page.getByTestId("company-chart-intervals").getByRole("button", { name: /^M10,/ }).click();
  await expect(page.locator(".company-price-chart")).toHaveAttribute("data-chart-interval", "m10");
  await page.locator(".chart-expand-btn").click();
  await expect(page.locator(".ac-canvas")).toHaveAttribute("data-chart-interval", "m10");
  await expect(page).toHaveURL(/range=1d.*iv=m10/);
});

test("the extended chart zooms with the wheel alone, moves by keys, and goes back to the last candle", async ({ page }) => {
  const history = priceHistory();
  const trades = history.slice(-12).flatMap((p) => minuteTrades(p.date, every(3), 8000));
  await page.route("**/api/**", (route) => {
    const url = new URL(route.request().url());
    const json = (body) => route.fulfill({ json: body });
    if (url.pathname === "/api/auth/me") return json({ user: MEMBER });
    if (url.pathname === "/api/securities") return json({ ok: true, securities: { [TICKER]: SECURITY } });
    if (url.pathname === `/api/price-history/${TICKER}`) return json({ ok: true, points: history, adjustments: [] });
    if (url.pathname === `/api/intraday/${TICKER}`) return json({ ...feedPage(url, history.at(-1).date, trades), minutes_from: history.at(-12).date });
    if (url.pathname === `/api/company/${TICKER}/metrics`) return json({ ok: true, quality: { candles_enabled: true } });
    return json({ ok: true });
  });
  // A link without a period opens the interval's own view: two days for M5.
  await page.goto(`/chart/${TICKER}?type=candle&iv=m5`);
  const chart = page.locator(".ac-canvas"), range = page.getByTestId("ac-visible-range");
  const bars = async () => Number(await chart.getAttribute("data-visible-bars"));
  const from = async () => String(await range.getAttribute("data-from"));
  await expect.poll(from).toBe(`${history.at(-2).date}T10:00`);
  const opened = await bars();
  await expect(page.getByTestId("candle-line")).toContainText(`${TICKER}·M5·15.10.2026`.replaceAll("·", ""));
  const week = page.getByRole("button", { name: "1Н", exact: true });

  for (const full of [false, true]) {
    if (full) {
      await page.getByRole("button", { name: "Развернуть график на весь экран" }).click();
      await expect(page.locator(".advanced-chart")).toHaveClass(/is-fullscreen/);
    }
    await week.click();
    await expect(week).toHaveClass(/active/);
    await expect.poll(bars).toBeGreaterThan(opened);
    const box = await chart.boundingBox();
    const scrolled = await page.evaluate(() => window.scrollY), wide = await bars();
    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.4);
    await page.mouse.wheel(0, -300);
    await expect.poll(bars).toBeLessThan(wide);
    expect(await page.evaluate(() => window.scrollY)).toBe(scrolled);
    await expect(week).not.toHaveClass(/active/);                       // the zoom is the reader's own view
    await expect(chart).toHaveAttribute("data-at-end", "true");
    await expect(page.getByTestId("chart-hint")).toHaveCount(0);        // and no hint about Ctrl
    await chart.focus();
    await page.keyboard.press("Shift+ArrowLeft");
    await expect(chart).toHaveAttribute("data-at-end", "false");
    await page.getByTestId("chart-to-last").click();
    await expect(chart).toHaveAttribute("data-at-end", "true");
    await page.mouse.dblclick(box.x + box.width * 0.5, box.y + box.height * 0.4);
    await expect.poll(bars).toBe(opened);
  }
});

// 24.12.2026, QZSM on M5: the indicators were counted as on, and nothing was drawn.
test("indicators are drawn from the candles on screen at an interval within the day", async ({ page }, testInfo) => {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const { chart, pick } = await openStuck(page, () => false);
  await page.goto("/chart/UZNF?type=candle&range=auto&iv=m5");
  await expect(chart).toHaveAttribute("data-chart-interval", "m5");
  const menu = page.locator(".ac-menus .ac-menu");
  const open = page.locator(".ac-menus").getByRole("button", { name: /^Индикаторы/ });
  await open.click();
  await expect(menu).not.toContainText("дн.");
  const names = ["SMA 50", "SMA 200", "EMA 50", "EMA 200", "Полосы Боллинджера 20", "RSI 14", "MACD 12/26/9", "Стохастик 14/3"];
  for (const name of names) await menu.getByRole("button", { name, exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(page.locator(".ac-legend")).toContainText("SMA 50✕");
  const row = (name) => page.locator(".ac-tooltip .ac-tt-row").filter({ has: page.getByText(name, { exact: true }) }).locator("b");
  const hover = async () => {
    const box = await chart.boundingBox();
    await page.mouse.move(box.x + box.width * 0.5, box.y + 60);
    await page.mouse.move(box.x + box.width * 0.8, box.y + 70);
  };
  for (const interval of [null, "Час", "1 минута"]) {
    if (interval) await pick(interval);
    if (interval) await expect(chart).toHaveAttribute("data-chart-interval", interval === "Час" ? "H" : "m1");
    await hover();
    // Twelve days of hours are 84 candles: too few for the averages of 200.
    for (const name of names.filter((n) => interval !== "Час" || !n.includes("200"))) await expect(row(name)).toHaveText(/^-?\d/);
    if (!interval) await page.screenshot({ path: testInfo.outputPath("indicators-m5.png"), fullPage: true });
  }
  await pick("День");
  await expect(chart).toHaveAttribute("data-chart-interval", "D");
  await hover();
  for (const name of ["SMA 50 дн.", "RSI 14 дн.", "Полосы Боллинджера 20 дн."]) await expect(row(name)).toHaveText(/^\d/);
  await expect(page.locator(".ac-legend")).toContainText("SMA 50 дн.");
  expect(errors).toEqual([]);
});
