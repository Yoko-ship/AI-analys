import { test, expect } from '@playwright/test';
import { setupGuestLanding } from './landing-summary.js';

// Home page specification of 18.12.2026: what moves, and how, when the reader
// turns the theme, picks a tab or changes the page.

const reader = { id: 9, full_name: 'Reader', email: 'reader@example.uz' };
const stocks = ['UZTL', 'HMKB'].map(ticker => ({ ticker, name: ticker, sector: 'finance', price: 100, change_percent: 1, volume: 1000, turnover: 1e6, type: 'stock' }));

// Values of `read()` on every frame for `ms` after `act()`.
async function everyFrame(page, read, act, ms = 900) {
  await page.evaluate(([source, ms]) => {
    const read = new Function(`return (${source})()`);
    window.frames_ = [];
    const end = performance.now() + ms;
    const tick = () => { window.frames_.push(read()); if (performance.now() < end) requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  }, [read.toString(), ms]);
  await act();
  await page.waitForTimeout(ms + 100);
  return page.evaluate(() => window.frames_);
}

test('the header turns with the night: its items ease into the new colours with the photo', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await setupGuestLanding(page, { theme: 'light' });
  await page.goto('/');
  await expect(page.locator('.lp-night')).toBeAttached();
  await page.locator('header.topbar .account-wrap button').last().click();
  const dark = page.locator('button[data-theme-option="dark"]').first();
  await expect(dark).toBeVisible();
  const colours = await everyFrame(page, () => {
    const item = [...document.querySelectorAll('header.topbar .topbar-nav-btn')].filter(n => n.offsetWidth)[1];
    return getComputedStyle(item).color;
  }, () => dark.click(), 1700);
  // Several in-between colours, not a jump, and the last one is the dark theme's.
  expect(new Set(colours).size).toBeGreaterThan(10);
  const halfway = colours[Math.floor(colours.length * 0.4)];
  expect(halfway).not.toBe(colours[0]);
  expect(halfway).not.toBe(colours.at(-1));
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('html')).not.toHaveClass(/theme-dusk/);
  expect(await page.evaluate(() => document.documentElement.style.colorScheme)).toBe('dark');
});

test('the tab highlight glides on, also when the choice changes the size of its group', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => { localStorage.setItem('uz_stock_analyzer_token', 'x'); sessionStorage.setItem('uz_sponsor_seen', '1'); });
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname;
    return route.fulfill({ json: path === '/api/auth/me' ? { user: reader } : path === '/api/market/stocks' ? { stocks } : { ok: true } });
  });
  await page.goto('/market');
  const group = page.locator('.market-type-control');
  await expect(group.locator('.uzt-glide')).toBeAttached();
  const where = () => getComputedStyle(document.querySelector('.market-type-control .uzt-glide')).left;
  // Акции → Облигации leaves the filter bar with fewer controls and the group resized.
  const toBonds = await everyFrame(page, where, () => group.getByRole('button', { name: 'Облигации' }).click(), 600);
  expect(new Set(toBonds).size).toBeGreaterThan(5);
  const toStocks = await everyFrame(page, where, () => group.getByRole('button', { name: 'Акции' }).click(), 600);
  expect(new Set(toStocks).size).toBeGreaterThan(5);
});

test('Back opens the page left at its top, as every page change does', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await setupGuestLanding(page, { theme: 'dark' });
  await page.goto('/');
  await expect(page.locator('.lp-night')).toBeAttached();
  await page.evaluate(() => window.scrollTo(0, 1200));
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(1000);
  await page.locator('.topbar-nav-btn', { hasText: 'Обратная связь' }).first().click();
  await expect(page).toHaveURL(/\/feedback$/);
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
  await page.goBack();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.locator('.lp-night')).toBeAttached();
  // A place put back would arrive as the page grows: give it the time to.
  await page.waitForTimeout(1000);
  expect(await page.evaluate(() => scrollY)).toBe(0);
  await expect(page.locator('html')).not.toHaveClass(/page-changing/);
});
