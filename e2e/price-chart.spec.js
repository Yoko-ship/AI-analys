// The price chart of the company page and of /chart, rule by rule of docs/chart-backtest/tz-chart.md.
import { test, expect } from "@playwright/test";
import { volumeBand } from "./intraday-feed.js";
import { pickType } from "./helpers/chart-controls.js";
import { HISTORY, mockPriceChart } from "./helpers/price-chart.js";

const SCREENS = [["company", "/company/UZTL"], ["page", "/chart/UZTL"]];
const PERIODS = ["1d", "1w", "1m", "3m", "6m", "ytd", "1y", "3y", "5y", "max"];
const INTERVALS = ["m1", "m3", "m5", "m10", "m15", "m30", "H", "D", "W", "M"];
const canvas = (page) => page.locator(".company-price-chart, .ac-canvas").first();
const period = (page, key) => page.locator(`[data-period="${key}"]`);
const menu = (page, id) => page.getByTestId(`chart-${id}`);
const fits = (page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);

async function open(page, path = "/company/UZTL", options) {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await mockPriceChart(page, options);
  await page.goto(path);
  await expect(canvas(page)).toBeVisible();
  await settled(page);
  return errors;
}
/** The chart has finished drawing itself: nothing of it is behind the curtain. */
const settled = (page) => expect(page.locator(".lw-canvas[data-revealing]")).toHaveCount(0);
async function pickInterval(page, key) {
  await menu(page, "interval").click();
  await page.locator(`[data-interval="${key}"]`).click();
  await expect(page.getByTestId("chart-menu-interval")).toHaveCount(0);
}

for (const [name, path] of SCREENS) {
  test(`${name}: a year that grew many times opens on the logarithmic scale, and «Обычная» stays`, async ({ page }) => {
    const errors = await open(page, path);
    const chart = canvas(page), note = page.getByTestId("chart-scale-note");
    await expect(chart).toHaveAttribute("data-scale", "log");
    await expect(note).toContainText(/Рост в \d+ раз.*: включена логарифмическая шкала/);
    await note.getByRole("button", { name: "Обычная" }).click();
    await expect(chart).toHaveAttribute("data-scale", "normal");
    for (const key of ["3m", "max", "1y"]) {
      await period(page, key).click();
      await expect(period(page, key)).toHaveAttribute("aria-pressed", "true");
      await expect(chart).toHaveAttribute("data-scale", "normal");
    }
    await menu(page, "more").click();
    await page.getByTestId("chart-log").click();
    await expect(chart).toHaveAttribute("data-scale", "log");
    expect(errors).toEqual([]);
  });

  test(`${name}: volume is drawn at once, indicators open in panes and the price scale alone is logarithmic`, async ({ page }) => {
    await open(page, path);
    const chart = canvas(page);
    await expect(chart).toHaveAttribute("data-series", /volume/);
    await menu(page, "indicators").click();
    for (const key of ["sma20", "sma50", "ema20", "bb", "rsi", "macd", "stoch"]) await page.locator(`[data-indicator="${key}"]`).click();
    await page.keyboard.press("Escape");
    await expect(menu(page, "indicators")).toContainText("8");
    await expect(chart).toHaveAttribute("data-panes", "4");
    await expect(page.locator(".lw-canvas-surface[data-scales], .lw-canvas [data-scales]").first()).toHaveAttribute("data-scales", "log,normal,normal,normal");
    await page.reload();
    await expect(chart).toHaveAttribute("data-panes", "4");
  });

  test(`${name}: full screen in place holds three panes without a page scroll; Esc returns`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await open(page, path, { profile: { drawings: {}, indicators: ["volume", "rsi", "macd", "stoch"], calls: [] } });
    const url = page.url(), chart = canvas(page);
    await expect(chart).toHaveAttribute("data-panes", "4");
    await menu(page, "full").click();
    await expect(page.locator("body")).toHaveClass(/chart-fullscreen/);
    const box = () => page.locator(".price-chart.is-full").evaluate((el) => {
      const own = el.getBoundingClientRect(), last = el.querySelector(".pc-periods").getBoundingClientRect();
      return { inside: last.bottom <= innerHeight + 1 && own.height <= innerHeight + 1, scrolls: el.scrollHeight > el.clientHeight + 1 };
    });
    await expect.poll(box).toEqual({ inside: true, scrolls: false });
    expect(page.url()).toBe(url);
    for (const spot of [[20, 8], [640, 8], [1260, 715]]) expect(await page.evaluate(([x, y]) => Boolean(document.elementFromPoint(x, y)?.closest(".price-chart")), spot)).toBe(true);
    await page.getByTestId("chart-lists-toggle").click();
    await expect(page.getByTestId("chart-lists")).toBeVisible();
    await menu(page, "interval").click();
    await page.keyboard.press("Escape");                                       // the menu first, the screen after it
    await expect(page.getByTestId("chart-menu-interval")).toHaveCount(0);
    await expect(page.locator(".price-chart.is-full")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator(".price-chart.is-full")).toHaveCount(0);
  });
}

test("3.5 times the turnover is 3.5 times the column", async ({ page }, testInfo) => {
  await mockPriceChart(page);
  const points = HISTORY.HMKB.slice(-40).map((point, i) => ({ ...point, value: i === 25 ? 3.5e6 : 1e6 }));
  await page.route("**/api/price-history/HMKB?*", (route) => route.fulfill({ json: { ok: true, points } }));
  await page.goto("/company/HMKB");
  await pickType(page, "candle");                          // the fill under a line would tint the columns
  await expect(canvas(page)).toHaveAttribute("data-series", /volume/);
  await settled(page);
  await page.mouse.move(5, 5);
  await page.locator(".price-chart").screenshot({ path: testInfo.outputPath("volume.png") });
  await expect.poll(async () => { const { column, band } = await volumeBand(canvas(page)); return Math.abs((1 - band) / column - 3.5); }).toBeLessThan(0.12);
});

test("the return under a period is the change the chart draws for it", async ({ page }) => {
  await open(page);
  const range = page.getByTestId("chart-visible-range");
  for (const key of PERIODS) {
    if (await period(page, key).getAttribute("aria-disabled")) continue;
    await period(page, key).click();
    await expect(period(page, key)).toHaveAttribute("aria-pressed", "true");
    await settled(page);
    const value = await period(page, key).getAttribute("data-value");
    if (value == null) { await expect(period(page, key).locator("b")).toHaveText("—"); continue; }
    await expect.poll(async () => {
      const text = (await range.textContent()).match(/([+−-][\d\s ]+(?:,\d+)?)%/)?.[1].replace(/[\s ]/g, "").replace("−", "-").replace(",", ".");
      return Math.abs(Number(text) - Number(value));
    }, { message: key }).toBeLessThan(0.06);
  }
});

test("every pair of period and interval shows more than one candle, with a word when one adjusts the other", async ({ page }) => {
  test.setTimeout(240_000);                                                     // a hundred pairs
  await open(page);
  const chart = canvas(page), hint = page.getByTestId("chart-hint");
  await period(page, "1d").click();
  await expect(chart).toHaveAttribute("data-chart-interval", "m5");
  await expect(hint).toBeVisible();
  await period(page, "3m").click();
  await expect(chart).toHaveAttribute("data-chart-interval", "D");
  await period(page, "1w").click();
  await expect(chart).toHaveAttribute("data-chart-interval", "m30");
  await pickInterval(page, "W");
  await expect(period(page, "1y")).toHaveAttribute("aria-pressed", "true");
  for (const interval of INTERVALS) for (const key of PERIODS) {
    await pickInterval(page, interval);
    await period(page, key).click();
    await expect.poll(async () => Number(await chart.getAttribute("data-visible-bars")), { message: `${interval} ${key}` }).toBeGreaterThan(1);
  }
});

test("five quick presses on the periods leave the last one, whole", async ({ page }) => {
  await open(page);
  for (const key of ["1d", "3m", "1w", "max", "6m"]) await period(page, key).click({ delay: 0 });
  await expect(period(page, "6m")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator('[data-period][aria-pressed="true"]')).toHaveCount(1);
  await settled(page);
  await expect(canvas(page)).toHaveAttribute("data-chart-interval", "D");
  await expect.poll(async () => Number(await canvas(page).getAttribute("data-visible-bars"))).toBeGreaterThan(110);
});

test("a press finishes the opening at once, and reduced motion has none", async ({ page, browser }) => {
  await mockPriceChart(page);
  await page.goto("/company/UZTL");
  const moving = page.locator(".lw-canvas[data-revealing]");
  await expect(moving).toHaveCount(1);
  await page.locator(".lw-canvas").first().dispatchEvent("pointerdown", { pointerId: 1, pointerType: "mouse", button: 0 });
  expect(await moving.count()).toBe(0);
  const still = await browser.newContext({ reducedMotion: "reduce" });
  const calm = await still.newPage();
  await calm.addInitScript(() => {
    window.seen = 0;
    new MutationObserver(() => { window.seen += document.querySelectorAll("[data-revealing]").length; }).observe(document, { subtree: true, childList: true, attributes: true });
  });
  await mockPriceChart(calm);
  await calm.goto(new URL("/company/UZTL", page.url()).href);
  await expect(canvas(calm)).toBeVisible();
  await calm.waitForTimeout(400);
  expect(await calm.evaluate(() => window.seen)).toBe(0);
  await still.close();
});

test("a drag begun on the part not drawn yet moves the chart", async ({ page }) => {
  await open(page, "/chart/UZTL");
  await settled(page);
  const range = page.getByTestId("chart-visible-range"), from = await range.getAttribute("data-from");
  const box = await canvas(page).boundingBox(), y = box.y + box.height * 0.3;
  await menu(page, "type").click();
  await page.mouse.move(box.x + box.width * 0.6, y);
  await page.evaluate(() => addEventListener("pointerdown", () => { window.pressedWhile = document.querySelectorAll(".lw-canvas[data-revealing]").length; }, { capture: true, once: true }));
  await page.locator('[data-type="candle"]').evaluate((button) => new Promise((resolve) => {
    new MutationObserver((_, seen) => { if (document.querySelector(".lw-canvas[data-revealing]")) { seen.disconnect(); resolve(); } })
      .observe(document.body, { subtree: true, attributes: true, attributeFilter: ["data-revealing"] });
    button.click();
  }));
  await page.mouse.down();
  expect(await page.evaluate(() => window.pressedWhile)).toBe(1);
  await page.mouse.move(box.x + box.width * 0.85, y, { steps: 6 });
  await page.mouse.up();
  await expect.poll(() => range.getAttribute("data-from")).not.toBe(from);
});

for (const [name, path] of SCREENS) {
  test(`${name}: another width or height shows the same candles`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, path, { events: false });
    const range = page.getByTestId("chart-visible-range");
    // Full screen has no line with the dates; there the count and the end speak for them.
    const shown = async (dates = true) => {
      await settled(page);
      await page.waitForTimeout(300);
      return [await canvas(page).getAttribute("data-visible-bars"), await canvas(page).getAttribute("data-at-end"),
        ...(dates ? [await range.getAttribute("data-from"), await range.getAttribute("data-to")] : [])];
    };
    const through = async (what) => {
      const before = await shown();
      for (const width of [1000, 1300, 700, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        expect.soft(await shown(), `${what}: ${width}`).toEqual(before);
      }
      await page.getByTestId("chart-full").click();
      expect.soft(await shown(false), `${what}: full screen`).toEqual(before.slice(0, 2));
      await page.getByTestId("chart-full").click();
      expect.soft(await shown(), `${what}: back from full screen`).toEqual(before);
    };
    await through("a year");
    await expect(page.getByRole("button", { name: "Сбросить" })).toHaveCount(0);        // nobody has moved it
    await period(page, "max").click();
    await through("the whole history");
    await period(page, "1y").click();
    const box = await canvas(page).boundingBox(), y = box.y + box.height * 0.4;
    await page.mouse.move(box.x + box.width * 0.5, y);
    await page.mouse.move(box.x + box.width * 0.4, y);
    await page.mouse.wheel(0, -300);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.7, y, { steps: 6 });
    await page.mouse.up();
    await page.mouse.move(5, 5);
    await through("a view of the reader's own");
  });
}

test("a long view leaves room in pixels after its last candle", async ({ page }) => {
  await open(page, "/chart/UZTL", { events: false });
  await period(page, "max").click();
  await settled(page);
  // The point that beats on the last price stands where that candle is.
  const room = () => page.evaluate(() => document.querySelector(".lw-canvas-surface tr td:nth-child(2)").clientWidth - parseFloat(document.querySelector(".lw-pulse").style.left));
  await expect.poll(room).toBeGreaterThan(28);
  expect(await room()).toBeLessThan(60);
});

test("one menu at a time: another button, a press outside and Esc close it", async ({ page }) => {
  await open(page);
  const panels = page.locator('[data-testid^="chart-menu-"]');
  for (const id of ["interval", "type", "indicators", "draw", "compare", "more"]) {
    await menu(page, id).click();
    await expect(panels).toHaveCount(1);
    await expect(page.getByTestId(`chart-menu-${id}`)).toBeVisible();
  }
  await page.mouse.click(5, 300);
  await expect(panels).toHaveCount(0);
  await menu(page, "type").focus();
  await page.keyboard.press("Enter");
  await expect(panels).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(panels).toHaveCount(0);
  await expect(menu(page, "type")).toBeFocused();
});

test("the keyboard reaches every button of the chart, and Esc closes the topmost thing open", async ({ page }) => {
  await mockPriceChart(page, { events: false });
  await page.goto("/company/UZTL");
  await settled(page);
  await page.getByTestId("chart-interval").focus();
  const reached = new Set();
  for (let i = 0; i < 40; i += 1) {
    reached.add(await page.evaluate(() => { const el = document.activeElement; return el.dataset.testid || (el.dataset.period && `period:${el.dataset.period}`) || el.className; }));
    await page.keyboard.press("Tab");
  }
  for (const id of ["interval", "type", "indicators", "draw", "compare", "more", "full"]) expect([...reached], id).toContain(`chart-${id}`);
  for (const key of PERIODS) expect([...reached], key).toContain(`period:${key}`);
  expect([...reached].some((one) => /company-price-chart/.test(one)), "the chart itself").toBe(true);

  await page.getByTestId("chart-full").focus();
  await page.keyboard.press("Enter");
  const shell = page.getByTestId("price-chart"), menu = page.getByTestId("chart-menu-draw");
  await expect(shell).toHaveClass(/is-full/);
  await page.getByTestId("chart-draw").focus();
  await page.keyboard.press("Enter");
  await expect(menu).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(page.getByTestId("chart-draw")).toBeFocused();
  await expect(shell).toHaveClass(/is-full/);
  await page.keyboard.press("Escape");
  await expect(shell).not.toHaveClass(/is-full/);
});

test("no price below zero is written on the ordinary scale", async ({ page }) => {
  await page.addInitScript(() => {
    window.drawn = new Set();
    const write = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (text, ...rest) { window.drawn.add(String(text)); return write.call(this, text, ...rest); };
  });
  await open(page);
  await page.getByTestId("chart-scale-note").getByRole("button", { name: "Обычная" }).click();
  await expect(canvas(page)).toHaveAttribute("data-scale", "normal");
  await page.waitForTimeout(400);
  const written = await page.evaluate(() => [...window.drawn]);
  expect(written.length).toBeGreaterThan(5);
  expect(written.filter((text) => /^[-−–]\d/.test(text))).toEqual([]);
});

test("an open menu lies over the figures beside the chart", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await open(page);
  await menu(page, "more").click();
  await page.getByTestId("chart-patterns").click();
  const under = await page.evaluate(() => {
    const panel = document.querySelector(".pc-menu"), box = panel.getBoundingClientRect(), missed = [];
    for (let x = box.left + 8; x < box.right - 8; x += 12) for (let y = box.top + 8; y < Math.min(innerHeight, box.bottom) - 8; y += 3) {
      const top = document.elementFromPoint(x, y);
      if (!panel.contains(top)) missed.push(top?.className);
    }
    return [...new Set(missed)];
  });
  expect(under).toEqual([]);
});

test("a new choice takes away what the last one said", async ({ page }) => {
  await open(page);
  await period(page, "1w").click();
  await expect(page.getByTestId("chart-hint")).toContainText("30 минут");
  await pickInterval(page, "W");
  await expect(page.getByTestId("chart-hint")).toHaveCount(0, { timeout: 1000 });
});

test("in Uzbek the axis and the crosshair name Uzbek months", async ({ page }) => {
  await page.addInitScript(() => {
    window.drawn = new Set();
    const write = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (text, ...rest) { window.drawn.add(String(text)); return write.call(this, text, ...rest); };
  });
  await open(page, "/uz/chart/UZTL", { language: "uz", events: false });
  const box = await canvas(page).boundingBox();
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.4);
  await page.waitForTimeout(200);
  const words = await page.evaluate(() => [...window.drawn].filter((text) => /\p{L}/u.test(text)));
  expect(words.some((text) => /(yan|fev|mart|apr|may|iyun|iyul|avg|sen|okt|noy|dek)/.test(text)), words.join()).toBe(true);
  expect(words.filter((text) => /\p{Script=Cyrillic}/u.test(text))).toEqual([]);
});

test("up to three securities are compared, found by ticker or name, without volume or the logarithm", async ({ page }) => {
  await open(page);
  await menu(page, "compare").click();
  const search = page.getByTestId("chart-compare-search");
  for (const [text, ticker] of [["hamkor", "HMKB"], ["uzmk", "UZMK"], ["qizil", "KSCM"]]) {
    await search.fill(text);
    await page.locator(`[data-peer="${ticker}"]`).click();
  }
  await search.fill("urts");
  await page.locator('[data-peer="URTS"]').click();
  await expect(page.getByTestId("chart-hint")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu(page, "compare")).toContainText("3");
  await expect(canvas(page)).toHaveAttribute("data-scale", "percent");
  await expect(canvas(page)).not.toHaveAttribute("data-series", /volume/);
  await expect(page.getByTestId("chart-scale-note")).toHaveCount(0);
});

test("the badges of reports leave the chart on minutes", async ({ page }) => {
  await open(page);
  await expect(page.locator(".chart-event-badge").first()).toBeVisible();
  const boxes = await page.locator(".chart-event-badge").evaluateAll((all) => all.map((el) => el.getBoundingClientRect()).map(({ left, right, top, bottom }) => ({ left, right, top, bottom })));
  boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => expect(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top).toBe(true)));
  await period(page, "1d").click();
  await expect(canvas(page)).toHaveAttribute("data-chart-interval", "m5");
  await expect(page.locator(".chart-event-badge")).toHaveCount(0);
});

const SPOTS = { trend: [[0.2, 0.3], [0.5, 0.45]], ray: [[0.2, 0.3], [0.5, 0.45]], hline: [[0.5, 0.35]], vline: [[0.5, 0.35]], channel: [[0.2, 0.3], [0.5, 0.35], [0.4, 0.5]], fib: [[0.2, 0.5], [0.5, 0.25]], rect: [[0.3, 0.25], [0.5, 0.45]], ruler: [[0.3, 0.25], [0.5, 0.45]] };
for (const touch of [false, true]) {
  test(`each of the ten tools is placed, moved, recoloured and removed (${touch ? "finger" : "mouse"})`, async ({ browser, baseURL }) => {
    test.setTimeout(90_000);
    const context = await browser.newContext({ baseURL, viewport: touch ? { width: 390, height: 844 } : { width: 1280, height: 900 }, hasTouch: touch, isMobile: touch, reducedMotion: "reduce" });
    const page = await context.newPage();
    const profile = { drawings: {}, indicators: ["volume"], calls: [] };
    await open(page, "/company/HMKB", { profile });
    const chart = canvas(page);
    const at = async ([x, y]) => { const box = await chart.boundingBox(); return { x: box.width * x, y: box.height * y }; };
    const press = async (spot) => (touch ? chart.tap({ position: await at(spot) }) : chart.click({ position: await at(spot) }));
    const point = async (spot) => { const box = await chart.boundingBox(), own = await at(spot); return { x: box.x + own.x, y: box.y + own.y }; };
    const drag = async (from, to) => {
      await chart.scrollIntoViewIfNeeded();
      const a = await point(from), b = await point(to);
      if (!touch) { await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move(b.x, b.y, { steps: 6 }); await page.mouse.up(); return; }
      const cdp = await context.newCDPSession(page), step = (type, p) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: p ? [p] : [] });
      await step("touchStart", a);
      for (let i = 1; i <= 6; i += 1) await step("touchMove", { x: a.x + ((b.x - a.x) * i) / 6, y: a.y + ((b.y - a.y) * i) / 6 });
      await step("touchEnd");
    };
    const stored = async () => profile.drawings.HMKB?.items || [];
    for (const tool of ["trend", "ray", "hline", "vline", "channel", "fib", "rect", "ruler", "brush", "text"]) {
      await menu(page, "draw").click();
      await page.getByTestId(`draw-tool-${tool}`).click();
      if (tool === "brush") await drag([0.2, 0.3], [0.5, 0.45]);
      else if (tool === "text") { await press([0.5, 0.35]); await page.getByTestId("drawing-text").fill("Заметка"); await page.keyboard.press("Enter"); }
      else for (const spot of SPOTS[tool]) await press(spot);
      await expect(chart, tool).toHaveAttribute("data-drawings", "1");
      await expect.poll(async () => (await stored())[0]?.tool).toBe(tool);
      const [placed] = await stored();
      if (!(await chart.getAttribute("data-selected-drawing"))) await press(tool === "brush" ? [0.35, 0.375] : SPOTS[tool]?.at(-1) || [0.5, 0.35]);
      await expect(chart, `${tool} selected`).toHaveAttribute("data-selected-drawing", /./);
      const colors = page.locator(".cdt-color");
      await expect(colors).toHaveCount(5);
      const wanted = await colors.nth(3).getAttribute("data-color");
      await colors.nth(3).click();
      await expect.poll(async () => (await stored())[0].color, tool).toBe(wanted);
      const from = tool === "brush" || tool === "trend" || tool === "ray" ? [0.35, 0.375] : SPOTS[tool]?.[0] || [0.5, 0.35];
      await drag(from, [from[0] + 0.12, from[1] + 0.1]);
      await expect.poll(async () => JSON.stringify((await stored())[0].points), `${tool} moved`).not.toBe(JSON.stringify(placed.points));
      await page.keyboard.press("Delete");
      await expect(chart, `${tool} removed`).toHaveAttribute("data-drawings", "0");
      await expect.poll(stored).toEqual([]);
    }
    // Two points in one movement, for a channel its first two; the third press gives the width.
    await menu(page, "draw").click();
    await page.getByTestId("draw-tool-channel").click();
    await drag([0.2, 0.3], [0.5, 0.35]);
    await press([0.4, 0.5]);
    await expect.poll(async () => (await stored())[0]?.points.length).toBe(3);
    // Delete belongs to the drawing selected wherever in the chart the focus is; so does Esc.
    await expect(chart).toHaveAttribute("data-selected-drawing", /./);
    await period(page, "6m").click();
    await page.keyboard.press("Delete");
    await expect(chart).toHaveAttribute("data-drawings", "0");
    await context.close();
  });
}

test("a drawing stays at its day and price through interval, scale and a reload, and the server keeps it", async ({ page }) => {
  const profile = { drawings: {}, indicators: [], calls: [] };
  await open(page, "/company/UZTL", { profile });
  const chart = canvas(page);
  await menu(page, "draw").click();
  await page.getByTestId("draw-tool-hline").click();
  const box = await chart.boundingBox();
  await chart.click({ position: { x: box.width * 0.6, y: box.height * 0.3 } });
  await expect.poll(() => profile.drawings.UZTL?.items.length).toBe(1);
  const placed = JSON.stringify(profile.drawings.UZTL.items[0].points);
  await pickInterval(page, "W");
  await page.getByTestId("chart-scale-note").getByRole("button").click();
  await period(page, "3y").click();
  await page.evaluate(() => Object.keys(localStorage).filter((key) => /drawings/i.test(key)).forEach((key) => localStorage.removeItem(key)));
  await page.reload();
  await expect(chart).toHaveAttribute("data-drawings", "1");
  expect(JSON.stringify(profile.drawings.UZTL.items[0].points)).toBe(placed);
  await menu(page, "indicators").click();
  await page.locator('[data-indicator="rsi"]').click();
  await expect.poll(() => profile.indicators).toEqual(["volume", "rsi"]);
});

test("«Проверить стратегию» keeps the place: the security, period and interval go along and come back", async ({ page }) => {
  // Where the button leads is told by the address it asks for: the test's own page is another view.
  await page.addInitScript(() => {
    const push = history.pushState.bind(history);
    history.pushState = (state, title, url) => { if (String(url).includes("/backtest")) sessionStorage.setItem("test_went", url); push(state, title, url); };
  });
  await open(page);
  await period(page, "1w").click();
  await expect(canvas(page)).toHaveAttribute("data-chart-interval", "m30");
  await page.getByTestId("chart-strategy").first().click();
  expect(await page.evaluate(() => sessionStorage.getItem("test_went"))).toBe("/backtest?t=UZTL&iv=m30&per=1w&from=chart");
  const back = await page.evaluate(() => sessionStorage.getItem("uz_chart_return"));
  expect(back).toMatch(/^\/company\/UZTL/);
  await page.goto(back);
  await expect(canvas(page)).toHaveAttribute("data-chart-interval", "m30");
  await expect(period(page, "1w")).toHaveAttribute("aria-pressed", "true");
});

test("a security that seldom trades has no intervals under 15 minutes; two weeks of history and none are told apart", async ({ page }) => {
  await open(page, "/company/RARE");
  await menu(page, "interval").click();
  await expect(page.locator('[data-interval="m15"]')).toBeVisible();
  for (const key of ["m1", "m3", "m5", "m10"]) await expect(page.locator(`[data-interval="${key}"]`)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await period(page, "1d").click();
  await expect(canvas(page)).toHaveAttribute("data-chart-interval", /^(m15|m30|H)$/);
  await page.goto("/company/YOUNG");
  await expect(canvas(page)).toBeVisible();
  await expect(period(page, "1y").locator("b")).toHaveText("—");
  await expect(period(page, "max").locator("b")).toHaveText(/%$/);
  await page.goto("/company/EMPTY");
  await expect(page.locator(".pc-state")).toBeVisible();
  await expect(page.locator(".pc-state")).not.toContainText("undefined");
  await page.goto("/company/BROKEN");
  await expect(page.locator(".pc-state")).toContainText(/Повтор|не удалось|загруз/i);
});

test("the figures: a bar for the day and the year, folded groups with their headline, percent on returns", async ({ page }) => {
  await open(page);
  const block = (key) => page.locator(`[data-block="${key}"]`);
  await expect(block("session")).toContainText(/Сегодня/i);
  await expect(block("valuation")).toHaveAttribute("open", "");
  for (const [key, head] of [["profitability", /ROE\s*38,05\s*%/], ["dividends", /1,78\s*%/]]) {
    const fold = block(key);
    await expect(fold).not.toHaveAttribute("open", "");
    await expect(fold.locator("summary")).toContainText(head);
    await fold.locator("summary").click();
    await expect(fold).toHaveAttribute("open", "");
  }
  await expect(block("profitability")).toContainText("%");
});

for (const width of [360, 390, 768, 1000, 1280, 1440]) for (const theme of ["light", "dark"]) {
  test(`nothing sticks out or is cut at ${width} (${theme})`, async ({ browser, baseURL }, info) => {
    const phone = width < 761;
    const context = await browser.newContext({ baseURL, viewport: { width, height: 844 }, hasTouch: phone, isMobile: phone, reducedMotion: "reduce" });
    const page = await context.newPage();
    for (const [name, path] of SCREENS) {
      if (name === "company") await open(page, path, { theme, favorites: Object.keys(HISTORY).slice(0, 8) }); else { await page.goto(path); await expect(canvas(page)).toBeVisible(); }
      expect(await fits(page), name).toBe(true);
      const bad = await page.locator(".pc-toolbar button, .pc-period, .pc-strategy, .rail-tabs button, .pc-corner").evaluateAll((all) => all.filter((el) => el.offsetParent).flatMap((el) => {
        const box = el.getBoundingClientRect(), label = el.textContent.trim();
        const cut = [el, ...el.querySelectorAll("span, b")].some((one) => one.scrollWidth > one.clientWidth + 1 && getComputedStyle(one).display !== "inline");
        return box.height < 39.5 || cut ? [`${label} ${box.width}x${box.height}${cut ? " cut" : ""}`] : [];
      }));
      expect(bad, name).toEqual([]);
      await page.screenshot({ path: info.outputPath(`${name}.png`), fullPage: true });
      for (const id of ["interval", "indicators", "draw", "compare", "more"]) {
        await menu(page, id).click();
        const panel = await page.getByTestId(`chart-menu-${id}`).boundingBox();
        expect(panel.x, id).toBeGreaterThanOrEqual(0);
        expect(panel.x + panel.width, id).toBeLessThanOrEqual(width + 1);
        if (phone) expect(Math.abs(panel.width - width), `${id} is a sheet`).toBeLessThan(2);
        expect(await fits(page), id).toBe(true);
        await page.keyboard.press("Escape");
      }
    }
    await context.close();
  });
}

for (const height of [640, 844]) {
  test(`on a phone ${height}px high what is said of a drawing, its colours and «Удалить» are on the screen`, async ({ browser, baseURL }) => {
    const context = await browser.newContext({ baseURL, viewport: { width: 360, height }, hasTouch: true, isMobile: true, reducedMotion: "reduce" });
    const page = await context.newPage();
    await open(page, "/company/UZTL", { events: false });
    const status = page.getByTestId("drawing-status"), chart = canvas(page);
    const draw = async () => {
      await menu(page, "draw").tap();
      await page.getByTestId("draw-tool-trend").tap();
      await expect(status).toBeInViewport({ ratio: 0.99 });
      const box = await chart.boundingBox();
      for (const [x, y] of [[0.3, 0.3], [0.6, 0.4]]) await page.touchscreen.tap(box.x + box.width * x, box.y + box.height * y);
      await expect(chart).toHaveAttribute("data-selected-drawing", /./);
      await expect(status).toBeInViewport({ ratio: 0.99 });
      await status.getByRole("button", { name: "Удалить" }).tap();
      await expect(chart).toHaveAttribute("data-drawings", "0");
    };
    // The toolbar right under the header of the site.
    await menu(page, "draw").evaluate((button) => scrollBy(0, button.getBoundingClientRect().top - 70));
    await draw();
    await page.getByTestId("chart-full").tap();
    await expect(page.getByTestId("price-chart")).toHaveClass(/is-full/);
    await draw();
    await context.close();
  });
}

test("on a phone the order is chart, periods, strategy, figures, lists; six rows and «Показать все»", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  await open(page, "/company/UZTL", { favorites: Object.keys(HISTORY).slice(0, 8) });
  const tops = await page.evaluate(() => [".lw-canvas", ".pc-periods", '[data-testid="chart-strategy"]', '[data-block="session"]', ".company-watch-rail"].map((one) => document.querySelector(one).getBoundingClientRect().top));
  expect([...tops].sort((a, b) => a - b)).toEqual(tops);
  await page.locator('[data-list="favorites"]').click();
  const rows = page.locator(".company-watch-rail .rail-row");
  await expect(rows).toHaveCount(6);
  await page.getByRole("button", { name: /Показать все/ }).click();
  await expect(rows).toHaveCount(8);
  await menu(page, "more").tap();
  await expect(page.getByTestId("chart-menu-more").locator("[data-type]").first()).toBeVisible();
  await context.close();
});

test("a long ticker beside a long price stays on one line in the list", async ({ browser, baseURL }) => {
  for (const width of [1440, 390]) {
    const context = await browser.newContext({ baseURL, viewport: { width, height: 900 } }), page = await context.newPage();
    await open(page, "/company/UZTL", { favorites: ["KSCMP", "UZMK"] });
    await page.locator('[data-list="favorites"]').click();
    const long = page.locator(".rail-row", { hasText: "KSCMP" }), box = async (part) => (await long.locator(part).boundingBox());
    expect((await box(".rail-row-ticker")).height).toBeLessThan(24);
    expect((await box(".rail-row-ticker")).x + (await box(".rail-row-ticker")).width).toBeLessThanOrEqual((await box(".rail-spark")).x);
    expect((await box(".rail-spark")).x + (await box(".rail-spark")).width).toBeLessThanOrEqual((await box(".rail-row-figures")).x);
    expect((await box(".rail-row-figures")).x + (await box(".rail-row-figures")).width).toBeLessThanOrEqual((await box(".rail-fav")).x + 1);
    await context.close();
  }
});

test("the returns under the periods are the chart's own when the market's date is a session behind", async ({ page }) => {
  const values = () => page.locator("[data-period]").evaluateAll((buttons) => buttons.map((button) => [button.dataset.period, button.dataset.value]));
  await open(page, "/chart/UZTL");
  const right = await values();
  expect(right.filter(([, value]) => value)).toHaveLength(PERIODS.length - 1);      // all but five years
  await open(page, "/chart/UZTL", { asOf: HISTORY.UZTL.at(-2).date });
  expect(await values()).toEqual(right);
});
