import { test, expect } from "@playwright/test";
import { every, minuteTrades, page as feedPage, weekdays } from "./intraday-feed.js";
import { MEMBER, signIn } from "./member.js";
import { inMenu, periodButton, pickInterval, pickRareType, pickTool as pick, pickType, togglePeer } from "./helpers/chart-controls.js";

// The tools a reader draws with on a price chart, on URTS as in the request.
const NOW = "2026-12-28T06:00:00Z";
const TODAY = "2026-12-28";
const SESSIONS = weekdays(TODAY, 40);
const TRADES = SESSIONS.flatMap((day, i) => minuteTrades(day, every(5, 600, 900), 4100 + (i % 9) * 15));
const SECURITY = { name: "URTS", company_name: "O'zbekiston RTB", security_type: "stock", last_price: 4200, close_price: 4200, industry: "Exchange" };
const history = weekdays(TODAY, 420).map((date, i) => {
  const close = 4200 + Math.sin(i / 11) * 300;
  return { date, open: close - 20, high: close + 45, low: close - 50, close, volume: 5000, value: 21_000_000 + (i % 13) * 1_000_000 };
});

test.use({ actionTimeout: 6000 });

test.beforeEach(async ({ page }) => {
  await signIn(page);
  await page.clock.setFixedTime(new Date(NOW));
});

async function mock(page, { adjustments = () => [], points = () => history } = {}) {
  const asked = [];
  await page.route("**/api/**", (route) => {
    const url = new URL(route.request().url()), path = url.pathname;
    if (!path.startsWith("/api/chart-drawings/")) asked.push(path);
    const json = (body) => route.fulfill({ json: body });
    if (path === "/api/auth/me") return json({ user: MEMBER });
    if (path === "/api/securities") return json({ ok: true, securities: { URTS: SECURITY, UZNF: { ...SECURITY, name: "UZNF", company_name: "UZNF" } } });
    if (path === "/api/market/stocks") return json({ stocks: ["URTS", "UZNF"].map((ticker) => ({ ticker, name: ticker, last_price: 4200, close_price: 4190, market_cap: 1e10, sector: "Exchange" })) });
    if (path.startsWith("/api/price-history/")) return json({ ok: true, as_of: TODAY, points: points(), adjustments: adjustments() });
    if (path.startsWith("/api/intraday/")) return json(feedPage(url.href, TODAY, TRADES));
    if (path === "/api/quotes/series") return json({ ok: true, series: { UZNF: history.map((bar) => [bar.date, bar.close * 1.1 + 40, bar.value]) } });
    if (path.endsWith("/metrics")) return json({ ok: true, quality: { candles_enabled: true } });
    if (path.endsWith("/info")) return json({ ok: true, security: SECURITY });
    return json({});
  });
  return asked;
}

const extended = (page) => page.locator(".ac-canvas");
const company = (page) => page.locator(".company-price-chart");
const stored = (page, ticker = "URTS") => page.evaluate((key) => JSON.parse(localStorage.getItem(key) || '{"items":[]}').items, `uz_chart_drawings:${ticker}`);
async function openChart(page, query = "type=candle&range=6m&iv=D", path = "/chart/URTS") {
  await page.goto(`${path}?${query}`);
  const chart = extended(page);
  await expect(chart).toHaveAttribute("data-visible-bars", /^\d+$/);
  await page.waitForTimeout(150);                          // the opening view has settled
  return chart;
}

const act = (page, name) => inMenu(page, "draw", async () => {
  if (!await page.getByTestId(`draw-${name}`).isVisible()) await page.getByTestId("draw-more").click();
  await page.getByTestId(`draw-${name}`).click();
});

/**
 * Presses at shares of the chart's width and height. Through the locator and not the bare
 * mouse: it brings the chart into the window and makes sure that the chart is what gets the
 * press. The mouse presses wherever it is sent, also below the window's edge.
 */
async function press(page, chart, ...spots) {
  for (const [x, y] of spots) {
    const box = await chart.boundingBox();
    await chart.click({ position: { x: box.width * x, y: box.height * y } });
  }
}
async function drag(page, chart, from, to, steps = 8) {
  await chart.scrollIntoViewIfNeeded();
  const box = await chart.boundingBox();
  await page.mouse.move(box.x + box.width * from[0], box.y + box.height * from[1]);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * to[0], box.y + box.height * to[1], { steps });
  await page.mouse.up();
}
const drawn = (chart, count) => expect(chart).toHaveAttribute("data-drawings", String(count));

test("every tool of the reference is placed on the extended chart", async ({ page }, testInfo) => {
  await mock(page);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const chart = await openChart(page);
  let count = 0;
  const place = async (tool, spots) => {
    await pick(page, tool);
    await expect(chart).toHaveAttribute("data-drawing-tool", tool);
    await press(page, chart, ...spots);
    await drawn(chart, count += 1);
    await expect(chart).not.toHaveAttribute("data-drawing-tool", /./);          // back to the cursor
    expect((await stored(page)).at(-1).tool).toBe(tool);
  };
  await place("trend", [[0.1, 0.3], [0.25, 0.2]]);
  await place("ray", [[0.1, 0.55], [0.2, 0.5]]);
  await place("extended", [[0.3, 0.6], [0.4, 0.55]]);
  await place("hline", [[0.5, 0.12]]);
  await place("vline", [[0.88, 0.4]]);
  await place("channel", [[0.3, 0.3], [0.42, 0.2], [0.36, 0.34]]);
  await place("rect", [[0.06, 0.62], [0.16, 0.7]]);
  await place("fib", [[0.45, 0.65], [0.56, 0.25]]);
  await place("xabcd", [[0.2, 0.7], [0.24, 0.4], [0.28, 0.55], [0.33, 0.42], [0.38, 0.72]]);
  await place("long", [[0.6, 0.45]]);
  await place("short", [[0.76, 0.45]]);

  await pick(page, "brush");
  await drag(page, chart, [0.6, 0.65], [0.72, 0.7], 20);
  await drawn(chart, count += 1);

  await pick(page, "text");
  await press(page, chart, [0.5, 0.72]);
  await page.getByTestId("drawing-text").fill("Уровень <b>поддержки</b>");
  await page.keyboard.press("Enter");
  await drawn(chart, count += 1);
  expect((await stored(page)).at(-1).text).toBe("Уровень <b>поддержки</b>");

  await inMenu(page, "draw", async (menu) => {
    await page.getByTestId("draw-more").click();
    await menu.getByRole("button", { name: "🚀" }).click();
  });
  await press(page, chart, [0.85, 0.2]);
  await drawn(chart, count += 1);

  // The ruler measures, and stays like the other tools do.
  await pick(page, "ruler");
  await press(page, chart, [0.62, 0.6], [0.8, 0.3]);
  await drawn(chart, count += 1);
  const status = page.getByTestId("drawing-status");
  await expect(status).toContainText(/\+[\d\s,]+ \(\+[\d,]+%\)/);
  await expect(status).toContainText(/\d+ (свеча|свечи|свечей)/);
  await page.locator(".pc-plot").screenshot({ path: testInfo.outputPath("tools-dark.png") });
  await page.evaluate(() => { for (const node of [document.documentElement, document.body]) node.dataset.theme = "light"; });
  await page.waitForTimeout(150);
  await page.getByTestId("chart-draw").click();
  await page.locator(".price-chart").screenshot({ path: testInfo.outputPath("tools-light.png") });
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("chart-menu-draw")).toHaveCount(0);
  expect(await stored(page)).toHaveLength(count);
  expect(errors).toEqual([]);
});

test("drawings outlive the interval, the period, the look and a reload, for their own security", async ({ page }) => {
  await mock(page);
  const chart = await openChart(page);
  await pick(page, "trend");
  await press(page, chart, [0.3, 0.3], [0.6, 0.5]);
  await pick(page, "fib");
  await press(page, chart, [0.4, 0.6], [0.7, 0.3]);
  await drawn(chart, 2);
  await expect(chart).toHaveAttribute("data-trend-points", "2");
  const kept = await stored(page);

  for (const key of ["W", "m5", "D"]) {
    await pickInterval(page, key);
    await expect(chart).toHaveAttribute("data-chart-interval", key);
    await drawn(chart, 2);
  }
  await periodButton(page, "1Г").click();
  await pickType(page, "line");
  await expect(chart).toHaveAttribute("data-chart-type", "line");
  await drawn(chart, 2);
  expect(await stored(page)).toEqual(kept);

  // A figure without a calendar has nowhere to hang them: they wait, and it says why.
  await pickRareType(page, "renko");
  await expect(chart).toHaveAttribute("data-chart-type", "renko");
  await expect(page.getByTestId("chart-draw")).toBeDisabled();
  await pickType(page, "line");
  await drawn(chart, 2);

  await page.reload();
  await drawn(chart, 2);
  expect(await stored(page)).toEqual(kept);
  await page.goto("/company/URTS");
  await drawn(company(page), 2);
  await page.goto("/chart/UZNF?type=candle&range=6m");
  await drawn(extended(page), 0);
});

test("a drawing is moved, reshaped, deleted, hidden, undone and done again", async ({ page }) => {
  await mock(page);
  const chart = await openChart(page);
  const selected = async () => (await chart.getAttribute("data-selected-drawing")) !== null;
  await pick(page, "trend");
  await press(page, chart, [0.3, 0.3], [0.6, 0.3]);
  expect(await selected()).toBe(true);
  const [before] = await stored(page);
  const from = await page.getByTestId("chart-visible-range").getAttribute("data-from");

  await drag(page, chart, [0.45, 0.3], [0.5, 0.45]);
  await expect.poll(async () => (await stored(page))[0].points[0].price).toBeLessThan(before.points[0].price);
  const [moved] = await stored(page);
  expect(moved.points[0].time).toBeGreaterThan(before.points[0].time);
  expect(moved.points[0].price - moved.points[1].price).toBeCloseTo(before.points[0].price - before.points[1].price, 4);
  // The press moved the line, not the history under it.
  expect(await page.getByTestId("chart-visible-range").getAttribute("data-from")).toBe(from);

  await drag(page, chart, [0.65, 0.45], [0.8, 0.2]);       // its right handle
  await expect.poll(async () => (await stored(page))[0].points[1].price).toBeGreaterThan(moved.points[1].price);
  expect((await stored(page))[0].points[0]).toEqual(moved.points[0]);

  await page.keyboard.press("Control+z");
  await page.keyboard.press("Control+z");
  expect((await stored(page))[0].points).toEqual(before.points);
  await page.keyboard.press("Control+Shift+z");
  expect((await stored(page))[0].points).toEqual(moved.points);

  await press(page, chart, [0.5, 0.45]);
  await expect(chart).toHaveAttribute("data-selected-drawing", /./);
  await page.keyboard.press("Delete");
  await drawn(chart, 0);
  await act(page, "undo");
  await drawn(chart, 1);
  await act(page, "redo");
  await drawn(chart, 0);
  await act(page, "undo");

  await act(page, "hide");
  await expect(chart).toHaveAttribute("data-drawings-hidden", "true");
  await press(page, chart, [0.5, 0.45]);
  expect(await selected()).toBe(false);
  await act(page, "hide");
  await press(page, chart, [0.5, 0.45]);
  await page.getByTestId("drawing-status").getByRole("button", { name: "Удалить" }).click();
  await drawn(chart, 0);
  await act(page, "undo");

  await act(page, "clear");
  await drawn(chart, 0);
  expect(await stored(page)).toEqual([]);
  await page.getByTestId("drawing-status").getByRole("button", { name: "Вернуть" }).click();
  await drawn(chart, 1);
});

test("text is edited in place, and typing in it never deletes a drawing", async ({ page }) => {
  await mock(page);
  const chart = await openChart(page);
  await pick(page, "text");
  await press(page, chart, [0.4, 0.3]);
  await page.keyboard.type("цель");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Enter");
  await drawn(chart, 1);
  await page.getByTestId("drawing-status").getByRole("button", { name: "Изменить" }).click();
  await expect(page.getByTestId("drawing-text")).toHaveValue("цел");
  await page.getByTestId("drawing-text").fill("уровень");
  await page.keyboard.press("Enter");
  expect((await stored(page))[0].text).toBe("уровень");
  await pick(page, "text");
  await press(page, chart, [0.6, 0.3]);
  await page.keyboard.type("нет");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("drawing-text")).toHaveCount(0);
  await drawn(chart, 1);
});

test("the magnet puts a point on the candle", async ({ page }) => {
  await mock(page);
  const chart = await openChart(page);
  const lines = async () => {
    for (const y of [0.2, 0.3, 0.4, 0.5, 0.6]) {
      await pick(page, "hline");
      await press(page, chart, [0.5, y]);
    }
    return (await stored(page)).slice(-5).map(({ points: [{ time, price }] }) => {
      const bar = history.find((one) => one.date === new Date(time * 1000).toISOString().slice(0, 10));
      return [bar.open, bar.high, bar.low, bar.close].some((value) => Math.abs(value - price) < 1e-4);
    });
  };
  // A line goes where it is put; with the magnet, onto the candle where one is near.
  expect(await lines()).toEqual([false, false, false, false, false]);
  await act(page, "clear");
  await act(page, "magnet");
  const caught = await lines();
  expect(caught).toContain(true);
  expect(caught).toContain(false);
  await page.reload();
  await inMenu(page, "draw", async () => {
    await page.getByTestId("draw-more").click();
    await expect(page.getByTestId("draw-magnet")).toHaveAttribute("aria-pressed", "true");
  });
});

test("drawing asks the server for nothing but to keep it, and leaves the view and the gestures as they were", async ({ page }) => {
  const asked = await mock(page);
  const chart = await openChart(page);
  const range = page.getByTestId("chart-visible-range");
  const bars = async () => Number(await chart.getAttribute("data-visible-bars"));
  const box = await chart.boundingBox();
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.3);
  await page.mouse.wheel(0, -240);
  await page.waitForTimeout(200);
  await expect.poll(() => asked.includes("/api/quotes/series")).toBe(true);   // the small charts of the lists load on their own
  const [from, to, count, requests] = [await range.getAttribute("data-from"), await range.getAttribute("data-to"), await bars(), asked.length];

  await pick(page, "trend");
  await drag(page, chart, [0.3, 0.3], [0.6, 0.5]);         // pressed, pulled and let go is a line too
  await drawn(chart, 1);
  await pick(page, "brush");
  await drag(page, chart, [0.3, 0.6], [0.5, 0.65], 12);
  await drawn(chart, 2);
  expect([await range.getAttribute("data-from"), await range.getAttribute("data-to"), await bars()]).toEqual([from, to, count]);
  expect(asked.slice(requests)).toEqual([]);

  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.12);
  await page.mouse.wheel(0, 240);
  await expect.poll(bars).toBeGreaterThan(count);
  const before = await range.getAttribute("data-from");
  await drag(page, chart, [0.4, 0.12], [0.7, 0.12]);
  await expect.poll(() => range.getAttribute("data-from")).not.toBe(before);
  expect((await stored(page))).toHaveLength(2);
});

test("Esc gives up the draft, then the selection, and only then full screen", async ({ page }) => {
  await page.addInitScript(() => { Element.prototype.requestFullscreen = () => Promise.reject(new Error("unavailable")); });
  await mock(page);
  const chart = await openChart(page);
  const shell = page.locator(".price-chart");
  await page.getByTestId("chart-full").click();
  await expect(shell).toHaveClass(/is-full/);
  await pick(page, "hline");
  await press(page, chart, [0.4, 0.3]);
  await pick(page, "trend");
  await press(page, chart, [0.3, 0.5]);
  await expect(chart).toHaveAttribute("data-trend-points", "1");
  await page.keyboard.press("Escape");
  await expect(chart).toHaveAttribute("data-trend-points", "0");
  await expect(chart).not.toHaveAttribute("data-drawing-tool", /./);
  await expect(shell).toHaveClass(/is-full/);
  await press(page, chart, [0.6, 0.3]);
  await expect(chart).toHaveAttribute("data-selected-drawing", /./);
  await page.keyboard.press("Escape");
  await expect(chart).not.toHaveAttribute("data-selected-drawing", /./);
  await expect(shell).toHaveClass(/is-full/);
  // An open list of tools closes first as well, and stays inside the shell.
  await page.getByTestId("chart-draw").click();
  await expect(shell.getByTestId("draw-tool-ray")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("draw-tool-ray")).toHaveCount(0);
  await expect(shell).toHaveClass(/is-full/);
  await page.keyboard.press("Escape");
  await expect(shell).not.toHaveClass(/is-full/);
});

test("the company chart opens the same tools, compares and draws, and shares what is drawn", async ({ page }, testInfo) => {
  await mock(page);
  await page.goto("/company/URTS");
  const chart = company(page);
  await expect(chart).toBeVisible();
  await pick(page, "rect");
  await press(page, chart, [0.3, 0.3], [0.5, 0.5]);
  await drawn(chart, 1);
  await page.locator(".price-chart").screenshot({ path: testInfo.outputPath("company-tools.png") });

  // On the percent axis of a comparison the stored price is still in сум.
  await togglePeer(page, "UZNF");
  await expect(chart).toHaveAttribute("data-series", /cmp:UZNF/);
  await pick(page, "trend");
  await expect(chart).toHaveAttribute("data-drawing-tool", "trend");
  await press(page, chart, [0.3, 0.4]);
  await expect(chart).toHaveAttribute("data-trend-points", "1");
  await press(page, chart, [0.6, 0.5]);
  await expect(chart).toHaveAttribute("data-trend-points", "2");
  for (const { price } of (await stored(page)).at(-1).points) {
    expect(price).toBeGreaterThan(3000);
    expect(price).toBeLessThan(6000);
  }

  await page.goto("/chart/URTS?type=candle&range=6m");
  await drawn(extended(page), 2);
});

test("«История цен» knows the split and moves a drawing made before it once", async ({ page }) => {
  let split = false;
  const half = history.map((bar) => ({ ...bar, open: bar.open / 5, high: bar.high / 5, low: bar.low / 5, close: bar.close / 5 }));
  await mock(page, { points: () => (split ? half : history), adjustments: () => (split ? [{ ex_date: "2026-12-28", ratio: 5, factor: 0.2, kind: "split" }] : []) });
  const chart = await openChart(page);
  await pick(page, "hline");
  await press(page, chart, [0.5, 0.35]);
  const [{ points: [{ price }] }] = await stored(page);
  split = true;
  await page.goto("/company/URTS?tab=history");
  await page.getByRole("tab", { name: /История цен/ }).or(page.getByRole("button", { name: /История цен/ })).first().click();
  await drawn(company(page), 1);
  await expect.poll(async () => (await stored(page))[0].points[0].price).toBeCloseTo(price / 5, 6);
  await page.reload();
  await drawn(extended(page).or(company(page)), 1);
  await page.waitForTimeout(200);
  expect((await stored(page))[0].points[0].price).toBeCloseTo(price / 5, 6);
});

for (const [name, viewport, theme] of [["390px", { width: 390, height: 844 }, "dark"], ["landscape", { width: 780, height: 360 }, "light"]]) {
  test.describe(name, () => {
    test.use({ viewport, hasTouch: true, isMobile: true });
    test(`the tools open from one button and work with a finger (${name}, ${theme})`, async ({ page }, testInfo) => {
      await page.addInitScript((value) => localStorage.setItem("uz_stock_analyzer_theme", value), theme);
      await mock(page);
      const chart = await openChart(page);
      const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
      const tapTool = async (tool) => {
        await page.getByTestId("chart-draw").tap();
        const menu = page.getByTestId("chart-menu-draw");
        await expect(menu).toBeVisible();
        for (const button of await menu.locator("button:visible").all()) {
          const box = await button.boundingBox();
          expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(40);
        }
        expect(await noOverflow()).toBe(true);
        await page.getByTestId(`draw-tool-${tool}`).tap();
        await expect(menu).toHaveCount(0);
      };
      await tapTool("trend");
      await chart.evaluate((node) => node.scrollIntoView({ block: "center", behavior: "instant" }));
      const spot = async (x, y) => { const box = await chart.boundingBox(); return [box.x + box.width * x, box.y + box.height * y]; };
      await page.touchscreen.tap(...await spot(0.2, 0.3));
      await expect(chart).toHaveAttribute("data-trend-points", "1");
      await page.touchscreen.tap(...await spot(0.6, 0.5));
      await expect(chart).toHaveAttribute("data-trend-points", "2");
      await drawn(chart, 1);
      await page.touchscreen.tap(...await spot(0.7, 0.15));
      await expect(chart).not.toHaveAttribute("data-selected-drawing", /./);
      await page.touchscreen.tap(...await spot(0.4, 0.4));
      await expect(chart).toHaveAttribute("data-selected-drawing", /./);
      for (const button of await page.getByTestId("drawing-status").getByRole("button").all()) {
        const box = await button.boundingBox();
        expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(40);
        expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
      }
      await page.screenshot({ path: testInfo.outputPath(`tools-${name}.png`) });
      await page.getByTestId("drawing-status").getByRole("button", { name: "Удалить" }).tap();
      await drawn(chart, 0);
      expect(await noOverflow()).toBe(true);

      await page.goto("/company/URTS");
      const card = company(page);
      await expect(card).toBeVisible();
      await tapTool("rect");
      await card.scrollIntoViewIfNeeded();
      const box = await card.boundingBox();
      await page.touchscreen.tap(box.x + box.width * 0.2, box.y + box.height * 0.3);
      await page.touchscreen.tap(box.x + box.width * 0.6, box.y + box.height * 0.5);
      await drawn(card, 1);
      expect(await noOverflow()).toBe(true);
      await page.locator(".price-chart").screenshot({ path: testInfo.outputPath(`company-${name}.png`) });
    });
  });
}
