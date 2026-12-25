// Dividend (D) and report (E) badges on the company chart and the advanced
// chart: one filed figure per line, no estimate/surprise columns, no badge
// without a payout, and a card that works by mouse, touch and keyboard.
// Splits and free issues: a dashed line on the session and a «Сплит 1:3» label.
import { test, expect } from "@playwright/test";
import { every, minuteTrades, page as feedPage } from "./intraday-feed.js";

const TICKER = "UNVB";
const SECURITY = { name: "Universal Bank", company_name: "Universal Bank", security_type: "stock",
  last_price: 8200, close_price: 8200, industry: "Banks" };

const sessions = (() => {
  const out = [];
  const end = new Date();
  end.setUTCHours(0, 0, 0, 0);
  for (let back = 900; back >= 0; back -= 1) {
    const day = new Date(end.getTime() - back * 864e5);
    if (day.getUTCDay() % 6 === 0) continue;
    const close = 8000 + ((back * 37) % 15) * 20;
    out.push({ date: day.toISOString().slice(0, 10), open: close, high: close * 1.01, low: close * 0.99, close, value: 1e7 });
  }
  return out;
})();
const dayAt = (back) => sessions.at(-back).date;
const DIVIDEND = { type: "dividend", date: dayAt(120), date_basis: "decision", amount: 372.57, share: "ordinary",
  pay_from: "2026-06-30", pay_to: "2026-08-27", before_split: false };
const REPORT = { type: "report", date: dayAt(40), period: "2026Q3", period_end: "2026-09-30",
  income: { kind: "total_income", value: 4645444343000 }, net_income: null, before_split: false };

const SPLIT = { ex_date: dayAt(60), ratio: 3, kind: "bonus", factor: 0.33333333, source: "", points: 500 };
const shown = (date) => date.split("-").reverse().join(".");

async function mock(page, items, eps = (route) => route.fulfill({ json: { ok: true, eps: 12.5 } }), { adjustments = [], trades = [], ticker = TICKER, points = sessions } = {}) {
  await page.addInitScript(() => {
    localStorage.setItem("uz_stock_analyzer_token", "e2e-token");
    sessionStorage.setItem("uz_sponsor_seen", "1");
  });
  await page.route("**/api/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    const json = (body, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (path === "/api/securities") return json({ ok: true, securities: { [ticker]: SECURITY } });
    if (path === `/api/securities/${ticker}/info`) return json({ ok: true, security: SECURITY });
    if (path === `/api/price-history/${ticker}`) return json({ ok: true, points, adjustments });
    if (path === `/api/intraday/${ticker}`) return json({ ...feedPage(route.request().url(), points.at(-1).date, trades), minutes_from: points[0].date });
    if (path === `/api/company/${ticker}/metrics`) return json({ ok: true, quality: { candles_enabled: true } });
    if (path === `/api/company/${ticker}/chart-events`) return items ? json({ ok: true, ticker, items }) : json({}, 500);
    if (path === `/api/company/${ticker}/chart-events/eps`) return eps(route);
    if (path === "/api/auth/me") return json({ user: { id: 1, email: "reader@example.com", full_name: "Reader" } });
    return json({});
  });
}

for (const [name, path] of [["company", `/company/${TICKER}`], ["advanced", `/chart/${TICKER}`]]) {
  test(`${name} chart: a badge opens a card with the filed figures only`, async ({ page }) => {
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await mock(page, [DIVIDEND, REPORT]);
    await page.goto(path);
    const badges = page.locator(".chart-event-badge");
    await expect(badges).toHaveCount(2);
    const card = page.getByTestId("chart-event-card");
    await expect(card).toHaveCount(0);

    await badges.first().hover();
    await expect(card).toContainText("Дивиденды");
    await expect(card).toContainText("372,57 сум");
    await expect(card).toContainText("30.06.2026 – 27.08.2026");
    await page.mouse.move(2, 2);
    await expect(card).toHaveCount(0);

    await badges.last().click();
    await page.mouse.move(2, 2);
    await expect(card).toContainText("9 мес. 2026");
    // A bank's income on the card is its total income, not interest alone.
    await expect(card).toContainText(/Совокупный доход\s*4,65 трлн сум/);
    await expect(card).not.toContainText("Процентные доходы");
    await expect(card).toContainText("12,5 сум");
    await expect(card).toContainText(/Чистая прибыль\s*—/);
    await expect(card).not.toContainText(/Reported|Surprise|Estimate|Прогноз/i);
    await page.keyboard.press("Escape");
    await expect(card).toHaveCount(0);
    expect(errors).toEqual([]);
  });
}

test("the wheel over a badge zooms the chart, like the plot around it", async ({ page }) => {
  await mock(page, [REPORT]);
  await page.goto(`/company/${TICKER}`);
  const chart = page.locator(".company-price-chart"), badge = page.locator(".chart-event-badge");
  const bars = async () => Number(await chart.getAttribute("data-visible-bars"));
  await expect(badge).toHaveCount(1);
  // The whole chart in view: from here only the mouse moves. A page that scrolls
  // under a still mouse takes the chart from under it, and that gives the wheel back.
  await chart.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
  await page.mouse.move(5, 5);
  await expect(chart).not.toHaveAttribute("data-wheel", /.*/);
  const y = await page.evaluate(() => window.scrollY), wide = await bars();
  const spot = await badge.boundingBox();
  await page.mouse.move(spot.x + spot.width / 2, spot.y + spot.height / 2);   // straight onto it
  await expect(page.getByTestId("chart-event-card")).toBeVisible();
  await expect(chart).toHaveAttribute("data-wheel", "zoom");
  await page.mouse.wheel(0, -120);
  await expect.poll(bars).toBeLessThan(wide);
  expect(await page.evaluate(() => window.scrollY)).toBe(y);
});

test("badges and the card do not wait for EPS, which is asked once and only for the opened report", async ({ page }) => {
  const asked = [];
  let answer;
  const held = new Promise((resolve) => { answer = resolve; });
  await mock(page, [DIVIDEND, REPORT, { ...REPORT, date: dayAt(100), period: "2026Q2" }], async (route) => {
    asked.push(new URL(route.request().url()).searchParams.get("period"));
    await held;
    await route.fulfill({ json: { ok: true, eps: 12.5 } });
  });
  await page.goto(`/company/${TICKER}`);
  const badges = page.locator(".chart-event-badge");
  const card = page.getByTestId("chart-event-card");
  await expect(badges).toHaveCount(3);
  expect(asked).toEqual([]);
  await badges.first().click();
  await expect(card).toContainText("Дивиденды");
  expect(asked).toEqual([]);
  await badges.last().click();
  await expect(card).toContainText("4,65 трлн сум");
  await expect(card).not.toContainText("EPS");
  answer();
  await expect(card).toContainText("12,5 сум");
  await badges.first().click();
  await badges.last().click();
  await expect(card).toContainText("12,5 сум");
  expect(asked).toEqual(["2026Q3"]);
});

for (const [name, eps] of [["is unproven", (route) => route.fulfill({ json: { ok: true, eps: null } })],
  ["fails", (route) => route.fulfill({ status: 504, body: "<html>timeout</html>" })]]) {
  test(`the report card stays whole when EPS ${name}`, async ({ page }) => {
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await mock(page, [{ ...REPORT, before_split: true }], eps);
    await page.goto(`/company/${TICKER}`);
    await page.locator(".chart-event-badge").click();
    const card = page.getByTestId("chart-event-card");
    await page.waitForTimeout(300);
    await expect(card).toContainText("4,65 трлн сум");
    await expect(card).not.toContainText(/EPS|до дробления/);
    expect(errors).toEqual([]);
  });
}

test("the card opens from the keyboard and arrows walk the badges", async ({ page }) => {
  await mock(page, [DIVIDEND, REPORT]);
  await page.goto(`/company/${TICKER}`);
  const badges = page.locator(".chart-event-badge");
  await expect(badges).toHaveCount(2);
  await expect(badges.last()).toHaveAttribute("tabindex", "0");
  await badges.last().focus();
  await page.keyboard.press("ArrowLeft");
  await expect(badges.first()).toBeFocused();
  await expect(page.getByTestId("chart-event-card")).toContainText("Дивиденды");
});

test("in full screen Escape closes the card and leaves the chart open", async ({ page }) => {
  await mock(page, [DIVIDEND]);
  await page.goto(`/chart/${TICKER}`);
  await page.locator(".ac-fullscreen-btn").click();
  const full = page.locator(".advanced-chart.is-fullscreen");
  await expect(full).toBeVisible();
  await page.locator(".chart-event-badge").click();
  await expect(page.getByTestId("chart-event-card")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("chart-event-card")).toHaveCount(0);
  await expect(full).toBeVisible();
  await page.mouse.move(2, 2);
  await page.keyboard.press("Escape");
  await expect(full).toHaveCount(0);
});

test("badges leave and return with the view and with the events setting", async ({ page }) => {
  await mock(page, [DIVIDEND, REPORT]);
  await page.goto(`/company/${TICKER}`);
  const badges = page.locator(".chart-event-badge");
  await expect(badges).toHaveCount(2);
  await page.locator(".range-btn", { hasText: /^1М$/ }).click();
  await expect(badges).toHaveCount(0);
  await page.locator(".range-btn", { hasText: /^3М$/ }).click();
  await expect(badges).toHaveCount(1);
  await page.getByTestId("company-chart-settings").click();
  await page.getByLabel("События").uncheck();
  await expect(badges).toHaveCount(0);
});

test("after a drag a badge still stands on its own session", async ({ page }) => {
  await mock(page, [DIVIDEND]);
  await page.goto(`/company/${TICKER}`);
  const badge = page.locator(".chart-event-badge");
  await expect(badge).toHaveCount(1);
  await page.locator(".company-price-chart").scrollIntoViewIfNeeded();
  const chart = await page.locator(".company-price-chart").boundingBox();
  const left = () => badge.evaluate((node) => parseFloat(node.style.left));
  const before = await left();
  await page.mouse.move(chart.x + 200, chart.y + 120);
  await page.mouse.down();
  await page.mouse.move(chart.x + 320, chart.y + 120, { steps: 8 });
  await page.mouse.up();
  await expect.poll(left).toBeGreaterThan(before + 40);
  await page.waitForTimeout(300);
  const box = await badge.boundingBox();
  await page.mouse.move(box.x + box.width / 2, chart.y + 120);
  await expect(page.locator(".cpc-tt-date")).toContainText(shown(DIVIDEND.date));
});

test("no payouts, no reports or a failed request leave a plain chart", async ({ page }) => {
  for (const items of [[], null]) {
    await page.unroute("**/api/**");
    await mock(page, items);
    await page.goto(`/company/${TICKER}`);
    await expect(page.locator(".company-price-chart")).toBeVisible();
    await expect(page.getByTestId("chart-events")).toHaveCount(0);
  }
});

test("on a phone crowded badges stack and the open card covers none of them", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mock(page, [{ ...DIVIDEND, date: dayAt(42) }, REPORT, { ...REPORT, date: dayAt(38), period: "2026Q2" }]);
  await page.goto(`/company/${TICKER}`);
  const badges = page.locator(".chart-event-badge");
  await expect(badges).toHaveCount(3);
  await badges.first().click();
  const card = await page.getByTestId("chart-event-card").boundingBox();
  const boxes = await badges.evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().toJSON()));
  const apart = (a, b) => a.x + a.width <= b.x + 0.5 || b.x + b.width <= a.x + 0.5 || a.y + a.height <= b.y + 0.5 || b.y + b.height <= a.y + 0.5;
  boxes.forEach((box, i) => {
    expect(apart(box, card)).toBe(true);
    boxes.slice(i + 1).forEach((other) => expect(apart(box, other)).toBe(true));
  });
  expect(card.x).toBeGreaterThanOrEqual(0);
  expect(card.x + card.width).toBeLessThanOrEqual(390);
});

const splitsOnly = (page, adjustments, items = [], more = {}) => mock(page, items, undefined, { adjustments, ...more });
const pills = (page) => page.locator('.chart-event-badge[data-event-type="split"]');
const lines = (page) => page.getByTestId("chart-split-line");
const middle = (box) => box.x + box.width / 2;

for (const [name, path, canvas, tip] of [["company", `/company/${TICKER}`, ".company-price-chart", ".cpc-tt-date"],
  ["advanced", `/chart/${TICKER}`, ".ac-canvas", ".ac-tt-date"]]) {
  for (const theme of ["dark", "light"]) {
    test(`${name} chart, ${theme}: a split is a dashed line with its ratio and a card`, async ({ page }, info) => {
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.addInitScript((value) => localStorage.setItem("uz_stock_analyzer_theme", value), theme);
      await splitsOnly(page, [SPLIT], [REPORT]);
      await page.goto(path);
      await expect(pills(page)).toHaveText("Сплит 1:3");
      await expect(lines(page)).toHaveCount(1);
      const chart = page.locator(canvas);
      await chart.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
      await page.waitForTimeout(300);
      const plot = await chart.boundingBox(), line = await lines(page).boundingBox(), pill = await pills(page).boundingBox();
      expect(Math.abs(middle(line) - middle(pill))).toBeLessThanOrEqual(1);
      expect(line.y).toBeLessThanOrEqual(plot.y + 2);
      expect(line.y + line.height).toBeGreaterThanOrEqual(pill.y);
      expect(line.y + line.height).toBeLessThanOrEqual(pill.y + pill.height);
      expect(await pills(page).evaluate((node) => node.firstElementChild.scrollWidth <= node.firstElementChild.clientWidth)).toBe(true);
      // The line stands on the first session at the new price, and lets the mouse through.
      await page.mouse.move(middle(line), plot.y + 80);
      await expect(page.locator(tip)).toContainText(shown(SPLIT.ex_date));

      await pills(page).click();
      const card = page.getByTestId("chart-event-card");
      await expect(card).toContainText("Сплит 1:3");
      await expect(card).toContainText(shown(SPLIT.ex_date));
      await expect(card).toContainText("Доп. эмиссия");
      await expect(card).toContainText(/Коэффициент\s*×3/);
      await expect(card).toContainText("Цены до этой даты пересчитаны на текущую акцию");
      await expect(card).not.toContainText(/НСБУ|Выручка|undefined|NaN/);
      await chart.screenshot({ path: info.outputPath(`split-${name}-${theme}.png`) });
      await page.keyboard.press("Escape");
      await expect(card).toHaveCount(0);
      expect(errors).toEqual([]);
    });
  }

  test(`${name} chart: a failed events request keeps the split, and other days keep their own marks`, async ({ page }) => {
    await splitsOnly(page, [{ ...SPLIT, ratio: 5, kind: "split" }], null);
    await page.goto(path);
    await expect(pills(page)).toHaveText("Сплит 1:5");
    await expect(page.locator(".chart-event-badge")).toHaveCount(1);
    await pills(page).click();
    await expect(page.getByTestId("chart-event-card")).toContainText("Дробление акций");
  });

  test(`${name} chart on a phone: two splits of one session and their neighbours stay apart and inside`, async ({ page }, info) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await splitsOnly(page, [{ ...SPLIT, ratio: 121, kind: "split" }, { ...SPLIT, ratio: 1.694215 }],
      [{ ...DIVIDEND, date: dayAt(62) }, { ...REPORT, date: dayAt(58) }]);
    await page.goto(path);
    await expect(pills(page)).toHaveText(["Сплит 1:121", "Сплит 121:205"]);
    await expect(lines(page)).toHaveCount(1);
    await expect(lines(page)).toHaveCSS("border-left-color", "rgb(217, 119, 6)");
    const chart = page.locator(canvas);
    await chart.scrollIntoViewIfNeeded();
    const apart = (a, b) => a.x + a.width <= b.x + 0.5 || b.x + b.width <= a.x + 0.5 || a.y + a.height <= b.y + 0.5 || b.y + b.height <= a.y + 0.5;
    const plot = await chart.boundingBox();
    const boxes = await page.locator(".chart-event-badge").evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().toJSON()));
    // Four days are a few pixels here: the dividend and the report share one badge, off both labels.
    await expect(page.locator(".chart-event-badge.is-mixed")).toHaveText("2");
    expect(boxes).toHaveLength(3);
    boxes.forEach((box, i) => {
      expect(box.x).toBeGreaterThanOrEqual(plot.x);
      expect(box.x + box.width).toBeLessThanOrEqual(plot.x + plot.width);
      boxes.slice(i + 1).forEach((other) => expect(apart(box, other)).toBe(true));
    });
    await chart.screenshot({ path: info.outputPath(`splits-${name}-390.png`) });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  });
}

test("a split at the edge of the view keeps its label inside and its line on the session", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await splitsOnly(page, [{ ...SPLIT, ex_date: sessions.at(-1).date }]);
  await page.goto(`/company/${TICKER}`);
  await page.locator(".range-btn", { hasText: /^3М$/ }).click();
  await expect(pills(page)).toHaveCount(1);
  const inside = await pills(page).evaluate((node) => {
    const layer = node.parentElement.querySelector('[data-testid="chart-split-line"]');
    return { left: parseFloat(node.style.left), right: parseFloat(node.style.left) + node.offsetWidth, line: parseFloat(layer.style.left) };
  });
  expect(inside.left).toBeGreaterThanOrEqual(0);
  expect(inside.line).toBeGreaterThan(inside.left);
  expect(inside.line).toBeLessThanOrEqual(inside.right);
});

// A view that is still opening puts itself back over an early Home, so it is pressed until it holds.
const toStart = (page, sign) => expect(async () => {
  await page.keyboard.press("Home");
  await expect(sign).toBeVisible({ timeout: 1000 });
}).toPass({ timeout: 10000 });

for (const width of [390, 1280]) {
  for (const [name, path] of [["company", `/company/${TICKER}`], ["advanced", `/chart/${TICKER}`]]) {
    test(`${name} chart, ${width}px: what lies over the plot's edges covers no split label`, async ({ page }, info) => {
      await page.setViewportSize({ width, height: 844 });
      // UZMK and ALKB: the splits are among the first candles, under «Начало торгов …» of the whole history.
      const early = sessions[25].date;
      await splitsOnly(page, [{ ...SPLIT, ex_date: early, ratio: 11 }, { ...SPLIT, ex_date: early, ratio: 121, kind: "split" }]);
      await page.goto(path);
      await page.locator(".range-btn, .ac-range-btn").filter({ hasText: /^(Макс|Всё)$/ }).click();
      const start = page.getByTestId("chart-history-start");
      await expect(start).toContainText("Начало торгов");
      await expect(pills(page)).toHaveText(["Сплит 1:11", "Сплит 1:121"]);
      const clear = async (chip) => {
        const a = await chip.boundingBox();
        for (const pill of await pills(page).all()) {
          const b = await pill.boundingBox();
          expect(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y).toBe(true);
        }
      };
      await clear(start);
      await page.locator(name === "company" ? ".cpc-plot" : ".ac-canvas").screenshot({ path: info.outputPath(`start-${name}-${width}.png`) });
      // An open card is read whole, over the chip.
      await pills(page).last().click();
      await expect(page.getByTestId("chart-event-card")).toBeVisible();
      const layer = (locator) => locator.evaluate((node) => Number(getComputedStyle(node).zIndex));
      expect(await layer(page.getByTestId("chart-events"))).toBeGreaterThan(await layer(start));
      await page.keyboard.press("Escape");

      // The way back to the last candle: the split is walked along the plot under it.
      await page.locator(".range-btn, .ac-range-btn").filter({ hasText: /^3М$/ }).click();
      await expect(pills(page)).toHaveCount(0);                      // the three months are in view
      await page.locator(name === "company" ? ".company-price-chart" : ".ac-canvas").focus();
      const back = page.getByTestId("chart-to-last");
      await toStart(page, back);
      await expect(pills(page)).toHaveCount(2);
      const button = await back.boundingBox();
      for (const pill of await pills(page).all()) {
        const label = await pill.boundingBox();
        expect(button.y + button.height <= label.y || label.y + label.height <= button.y).toBe(true);
      }
      await page.locator(name === "company" ? ".cpc-plot" : ".ac-canvas").screenshot({ path: info.outputPath(`back-${name}-${width}.png`) });
    });
  }
}

test("on a phone a passing hint stands clear of what is said about the start", async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const trades = sessions.slice(-3).flatMap(({ date }) => minuteTrades(date, every(5), 8000));
  await splitsOnly(page, [SPLIT], [], { trades });
  await page.goto(`/company/${TICKER}`);
  await page.getByTestId("company-chart-intervals").getByRole("button", { name: /^M5,/ }).click();
  const chart = page.locator(".company-price-chart");
  await expect(chart).toHaveAttribute("data-chart-interval", "m5");
  await chart.focus();
  const start = page.getByTestId("chart-history-start");
  await toStart(page, start);
  await page.locator('.range-btn[aria-disabled="true"]').first().dispatchEvent("click");
  const hint = page.getByTestId("chart-hint");
  await expect(hint).toBeVisible();
  const a = await start.boundingBox(), b = await hint.boundingBox();
  await page.locator(".cpc-plot").screenshot({ path: info.outputPath("hint-390.png") });
  expect(a.y + a.height).toBeLessThanOrEqual(b.y);
});

test("the split follows a drag, leaves with the view and with the events setting", async ({ page }) => {
  await splitsOnly(page, [SPLIT]);
  await page.goto(`/company/${TICKER}`);
  await expect(pills(page)).toHaveCount(1);
  await page.locator(".company-price-chart").scrollIntoViewIfNeeded();
  const chart = await page.locator(".company-price-chart").boundingBox();
  const at = async () => middle(await lines(page).boundingBox());
  const before = await at();
  const drawn = await lines(page).elementHandle();
  await page.mouse.move(chart.x + 200, chart.y + 120);
  await page.mouse.down();
  await page.mouse.move(chart.x + 300, chart.y + 120, { steps: 8 });
  await page.mouse.up();
  // One line moves; a new one at every step would be gone while it is looked at.
  expect(await drawn.evaluate((node) => node.isConnected)).toBe(true);
  await expect.poll(at).toBeGreaterThan(before + 40);
  await page.waitForTimeout(300);
  expect(Math.abs(middle(await pills(page).boundingBox()) - await at())).toBeLessThanOrEqual(1);
  await page.locator(".range-btn", { hasText: /^1М$/ }).click();
  await expect(pills(page)).toHaveCount(0);
  await expect(lines(page)).toHaveCount(0);
  await page.locator(".range-btn", { hasText: /^6М$/ }).click();
  await expect(pills(page)).toHaveCount(1);
  // While a trend line is drawn the label gives way to the pointer; the line stays.
  await page.getByTestId("company-chart-draw").click();
  await expect(pills(page)).toBeHidden();
  await expect(lines(page)).toBeVisible();
  await page.getByTestId("company-chart-draw").click();
  await page.getByTestId("company-chart-settings").click();
  await page.getByLabel("События").uncheck();
  await expect(pills(page)).toHaveCount(0);
  await expect(lines(page)).toHaveCount(0);
});

test("the extended chart keeps the split with reports and dividends switched off", async ({ page }) => {
  await splitsOnly(page, [SPLIT], [DIVIDEND, REPORT]);
  await page.goto(`/chart/${TICKER}`);
  await expect(page.locator(".chart-event-badge")).toHaveCount(3);
  await page.getByRole("button", { name: /^Финансы/ }).click();
  await page.getByTestId("advanced-chart-events").click();
  await expect(page.locator(".chart-event-badge")).toHaveCount(1);
  await expect(pills(page)).toHaveText("Сплит 1:3");
  await expect(lines(page)).toHaveCount(1);
  await expect(page.locator(".ac-notes")).toContainText("Пунктиром");
  await expect(page.locator(".ac-notes")).not.toContainText("Стрелками");
});

for (const [interval, step] of [["M5", 5], ["1ч", 60]]) {
  test(`${interval} candles across the split carry its label`, async ({ page }) => {
    const trades = sessions.slice(-6).flatMap(({ date }) => minuteTrades(date, every(5), 8000));
    await splitsOnly(page, [{ ...SPLIT, ex_date: dayAt(3) }], [], { trades });
    await page.goto(`/company/${TICKER}`);
    await page.getByTestId("company-chart-intervals").getByRole("button", { name: new RegExp(`^${interval},`) }).click();
    await expect(page.locator(".company-price-chart")).toHaveAttribute("data-chart-interval", step === 60 ? "H" : "m5");
    await page.locator(".range-btn", { hasText: /^1Н$/ }).click();
    await expect(pills(page)).toHaveText("Сплит 1:3");
    await expect(lines(page)).toHaveCount(1);
  });
}

// URTS as the site serves it: the free issue of November 2024 is two years older
// than the year both charts open on, so the text under them has to name it.
const URTS = (() => {
  const points = [];
  for (let at = Date.UTC(2024, 0, 3); at <= Date.UTC(2026, 11, 25); at += 864e5) {
    const day = new Date(at);
    if (day.getUTCDay() % 6 === 0) continue;
    const close = 3000 + points.length * 13;
    points.push({ date: day.toISOString().slice(0, 10), open: close, high: close * 1.01, low: close * 0.99, close, value: 1e7 });
  }
  return { ticker: "URTS", points, adjustments: [{ ex_date: "2024-11-26", ratio: 5, kind: "bonus", factor: 0.2, source: "", points: 230 }] };
})();
const noScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);

for (const [name, path, notes] of [["company", "/company/URTS", ".company-chart-wrap"], ["advanced", "/chart/URTS", ".ac-notes"]]) {
  for (const width of [1280, 390]) {
    test(`${name} chart, ${width}px: URTS names its 1:5 split before the split is in view`, async ({ page }, info) => {
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.setViewportSize({ width, height: 844 });
      await mock(page, [], undefined, URTS);
      await page.goto(path);
      const note = page.locator(notes).getByTestId("chart-splits-note");
      await expect(note).toContainText("Сплит 1:5");
      await expect(note).toContainText("26.11.2024");
      await expect(note).toContainText("цены до него пересчитаны");
      await expect(note).not.toContainText("×");
      await expect(pills(page)).toHaveCount(0);                      // the opening year starts after it
      expect(await noScroll(page)).toBe(true);
      await note.scrollIntoViewIfNeeded();
      await page.screenshot({ path: info.outputPath(`note-${name}-${width}.png`) });

      await page.locator(".range-btn, .ac-range-btn").filter({ hasText: /^3Г$/ }).click();
      for (const interval of ["D", "W", "M"]) {
        if (name === "advanced") await page.getByTestId("advanced-chart-interval").click();
        await page.locator(name === "company" ? ".cpc-interval" : ".ac-menu-item").filter({ hasText: new RegExp(name === "company" ? `^${interval}$` : ` ${interval}$`) }).click();
        await expect(pills(page)).toHaveText("Сплит 1:5");
        await expect(note).toContainText("Сплит 1:5");
      }
      expect(await noScroll(page)).toBe(true);
      expect(errors).toEqual([]);
    });
  }

  test(`${name} chart: only a split with a drawn step is named, each by its own ratio`, async ({ page }) => {
    const [bonus] = URTS.adjustments;
    await mock(page, [], undefined, { ...URTS, adjustments: [{ ...bonus, ex_date: "2020-02-03", ratio: 7 }, bonus,
      { ...bonus, ex_date: "2025-05-19", ratio: 1.5, kind: "split" }] });
    await page.goto(path);
    const note = page.getByTestId("chart-splits-note");
    await expect(note).toContainText(/Сплит 1:5 \(доп\. эмиссия\) — 26\.11\.2024; Сплит 2:3 — 19\.05\.2025/);
    await expect(note).not.toContainText("1:7");
  });

  test(`${name} chart: a share that never split has neither note nor label`, async ({ page }) => {
    await mock(page, [], undefined, { ...URTS, adjustments: [] });
    await page.goto(path);
    await expect(page.locator(name === "company" ? ".company-price-chart" : ".ac-canvas")).toBeVisible();
    await expect(page.getByTestId("chart-splits-note")).toHaveCount(0);
    await page.locator(".range-btn, .ac-range-btn").filter({ hasText: /^3Г$/ }).click();
    await expect(pills(page)).toHaveCount(0);
    await expect(page.getByText("Сплит", { exact: false })).toHaveCount(0);
  });
}

for (const [lang, said] of [["uz", "Split 1:5 (qo'shimcha emissiya) — 26.11.2024. Grafikda"], ["en", "Split 1:5 (additional issue) — Nov 26, 2024. The dashed line"]]) {
  test(`the split is named under both charts in ${lang}`, async ({ page }) => {
    await page.addInitScript((value) => localStorage.setItem("uz_stock_analyzer_language", value), lang);
    await mock(page, [], undefined, URTS);
    for (const path of ["company", "chart"]) {
      await page.goto(`${lang === "uz" ? "/uz" : ""}/${path}/URTS`);
      await expect(page.getByTestId("chart-splits-note")).toContainText(said);
    }
  });
}
