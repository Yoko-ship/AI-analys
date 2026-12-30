import { test, expect } from "@playwright/test";
import { drawn, every, minuteTrades, page as feedPage, plotColours, qzsmTrades, rolled, weekdays, withHours } from "./intraday-feed.js";
import { MEMBER, signIn } from "./member.js";
import { inMenu, periodButton, pickInterval, pickRareType, pickTool, pickType, showsInterval, toggleIndicator, togglePeer } from "./helpers/chart-controls.js";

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
  const range = page.getByTestId("chart-visible-range");
  // The canvas has no DOM per bar; the wrapper states what is drawn on it.
  const bars = async () => Number(await chart.getAttribute("data-visible-bars"));
  await expect(chart).toBeVisible();
  // The volume stands at the foot of the price, not in a pane of its own.
  await expect(chart).toHaveAttribute("data-series", /(^|,)volume(,|$)/);
  await expect(chart).toHaveAttribute("data-panes", "1");

  const chartWorkspace = page.locator(".price-chart");
  await page.getByTestId("chart-full").click();
  await expect(chartWorkspace).toHaveClass(/is-full/);
  await expect(page.getByTestId("chart-toolbar")).toBeVisible();
  await expect(page.locator(".topbar")).toBeHidden();
  const viewport = page.viewportSize();
  await expect.poll(async () => { const box = await chartWorkspace.boundingBox(); return [Math.round(box.width), Math.round(box.height)]; }).toEqual([viewport.width, viewport.height]);
  await page.keyboard.press("Escape");
  await expect.poll(() => page.evaluate(() => document.fullscreenElement === null)).toBe(true);
  await expect(chartWorkspace).not.toHaveClass(/is-full/);
  await expect(page.locator("body")).not.toHaveCSS("overflow", "hidden");

  const initial = await range.evaluate((el) => ({
    from: el.dataset.from,
    to: el.dataset.to,
  }));
  await expect(chart).toHaveAttribute("data-chart-type", "candle");
  const initialCandles = await bars();
  expect(initialCandles).toBeGreaterThan(150);
  // The turnover of the bars in view, restated by a zoom and a drag.
  const turnover = async () => (await range.innerText()).match(/оборот (.+? сум)/)?.[1];
  const initialVolume = await turnover();
  expect(initialVolume).toBeTruthy();

  const box = await chart.boundingBox();
  expect(box).not.toBeNull();
  await page.mouse.move(box.x + box.width * 0.55, box.y + box.height * 0.45);
  await page.mouse.wheel(0, -320);

  await expect.poll(bars).toBeLessThan(initialCandles);
  await expect(page.getByRole("button", { name: "Сбросить" })).toBeVisible();
  await expect.poll(turnover).not.toBe(initialVolume);
  const zoomedVolume = await turnover();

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
  await expect.poll(turnover).not.toBe(zoomedVolume);
  const desktopShot = testInfo.outputPath("candle-history-desktop.png");
  await page.screenshot({ path: desktopShot, fullPage: true });
  await testInfo.attach("candle-history-desktop", { path: desktopShot, contentType: "image/png" });

  await page.getByRole("button", { name: "Сбросить" }).click();
  await expect(range).toHaveAttribute("data-from", initial.from);
  await expect(range).toHaveAttribute("data-to", initial.to);
  await expect.poll(bars).toBe(initialCandles);
  await expect.poll(turnover).toBe(initialVolume);

  // Line/area/baseline use the same movable viewport as candles. This was
  // previously wired only to candle mode, leaving the line frozen in place.
  await pickType(page, "line");
  await expect(chart).toHaveAttribute("data-chart-type", "line");
  const lineFrom = await range.getAttribute("data-from");
  const lineBox = await chart.boundingBox();
  await page.mouse.move(lineBox.x + lineBox.width * 0.4, lineBox.y + lineBox.height * 0.45);
  await page.mouse.down();
  await page.mouse.move(lineBox.x + lineBox.width * 0.7, lineBox.y + lineBox.height * 0.45, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => range.getAttribute("data-from")).not.toBe(lineFrom);

  // Drawing owns the presses instead of starting to pan the history.
  await pickTool(page, "trend");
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
  const chart = page.locator(".ac-canvas");
  await inMenu(page, "type", (panel) => expect(panel.locator("[data-type]")).toHaveCount(4));
  await pickType(page, "bars");
  await expect(chart).toHaveAttribute("data-chart-type", "bars");
  for (const type of ["columns", "baseline", "heikin_ashi", "renko", "kagi", "point_figure"]) {
    await pickRareType(page, type);
    await expect(chart).toHaveAttribute("data-chart-type", type);
    await expect(chart.locator("canvas").first()).toBeVisible();
    if (type !== "columns" && type !== "baseline") await expect(page.locator(".pc-notes")).toContainText("не являются ценами сделок");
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
  await showsInterval(page, "D");
  const chart = page.locator(".ac-canvas");
  const bars = async () => Number(await chart.getAttribute("data-visible-bars"));
  await expect.poll(bars).toBeGreaterThan(200);

  await pickInterval(page, "W");
  await showsInterval(page, "W");
  await expect(page).toHaveURL(/iv=W/);
  await expect(chart).toHaveAttribute("data-chart-interval", "W");
  // The visible range is reported a frame after the new bars land.
  await expect.poll(bars).toBeLessThanOrEqual(56);
  const weekly = await bars();
  expect(weekly).toBeGreaterThanOrEqual(50);

  await pickInterval(page, "M");
  await showsInterval(page, "M");
  await expect(chart).toHaveAttribute("data-chart-interval", "M");
  await expect.poll(bars).toBeLessThanOrEqual(14);
  const monthly = await bars();
  expect(monthly).toBeGreaterThanOrEqual(12);

  // The choice is in the link, so a reload keeps it.
  await page.reload();
  await showsInterval(page, "M");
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
  await expect(periodButton(page, "1Д")).toHaveAttribute("aria-pressed", "true");
  const chart = page.locator(".ac-canvas");
  await expect(chart).toHaveAttribute("data-visible-bars", "7");
  await showsInterval(page, "H");
  await expect(page.getByTestId("chart-visible-range")).toHaveAttribute("data-from", `${sessions[1]}T10:00`);
  expect(requested).toContain(`/api/intraday/${TICKER}`);

  // 1Н: the hourly bars of both banked sessions, and no daily candles among them.
  await periodButton(page, "1Н").click();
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

  await page.goto(`/chart/${TICKER}?type=candle&range=1m`);
  await pickInterval(page, "H");
  const chart = page.locator(".ac-canvas");
  await expect(chart).toHaveAttribute("data-chart-interval", "H");
  await expect(page).toHaveURL(/iv=H/);
  await expect(chart).toHaveAttribute("data-visible-bars", "70");
  await expect(page.getByTestId("chart-hourly-note")).toContainText("Часовые бары");
  await expect(periodButton(page, "1М")).toHaveAttribute("aria-pressed", "true");   // the period fits, so it stays
  expect(asked).toContain("60");

  // The URL must reopen the same hourly candles, including on another device.
  await page.reload();
  await expect(chart).toHaveAttribute("data-chart-interval", "H");
  await expect(chart).toHaveAttribute("data-chart-type", "candle");
  await expect(chart).toHaveAttribute("data-visible-bars", "70");

  await page.goto(`/company/${TICKER}`);
  await pickInterval(page, "H");
  const company = page.locator(".company-price-chart");
  await expect(company).toHaveAttribute("data-chart-interval", "H");
  await expect(company).toHaveAttribute("data-visible-bars", "70");
  await expect(page.getByTestId("chart-hourly-note")).toContainText("Часовые бары");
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
  const bars = async () => Number(await chart.getAttribute("data-visible-bars"));
  const today = trades.filter((t) => t.day === last);
  await expect.poll(bars).toBe(7);
  await pickInterval(page, "m5");
  await showsInterval(page, "m5");
  await expect(page).toHaveURL(/iv=m5/);
  await expect.poll(bars).toBe(drawn(today, 5, [last]));
  await expect(page.getByTestId("chart-minute-note")).toContainText("8 окт. 2026");

  await page.reload();
  await showsInterval(page, "m5");
  await expect.poll(bars).toBe(drawn(today, 5, [last]));
  await periodButton(page, "1Н").click();
  await expect(chart).toHaveAttribute("data-chart-interval", "m5");
  await expect.poll(bars).toBeGreaterThan(drawn(today, 5, [last]));

  await pickInterval(page, "m1");
  await expect(chart).toHaveAttribute("data-chart-interval", "m1");
  await togglePeer(page, "ALKB");
  await expect(chart).toHaveAttribute("data-chart-interval", "D");
  await inMenu(page, "interval", async (panel) => {
    await expect(panel.locator('[data-interval="m1"]')).toBeDisabled();
    await expect(panel.locator('[data-interval="W"]')).toBeEnabled();
  });
  await expect(page.getByTestId("chart-compare-daily")).toContainText("дневным ценам");
  await togglePeer(page, "ALKB");
  await expect(chart).toHaveAttribute("data-chart-interval", "m1");       // and the pick returns after it
});

for (const [market, says] of [
  [{ from: null, complete: false }, "Минутные данные ещё загружаются"],
  [{ from: "2026-10-13", complete: false }, "Минутные данные пока загружены с 13 окт. 2026"],
  [{ from: "2026-08-17", complete: true }, "По этой бумаге нет минутных данных. Выберите «1 час» или «День»."],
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
  await page.goto(`/chart/${TICKER}?type=candle&range=1w&iv=m5`);
  await expect(page.locator(".pc-state")).toContainText(says);
  await expect(page.locator(".ac-canvas")).toHaveCount(0);
  await pickInterval(page, "H");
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
    for (const [key, size] of [["m3", 3], ["m5", 5], ["m10", 10], ["m15", 15], ["m30", 30], ["H", 60], ["m1", 1]]) {
      await periodButton(page, range).click();
      await pickInterval(page, key);
      await expect(chart).toHaveAttribute("data-chart-interval", key);
      if (key !== "H") await expect(chart).toHaveAttribute("data-visible-bars", String(drawn(trades, size, days.slice(-1))));
    }
  }
  // One trade in all the stored days still draws, as candles and as a line.
  trades = trades.slice(-1);
  await page.goto("/chart/BECMP?type=candle&range=1w&iv=m5");
  const alone = String(drawn(trades, 5, days.slice(-1), { firstDay: days[1] }));
  await expect(chart).toHaveAttribute("data-visible-bars", alone);
  await page.goto("/chart/BECMP?type=line&range=1w&iv=m5");
  await expect(chart).toHaveAttribute("data-visible-bars", alone);
  expect(errors).toEqual([]);
});

test("the advanced chart fills a week with hours where minutes are not loaded", async ({ page }) => {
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
  await page.goto(`/chart/${TICKER}?type=candle&range=1w&iv=m5`);
  const bars = async () => Number(await page.locator(".ac-canvas").getAttribute("data-visible-bars"));
  await expect.poll(bars).toBeGreaterThan(drawn(today, 5, [last]) + 3 * 7);
  const note = page.getByTestId("chart-minute-note");
  await expect(note).toContainText("Дни без минутных данных показаны часовыми свечами.");
  await expect(note).not.toContainText("загружаются");
  await periodButton(page, "1Д").click();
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
  const range = page.getByTestId("chart-visible-range");
  const from = async () => String(await range.getAttribute("data-from"));
  await expect.poll(from).toBe(`${last}T10:00`);
  await expect(periodButton(page, "1Д")).toHaveAttribute("aria-pressed", "true");
  const note = page.getByTestId("chart-minute-note");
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
  await expect(page.getByTestId("candle-line")).toContainText(/\d\d\.10\.2026 \d\d:00–\d\d:00/);
  await page.screenshot({ path: testInfo.outputPath("uztlp-m1-hours.png") });
  await chart.focus();
  await page.keyboard.press("Home");
  await expect.poll(from).toBe(`${history.at(-15).date}T10:00`);
  // A read that failed is said, not covered with daily candles.
  down = true;
  await page.reload();
  await expect(page.locator(".pc-state")).toContainText("Не удалось загрузить бары");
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
    pick: (key) => pickInterval(page, key) };
}

test("the extended chart draws minutes on screen at any minute interval without waiting", async ({ page }) => {
  const { chart, trades, days, bars, pick } = await openStuck(page, (asked) => asked.at(-1) !== 1);
  await page.goto("/chart/UZNF?type=candle&range=auto&iv=m1");
  await expect.poll(bars).toBe(drawn(trades, 1, days.slice(-1)));
  // The view opened by itself had no period; an interval picked takes the one it is read at.
  for (const size of [5, 3, 10, 15, 30, 1]) {
    await pick(`m${size}`);
    await expect(chart).toHaveAttribute("data-chart-interval", `m${size}`);
    await expect.poll(bars).toBe(drawn(trades, size, days.slice(-1)));
    if (size !== 30) await expect(page.getByTestId("chart-loading-older")).toHaveCount(0);
  }
});

test("a view without a period opens a short morning with the traded day before it, «1Д» on the day alone", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-12-24T05:20:00Z"));        // 10:20 in Tashkent
  const history = weekdays("2026-12-24", 60).map((date) => ({ date, open: 6.4, high: 6.5, low: 6.3, close: 6.43, value: 1000 }));
  const trades = history.slice(-12).flatMap((p) => minuteTrades(p.date, p.date === "2026-12-24" ? [600, 604, 619] : every(4), 642));
  const { chart, bars } = await openStuck(page, () => false, { history, trades });
  const from = () => page.getByTestId("chart-visible-range").getAttribute("data-from");
  await page.goto("/chart/UZNF?type=candle&iv=m1&range=auto");
  await expect(chart).toHaveAttribute("data-chart-interval", "m1");
  await expect.poll(from).toBe("2026-12-23T10:00");
  await expect.poll(bars).toBe(drawn(trades, 1, ["2026-12-23", "2026-12-24"], { openDay: "2026-12-24" }));
  await expect(chart).toHaveAttribute("data-at-end", "true");
  await periodButton(page, "1Д").click();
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
  const state = page.locator(".pc-state");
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
  await periodButton(page, "1Д").click();
  await pickInterval(page, "m10");
  await expect(page.locator(".company-price-chart")).toHaveAttribute("data-chart-interval", "m10");
  await inMenu(page, "more", () => page.getByTestId("chart-expand").click());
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
  await page.goto(`/chart/${TICKER}?type=candle&iv=m5&range=1d`);
  const chart = page.locator(".ac-canvas"), range = page.getByTestId("chart-visible-range");
  const bars = async () => Number(await chart.getAttribute("data-visible-bars"));
  const from = async () => String(await range.getAttribute("data-from"));
  await expect.poll(from).toBe(`${history.at(-1).date}T10:00`);
  const opened = await bars();
  await expect(page.getByTestId("candle-line")).toContainText("15.10.2026");
  const week = periodButton(page, "1Н");

  for (const full of [false, true]) {
    if (full) {
      await page.getByTestId("chart-full").click();
      await expect(page.locator(".price-chart")).toHaveClass(/is-full/);
    }
    await week.click();
    await expect(week).toHaveAttribute("aria-pressed", "true");
    await expect.poll(bars).toBeGreaterThan(opened * 3);
    const box = await chart.boundingBox();
    const scrolled = await page.evaluate(() => window.scrollY), wide = await bars();
    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.4);
    await page.mouse.wheel(0, -300);
    await expect.poll(bars).toBeLessThan(wide);
    expect(await page.evaluate(() => window.scrollY)).toBe(scrolled);
    await expect(week).toHaveAttribute("aria-pressed", "false");                       // the zoom is the reader's own view
    await expect(chart).toHaveAttribute("data-at-end", "true");
    await expect(page.getByTestId("chart-hint")).toHaveCount(0);        // and no hint about Ctrl
    await chart.focus();
    await page.keyboard.press("Shift+ArrowLeft");
    await expect(chart).toHaveAttribute("data-at-end", "false");
    await page.getByTestId("chart-to-last").click();
    await expect(chart).toHaveAttribute("data-at-end", "true");
    await page.mouse.dblclick(box.x + box.width * 0.5, box.y + box.height * 0.4);
    await expect.poll(bars).toBe(wide);                                 // the period chosen last, whole again
    await expect(week).toHaveAttribute("aria-pressed", "true");
  }
});

// 24.12.2026, QZSM on M5: the indicators were counted as on, and nothing was drawn.
test("indicators are drawn from the candles on screen at an interval within the day", async ({ page }, testInfo) => {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const { chart, pick } = await openStuck(page, () => false);
  await page.goto("/chart/UZNF?type=candle&range=auto&iv=m5");
  await expect(chart).toHaveAttribute("data-chart-interval", "m5");
  const keys = ["sma20", "sma50", "ema20", "bb", "rsi", "macd", "stoch"];
  for (const key of keys) await toggleIndicator(page, key);
  const value = (key) => page.locator(`[data-chip="${key}"] b`);
  await expect(chart).toHaveAttribute("data-panes", "4");
  for (const interval of [null, "H", "m1", "D"]) {
    if (interval) await pick(interval);
    if (interval) await expect(chart).toHaveAttribute("data-chart-interval", interval);
    const box = await chart.boundingBox();
    await page.mouse.move(box.x + box.width * 0.5, box.y + 60);
    await page.mouse.move(box.x + box.width * 0.8, box.y + 70);
    for (const key of keys) await expect(value(key)).toHaveText(/^-?\d/);
    if (!interval) await page.screenshot({ path: testInfo.outputPath("indicators-m5.png"), fullPage: true });
  }
  expect(errors).toEqual([]);
});
