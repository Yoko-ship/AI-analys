import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { every, minuteTrades, rolled } from './intraday-feed.js';
import { MEMBER, signIn } from './member.js';

// The website shows a chart to a signed-in reader only.
test.beforeEach(({ page }) => signIn(page));

const unvb = JSON.parse(readFileSync(new URL('./fixtures/unvb-chart-november.json', import.meta.url)));

async function mockChartApi(page, ticker, price, sector = 'finance') {
  const history = Array.from({ length: 260 }, (_, i) => {
    const day = new Date(Date.now() - (260 - i) * 864e5).toISOString().slice(0, 10);
    const close = price * (1 + Math.sin(i / 12) * 0.05);
    return { date: day, open: close * 0.99, close, high: close * 1.01, low: close * 0.98, value: 1000000 + i * 1000 };
  });
  const security = { name: `${ticker} company`, company_name: `${ticker} company`, security_type: 'stock', sector, last_price: price, close_price: price };
  const stocks = Array.from({ length: 16 }, (_, i) => ({ ...security, ticker: `PEER${i}`, price }));
  const securities = Object.fromEntries(stocks.map(s => [s.ticker, s]));
  securities[ticker] = security;
  await page.route('**/api/**', route => {
    const p = new URL(route.request().url()).pathname;
    const json = (body, status = 200) => route.fulfill({ status, json: body });
    if (p === '/api/securities') return json({ ok: true, securities });
    if (p === '/api/market/stocks') return json({ ok: true, stocks });
    if (p === `/api/price-history/${ticker}`) return json({ ok: true, points: history, adjustments: [] });
    if (p === `/api/company/${ticker}/metrics`) return json({ ok: true, quality: { candles_enabled: true } });
    if (p === `/api/securities/${ticker}/info`) return json({ ok: true, security });
    if (p === '/api/auth/me') return json({ user: MEMBER });
    return json({});
  });
}

for (const [type, width, height] of [['candle', 780, 360], ['bars', 780, 360], ['candle', 915, 240]]) {
  test(`UNVB: landscape ${type} ${width}x${height} keeps prices, volume and dates together below the app header`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height });
    // Embedded phone browsers have no native fullscreen; emulate their CSS
    // workspace so desktop Chrome's fullscreen window does not block rotation.
    await page.addInitScript(() => {
      Element.prototype.requestFullscreen = () => Promise.reject(new Error('Fullscreen unavailable'));
    });
    await page.clock.setFixedTime(new Date('2026-11-09T16:41:00Z'));
    await mockChartApi(page, 'UNVB', 13200.12);
    await page.route('**/api/price-history/UNVB?*', route => route.fulfill({ json: {
      ok: true, points: unvb.history, adjustments: [], as_of: unvb.as_of,
    } }));
    await page.route('**/api/intraday/UNVB?*', route => route.fulfill({ json: {
      ok: true, points: unvb.intraday,
    } }));
    await page.goto(`/chart/UNVB?type=${type}&range=3m`);
    await page.getByTestId('advanced-chart-interval').click();
    await page.locator('.ac-menu').getByRole('button', { name: 'Час H', exact: true }).click();
    const chart = page.locator('.ac-canvas');
    await expect(chart).toHaveAttribute('data-panes', '2');
    await expect(chart).toHaveAttribute('data-chart-type', type);
    await expect(chart).toHaveAttribute('data-chart-interval', 'H');
    // Reproduce the second screenshot: scroll the plot beneath the sticky
    // app header. Its entire price/volume/time axis must fit in that space.
    await page.locator('.ac-plot').evaluate(el => {
      const header = document.querySelector('.topbar').getBoundingClientRect();
      window.scrollBy(0, el.getBoundingClientRect().top - header.bottom - 8);
    });
    await expect.poll(async () => {
      const box = await chart.boundingBox();
      return box.y + box.height;
    }).toBeLessThanOrEqual(height);
    const panes = await chart.locator('tr').evaluateAll(rows => rows.map(r => r.getBoundingClientRect().height).filter(h => h > 2));
    expect(panes).toHaveLength(3);
    expect(panes[0]).toBeGreaterThan(panes[1] * (height >= 360 ? 3 : 2));
    await page.screenshot({ path: testInfo.outputPath(`unvb-landscape-${type}.png`) });

    // Expanding and rotating must preserve the selected representation.
    await page.getByRole('button', { name: 'Развернуть график на весь экран' }).click();
    await expect(chart).toHaveAttribute('data-chart-type', type);
    await expect.poll(async () => {
      const box = await chart.boundingBox();
      return box.y + box.height;
    }).toBeLessThanOrEqual(height);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect.poll(async () => {
      const box = await chart.boundingBox();
      return box.y + box.height;
    }).toBeLessThanOrEqual(844);
  });
}

for (const [ticker, width, price, sector] of [['UZMK', 320, 6800, 'manufacturing'], ['UNVB', 390, 8200, 'finance'], ['IPTB', 430, 3.23, 'finance']]) {
  test(`${ticker}: mobile chart fits ${width}px and keeps its menus usable`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 844 });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await mockChartApi(page, ticker, price, sector);
    await page.goto(`/chart/${ticker}?type=candle&range=1y`);
    const chart = page.locator('.ac-canvas');
    await expect(chart).toBeVisible();
    await expect(chart).toHaveAttribute('data-panes', '2');
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect((await page.locator('.ac-toolbar').boundingBox()).height).toBeLessThanOrEqual(150);
    // Price is the primary pane; volume must not consume half the phone chart.
    const paneHeights = await chart.locator('tr').evaluateAll(rows => rows.map(r => r.getBoundingClientRect().height).filter(h => h > 40));
    expect(paneHeights).toHaveLength(2);
    expect(paneHeights[0]).toBeGreaterThan(paneHeights[1] * 2.5);
    await expect.poll(async () => Number(await chart.getAttribute('data-visible-bars'))).toBeGreaterThan(200);
    // A long collapsed watchlist must not leave a blank area below the plot.
    await expect.poll(() => page.locator('.ac-rail-row').count()).toBeGreaterThan(8);
    const plotBox = await page.locator('.ac-plot').boundingBox();
    const returnsBox = await page.getByTestId('period-returns').boundingBox();
    expect(returnsBox.y - plotBox.y - plotBox.height).toBeLessThanOrEqual(12);
    await page.locator('.ac-rail-toggle').click();
    await expect(page.locator('.ac-rail-search')).toBeVisible();
    await page.locator('.ac-rail-toggle').click();

    for (const label of ['Индикаторы', 'Паттерны', 'Финансы']) {
      await page.locator('.ac-menus').getByRole('button', { name: label }).click();
      const menu = page.locator('.ac-toolbar .ac-menu');
      await expect(menu).toBeVisible();
      const box = await menu.boundingBox();
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
      await page.keyboard.press('Escape');
    }
    // The duplicate icon row is hidden, but all chart types remain selectable.
    await page.getByTestId('advanced-chart-tool-strip').getByRole('button', { name: 'Вид графика' }).click();
    await page.locator('.ac-menu').getByRole('button', { name: 'Линия', exact: true }).click();
    await expect(chart).toHaveAttribute('data-chart-type', 'line');
    await page.keyboard.press('Escape');
    await page.locator('.ac-range-custom').click();
    await expect(page.locator('.ac-span-menu input')).toHaveCount(2);
    const dateBox = await page.locator('.ac-span-menu').boundingBox();
    expect(dateBox.x + dateBox.width).toBeLessThanOrEqual(width);
    await page.keyboard.press('Escape');

    await page.getByRole('button', { name: 'Развернуть график на весь экран' }).click();
    await expect(page.locator('.advanced-chart')).toHaveClass(/is-fullscreen/);
    await expect(chart).toBeVisible();
    const fullBox = await chart.boundingBox();
    expect(fullBox.width).toBeLessThanOrEqual(width);
    expect(fullBox.height).toBeGreaterThanOrEqual(295);
    await page.keyboard.press('Escape');
    await expect(page.locator('.advanced-chart')).not.toHaveClass(/is-fullscreen/);
    await page.screenshot({ path: testInfo.outputPath(`mobile-${ticker}-${width}.png`), fullPage: true });
    expect(errors).toEqual([]);
  });
}

// A phone held sideways in full screen leaves the canvas ~300 px tall; a fixed
// 130 px volume pane once took half of it and flattened the price line.
test('landscape phone full screen keeps the price pane dominant', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 780, height: 360 });
  await mockChartApi(page, 'IPTB', 3.23);
  await page.goto('/chart/IPTB?type=line&range=1y');
  const chart = page.locator('.ac-canvas');
  await expect(chart).toHaveAttribute('data-panes', '2');
  await page.getByRole('button', { name: 'Развернуть график на весь экран' }).click();
  await expect(page.locator('.advanced-chart')).toHaveClass(/is-fullscreen/);
  await expect.poll(async () => {
    // Pane rows, then the time axis; the 1 px separators drop out.
    const h = await chart.locator('tr').evaluateAll(rows => rows.map(r => r.getBoundingClientRect().height).filter(x => x > 2));
    return h.length === 3 && h[0] > h[1] * 3;
  }).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('landscape-fullscreen.png') });
});

// Upright on a phone, full screen once only hid the topbar: the header and the
// compare strip kept the plot at its page height, so the tap looked dead. In
// an in-app browser (Telegram's WebView) requestFullscreen can stay pending
// forever, and waiting for it left the button doing nothing at all.
test('portrait phone full screen gives the plot the screen even if the native request hangs', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    Element.prototype.requestFullscreen = function () { return new Promise(() => {}); };
  });
  await mockChartApi(page, 'UNVB', 8200);
  await page.goto('/chart/UNVB?type=line&range=1y');
  await expect(page.locator('.ac-canvas')).toBeVisible();
  const before = (await page.locator('.ac-plot').boundingBox()).height;

  await page.getByRole('button', { name: 'Развернуть график на весь экран' }).click();
  await expect(page.locator('.advanced-chart')).toHaveClass(/is-fullscreen/);
  await expect(page.locator('.ac-compare')).toBeHidden();
  const plot = await page.locator('.ac-plot').boundingBox();
  expect(plot.height).toBeGreaterThan(before + 150);
  expect(plot.y + plot.height).toBeLessThanOrEqual(844);
  // The notes and pattern list stay one scroll below the plot.
  await page.locator('.ac-details').scrollIntoViewIfNeeded();
  await expect(page.locator('.ac-details')).toBeInViewport();
  expect((await page.locator('.ac-head').boundingBox()).height).toBeLessThanOrEqual(32);

  await page.getByRole('button', { name: 'Выйти из полноэкранного режима' }).click();
  await expect(page.locator('.advanced-chart')).not.toHaveClass(/is-fullscreen/);
  await expect(page.locator('.ac-compare')).toBeVisible();
});

test('a native full screen that arrives after Escape does not bring the chart back', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    const enter = Element.prototype.requestFullscreen;
    Element.prototype.requestFullscreen = function () {
      return new Promise(resolve => { window.enterNow = () => { enter.call(this).then(resolve); }; });
    };
    document.addEventListener('fullscreenchange', () => { window.entered ||= Boolean(document.fullscreenElement); });
  });
  await mockChartApi(page, 'UNVB', 8200);
  await page.goto('/chart/UNVB?type=line&range=1y');
  await expect(page.locator('.ac-canvas')).toBeVisible();
  await page.getByRole('button', { name: 'Развернуть график на весь экран' }).click();
  await expect(page.locator('.advanced-chart')).toHaveClass(/is-fullscreen/);
  await page.keyboard.press('Escape');
  await expect(page.locator('.advanced-chart')).not.toHaveClass(/is-fullscreen/);
  await page.evaluate(() => window.enterNow());
  await expect.poll(() => page.evaluate(() => window.entered)).toBe(true);
  await expect.poll(() => page.evaluate(() => document.fullscreenElement === null)).toBe(true);
  await expect(page.locator('.advanced-chart')).not.toHaveClass(/is-fullscreen/);
});

for (const colorScheme of ['dark', 'light']) test(`390px: the interval menu fits and minute candles draw (${colorScheme})`, async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(theme => localStorage.setItem('uz_stock_analyzer_theme', theme), colorScheme);
  await page.clock.setFixedTime(new Date('2026-12-23T12:00:00Z'));
  await mockChartApi(page, 'URTS', 13200);
  const trades = minuteTrades('2026-12-23', every(3));
  await page.route('**/api/intraday/URTS?*', route => route.fulfill({ json: { ok: true, minutes_from: '2026-12-23',
    points: rolled(trades, Number(new URL(route.request().url()).searchParams.get('interval'))) } }));
  await page.goto('/chart/URTS?type=candle&range=1d');
  const chart = page.locator('.ac-canvas');
  await expect(chart).toHaveAttribute('data-visible-bars', '7');
  await page.getByTestId('advanced-chart-interval').click();
  const menu = page.locator('.ac-toolbar .ac-menu');
  const box = await menu.boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  await menu.getByRole('button', { name: '15 минут' }).click();
  await expect(chart).toHaveAttribute('data-visible-bars', String(rolled(trades, 15).length));
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath(`urts-m15-${colorScheme}.png`) });
});
