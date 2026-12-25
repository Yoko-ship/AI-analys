import { test, expect } from "@playwright/test";
import { readFileSync } from 'node:fs';
import { drawn, every, minuteTrades, page as feedPage, plotColours, qzsmTrades, rolled, volumeBand, weekdays } from './intraday-feed.js';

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

  // A period never changes the interval, and the archive stays a drag away.
  await page.getByRole("button", { name: "1Н", exact: true }).click();
  await expect(chart).toHaveAttribute("data-chart-interval", "D");
  await expect(range).toBeVisible();
  await page.getByRole("button", { name: "1М", exact: true }).click();

  await page.setViewportSize({ width: 390, height: 844 });
  // A phone is told its gestures, as on the advanced chart.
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

// ── Candle intervals (the owner's specification of 23.12.2026) ───────────────
const SESSIONS = weekdays("2026-12-23", 60);
const TODAY = SESSIONS.at(-1);
const NOON = new Date("2026-12-23T07:20:00Z");           // 12:20 in Tashkent
const LABELS = ["M1", "M3", "M5", "M10", "M15", "M30", "1ч", "D", "W", "M"];
const PERIODS = ["1Д", "1Н", "1М", "3М", "6М", "YTD", "1Г", "3Г", "5Л", "Макс"];

async function openUrts(page, { ticker = "URTS", theme = "dark", width = 1440, trades, hours = [], since = "2026-10-01", market, answer = null, clock = "fixed", sessions = SESSIONS, broken = () => false, now = NOON, today = TODAY, asOf = today, go = true } = {}) {
  await page.setViewportSize({ width, height: 1000 });
  if (clock === "fixed") await page.clock.setFixedTime(now);
  else await page.clock.install({ time: now });
  await page.addInitScript((value) => {
    localStorage.setItem("uz_stock_analyzer_theme", value);
    localStorage.setItem("uz_stock_analyzer_token", "member");
  }, theme);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const asked = [];
  const security = { ticker, name: "O'zRTXB", isin: "UZ7043200003", type: "stock", last_price: 13150, industry: "Finance" };
  const peer = { ...security, ticker: "ALKB", name: "Aloqabank", isin: "UZ7044760005", last_price: 2.3 };
  const history = sessions.map((date, i) => ({ date, open: 13000 + i, high: 13100 + i, low: 12900 + i, close: 13050 + i, volume: 100, value: 1305000, trades: 12 }));
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    const json = (body) => route.fulfill({ json: body });
    if (url.pathname === "/api/auth/me") return json({ user: { id: 1, email: "member@example.test" } });
    if (url.pathname === "/api/securities") return json({ ok: true, securities: { [ticker]: security, ALKB: peer } });
    if (url.pathname === "/api/market/stocks") return json({ stocks: [security, peer] });
    if (url.pathname.endsWith("/info")) return json({ ok: true, security });
    if (url.pathname.startsWith("/api/price-history/")) return json({ ok: true, as_of: asOf, points: history });
    if (url.pathname.endsWith("/metrics")) return json({ ok: true, quality: { candles_enabled: true } });
    if (url.pathname === "/api/quotes/series") return json({ ok: true, series: { ALKB: history.map((p) => [p.date, p.close / 5000, p.value]) } });
    if (url.pathname.startsWith("/api/intraday/")) {
      const ask = { interval: Number(url.searchParams.get("interval")), days: Number(url.searchParams.get("days")), before: url.searchParams.get("before") };
      asked.push(ask);
      if (answer) await answer(ask);
      if (broken()) return json({ ok: false, error: "x", points: [] });
      const body = feedPage(url, today, trades(), hours);
      const whole = body.points.length && !body.points.some((point) => point.hourly);
      return json({ ...body, minutes_from: since, ...(whole ? {} : { market_minutes: market }) });
    }
    return json({ ok: true, points: [], items: [], rows: [] });
  });
  const chart = page.locator(".company-price-chart");
  const row = page.getByTestId("company-chart-intervals");
  const ranges = page.locator(".company-chart-ranges");
  const range = page.getByTestId("company-visible-range");
  const periodButton = (label) => ranges.getByRole("button", { name: label, exact: true });
  const at = async (x, y) => {
    await chart.scrollIntoViewIfNeeded();
    const box = await chart.boundingBox();
    return [box.x + box.width * x, box.y + box.height * y];
  };
  if (go) {
    await page.goto(`/company/${ticker}`);
    await expect(chart).toBeVisible();
  }
  return {
    chart, row, asked, errors, range, periodButton, at,
    line: page.getByTestId("candle-line"),
    pick: (label) => row.getByRole("button", { name: new RegExp(`^${label},`) }).click(),
    button: (label) => row.getByRole("button", { name: new RegExp(`^${label},`) }),
    period: (label) => periodButton(label).click(),
    bars: async () => Number(await chart.getAttribute("data-visible-bars")),
    from: async () => String(await range.getAttribute("data-from")),
    to: async () => String(await range.getAttribute("data-to")),
    drag: async (dx, y = 0.4) => {
      const [x0, y0] = await at(0.5, y);
      await page.mouse.move(x0, y0);
      await page.mouse.down();
      await page.mouse.move(x0 + dx, y0, { steps: 10 });
      await page.mouse.up();
    },
    wheel: async (dy, { x = 0.5, ctrl = false, dx = 0 } = {}) => {
      await page.mouse.move(...await at(x, 0.4));
      if (ctrl) await page.keyboard.down("Control");
      await page.mouse.wheel(dx, dy);
      if (ctrl) await page.keyboard.up("Control");
    },
  };
}

const traded = (count, step = 5) => SESSIONS.slice(-count).flatMap((day) => minuteTrades(day, day === TODAY ? every(step, 600, 740) : every(step)));

for (const [theme, width] of [["dark", 1440], ["light", 1440], ["dark", 390], ["light", 390]])
  test(`every interval opens on its own days and a period never changes it (${theme}, ${width}px)`, async ({ page }, testInfo) => {
    const trades = traded(45, 2);
    const { chart, row, errors, pick, button, period, periodButton, bars, from, line } = await openUrts(page, { theme, width, trades: () => trades });
    await expect(row.getByRole("button")).toHaveText(LABELS);
    await expect(button("D")).toHaveAttribute("aria-pressed", "true");
    await expect(periodButton("1Г")).toHaveAttribute("aria-pressed", "true");
    await expect(button("M5")).toHaveAccessibleName("M5, 5 минут");
    for (const [label, days, size] of [["M1", 1, 1], ["M3", 2, 3], ["M5", 2, 5], ["M10", 3, 10], ["M15", 5, 15], ["M30", 10, 30]]) {
      await pick(label);
      await expect(chart).toHaveAttribute("data-chart-interval", `m${size}`);
      await expect(chart).toHaveAttribute("data-chart-type", "candle");
      await expect(chart).toHaveAttribute("data-series", "level,price,volume");
      const shown = SESSIONS.slice(-days);
      await expect.poll(bars).toBe(drawn(trades, size, shown, { openDay: TODAY }));
      await expect.poll(async () => (await from()).slice(0, 10)).toBe(shown[0]);
      await expect(ranges(page).locator('[aria-pressed="true"]')).toHaveCount(0);
      if (label === "M5") await page.locator(".company-chart-wrap").screenshot({ path: testInfo.outputPath(`urts-m5-${theme}-${width}.png`) });
    }
    await pick("1ч");
    await expect.poll(async () => (await from()).slice(0, 10)).toBe("2026-11-24");
    await expect(line).toContainText("URTS · 1ч · 23.12.2026 12:00–13:00".replaceAll(" · ", ""));

    // Which periods each interval takes, and that pressing them leaves it alone.
    for (const [label, allowed] of [["M1", 2], ["M5", 3], ["1ч", 4]]) {
      await pick(label);
      for (const [i, name] of PERIODS.entries()) {
        if (i < allowed) await expect(periodButton(name)).toBeEnabled(); else await expect(periodButton(name)).toBeDisabled();
      }
      await period(PERIODS[allowed - 1]);
      await expect(periodButton(PERIODS[allowed - 1])).toHaveAttribute("aria-pressed", "true");
      await expect(button(label)).toHaveAttribute("aria-pressed", "true");
    }
    await pick("M1");                                      // 3М does not fit: M1's own day again
    await expect(ranges(page).locator('[aria-pressed="true"]')).toHaveCount(0);
    await expect.poll(bars).toBe(drawn(trades, 1, [TODAY], { openDay: TODAY }));
    await expect(periodButton("1М")).toHaveAttribute("title", "Для M1 — до 1 недели. Выберите 1ч или D");
    await periodButton("1М").click({ force: true });       // greyed: it says why and changes nothing
    await expect(page.getByTestId("chart-hint")).toHaveText("Для M1 — до 1 недели. Выберите 1ч или D");
    await expect(button("M1")).toHaveAttribute("aria-pressed", "true");
    await period("1Н");
    await expect.poll(bars).toBe(drawn(trades, 1, SESSIONS.slice(-5), { openDay: TODAY }));
    await period("1Н");                                    // pressed again: M1's own day
    await expect.poll(bars).toBe(drawn(trades, 1, [TODAY], { openDay: TODAY }));
    await pick("W");
    await expect(periodButton("1М")).toBeDisabled();
    await expect(periodButton("3М")).toBeEnabled();
    await pick("M");
    await expect(periodButton("3М")).toBeDisabled();
    await expect(periodButton("6М")).toBeEnabled();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(errors).toEqual([]);
  });

const ranges = (page) => page.locator(".company-chart-ranges");

test("the line above the chart tells the last candle and the one under the cursor", async ({ page }) => {
  const trades = traded(3);
  const { chart, pick, line, at, drag } = await openUrts(page, { trades: () => trades });
  await expect(line).toHaveText(/^URTSD23\.12\.2026, срО\s13\s059Макс\s13\s159Мин\s12\s959Закр\s13\s109\+0,01%Объём\s100 шт \/ 1,3 млн сум12 сделокидёт$/);
  await pick("M10");
  await expect(line).toHaveAttribute("data-date", "2026-12-23T12:10");
  await expect(line).toContainText("23.12.2026 12:10");
  await expect(line).toContainText("2 сделки");
  await expect(line).not.toContainText("идёт");            // it is 12:20
  await page.mouse.move(...await at(0.2, 0.4));
  await expect(line).not.toHaveAttribute("data-date", "2026-12-23T12:10");
  await expect(page.locator(".cpc-tt-date")).toHaveText(/^2[12]\.12\.2026 1\d:\d0$/);
  await expect(page.locator(".cpc-tooltip")).toContainText("Сделки2 сделки");
  // While the chart is dragged nothing is pointed at; the figures return after it.
  await page.mouse.down();
  await page.mouse.move(...await at(0.3, 0.4), { steps: 4 });
  await expect(page.locator(".cpc-tooltip")).toHaveCount(0);
  await page.mouse.up();
  await expect(page.locator(".cpc-tooltip")).toBeVisible();
  await drag(0);
  await expect(chart).toHaveAttribute("data-chart-interval", "m10");
});

test("a quiet day opens on the last one somebody traded on", async ({ page }) => {
  const trades = traded(6).filter((t) => t.day < "2026-12-22");
  const { pick, bars } = await openUrts(page, { trades: () => trades });
  await pick("M5");
  await expect.poll(bars).toBe(drawn(trades, 5, ["2026-12-18", "2026-12-21"], { openDay: TODAY }));
  await expect(page.getByTestId("last-trades")).toHaveText("Последние сделки — 21.12.2026");
});

test("the wheel zooms at the cursor down to ten candles, with Ctrl as without, and says once how to scroll", async ({ page }) => {
  test.slow();                                             // some twenty notches, each a drawing
  const trades = traded(45);
  const { chart, pick, period, periodButton, bars, from, to, wheel, at, drag } = await openUrts(page, { trades: () => trades });
  await pick("M5");
  await period("1Н");
  await expect.poll(bars).toBe(drawn(trades, 5, SESSIONS.slice(-5), { openDay: TODAY }));
  await page.mouse.move(...await at(0.5, 0.4));            // brings the chart into view first
  const scrolled = await page.evaluate(() => window.scrollY), fiveDays = await bars();
  await wheel(-60);
  await expect.poll(bars).toBeLessThan(fiveDays);
  await expect(page.getByTestId("chart-hint")).toHaveText("Колесо меняет масштаб. Esc — прокрутка страницы");
  await expect(page.getByTestId("chart-hint")).toHaveCount(0);
  await wheel(-60);
  await page.waitForTimeout(150);
  await expect(page.getByTestId("chart-hint")).toHaveCount(0);        // once is enough
  expect(await page.evaluate(() => window.scrollY)).toBe(scrolled);
  await period("1Н");
  await expect(periodButton("1Н")).toHaveAttribute("aria-pressed", "true");
  await expect.poll(bars).toBe(fiveDays);

  const week = await bars();
  await wheel(-100, { ctrl: true });
  await expect.poll(bars).toBeLessThan(week);
  await expect(ranges(page).locator('[aria-pressed="true"]')).toHaveCount(0);   // no longer that period
  await expect(chart).toHaveAttribute("data-at-end", "true");
  expect(await to()).toBe("2026-12-23T12:15");
  for (let i = 0; i < 16; i += 1) await wheel(-120, { ctrl: true });
  await expect.poll(bars).toBe(10);

  // Away from the end the candle under the cursor stays under it.
  await drag(500);
  await expect(chart).toHaveAttribute("data-at-end", "false");
  const pointed = async () => { await page.mouse.move(...await at(0.31, 0.4)); await page.mouse.move(...await at(0.31, 0.41)); return page.locator(".cpc-tt-date").textContent(); };
  const before = await pointed();
  const open = await bars();
  await wheel(120, { ctrl: true, x: 0.31 });
  await expect.poll(bars).toBeGreaterThan(open);
  expect(await pointed()).toBe(before);
});

// Task 102860: the wheel is the chart's from the first move of the mouse over the
// plot; leaving it or Esc hands it back, and a page being scrolled keeps it.
const scrollTop = (page) => page.evaluate(() => window.scrollY);
const HELD = ["data-wheel", "zoom"], PAGES = ["data-wheel", /.*/];
/** The page wheeled down under a mouse that stays put, until `chart` is under it. */
async function scrollOnto(page, chart) {
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await page.setViewportSize({ width: 1440, height: 420 });
  const start = await chart.boundingBox();
  const spot = [start.x + start.width * 0.4, 330];
  expect(start.y).toBeGreaterThan(spot[1]);                            // it is not there yet
  await page.mouse.move(spot[0] - 40, spot[1]);
  await page.mouse.move(...spot);
  const under = async () => { const box = await chart.boundingBox(); return box.y + 60 < spot[1] && box.y + box.height - 60 > spot[1]; };
  for (let i = 0; i < 40 && !await under(); i += 1) { await page.mouse.wheel(0, 60); await page.waitForTimeout(40); }
  expect(await under()).toBe(true);
  return spot;
}

for (const [tab, theme] of [["Обзор", "dark"], ["История цен", "light"]]) {
  // One interval to a test: each has the whole time limit to itself.
  for (const [label, size, days] of [["M1", 1, 1], ["M5", 5, 2]])
    test(`the wheel zooms as soon as the mouse is over the chart, without a click (${tab}, ${label}, ${theme})`, async ({ page }, testInfo) => {
      const trades = traded(45);
      const { chart, pick, bars, from, to, wheel, at, errors } = await openUrts(page, { ticker: "UZTL", theme, trades: () => trades });
      if (tab !== "Обзор") await page.getByRole("button", { name: tab, exact: true }).click();
      await pick(label);
      const opened = drawn(trades, size, SESSIONS.slice(-days), { openDay: TODAY });
      await expect(chart).toHaveAttribute("data-chart-interval", `m${size}`);
      await expect.poll(bars).toBe(opened);                // not the count of the interval before
      await expect(chart).not.toHaveAttribute(...PAGES);
      const view = [await from(), await to()];
      const look = () => chart.evaluate((el) => { const css = getComputedStyle(el); return [css.outlineStyle, el.clientWidth, el.clientHeight]; });
      const before = await look();
      await page.mouse.move(...await at(0.31, 0.4));
      await expect(chart).toHaveAttribute(...HELD);
      expect([await from(), await to()]).toEqual(view);                // a pass of the mouse moves and frames nothing
      expect(await look()).toEqual(before);
      if (size === 1) await page.locator(".company-chart-wrap").screenshot({ path: testInfo.outputPath(`wheel-hover-${theme}.png`) });

      const y = await scrollTop(page);
      await wheel(-120, { x: 0.31 });
      await expect.poll(bars).toBeLessThan(opened);
      const closer = await bars();
      await wheel(120, { x: 0.31 });
      await expect.poll(bars).toBeGreaterThan(closer);
      expect(await scrollTop(page)).toBe(y);

      // Out and back, still without a click.
      const left = await chart.boundingBox();
      await page.mouse.move(left.x + left.width / 2, left.y - 40);
      await expect(chart).not.toHaveAttribute(...PAGES);
      const wide = await bars();
      await wheel(-120);
      await expect.poll(bars).toBeLessThan(wide);
      expect(await scrollTop(page)).toBe(y);
      expect(errors).toEqual([]);
    });

  test(`at either limit of a zoom the page stays where it is, and the candle under the cursor too (${tab}, ${theme})`, async ({ page }) => {
    test.slow();                                           // some thirty notches, each a drawing
    const trades = traded(45);
    const { chart, pick, bars, wheel, at, drag, errors } = await openUrts(page, { ticker: "UZTL", theme, trades: () => trades });
    if (tab !== "Обзор") await page.getByRole("button", { name: tab, exact: true }).click();
    await pick("M5");
    const opened = drawn(trades, 5, SESSIONS.slice(-2), { openDay: TODAY });
    await expect.poll(bars).toBe(opened);
    await page.mouse.move(...await at(0.5, 0.4));
    const y = await scrollTop(page);
    // The hint stays for a moment only: a slow machine must not wheel past it.
    const limit = page.getByTestId("chart-hint").filter({ hasText: "Для M5 — до 1 месяца. Выберите 1ч или D" });
    await expect.poll(async () => { await page.mouse.wheel(0, 120); return limit.count(); }, { timeout: 40_000, intervals: [20] }).toBe(1);
    await wheel(120);
    await page.waitForTimeout(150);
    expect(await scrollTop(page)).toBe(y);

    await page.mouse.dblclick(...await at(0.5, 0.4));
    await expect.poll(bars).toBe(opened);
    for (let i = 0; i < 12; i += 1) await page.mouse.wheel(0, -120);
    await expect.poll(bars).toBe(10);
    await wheel(-120);
    await page.waitForTimeout(150);
    expect(await scrollTop(page)).toBe(y);
    // Away from the end the candle under the cursor stays under it.
    await drag(500);
    await drag(500);                                       // «История цен» draws ten candles wider than that
    await expect(chart).toHaveAttribute("data-at-end", "false");
    const pointed = async () => { await page.mouse.move(...await at(0.31, 0.4)); await page.mouse.move(...await at(0.31, 0.41)); return page.locator(".cpc-tt-date").textContent(); };
    const candle = await pointed();
    await wheel(120, { x: 0.31 });
    await expect.poll(bars).toBeGreaterThan(10);
    expect(await pointed()).toBe(candle);
    expect(await scrollTop(page)).toBe(y);
    expect(errors).toEqual([]);
  });
}

test("a page scroll passes over the chart; after a pause and a real move the wheel is the chart's", async ({ page }) => {
  const trades = traded(45);
  const { chart, pick, bars, errors } = await openUrts(page, { ticker: "UZTL", trades: () => trades });
  await pick("M5");
  const opened = drawn(trades, 5, SESSIONS.slice(-2), { openDay: TODAY });
  await expect.poll(bars).toBe(opened);
  const [x, y] = await scrollOnto(page, chart);
  await expect(chart).not.toHaveAttribute(...PAGES);
  const arrived = await scrollTop(page);
  // A hand that moves while it scrolls. The page sends the move itself, right
  // after the wheel, so that a slow machine puts no pause between the two.
  await page.evaluate(([clientX, clientY]) => window.addEventListener("wheel", (event) => event.target.dispatchEvent(
    new PointerEvent("pointermove", { bubbles: true, pointerType: "mouse", isPrimary: true, clientX, clientY })), { once: true }), [x + 30, y]);
  await page.mouse.wheel(0, 60);
  await expect.poll(() => scrollTop(page)).toBeGreaterThan(arrived);
  await expect(chart).not.toHaveAttribute(...PAGES);
  await page.waitForTimeout(400);
  const rested = await scrollTop(page);
  await page.mouse.move(x + 32, y + 1);                    // a hand that trembles after it
  await page.mouse.wheel(0, 30);
  await expect.poll(() => scrollTop(page)).toBeGreaterThan(rested);
  await expect(chart).not.toHaveAttribute(...PAGES);
  expect(await bars()).toBe(opened);

  await page.waitForTimeout(400);
  const stopped = await scrollTop(page);
  await page.mouse.move(x + 60, y, { steps: 4 });
  await page.mouse.wheel(0, -120);
  await expect.poll(bars).toBeLessThan(opened);
  expect(await scrollTop(page)).toBe(stopped);
  expect(errors).toEqual([]);
});

test("a click takes the wheel at once from a page just scrolled", async ({ page }) => {
  const trades = traded(45);
  const { chart, pick, bars } = await openUrts(page, { trades: () => trades });
  await pick("M5");
  const opened = drawn(trades, 5, SESSIONS.slice(-2), { openDay: TODAY });
  await expect.poll(bars).toBe(opened);
  await scrollOnto(page, chart);
  await expect(chart).not.toHaveAttribute(...PAGES);
  await page.mouse.down();
  await page.mouse.up();
  await expect(chart).toHaveAttribute(...HELD);
  await page.mouse.wheel(0, -120);
  await expect.poll(bars).toBeLessThan(opened);
});

test("Esc gives the wheel back to the page until the mouse leaves or clicks", async ({ page }) => {
  const trades = traded(45);
  const { chart, pick, period, bars, wheel, at, drag } = await openUrts(page, { trades: () => trades });
  await pick("M5");
  await period("1Н");
  await expect.poll(bars).toBe(drawn(trades, 5, SESSIONS.slice(-5), { openDay: TODAY }));
  await drag(60);
  await expect(chart).toHaveAttribute(...HELD);            // moving the chart does not end it
  await page.keyboard.press("Escape");
  await expect(chart).not.toHaveAttribute(...PAGES);
  const y = await scrollTop(page), open = await bars();
  await page.waitForTimeout(400);
  await page.mouse.move(...await at(0.3, 0.3), { steps: 4 });
  await wheel(120);                                        // the mouse has not left the chart
  await expect.poll(() => scrollTop(page)).toBeGreaterThan(y);
  expect(await bars()).toBe(open);
  await expect(chart).not.toHaveAttribute(...PAGES);

  await page.mouse.click(...await at(0.5, 0.4));
  await expect(chart).toHaveAttribute(...HELD);
  await page.keyboard.press("Escape");
  await expect(chart).not.toHaveAttribute(...PAGES);
  const box = await chart.boundingBox();
  await page.mouse.move(box.x - 60, box.y + box.height * 0.4);
  await page.mouse.move(...await at(0.5, 0.4), { steps: 4 });
  await expect(chart).toHaveAttribute(...HELD);
});

// All of it within the quarter of a second a page counts as being scrolled: every
// event carries the same time, and each state is waited for until it is drawn, so
// that the speed of the machine decides nothing.
test("a click ends the page's scroll: right after Esc, out and back takes the wheel again", async ({ page }) => {
  const trades = traded(45);
  const { chart, pick, bars, at } = await openUrts(page, { trades: () => trades });
  await pick("M5");
  await expect.poll(bars).toBe(drawn(trades, 5, SESSIONS.slice(-2), { openDay: TODAY }));
  const [x, y] = await at(0.5, 0.4);
  await page.mouse.move(5, 5);
  const states = await page.evaluate(async ([clientX, clientY]) => {
    const canvas = document.elementFromPoint(clientX, clientY), host = document.querySelector(".company-price-chart");
    const start = performance.now();
    const send = (target, event) => target.dispatchEvent(Object.defineProperty(event, "timeStamp", { value: start }));
    const pointer = (type, left = clientX, target = canvas, bubbles = true) => send(target, new PointerEvent(type,
      { bubbles, pointerType: "mouse", isPrimary: true, button: 0, clientX: left, clientY }));
    const drawnState = async (expected) => {
      const state = () => host.getAttribute("data-wheel"), until = performance.now() + 5000;
      do await new Promise((resolve) => { setTimeout(resolve, 100); }); while (state() !== expected && performance.now() < until);
      return state();
    };
    const seen = [];
    send(canvas, new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 60, clientX, clientY }));
    pointer("pointermove", clientX + 40);
    seen.push(await drawnState(null));                     // the page is still being scrolled
    pointer("pointerdown"); pointer("pointerup");
    seen.push(await drawnState("zoom"));
    send(window, new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    pointer("pointermove", clientX + 40);
    seen.push(await drawnState(null));                     // Esc holds while the mouse stays
    pointer("pointerleave", clientX, host, false);
    pointer("pointermove", 5, document.body);
    pointer("pointermove");
    seen.push(await drawnState("zoom"));
    return seen;
  }, [x, y]);
  expect(states).toEqual([null, "zoom", null, "zoom"]);
});

test("the axes and a trend line being drawn leave the wheel to the page", async ({ page }) => {
  const trades = traded(45);
  const { chart, pick, bars, at } = await openUrts(page, { trades: () => trades });
  await pick("M5");
  const opened = drawn(trades, 5, SESSIONS.slice(-2), { openDay: TODAY });
  await expect.poll(bars).toBe(opened);
  const box = await chart.boundingBox();
  for (const [x, y] of [[0.99, 0.4], [0.5, 1 - 8 / box.height]]) {
    const [left, top] = await at(x, y);
    await page.mouse.move(5, 5);
    await page.mouse.move(left, top);
    await page.mouse.move(left - 2, top + 2);
    await page.mouse.down();
    await page.mouse.up();
    await page.waitForTimeout(100);
    await expect(chart).not.toHaveAttribute(...PAGES);
  }

  await page.mouse.move(...await at(0.5, 0.4));
  await expect(chart).toHaveAttribute(...HELD);
  await page.getByTestId("company-chart-draw").click();
  await page.mouse.click(...await at(0.3, 0.4));
  await expect(chart).toHaveAttribute("data-trend-points", "1");
  await expect(chart).not.toHaveAttribute(...PAGES);
  await page.mouse.click(...await at(0.6, 0.5));
  await expect(chart).toHaveAttribute("data-trend-points", "2");

  // A double click is still the interval's own view.
  await page.mouse.move(...await at(0.5, 0.4));
  await page.mouse.click(...await at(0.5, 0.4));
  await expect(chart).toHaveAttribute(...HELD);
  await page.mouse.wheel(0, -240);
  await expect.poll(bars).toBeLessThan(opened);
  await page.waitForTimeout(600);
  await page.mouse.dblclick(...await at(0.5, 0.4));
  await expect.poll(bars).toBe(opened);
});

test("a zoom goes out to the interval's limit, no further, and says so", async ({ page }) => {
  const trades = traded(45);
  const { pick, bars, from, to, wheel } = await openUrts(page, { trades: () => trades });
  await pick("M5");
  await expect.poll(bars).toBe(drawn(trades, 5, SESSIONS.slice(-2), { openDay: TODAY }));
  for (let i = 0; i < 14; i += 1) await wheel(120, { ctrl: true });
  await expect(page.getByTestId("chart-hint")).toHaveText("Для M5 — до 1 месяца. Выберите 1ч или D");
  const month = await bars();
  expect(month).toBeGreaterThan(drawn(trades, 5, SESSIONS.slice(-18), { openDay: TODAY }));
  await wheel(120, { ctrl: true });
  await page.waitForTimeout(100);
  expect(Math.abs(await bars() - month)).toBeLessThanOrEqual(1);
  const last = (await to()).slice(0, 10), first = (await from()).slice(0, 10);
  expect((Date.parse(last) - Date.parse(first)) / 864e5).toBeLessThanOrEqual(31);
});

test("older candles arrive before they are needed, without a jump, down to the first", async ({ page }, testInfo) => {
  const trades = traded(45);
  const { chart, asked, pick, bars, from, drag, wheel, at, errors } = await openUrts(page, { trades: () => trades, since: SESSIONS.at(-45) });
  await pick("M5");
  await expect.poll(bars).toBe(drawn(trades, 5, SESSIONS.slice(-2), { openDay: TODAY }));
  expect(asked).toEqual([{ interval: 5, days: 31, before: null }]);
  await chart.focus();
  const opened = await from();
  await page.keyboard.press("ArrowLeft");
  await expect.poll(async () => (await from()) < opened).toBe(true);
  const stepped = await from();
  await page.keyboard.press("Shift+ArrowLeft");
  await expect.poll(async () => (await from()).slice(0, 10) < stepped.slice(0, 10)).toBe(true);
  // The way back appears as soon as the last candle is out of sight.
  const back = page.getByTestId("chart-to-last");
  await expect(back).toHaveText("→ к последней свече");
  await back.click();
  await expect(chart).toHaveAttribute("data-at-end", "true");
  await expect(back).toHaveCount(0);
  await expect.poll(from).toBe(opened);

  let release;
  const held = new Promise((resolve) => { release = resolve; });
  await page.route("**/api/intraday/**before=*", async (route) => { await held; return route.fallback(); });
  await page.keyboard.press("Home");
  await expect(page.getByTestId("chart-loading-older")).toContainText("Загрузка");
  release();
  await expect.poll(from).toBe(`${SESSIONS.at(-45)}T10:00`);         // Home is the very first candle
  await expect(page.getByTestId("chart-history-start")).toHaveText(`Минутная история с ${SESSIONS.at(-45).split("-").reverse().join(".")}`);
  await page.locator(".company-chart-wrap").screenshot({ path: testInfo.outputPath("history-start.png") });
  await page.keyboard.press("End");
  await expect(chart).toHaveAttribute("data-at-end", "true");
  await page.keyboard.press("+");
  await expect.poll(async () => (await from()) > opened).toBe(true);
  // Shift + wheel and a swipe aside move the chart, not the page.
  const y = await page.evaluate(() => window.scrollY);
  const width = await bars();
  await wheel(0, { dx: -300 });
  await expect(chart).toHaveAttribute("data-at-end", "false");
  await page.mouse.dblclick(...await at(0.5, 0.4));                   // the interval's own view
  await expect.poll(from).toBe(opened);
  expect(await bars()).toBeGreaterThan(width);
  expect(await page.evaluate(() => window.scrollY)).toBe(y);
  await drag(200);
  await expect.poll(async () => (await from()) < opened).toBe(true);
  expect(errors).toEqual([]);
});

test("a page of older candles leaves the ones in view where they are", async ({ page }) => {
  const trades = traded(45);
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  const { chart, asked, pick, from, to, bars } = await openUrts(page, { trades: () => trades,
    answer: ({ before }) => (before ? held : null) });
  await pick("M30");
  await expect.poll(bars).toBeGreaterThan(100);
  await pick("M5");
  await chart.focus();
  for (let i = 0; i < 20 && !asked.some((a) => a.before && a.interval === 5); i += 1) { await page.keyboard.press("Shift+ArrowLeft"); await page.waitForTimeout(60); }
  await page.keyboard.press("ArrowRight");
  await page.waitForTimeout(100);
  const place = [await from(), await to()];
  const answered = page.waitForResponse((r) => r.url().includes("before="));
  release();
  await answered;
  await page.waitForTimeout(300);
  expect([await from(), await to()]).toEqual(place);
});

// A busy computer draws frames between React's commit of older candles and the effect that
// puts them on the canvas: M30 then stood on its last two candles and stayed there.
test("older candles that arrive while an interval is opening leave it on its own days", async ({ page }) => {
  const trades = traded(45, 2);
  const { chart, asked, pick, button, bars, from } = await openUrts(page, { trades: () => trades, go: false,
    answer: (ask) => ask.interval === 30 && ask.before && page.evaluate(() => window.busy.slow()) });
  await page.addInitScript(() => {
    const busy = window.busy = { on: false, held: false, step: 0, frames: [], tasks: [] };
    const { requestAnimationFrame: frame, performance: { now } } = window;
    let late = 0;
    performance.now = () => now.call(performance) + (late += busy.step);
    busy.slow = () => { busy.step = 6; };                  // React now yields after every piece of work
    window.requestAnimationFrame = (run) => (busy.on ? busy.frames.push(run) : frame.call(window, run));
    const { set } = Object.getOwnPropertyDescriptor(MessagePort.prototype, "onmessage");
    window.MessageChannel = class extends MessageChannel {
      constructor() {
        super();
        Object.defineProperty(this.port1, "onmessage", { set(run) {
          set.call(this, (event) => (busy.held ? busy.tasks.push(() => run(event)) : run(event)));
        } });
      }
    };
    busy.start = () => {
      busy.on = true;
      // The first date in view is read off the new candles as soon as they are committed.
      const first = () => document.querySelector('[data-testid="company-visible-range"]')?.dataset.from || "";
      new MutationObserver((_, observer) => {
        if (busy.step && first() && first() < "2026-12-10") { busy.held = true; observer.disconnect(); }
      }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-from"] });
    };
    busy.draw = () => { for (let i = 0; i < 4; i += 1) busy.frames.splice(0).forEach((run) => run(performance.now())); };
    busy.end = () => {
      busy.on = busy.held = false;
      busy.step = 0;
      busy.frames.splice(0).forEach((run) => frame.call(window, run));
      busy.tasks.splice(0).forEach((run) => run());
    };
  });
  await page.goto("/company/URTS");
  await pick("M1");                                        // the other intervals are made of its minutes
  await expect.poll(bars).toBe(drawn(trades, 1, [TODAY], { openDay: TODAY }));
  await page.evaluate(() => window.busy.start());
  await button("M30").dispatchEvent("click");
  await expect.poll(() => page.evaluate(() => window.busy.held)).toBe(true);
  expect(asked.some((ask) => ask.interval === 30 && ask.before)).toBe(true);
  await page.evaluate(() => { window.busy.draw(); window.busy.end(); });
  await expect(chart).toHaveAttribute("data-chart-interval", "m30");
  const shown = SESSIONS.slice(-10);
  await expect.poll(bars).toBe(drawn(trades, 30, shown, { openDay: TODAY }));
  await expect.poll(async () => (await from()).slice(0, 10)).toBe(shown[0]);
});

test("a changed interval stays on the date in view and returns to the end with it", async ({ page }) => {
  const trades = traded(45);
  const { chart, pick, from, to, bars } = await openUrts(page, { trades: () => trades });
  await pick("M15");
  await expect.poll(bars).toBe(drawn(trades, 15, SESSIONS.slice(-5), { openDay: TODAY }));
  await chart.focus();
  // A pan is on screen two frames after its key: dates read sooner are of the view before it.
  for (let i = 0; i < 4; i += 1) {
    const before = await from();
    await page.keyboard.press("Shift+ArrowLeft");
    await expect.poll(async () => (await from()) < before).toBe(true);
  }
  await expect(chart).toHaveAttribute("data-at-end", "false");
  const a = await from(), b = await to();
  await pick("M5");
  await expect(chart).toHaveAttribute("data-chart-interval", "m5");
  await expect.poll(async () => (await from()) >= a.slice(0, 10) && (await to()) <= `${b.slice(0, 10)}T24`).toBe(true);
  await expect(chart).toHaveAttribute("data-at-end", "false");
  await page.getByTestId("chart-to-last").click();
  await expect(chart).toHaveAttribute("data-at-end", "true");
  await pick("M1");
  await expect.poll(async () => (await to()).slice(0, 10)).toBe(TODAY);
});

test("the choice is kept for each security, on both tabs and the extended chart", async ({ page }) => {
  const trades = traded(20);
  const { chart, pick, period, button, periodButton } = await openUrts(page, { trades: () => trades });
  await pick("M15");
  await period("1Н");
  await page.getByTestId("company-chart-type").click();
  await page.getByRole("menuitemradio", { name: "Бары" }).click();
  await expect(chart).toHaveAttribute("data-chart-type", "bars");
  await page.reload();
  await expect(chart).toHaveAttribute("data-chart-interval", "m15");
  await expect(periodButton("1Н")).toHaveAttribute("aria-pressed", "true");
  await expect(chart).toHaveAttribute("data-chart-type", "bars");
  await page.getByRole("button", { name: "История цен", exact: true }).click();
  await expect(button("M15")).toHaveAttribute("aria-pressed", "true");
  await pick("D");                                         // days keep their own look
  await expect(chart).toHaveAttribute("data-chart-type", "area");
  await pick("M30");
  await page.locator(".chart-expand-btn").click();
  const extended = page.locator(".ac-canvas");
  await expect(extended).toHaveAttribute("data-chart-interval", "m30");
  await expect(extended).toHaveAttribute("data-chart-type", "bars");
  await expect(page).toHaveURL(/range=1w.*type=bars.*iv=m30/);
  await page.goto("/chart/URTS");                          // no settings in the address: the saved ones
  await expect(extended).toHaveAttribute("data-chart-interval", "m30");
  await page.goto("/company/ALKB");
  await expect(chart).toHaveAttribute("data-chart-interval", "D");
});

// Every issuer has the same intervals, not only the ones that trade all day.
test("a share with one or two trades has every interval", async ({ page }) => {
  const trades = [...minuteTrades(SESSIONS.at(-9), [615, 911]), ...minuteTrades(SESSIONS.at(-3), [703])];
  const { chart, row, errors, pick, button, period, bars } = await openUrts(page, { ticker: "BECMP", trades: () => trades,
    sessions: SESSIONS.filter((day) => trades.some((t) => t.day === day)) });
  await expect(row.getByRole("button")).toHaveText(LABELS);
  const days = [SESSIONS.at(-9), SESSIONS.at(-3)];
  const of = (size, shown) => drawn(trades, size, shown, { firstDay: days[0] });
  for (const [name, size, sessions] of [["M1", 1, 1], ["M3", 3, 1], ["M5", 5, 2], ["M10", 10, 2], ["M15", 15, 2], ["M30", 30, 2]]) {
    await pick(name);
    await expect(button(name)).toHaveAttribute("aria-pressed", "true");
    await expect(chart).toHaveAttribute("data-chart-interval", `m${size}`);
    await expect.poll(bars).toBe(of(size, days.slice(-sessions)));
    await period("1Д");                                    // one trade is a whole session, not a dash
    await expect.poll(bars).toBe(of(size, days.slice(-1)));
    await period("1Д");
  }
  await pick("1ч");
  await expect.poll(bars).toBe(of(60, days));
  expect(errors).toEqual([]);
});

// 23.12.2026: M1 was dashes hanging apart, because minutes without a trade were left out.
for (const [theme, width] of [["dark", 1440], ["light", 390]])
  test(`a minute chart is one unbroken line (${theme}, ${width}px)`, async ({ page }, testInfo) => {
    const trades = SESSIONS.slice(-3).flatMap((day) => minuteTrades(day, every(7, 607, day === TODAY ? 740 : 962)));
    const { pick, bars, from, to, at, line, errors } = await openUrts(page, { theme, width, trades: () => trades });
    await pick("M1");
    await expect.poll(bars).toBe(134);                     // 10:00 … 12:13, its latest trade; nothing is claimed after it
    expect([await from(), await to()]).toEqual([`${TODAY}T10:00`, `${TODAY}T12:13`]);
    await expect(page.getByTestId("cpc-minute-note")).toContainText("свеча плоская");
    await page.mouse.move(...await at(0.02, 0.4));
    await expect(line).toContainText("Сделок не было");
    await expect(line).not.toContainText("Макс");
    await expect(page.locator(".cpc-tooltip")).toContainText("Сделок не было");
    await expect(page.locator(".cpc-tooltip")).not.toContainText("Откр.");
    await page.locator(".company-chart-wrap").screenshot({ path: testInfo.outputPath(`urts-m1-${theme}-${width}.png`) });
    expect(errors).toEqual([]);
  });

// QZSM, 24.12.2026: between the red and green candles of M5 the rest were grey, though the price stood where a fall had left it.
for (const [theme, width] of [["dark", 1440], ["light", 390]])
  test(`candles between two moves keep the colour of the last one (${theme}, ${width}px)`, async ({ page }, testInfo) => {
    const sessions = weekdays("2026-12-24", 60);
    const trades = qzsmTrades("2026-12-24", sessions.slice(-4, -1));
    const { chart, pick, bars, line, at, errors } = await openUrts(page, { ticker: "QZSM", theme, width, sessions,
      trades: () => trades, today: "2026-12-24", now: new Date("2026-12-24T12:00:00Z") });
    for (const [name, size] of [["M5", 5], ["M1", 1]]) {
      await pick(name);
      await expect(chart).toHaveAttribute("data-chart-interval", `m${size}`);
      await expect.poll(bars).toBe(drawn(trades, size, sessions.slice(size === 5 ? -2 : -1)));
      await page.mouse.move(0, 0);
      await expect.poll(async () => { const { red, green } = await plotColours(chart); return red > 50 && green > 50; }).toBe(true);
      await page.locator(".company-chart-wrap").screenshot({ path: testInfo.outputPath(`qzsm-${name}-${theme}-${width}.png`) });
      expect((await plotColours(chart)).grey, name).toBe(0);
    }
    await expect(page.getByTestId("cpc-minute-note")).toContainText("цвет — по последнему изменению цены");
    await page.mouse.move(...await at(0.02, 0.4));
    await expect(line).toContainText("Сделок не было");
    expect(errors).toEqual([]);
  });

// UZMK, 24.12.2026: beside one block trade the volume of every other minute was a pixel high, and candles ran over it.
for (const [theme, width] of [["dark", 1440], ["light", 390]])
  test(`ordinary volume is readable beside a block trade and clear of the candles (${theme}, ${width}px)`, async ({ page }, testInfo) => {
    const trades = SESSIONS.slice(-3).flatMap((day) => minuteTrades(day, every(3, 600, day === TODAY ? 740 : 960)));
    Object.assign(trades.at(-1), { quantity: 2000 });       // the others are of 1 to 3 shares
    const { chart, pick, line, at, errors } = await openUrts(page, { ticker: "UZMK", theme, width, trades: () => trades });
    const volume = async (on) => {
      await page.getByTestId("company-chart-settings").click();
      await page.locator(".cpc-settings-menu").getByLabel("Объём").setChecked(on);
      await page.keyboard.press("Escape");
      await page.mouse.move(0, 0);
    };
    const readable = async (name) => {
      await expect.poll(async () => (await volumeBand(chart)).column, name).toBeGreaterThan(0.05);
      const { band, price } = await volumeBand(chart);
      expect(price, `${name}: the lowest candle ends above the columns`).toBeLessThan(band);
      expect(price, `${name}: the price keeps its height`).toBeGreaterThan(0.6);
    };
    for (const [name, size] of [["M1", 1], ["M5", 5]]) {
      await pick(name);
      await expect(chart).toHaveAttribute("data-chart-interval", `m${size}`);
      await page.mouse.move(0, 0);
      await expect(line).toContainText("26,5 млн сум");      // the readout is of money, not of heights
      await page.locator(".company-chart-wrap").screenshot({ path: testInfo.outputPath(`uzmk-volume-${name}-${theme}-${width}.png`) });
      await readable(name);
    }
    await page.mouse.move(...await at(0.2, 0.4));
    await expect(line).not.toContainText("26,5 млн сум");
    const shown = await line.getAttribute("data-date");
    const bar = rolled(trades, 5).find((b) => b.date === shown);
    await expect(line).toContainText(`${bar.volume} шт / ${String(Math.floor(bar.value / 100 + 0.5) / 10).replace(".", ",")} тыс сум`);
    await volume(false);
    await expect(chart).toHaveAttribute("data-series", "level,price");
    await expect.poll(async () => (await volumeBand(chart)).price).toBeGreaterThan(0.85);
    await volume(true);
    await expect(chart).toHaveAttribute("data-series", "level,price,volume");
    await readable("M5 again");
    await pick("D");
    await expect(chart).toHaveAttribute("data-series", "price");
    await volume(true);
    await expect(chart).toHaveAttribute("data-series", "price,volume");
    await readable("D");
    expect(errors).toEqual([]);
  });

// 23.12.2026: minutes of past sessions were still being read back. A day without them
// is drawn by its hours, one mark for each, and never by its daily candle.
for (const [theme, width] of [["dark", 1440], ["light", 390]])
  test(`hours stand in for a day without minutes, never for the only day (${theme}, ${width}px)`, async ({ page }, testInfo) => {
    const today = minuteTrades(TODAY, every(2, 600, 738));
    const hours = SESSIONS.slice(-40).flatMap((day) => minuteTrades(day, every(60)));
    let down = false;
    const { chart, pick, period, bars, from, errors } = await openUrts(page, { theme, width, since: TODAY, hours,
      trades: () => today, market: { from: TODAY, complete: false }, broken: () => down });
    const note = page.getByTestId("cpc-minute-note");
    await pick("M5");
    await expect.poll(bars).toBe(7 + drawn(today, 5, [TODAY], { openDay: TODAY }));
    await expect(note).toContainText("показаны часовыми свечами; минуты за прошлые сессии ещё загружаются");
    await expect(note).not.toContainText("дневными");
    await period("1М");
    await expect.poll(bars).toBe(SESSIONS.filter((day) => day > "2026-11-23" && day < TODAY).length * 7 + drawn(today, 5, [TODAY], { openDay: TODAY }));
    await page.locator(".company-chart-wrap").screenshot({ path: testInfo.outputPath(`urts-month-${theme}-${width}.png`) });
    await period("1Д");
    await expect.poll(bars).toBe(drawn(today, 5, [TODAY], { openDay: TODAY }));
    await pick("M1");
    await expect.poll(bars).toBe(drawn(today, 1, [TODAY], { openDay: TODAY }));
    await chart.focus();
    await page.keyboard.press("Home");
    await expect(page.getByTestId("chart-history-start")).toHaveText(
      `Минутная история с 23.12.2026, раньше — часовые свечи с ${SESSIONS.at(-40).split("-").reverse().join(".")}`);
    await expect.poll(from).toBe(`${SESSIONS.at(-40)}T10:00`);
    // A read that failed is not passed off as days without minutes.
    down = true;
    await page.reload();
    await expect(page.locator(".cpc-empty")).toContainText("Не удалось загрузить бары");
    down = false;
    await page.locator(".cpc-empty").getByRole("button", { name: "Повторить" }).click();
    await expect(chart).toHaveAttribute("data-chart-interval", "m1");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(errors).toEqual([]);
  });

for (const { name, market, says } of [
  { name: "no minutes are loaded yet", market: { from: null, complete: false }, says: "Минутные данные ещё загружаются" },
  { name: "only the latest sessions are loaded", market: { from: "2026-12-21", complete: false }, says: "Минутные данные пока загружены с 21 дек. 2026" },
  { name: "every kept session is loaded", market: { from: "2026-10-26", complete: true }, says: "По этой бумаге нет минутных данных" },
  { name: "the answer does not say", market: undefined, says: "По этой бумаге нет минутных данных" },
]) test(`an empty minute chart tells what is known: ${name}`, async ({ page }) => {
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  const { row, chart, button, pick } = await openUrts(page, { since: null, market, trades: () => [], answer: () => held });
  await pick("M5");
  // Until it is known the chart that was there stays, under its own interval.
  await expect(page.getByTestId("chart-loading-older")).toContainText("Загрузка баров");
  await expect(chart).toHaveAttribute("data-chart-interval", "D");
  await expect(button("M5")).toHaveAttribute("aria-pressed", "true");
  release();
  await expect(page.locator(".cpc-empty")).toContainText(says);
  await expect(chart).toHaveCount(0);
  await expect(row).toBeVisible();
  await pick("D");
  await expect(chart).toHaveAttribute("data-chart-interval", "D");
});

test("a slow answer for the interval left behind never replaces the one on screen", async ({ page }) => {
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  const trades = traded(6);
  const { chart, asked, pick, bars } = await openUrts(page, { trades: () => trades, answer: ({ interval }) => (interval === 1 ? held : null) });
  await pick("M1");
  await expect.poll(() => asked.some((a) => a.interval === 1)).toBe(true);
  await pick("M15");
  const wanted = drawn(trades, 15, SESSIONS.slice(-5), { openDay: TODAY });
  await expect.poll(bars).toBe(wanted);
  const late = page.waitForResponse((r) => r.url().endsWith("interval=1"));
  release();
  await late;
  await expect(chart).toHaveAttribute("data-chart-interval", "m15");
  expect(await bars()).toBe(wanted);
});

// 24.12.2026, UZNF: M5 pressed over M1 candles, and only «Загрузка баров…» came of it.
const NEVER = new Promise(() => {});
const loading = (page) => page.getByTestId("chart-loading-older");
const uznf = () => [...traded(12), ...minuteTrades(TODAY, [741, 743, 748], 642)];
// Notes every loading label, however briefly it was on screen.
const watchLoading = (page) => page.evaluate(() => {
  window.sawLoading = false;
  new MutationObserver(() => { if (document.querySelector('[data-testid="chart-loading-older"]')) window.sawLoading = true; })
    .observe(document, { subtree: true, childList: true });
});

test("minutes on screen are drawn at any minute interval without waiting for the server", async ({ page }) => {
  const trades = uznf();
  const { chart, pick, bars, errors } = await openUrts(page, { ticker: "UZNF", trades: () => trades, answer: ({ interval }) => (interval === 1 ? null : NEVER) });
  await pick("M1");
  const first = drawn(trades, 1, [TODAY], { openDay: TODAY });
  await expect.poll(bars).toBe(first);
  await expect(loading(page)).toHaveCount(0);
  await watchLoading(page);
  for (const [label, days, size] of [["M5", 2, 5], ["M3", 2, 3], ["M10", 3, 10], ["M15", 5, 15], ["M30", 10, 30]]) {
    await pick(label);
    await expect(chart).toHaveAttribute("data-chart-interval", `m${size}`);
    await expect.poll(bars).toBe(drawn(trades, size, SESSIONS.slice(-days), { openDay: TODAY }));
    // Ten days fill M30, so the page before them is read ahead, under the finished chart.
    if (label !== "M30") expect(await page.evaluate(() => window.sawLoading)).toBe(false);
  }
  await pick("M1");                                        // and back, from the same minutes
  await expect(chart).toHaveAttribute("data-chart-interval", "m1");
  await expect.poll(bars).toBe(first);
  expect(errors).toEqual([]);
});

test("bars made of minutes on screen are brought up to date at once", async ({ page }) => {
  let trades = traded(12);
  const { chart, pick, bars, to, asked } = await openUrts(page, { trades: () => trades });
  await pick("M1");
  await expect.poll(bars).toBe(drawn(trades, 1, [TODAY], { openDay: TODAY }));
  trades = [...trades, ...minuteTrades(TODAY, [741, 752])];
  await pick("M5");
  await expect(chart).toHaveAttribute("data-chart-interval", "m5");
  await expect.poll(to).toBe(`${TODAY}T12:30`);
  expect(asked).toEqual([{ interval: 1, days: 14, before: null }, { interval: 5, days: 1, before: null }]);
  await pick("M1");
  await expect.poll(to).toBe(`${TODAY}T12:32`);
});

test("a period longer than the minutes on screen is read further back, and only that", async ({ page }) => {
  const trades = traded(40);
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  const { chart, asked, pick, period, bars, from } = await openUrts(page, { trades: () => trades, answer: ({ before }) => (before ? held : null) });
  await pick("M5");
  await period("1М");
  release();
  await expect.poll(async () => (await from()).slice(0, 10)).toBe("2026-11-24");
  const month = await bars();
  await period("1М");
  await pick("M1");
  await expect(chart).toHaveAttribute("data-chart-interval", "m1");
  asked.length = 0;
  await pick("M5");
  await period("1М");
  await expect.poll(async () => (await from()).slice(0, 10)).toBe("2026-11-24");
  expect(await bars()).toBe(month);
  expect(asked.filter((a) => !a.before)).toEqual([{ interval: 5, days: 1, before: null }]);
  expect(asked.some((a) => a.interval === 5 && a.before === "2026-12-10")).toBe(true);
});

test("bars that never come are asked for once more, then said to have failed", async ({ page }) => {
  const trades = uznf();
  let stuck = true;
  const { chart, asked, pick, bars, errors } = await openUrts(page, { ticker: "UZNF", trades: () => trades, clock: "running", answer: () => (stuck ? NEVER : null) });
  await pick("M5");
  await expect.poll(() => asked.length).toBe(1);
  await expect(loading(page)).toBeVisible();
  await page.clock.runFor(10_100);
  await expect.poll(() => asked.length).toBe(2);
  await expect(page.getByText("Не удалось загрузить бары.")).toHaveCount(0);
  await page.clock.runFor(10_100);
  const again = page.locator(".cpc-empty").getByRole("button", { name: "Повторить", exact: true });
  await expect(page.locator(".cpc-empty")).toContainText("Не удалось загрузить бары.");
  expect(asked.length).toBe(2);
  // Trying again says that it is loading, and works once the server does.
  await again.click();
  await expect(page.locator(".cpc-empty")).toContainText("Загрузка");
  await expect.poll(() => asked.length).toBe(3);
  stuck = false;
  await page.clock.runFor(10_100);
  await expect(chart).toHaveAttribute("data-chart-interval", "m5");
  await expect.poll(bars).toBe(drawn(trades, 5, SESSIONS.slice(-2), { openDay: TODAY }));
  expect(errors).toEqual([]);
});

test("one stuck answer costs a second request, not the chart", async ({ page }) => {
  const trades = uznf();
  let calls = 0;
  const { chart, asked, pick, bars } = await openUrts(page, { ticker: "UZNF", trades: () => trades, clock: "running", answer: () => ((calls += 1) === 1 ? NEVER : null) });
  await pick("M5");
  await expect.poll(() => asked.length).toBe(1);
  await page.clock.runFor(10_100);
  await expect(chart).toHaveAttribute("data-chart-interval", "m5");
  await expect.poll(bars).toBe(drawn(trades, 5, SESSIONS.slice(-2), { openDay: TODAY }));
  expect(asked.length).toBe(2);
});

test("a page further back that never comes opens the chart on what is loaded", async ({ page }) => {
  const trades = traded(40);
  const { chart, asked, pick, period, bars, errors } = await openUrts(page, { trades: () => trades, clock: "running", answer: ({ before }) => (before ? NEVER : null) });
  await pick("M1");
  await expect(chart).toHaveAttribute("data-chart-interval", "m1");
  await pick("M5");
  await period("1М");
  await expect.poll(() => asked.filter((a) => a.before).length).toBeGreaterThan(0);
  await expect(loading(page)).toBeVisible();
  await page.clock.runFor(10_100);
  await page.clock.runFor(10_100);
  await expect(chart).toHaveAttribute("data-chart-interval", "m5");
  await expect.poll(bars).toBe(drawn(trades, 5, SESSIONS.slice(-10), { openDay: TODAY }));
  expect(errors).toEqual([]);
});

test("new minutes appear while the session is on, without moving the reader", async ({ page }) => {
  let trades = traded(6, 2);
  const { chart, asked, pick, bars, to, wheel, line } = await openUrts(page, { trades: () => trades, clock: "running" });
  await pick("M1");
  const before = drawn(trades, 1, [TODAY], { openDay: TODAY });
  await expect.poll(bars).toBe(before);
  const add = (minutes) => { trades = [...trades, ...minuteTrades(TODAY, minutes)]; };
  add([739, 740, 741, 742, 743]);
  await page.clock.runFor(121_000);
  await expect.poll(bars).toBe(before + 5);                // the view follows the session …
  expect(asked.at(-1)).toEqual({ interval: 1, days: 1, before: null });   // … and only the day is read again
  await wheel(-300, { ctrl: true });
  await page.clock.runFor(500);
  await expect.poll(bars).toBeLessThan(before);
  const zoomed = await bars();
  add([744, 745, 746]);
  await page.clock.runFor(121_000);
  await expect.poll(to).toBe("2026-12-23T12:26");          // zoomed in but at the end: it moves on
  expect(Math.abs(await bars() - zoomed)).toBeLessThanOrEqual(1);
  // Looking at the morning: nothing moves.
  await chart.focus();
  await page.keyboard.press("Shift+ArrowLeft");
  await page.clock.runFor(500);
  const place = await to();
  expect(place < "2026-12-23T12:26").toBe(true);
  add([747, 748]);
  await page.mouse.move(5, 5);
  await page.clock.runFor(121_000);
  await expect.poll(() => line.getAttribute("data-date")).toBe("2026-12-23T12:28");
  expect(await to()).toBe(place);
});

// 24.12.2026, UZNF at 10:20: M1 opened on the twenty minutes of the morning and nothing before them.
const THURSDAY = "2026-12-24", WEDNESDAY = "2026-12-23";
const uptoThursday = (step, minutes) => [...weekdays(WEDNESDAY, 12).flatMap((day) => minuteTrades(day, every(step), 642)), ...minuteTrades(THURSDAY, minutes, 643)];
const thursday = { ticker: "UZNF", today: THURSDAY, sessions: weekdays(THURSDAY, 60) };

for (const [theme, width] of [["dark", 1440], ["light", 1440], ["dark", 390], ["light", 390]])
  test(`a short morning opens with the traded day before it (${theme}, ${width}px)`, async ({ page }, testInfo) => {
    const trades = uptoThursday(2, [600, 603, 604, 608, 615, 619]);
    const { chart, errors, pick, period, bars, from, to } = await openUrts(page, { ...thursday, theme, width, trades: () => trades, now: new Date("2026-12-24T05:20:00Z") });
    const reset = page.getByRole("button", { name: "Сбросить" });
    const both = [WEDNESDAY, THURSDAY];
    for (const [label, size] of [["M1", 1], ["M3", 3]]) {
      await pick(label);
      await expect(chart).toHaveAttribute("data-chart-interval", `m${size}`);
      await expect.poll(from).toBe(`${WEDNESDAY}T10:00`);
      expect((await to()).slice(0, 10)).toBe(THURSDAY);
      await expect.poll(bars).toBe(drawn(trades, size, both, { openDay: THURSDAY }));
      await expect(chart).toHaveAttribute("data-at-end", "true");
      await expect(reset).toHaveCount(0);
      if (size === 1) await page.locator(".company-chart-wrap").screenshot({ path: testInfo.outputPath(`uznf-morning-${theme}-${width}.png`) });
      await period("1Д");                                  // one day is one day
      await expect.poll(from).toBe(`${THURSDAY}T10:00`);
      await period("1Д");
      await expect.poll(from).toBe(`${WEDNESDAY}T10:00`);
    }
    await pick("M5");
    await expect(chart).toHaveAttribute("data-chart-interval", "m5");
    await expect(loading(page)).toHaveCount(0);
    await expect.poll(bars).toBe(drawn(trades, 5, both, { openDay: THURSDAY }));
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(errors).toEqual([]);
  });

test("the day before stays in view when the morning grows long enough by itself", async ({ page }) => {
  let trades = uptoThursday(2, every(1, 600, 654));
  const { chart, pick, period, bars, from, to } = await openUrts(page, { ...thursday, trades: () => trades, clock: "running", now: new Date("2026-12-24T05:55:00Z") });
  await pick("M1");
  await expect.poll(from).toBe(`${WEDNESDAY}T10:00`);
  trades = [...trades, ...minuteTrades(THURSDAY, every(1, 654, 664), 643)];
  await page.clock.runFor(121_000);
  await expect.poll(to).toBe(`${THURSDAY}T11:03`);
  expect(await from()).toBe(`${WEDNESDAY}T10:00`);
  expect(await bars()).toBe(drawn(trades, 1, [WEDNESDAY, THURSDAY], { openDay: THURSDAY }));
  await expect(chart).toHaveAttribute("data-at-end", "true");
  await expect(page.getByRole("button", { name: "Сбросить" })).toHaveCount(0);
  // Opened again, the hour of today is enough.
  await period("1Д");
  await period("1Д");
  await page.clock.runFor(500);
  await expect.poll(bars).toBe(drawn(trades, 1, [THURSDAY], { openDay: THURSDAY }));
});

test("the traded day before a short morning is found further back than one page", async ({ page }) => {
  const sessions = ["2026-11-16", "2026-11-17", THURSDAY];
  const trades = [...sessions.slice(0, 2).flatMap((day) => minuteTrades(day, every(30), 900)), ...minuteTrades(THURSDAY, [605], 900)];
  const { asked, pick, from } = await openUrts(page, { ...thursday, ticker: "BECMP", sessions, trades: () => trades, now: new Date("2026-12-24T05:20:00Z") });
  await pick("M1");
  await expect.poll(from).toBe("2026-11-17T10:00");
  expect(asked[0]).toEqual({ interval: 1, days: 14, before: null });
});

test("a comparison stays on daily closes, says why, and gives the interval back", async ({ page }) => {
  const trades = traded(20);
  const { chart, button, pick, periodButton } = await openUrts(page, { trades: () => trades });
  await pick("M15");
  await expect(chart).toHaveAttribute("data-chart-interval", "m15");
  await page.getByTestId("company-chart-compare").click();
  await page.getByRole("menuitemcheckbox", { name: /Aloqabank/ }).click();
  await expect(chart).toHaveAttribute("data-series", /cmp:ALKB/);
  await expect(chart).toHaveAttribute("data-chart-interval", "D");
  await expect(button("M15")).toBeDisabled();
  await expect(periodButton("1Д")).toBeDisabled();
  await expect(page.getByTestId("cpc-compare-daily")).toContainText("дневным ценам");
  await page.getByRole("menuitemcheckbox", { name: /Aloqabank/ }).click();
  await expect(chart).toHaveAttribute("data-chart-interval", "m15");
});
