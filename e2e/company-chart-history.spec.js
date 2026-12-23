import { test, expect } from "@playwright/test";
import { readFileSync } from 'node:fs';
import { every, minuteTrades, rolled, weekdays, withHours } from './intraday-feed.js';

const MIQE_HISTORY=JSON.parse(readFileSync(new URL('../tests/fixtures/miqe_price_history.json',import.meta.url),'utf8')).results;

for(const [theme,width] of [['dark',1440],['light',390]]) test(`MIQE shows the last recorded price and explains the missing recent period (${theme})`,async({page},testInfo)=>{
  let marketDay='2026-11-06';
  await page.setViewportSize({width,height:1000});
  // Company pages are for members (include_member_router): the reader is signed in.
  await page.addInitScript(theme=>{localStorage.setItem('uz_stock_analyzer_theme',theme);localStorage.setItem('uz_stock_analyzer_token','member');},theme);
  await page.route('**/api/**',route=>{
    const path=new URL(route.request().url()).pathname;
    const security={ticker:'MIQE',name:'Minora qurish ekspeditsiyasi',isin:'UZ7007440009',type:'stock',last_price:2401,last_trade_date:'2026-09-11'};
    const json=body=>route.fulfill({json:body});
    if(path==='/api/auth/me')return json({user:{id:1,email:'member@example.test'}});
    if(path==='/api/securities')return json({ok:true,securities:{MIQE:security}});
    if(path==='/api/market/stocks')return json({stocks:[security]});
    if(path==='/api/securities/MIQE/info')return json({ok:true,security});
    if(path==='/api/price-history/MIQE')return json({ok:true,as_of:marketDay,points:MIQE_HISTORY.map(p=>({...p,volume:p.trading_volume,value:p.trading_value}))});
    if(path==='/api/company/MIQE/metrics')return json({ok:true,quality:{candles_enabled:true}});
    return json({ok:true,points:[],items:[],rows:[]});
  });
  await page.goto('/company/MIQE');
  const note=page.getByTestId('company-price-freshness');
  await expect(note).toContainText('Последняя цена в истории');
  await expect(note.locator('time').first()).toHaveAttribute('datetime','2026-09-11');
  await expect(note).toContainText('2 401');
  await expect(note).toContainText('Более свежих цен в источниках нет');
  await expect(note.locator('time').last()).toHaveAttribute('datetime','2026-11-06');
  await expect(page.locator('.company-price-chart')).toHaveAttribute('data-last-price-date','2026-09-11');
  await page.locator('.company-chart-wrap').screenshot({path:testInfo.outputPath(`miqe-history-${theme}.png`)});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
  await page.getByRole('button',{name:'1М',exact:true}).click();
  await expect(note).toBeVisible();
  await expect(page.locator('.company-chart-wrap')).toContainText('В источниках нет цен за выбранный период');
  await expect(page.locator('.company-price-chart')).toHaveCount(0);
  await page.getByRole('button',{name:'1Г',exact:true}).click();
  await expect(page.locator('.company-price-chart')).toBeVisible();
  // September 11 is the one recorded session after the September 10 cutoff.
  marketDay='2026-10-10';
  await page.reload();
  await expect(note.locator('time').last()).toHaveAttribute('datetime',marketDay);
  await page.getByRole('button',{name:'1М',exact:true}).click();
  await expect(page.locator('.company-price-chart')).toBeVisible();
  await expect(page.locator('.company-chart-wrap')).not.toContainText('В источниках нет цен за выбранный период');
});

const TICKER = "UNVB";
const SECURITY = {
  name: "Universal Bank",
  company_name: "Universal Bank",
  security_type: "stock",
  last_price: 8200,
  close_price: 8200,
  industry: "Banks",
};
const PEER = {
  name: "Aloqabank",
  company_name: "Aloqabank",
  security_type: "stock",
  last_price: 9400,
  close_price: 9200,
  industry: "Banks",
};

function priceHistory() {
  const out = [];
  const end = new Date();
  end.setUTCHours(0, 0, 0, 0);
  let price = 6100;
  for (let offset = 1800; offset >= 0; offset -= 1) {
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
      value: 10_000_000 + (offset % 31) * 500_000,
    });
  }
  return out.reverse();
}

test("the company overview chart zooms, pans through history, and resets", async ({ page }, testInfo) => {
  const runtimeErrors = [];
  let requestedMonths = null;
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
    if (p === "/api/securities") return json({ ok: true, securities: { [TICKER]: SECURITY, ALKB: PEER } });
    if (p === "/api/market/stocks") return json({ stocks: [
      { ticker: TICKER, name: SECURITY.name, last_price: 8200, close_price: 8100, market_cap: 20_000_000_000, sector: "Banks" },
      { ticker: "ALKB", name: PEER.name, last_price: 9400, close_price: 9200, market_cap: 12_000_000_000, sector: "Banks" },
    ] });
    if (p === `/api/price-history/${TICKER}`) {
      requestedMonths = url.searchParams.get("months");
      return json({ ok: true, points: history, adjustments: [] });
    }
    if (p === "/api/quotes/series") return json({ ok: true, series: {
      ALKB: [...history].reverse().map((point) => [point.date, point.close * 1.12, point.value * 0.7]),
    } });
    if (p === `/api/company/${TICKER}/metrics`) return json({ ok: true, quality: { candles_enabled: true } });
    if (p === `/api/securities/${TICKER}/info`) return json({ ok: true, security: SECURITY });
    if (p === "/api/auth/me") return json({ user: { id: 1, email: "member@example.test" } });
    return json({});
  });
  await page.addInitScript(() => localStorage.setItem("uz_stock_analyzer_token", "member"));

  await page.goto(`/company/${TICKER}`);
  const chart = page.locator(".company-price-chart");
  // The canvas has no DOM per bar; the wrapper states what is drawn on it.
  const series = () => chart.getAttribute("data-series");
  const range = page.getByTestId("company-visible-range");
  await expect(chart).toBeVisible();
  await expect(range).toContainText("Ctrl + колесо");
  await expect.poll(() => requestedMonths).toBe("240");

  const initial = await range.evaluate((el) => ({
    from: el.dataset.from,
    to: el.dataset.to,
  }));
  expect(initial.from > history[history.length - 1].date).toBeTruthy();

  // Every reference-style toolbar button controls a real chart behavior.
  const intervals = page.getByTestId("company-chart-intervals");
  await intervals.getByRole("button", { name: /Неделя/ }).click();
  await expect(chart).toHaveAttribute("data-chart-interval", "W");
  await intervals.getByRole("button", { name: /День/ }).click();
  await expect(chart).toHaveAttribute("data-chart-interval", "D");

  const cursorTool = page.getByTestId("company-chart-cursor");
  await expect(cursorTool).toHaveAttribute("aria-pressed", "true");
  await cursorTool.click();
  await expect(cursorTool).toHaveAttribute("aria-pressed", "false");
  await cursorTool.click();

  const typeTool = page.getByTestId("company-chart-type");
  await typeTool.click();
  await page.getByRole("menuitemradio", { name: "Свечи" }).click();
  await expect(chart).toHaveAttribute("data-chart-type", "candle");
  await expect(chart.locator("canvas").first()).toBeVisible();
  await typeTool.click();
  await page.getByRole("menuitemradio", { name: "Область" }).click();
  await expect(chart).toHaveAttribute("data-chart-type", "area");

  await page.getByTestId("company-chart-compare").click();
  const peer = page.getByRole("menuitemcheckbox", { name: /Aloqabank/ });
  await expect(peer).toBeVisible();
  await peer.click();
  await expect.poll(series).toContain("cmp:ALKB");
  await peer.click();
  await expect.poll(series).not.toContain("cmp:");

  const boxForDrawing = await chart.boundingBox();
  expect(boxForDrawing).not.toBeNull();
  await page.getByTestId("company-chart-draw").click();
  await chart.click({ position: { x: boxForDrawing.width * 0.30, y: boxForDrawing.height * 0.40 } });
  await chart.click({ position: { x: boxForDrawing.width * 0.65, y: boxForDrawing.height * 0.58 } });
  await expect(chart).toHaveAttribute("data-trend-points", "2");
  await page.getByRole("button", { name: "Очистить", exact: true }).click();
  await expect(chart).toHaveAttribute("data-trend-points", "0");

  await page.getByTestId("company-chart-indicators").click();
  await page.getByRole("menuitemcheckbox", { name: /MA20/ }).click();
  await expect.poll(series).toContain("ma20");

  // "Clear all" removes every additive overlay in one action: comparison,
  // moving averages and the user-drawn trend line. View/range preferences are
  // deliberately not part of this reset.
  await page.getByTestId("company-chart-compare").click();
  await peer.click();
  await expect.poll(series).toContain("cmp:ALKB");
  await page.getByTestId("company-chart-draw").click();
  await chart.click({ position: { x: boxForDrawing.width * 0.25, y: boxForDrawing.height * 0.35 } });
  await chart.click({ position: { x: boxForDrawing.width * 0.70, y: boxForDrawing.height * 0.62 } });
  await expect(chart).toHaveAttribute("data-trend-points", "2");
  const clearAllShot = testInfo.outputPath("company-chart-clear-all.png");
  await page.screenshot({ path: clearAllShot, fullPage: false });
  await testInfo.attach("company-chart-clear-all", { path: clearAllShot, contentType: "image/png" });
  await page.getByTestId("company-chart-clear-all").click();
  await expect.poll(series).toBe("price");
  await expect(chart).toHaveAttribute("data-trend-points", "0");
  await expect(page.getByTestId("company-chart-clear-all")).toHaveCount(0);
  await expect(chart).toHaveAttribute("data-chart-interval", "D");
  await expect(chart).toHaveAttribute("data-chart-type", "area");

  await page.getByTestId("company-chart-settings").click();
  const menuShot = testInfo.outputPath("company-chart-toolbar-menu.png");
  await page.screenshot({ path: menuShot, fullPage: false });
  await testInfo.attach("company-chart-toolbar-menu", { path: menuShot, contentType: "image/png" });
  const gridSetting = page.getByLabel("Сетка");
  await gridSetting.uncheck();
  await expect(chart).toHaveAttribute("data-grid", "off");
  await gridSetting.check();
  await expect(chart).toHaveAttribute("data-grid", "on");
  await page.keyboard.press("Escape");

  await chart.scrollIntoViewIfNeeded();
  const box = await chart.boundingBox();
  expect(box).not.toBeNull();
  await page.mouse.move(box.x + box.width * 0.55, box.y + box.height * 0.45);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -320);
  await page.keyboard.up("Control");

  await expect(page.getByRole("button", { name: "Сбросить" })).toBeVisible();
  await expect.poll(async () => range.getAttribute("data-from")).not.toBe(initial.from);
  const zoomedFrom = await range.getAttribute("data-from");

  // Pulling the chart right moves the viewport to older sessions.
  await page.mouse.move(box.x + box.width * 0.45, box.y + box.height * 0.45);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.70, box.y + box.height * 0.45, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => range.getAttribute("data-from")).not.toBe(zoomedFrom);
  expect((await range.getAttribute("data-from")) < zoomedFrom).toBeTruthy();

  const desktopShot = testInfo.outputPath("company-chart-history-desktop.png");
  await page.screenshot({ path: desktopShot, fullPage: true });
  await testInfo.attach("company-chart-history-desktop", { path: desktopShot, contentType: "image/png" });

  await page.getByRole("button", { name: "Сбросить" }).click();
  await expect(range).toHaveAttribute("data-from", initial.from);
  await expect(range).toHaveAttribute("data-to", initial.to);
  // A member's theme switch lives in the account menu.
  await page.locator(".account-button").click();
  await page.locator('.account-preferences .theme-chips [data-theme-option="light"]').click();
  await expect(page.locator("body")).toHaveAttribute("data-theme", "light");
  const lightShot = testInfo.outputPath("company-chart-history-light.png");
  await page.screenshot({ path: lightShot, fullPage: false });
  await testInfo.attach("company-chart-history-light", { path: lightShot, contentType: "image/png" });
  await page.locator('.account-preferences .theme-chips [data-theme-option="dark"]').click();
  await page.keyboard.press("Escape");

  // Hourly presets retain their established session behavior and do not claim
  // that the daily archive can be panned at the same density.
  await page.getByRole("button", { name: "1Н", exact: true }).click();
  await expect(range).toHaveCount(0);
  await page.getByRole("button", { name: "1М", exact: true }).click();
  await expect(range).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  // A phone has no Ctrl key and no wheel: it is told the gestures instead, as
  // the advanced chart already does.
  await expect(range).toContainText("Сведите или разведите пальцы", { useInnerText: true });
  await expect(range).not.toContainText("Ctrl", { useInnerText: true });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
  const mobileShot = testInfo.outputPath("company-chart-history-mobile.png");
  await page.screenshot({ path: mobileShot, fullPage: true });
  await testInfo.attach("company-chart-history-mobile", { path: mobileShot, contentType: "image/png" });
  expect(runtimeErrors).toEqual([]);
});

test("the opened period is stated once, not after a guess made before the width was known", async ({ page }) => {
  // Frames are slowed down so that a window reported in between is always seen.
  await page.addInitScript(() => {
    const frame = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (run) => frame(() => setTimeout(() => run(performance.now()), 80));
    window.statedFrom = [];
    new MutationObserver(() => {
      const from = document.querySelector('[data-testid="company-visible-range"]')?.dataset.from;
      if (from && window.statedFrom.at(-1) !== from) window.statedFrom.push(from);
    }).observe(document, { subtree: true, childList: true, attributes: true });
  });
  const { chart } = await openUrts(page, { sessions: weekdays("2026-12-23", 1200), trades: () => [] });
  await expect(chart).toHaveAttribute("data-visible-bars", /^\d+$/);
  await page.waitForTimeout(600);
  expect(await page.evaluate(() => window.statedFrom)).toEqual(["2025-12-24"]);   // 1Г, from the first session on
});

// ── Candle intervals ────────────────────────────────────────────────────────
// 23.12.2026, 12:20 Tashkent: URTS on 1Д was four hourly points.
const SESSIONS = weekdays("2026-12-23", 60);
const TODAY = SESSIONS.at(-1);
const NOON = new Date("2026-12-23T07:20:00Z");

async function openUrts(page, { ticker = "URTS", theme = "dark", width = 1440, trades, hours = [], since = "2026-10-01", market, answer = null, clock = "fixed", sessions = SESSIONS, broken = () => false } = {}) {
  await page.setViewportSize({ width, height: 1000 });
  if (clock === "fixed") await page.clock.setFixedTime(NOON);
  else await page.clock.install({ time: NOON });
  await page.addInitScript((value) => {
    localStorage.setItem("uz_stock_analyzer_theme", value);
    localStorage.setItem("uz_stock_analyzer_token", "member");
  }, theme);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const asked = [];
  const security = { ticker, name: "O'zRTXB", isin: "UZ7043200003", type: "stock", last_price: 13150, industry: "Finance" };
  const peer = { ...security, ticker: "ALKB", name: "Aloqabank", isin: "UZ7044760005", last_price: 2.3 };
  const history = sessions.map((date, i) => ({ date, open: 13000 + i, high: 13100 + i, low: 12900 + i, close: 13050 + i, volume: 100, value: 1305000 }));
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    const json = (body) => route.fulfill({ json: body });
    if (url.pathname === "/api/auth/me") return json({ user: { id: 1, email: "member@example.test" } });
    if (url.pathname === "/api/securities") return json({ ok: true, securities: { [ticker]: security, ALKB: peer } });
    if (url.pathname === "/api/market/stocks") return json({ stocks: [security, peer] });
    if (url.pathname === `/api/securities/${ticker}/info`) return json({ ok: true, security });
    if (url.pathname === `/api/price-history/${ticker}`) return json({ ok: true, as_of: TODAY, points: history });
    if (url.pathname === `/api/company/${ticker}/metrics`) return json({ ok: true, quality: { candles_enabled: true } });
    if (url.pathname === "/api/quotes/series") return json({ ok: true, series: { ALKB: history.map((p) => [p.date, p.close / 5000, p.value]) } });
    if (url.pathname === `/api/intraday/${ticker}`) {
      const interval = Number(url.searchParams.get("interval"));
      const days = Number(url.searchParams.get("days"));
      asked.push({ interval, days });
      if (answer) await answer({ interval, days });
      const from = new Date(NOON.getTime() - (days - 1) * 864e5).toISOString().slice(0, 10);
      const kept = (list) => list.filter((t) => t.day >= from);
      if (broken()) return json({ ok: false, error: "x", points: [] });
      const points = withHours(kept(trades()), kept(hours), interval);
      const whole = points.length && !points.some((point) => point.hourly);
      return json({ ok: true, interval, minutes_from: since, ...(whole ? {} : { market_minutes: market }), points });
    }
    return json({ ok: true, points: [], items: [], rows: [] });
  });
  await page.goto(`/company/${ticker}`);
  const chart = page.locator(".company-price-chart");
  await expect(chart).toBeVisible();
  const row = page.getByTestId("company-chart-intervals");
  return {
    chart, row, asked, errors,
    pick: (label) => row.getByRole("button", { name: new RegExp(`^${label},`) }).click(),
    button: (label) => row.getByRole("button", { name: new RegExp(`^${label},`) }),
    period: (label) => page.locator(".company-chart-ranges").getByRole("button", { name: label, exact: true }).click(),
    bars: async () => Number(await chart.getAttribute("data-visible-bars")),
  };
}

const week = () => SESSIONS.slice(-6).flatMap((day) => minuteTrades(day, day === TODAY ? every(2, 600, 738) : every(4)));

for (const [theme, width] of [["dark", 1440], ["light", 1440], ["dark", 390], ["light", 390]]) {
  test(`URTS offers minute candles above the chart (${theme}, ${width}px)`, async ({ page }, testInfo) => {
    const trades = week();
    const { chart, row, asked, errors, pick, button, period, bars } = await openUrts(page, { theme, width, trades: () => trades });
    await expect(row.getByRole("button")).toHaveText(["M1", "M3", "M5", "M10", "M15", "M30", "1ч", "D", "W", "M"]);
    await expect(button("D")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("group", { name: "Интервал свечей" })).toBeVisible();
    await expect(button("M5")).toHaveAccessibleName("M5, 5 минут");

    await period("1Д");
    await expect(button("1ч")).toHaveAttribute("aria-pressed", "true");
    await expect.poll(bars).toBe(3);                       // 10:00, 11:00, 12:00
    for (const label of ["D", "W", "M"]) await expect(button(label)).toBeDisabled();
    const today = trades.filter((t) => t.day === TODAY);
    for (const [label, size] of [["M1", 1], ["M3", 3], ["M5", 5], ["M10", 10], ["M15", 15], ["M30", 30], ["1ч", 60], ["M5", 5]]) {
      await pick(label);
      await expect(button(label)).toHaveAttribute("aria-pressed", "true");
      await expect(chart).toHaveAttribute("data-chart-interval", size === 60 ? "H" : `m${size}`);
      await expect.poll(bars).toBe(rolled(today, size).length);
    }
    await expect(page.getByTestId("cpc-minute-note")).toContainText("1 окт. 2026");
    await page.getByTestId("company-chart-type").click();
    await page.getByRole("menuitemradio", { name: "Свечи" }).click();
    await expect(chart).toHaveAttribute("data-chart-type", "candle");
    await page.locator(".company-chart-wrap").screenshot({ path: testInfo.outputPath(`urts-m5-${theme}-${width}.png`) });

    await period("1Н");                                    // the interval stays between the two
    await expect(chart).toHaveAttribute("data-chart-interval", "m5");
    await expect(button("D")).toBeEnabled();
    await expect(button("W")).toBeDisabled();
    await expect.poll(bars).toBeGreaterThan(rolled(today, 5).length);
    await pick("D");
    await expect.poll(bars).toBe(5);
    await period("1Д");
    await expect(chart).toHaveAttribute("data-chart-interval", "H");
    await period("1М");
    await expect(chart).toHaveAttribute("data-chart-interval", "D");
    await expect(button("D")).toHaveAttribute("aria-pressed", "true");

    expect(asked.every(({ days }) => days === 8)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(errors).toEqual([]);
  });
}

test("a long period opens on its latest minute candles and drags back to the older ones", async ({ page }) => {
  const trades = SESSIONS.slice(-20).flatMap((day) => minuteTrades(day, every(3)));
  const { chart, asked, pick, period, bars } = await openUrts(page, { trades: () => trades });
  await period("3М");
  await pick("M1");
  await expect(chart).toHaveAttribute("data-chart-interval", "m1");
  await expect.poll(bars).toBeGreaterThan(250);
  expect(await bars()).toBeLessThanOrEqual(325);
  expect(asked).toEqual([{ interval: 1, days: 60 }]);
  const range = page.getByTestId("company-visible-range");
  const opened = await range.getAttribute("data-from");
  await chart.scrollIntoViewIfNeeded();
  const box = await chart.boundingBox();
  await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.4);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.8, box.y + box.height * 0.4, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => (await range.getAttribute("data-from")) < opened).toBe(true);
  // «Макс» too: fitting 60 days of minutes into the width would show nothing.
  await period("Макс");
  await pick("M1");
  await expect.poll(bars).toBeLessThanOrEqual(325);
  // An average of days is not an average of minutes.
  await page.getByTestId("company-chart-indicators").click();
  await expect(page.getByRole("menuitemcheckbox", { name: /MA20/ })).toBeDisabled();
});

// Every issuer has the same intervals, not only the ones that trade all day.
test("a share with one or two trades has every interval and period", async ({ page }) => {
  const trades = [...minuteTrades(SESSIONS.at(-9), [615, 911]), ...minuteTrades(SESSIONS.at(-3), [703])];
  const { chart, row, errors, pick, button, period, bars } = await openUrts(page, { ticker: "BECMP", trades: () => trades,
    sessions: SESSIONS.filter((day) => trades.some((t) => t.day === day)) });
  await expect(row.getByRole("button")).toHaveText(["M1", "M3", "M5", "M10", "M15", "M30", "1ч", "D", "W", "M"]);
  // 1Д is its latest session: a single trade. 1Н holds the same one, 3М all three.
  for (const [label, count] of [["1Д", 1], ["1Н", 1], ["3М", 3]]) {
    await period(label);
    for (const [name, size] of [["M1", 1], ["M3", 3], ["M5", 5], ["M10", 10], ["M15", 15], ["M30", 30]]) {
      await pick(name);
      await expect(button(name)).toHaveAttribute("aria-pressed", "true");
      await expect(chart).toHaveAttribute("data-chart-interval", `m${size}`);
      await expect.poll(bars).toBe(count);
    }
    await pick("1ч");
    await expect(chart).toHaveAttribute("data-chart-interval", "H");
    await expect.poll(bars).toBeGreaterThanOrEqual(count);
  }
  expect(errors).toEqual([]);
});

// 23.12.2026: 1ч filled 1М and every minute interval drew one day, the only one
// whose minutes had been read back.
for (const [theme, width] of [["dark", 1440], ["light", 390]])
  test(`a month at a minute interval shows the whole month (${theme}, ${width}px)`, async ({ page }, testInfo) => {
    const today = minuteTrades(TODAY, every(2, 600, 738));
    const hours = SESSIONS.slice(-40).flatMap((day) => minuteTrades(day, every(60)));
    const { chart, pick, period, bars, errors } = await openUrts(page, { theme, width, since: TODAY, hours,
      trades: () => today, market: { from: TODAY, complete: false } });
    const inMonth = SESSIONS.filter((day) => day > "2026-11-23" && day < TODAY);
    const range = page.getByTestId("company-visible-range");
    const note = page.getByTestId("cpc-minute-note");
    await period("1М");
    for (const [label, size] of [["M1", 1], ["M5", 5], ["M30", 30]]) {
      await pick(label);
      await expect(chart).toHaveAttribute("data-chart-interval", `m${size}`);
      await expect.poll(bars).toBe(inMonth.length * 7 + rolled(today, size).length);
      await expect.poll(async () => String(await range.getAttribute("data-from")).slice(0, 10)).toBe(inMonth[0]);
      await expect(note).toContainText("показаны часовыми свечами; минуты за прошлые сессии ещё загружаются");
    }
    await page.locator(".company-chart-wrap").screenshot({ path: testInfo.outputPath(`urts-month-${theme}-${width}.png`) });
    // One day of hours is never passed off as M5.
    await period("1Д");
    await pick("M5");
    await expect.poll(bars).toBe(rolled(today, 5).length);
    await expect(note).not.toContainText("часовыми");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(errors).toEqual([]);
  });

// 23.12.2026, UZTLP on 1Г at M1: that day alone was drawn, though the share trades daily.
for (const [theme, width] of [["dark", 1440], ["light", 390]])
  test(`minute candles go back past the stored days on every period (${theme}, ${width}px)`, async ({ page }, testInfo) => {
    const today = minuteTrades(TODAY, every(10, 600, 738), 11900);
    const hours = SESSIONS.slice(-15).flatMap((day) => minuteTrades(day, every(60), 11900));
    let down = false;
    const { chart, pick, period, bars, errors } = await openUrts(page, { ticker: "UZTLP", theme, width, since: TODAY, hours,
      trades: () => today, market: { from: TODAY, complete: false }, sessions: weekdays("2026-12-23", 700), broken: () => down });
    const range = page.getByTestId("company-visible-range");
    const from = async () => String(await range.getAttribute("data-from"));
    const note = page.getByTestId("cpc-minute-note");
    for (const label of ["3М", "1Г", "Макс"]) {
      await period(label);
      await pick("M1");
      await expect(chart).toHaveAttribute("data-chart-interval", "m1");
      await expect.poll(from).toMatch(/^2026-(0\d|1[01])-\d\d$/);         // a day before the hours, without a made-up time
      await expect(note).toContainText("с 23 дек. 2026");
      await expect(note).toContainText("Остальные дни показаны дневными свечами");
    }
    await page.locator(".company-chart-wrap").screenshot({ path: testInfo.outputPath(`uztlp-m1-${theme}-${width}.png`) });
    await chart.scrollIntoViewIfNeeded();
    const opened = await from();
    const box = await chart.boundingBox();
    await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.4);
    await expect(page.locator(".cpc-tt-date")).not.toContainText(":");
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.8, box.y + box.height * 0.4, { steps: 8 });
    await page.mouse.up();
    await expect.poll(async () => (await from()) < opened).toBe(true);
    await period("1Г");
    await pick("1ч");
    await expect(page.getByTestId("cpc-hourly-note")).toContainText("с 3 дек. 2026");
    await expect.poll(from).toMatch(/^2026-(0\d|1[01])-/);
    await period("1Д");
    await pick("M1");
    await expect.poll(bars).toBe(rolled(today, 1).length);
    await expect(note).not.toContainText("дневными");
    // A read that failed is not passed off as days without minutes.
    down = true;
    await period("1Г");
    await pick("M5");
    await expect(page.locator(".cpc-empty")).toContainText("Не удалось загрузить бары");
    down = false;
    await page.locator(".cpc-empty").getByRole("button", { name: "Повторить" }).click();
    await expect(chart).toHaveAttribute("data-chart-interval", "m5");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(errors).toEqual([]);
  });

test("a week at a minute interval shows the days the minutes lack", async ({ page }) => {
  const today = minuteTrades(TODAY, every(10, 600, 738), 11900);
  const { pick, period, bars } = await openUrts(page, { ticker: "UZTLP", since: TODAY, trades: () => today,
    market: { from: TODAY, complete: false } });
  await period("1Н");
  await pick("M1");
  await expect.poll(bars).toBe(4 + rolled(today, 1).length);
  await expect(page.getByTestId("cpc-minute-note")).toContainText("дневными свечами");
});

test("a month of loaded minutes opens whole too", async ({ page }) => {
  const trades = SESSIONS.slice(-30).flatMap((day) => minuteTrades(day, every(3)));
  const { pick, period, bars } = await openUrts(page, { trades: () => trades });
  await period("1М");
  await pick("M1");
  await expect.poll(bars).toBeGreaterThan(2000);
  await expect(page.getByTestId("company-visible-range")).toHaveAttribute("data-from", /^2026-11-24/);
  await expect(page.getByTestId("cpc-minute-note")).not.toContainText("часовыми");
});

test("a share without minute data says so and keeps the way back", async ({ page }) => {
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  const hours = minuteTrades(TODAY, every(60, 600, 780));
  let interval = 60;
  const { chart, row, button, pick, period, bars } = await openUrts(page, {
    since: null, trades: () => (interval === 60 ? hours : []),
    answer: async (asked) => { interval = asked.interval; if (interval !== 60) await held; } });
  await period("1Д");
  await expect.poll(bars).toBe(3);
  await pick("M5");
  await expect(page.locator(".company-chart-wrap")).toContainText("Загрузка баров");
  await expect(row).toBeVisible();
  release();
  await expect(page.locator(".company-chart-wrap")).toContainText("минутных данных");
  await expect(chart).toHaveCount(0);
  await expect(button("M5")).toHaveAttribute("aria-pressed", "true");
  await pick("1ч");
  await expect.poll(bars).toBe(3);
});

// 23.12.2026: the minutes of past sessions were still being read back, and M5 said
// the share had none for 60 days.
for (const { name, market, says, period: range = "3М" } of [
  { name: "no minutes are loaded yet", market: { from: null, complete: false }, says: "Минутные данные ещё загружаются" },
  { name: "only the latest sessions are loaded", market: { from: "2026-12-21", complete: false }, says: "Минутные данные пока загружены с 21 дек. 2026" },
  { name: "the same on a short period", market: { from: "2026-12-21", complete: false }, says: "Минутные данные пока загружены с 21 дек. 2026", period: "1Н" },
  { name: "the short period itself is loaded", market: { from: "2026-12-01", complete: false }, says: "За последние сессии минутных данных", period: "1Н" },
  { name: "every kept session is loaded", market: { from: "2026-10-26", complete: true }, says: "нет минутных данных за последние 60 дней" },
  { name: "the answer does not say", market: undefined, says: "нет минутных данных за последние 60 дней" },
]) test(`an empty minute chart tells what is known: ${name}`, async ({ page }, testInfo) => {
  let interval = 60;
  const hours = minuteTrades(TODAY, every(60, 600, 780));
  const { row, chart, pick, period, bars } = await openUrts(page, { since: null, market,
    trades: () => (interval === 60 ? hours : []), answer: (asked) => { interval = asked.interval; } });
  await period(range);
  await pick("M5");
  // The days themselves are known: they are drawn, and the note says why by the day.
  await expect(chart).toHaveAttribute("data-chart-interval", "m5");
  await expect.poll(bars).toBeGreaterThanOrEqual(5);
  const note = page.getByTestId("cpc-minute-note");
  await expect(note).toContainText(says);
  await expect(note).toContainText("График построен дневными свечами");
  if (!says.includes("60 дней")) await expect(note).not.toContainText("60 дней");
  await expect(row).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("empty-minutes.png") });
  await pick("1ч");
  await expect.poll(bars).toBeGreaterThanOrEqual(3);
});

test("a slow answer for the interval left behind never replaces the one on screen", async ({ page }) => {
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  const trades = week();
  const { chart, asked, pick, period, bars } = await openUrts(page, {
    trades: () => trades, answer: ({ interval }) => (interval === 1 ? held : null) });
  await period("1Д");
  await pick("M1");
  await expect.poll(() => asked.some((a) => a.interval === 1)).toBe(true);
  await pick("M15");
  const wanted = rolled(trades.filter((t) => t.day === TODAY), 15).length;
  await expect.poll(bars).toBe(wanted);
  const late = page.waitForResponse((r) => r.url().includes("interval=1&") || r.url().endsWith("interval=1"));
  release();
  await late;
  await expect(chart).toHaveAttribute("data-chart-interval", "m15");
  expect(await bars()).toBe(wanted);
});

test("new minutes appear while the session is on, without moving the reader", async ({ page }) => {
  let trades = week();
  const { chart, asked, pick, period, bars } = await openUrts(page, { trades: () => trades, clock: "running" });
  await period("1Д");
  await pick("M1");
  const before = rolled(trades.filter((t) => t.day === TODAY), 1).length;
  await expect.poll(bars).toBe(before);
  trades = [...trades, ...minuteTrades(TODAY, [739, 740, 741, 742, 743])];
  await page.clock.runFor(121_000);
  await expect.poll(bars).toBe(before + 5);                // the view follows the session …
  expect(asked.at(-1)).toEqual({ interval: 1, days: 1 });  // … and only the day is read again
  await chart.scrollIntoViewIfNeeded();
  const box = await chart.boundingBox();
  await page.mouse.move(box.x + box.width * 0.4, box.y + box.height * 0.4);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -300);
  await page.keyboard.up("Control");
  await page.clock.runFor(500);
  await expect.poll(bars).toBeLessThan(before);
  const zoomed = await bars();
  trades = [...trades, ...minuteTrades(TODAY, [744, 745, 746, 747, 748])];
  const reads = asked.length;
  await page.clock.runFor(121_000);
  await expect.poll(() => asked.length).toBeGreaterThan(reads);
  await page.clock.runFor(500);
  expect(Math.abs(await bars() - zoomed)).toBeLessThanOrEqual(1);
});

test("a comparison stays on daily closes and says why", async ({ page }) => {
  const trades = week();
  const { chart, button, pick, period } = await openUrts(page, { trades: () => trades });
  await period("3М");
  await pick("M15");
  await expect(chart).toHaveAttribute("data-chart-interval", "m15");
  await page.getByTestId("company-chart-compare").click();
  await page.getByRole("menuitemcheckbox", { name: /Aloqabank/ }).click();
  await expect(chart).toHaveAttribute("data-series", /cmp:ALKB/);
  await expect(chart).toHaveAttribute("data-chart-interval", "D");
  await expect(button("M15")).toBeDisabled();
  await expect(page.getByTestId("cpc-compare-daily")).toContainText("дневным ценам");
  await page.getByRole("menuitemcheckbox", { name: /Aloqabank/ }).click();
  await expect(chart).toHaveAttribute("data-chart-interval", "m15");
});
