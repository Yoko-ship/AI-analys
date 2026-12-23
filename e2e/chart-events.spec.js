// Dividend (D) and report (E) badges on the company chart and the advanced
// chart: one filed figure per line, no estimate/surprise columns, no badge
// without a payout, and a card that works by mouse, touch and keyboard.
import { test, expect } from "@playwright/test";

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

async function mock(page, items, eps = (route) => route.fulfill({ json: { ok: true, eps: 12.5 } })) {
  await page.addInitScript(() => {
    localStorage.setItem("uz_stock_analyzer_token", "e2e-token");
    sessionStorage.setItem("uz_sponsor_seen", "1");
  });
  await page.route("**/api/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    const json = (body, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (path === "/api/securities") return json({ ok: true, securities: { [TICKER]: SECURITY } });
    if (path === `/api/securities/${TICKER}/info`) return json({ ok: true, security: SECURITY });
    if (path === `/api/price-history/${TICKER}`) return json({ ok: true, points: sessions, adjustments: [] });
    if (path === `/api/company/${TICKER}/metrics`) return json({ ok: true, quality: { candles_enabled: true } });
    if (path === `/api/company/${TICKER}/chart-events`) return items ? json({ ok: true, ticker: TICKER, items }) : json({}, 500);
    if (path === `/api/company/${TICKER}/chart-events/eps`) return eps(route);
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

test("a badge the zoom slides under the cursor does not turn the wheel back into a page scroll", async ({ page }) => {
  await mock(page, [REPORT]);
  await page.goto(`/company/${TICKER}`);
  const chart = page.locator(".company-price-chart"), badge = page.locator(".chart-event-badge");
  const bars = async () => Number(await chart.getAttribute("data-visible-bars"));
  await expect(badge).toHaveCount(1);
  await badge.click();                                                 // a badge opens its card and nothing more
  await expect(chart).not.toHaveAttribute("data-wheel", /.*/);
  // The whole chart in view: from here only the mouse moves. A page that scrolls
  // under a still mouse takes the chart from under it, and that gives the wheel back.
  await chart.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
  const box = await chart.boundingBox();
  await page.mouse.click(box.x + box.width * 0.4, box.y + box.height * 0.3);
  await expect(chart).toHaveAttribute("data-wheel", "zoom");
  const y = await page.evaluate(() => window.scrollY), wide = await bars();
  await expect(page.getByTestId("chart-event-card")).toHaveCount(0);
  const spot = await badge.boundingBox();
  await page.mouse.move(spot.x + spot.width / 2, spot.y + spot.height / 2);
  await expect(page.getByTestId("chart-event-card")).toBeVisible();    // the mouse is on the badge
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
  const shown = DIVIDEND.date.split("-").reverse().join(".");
  await expect(page.locator(".cpc-tt-date")).toContainText(shown);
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
