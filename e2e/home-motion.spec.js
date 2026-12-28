import { test, expect } from '@playwright/test';
import { slowFrames, slowMotion, stepsOf } from './helpers/motion.js';
import { setupGuestLanding } from './landing-summary.js';

// Home page specification of 18.12.2026: what moves, and how, when the reader
// turns the theme, picks a tab or changes the page.

const reader = { id: 9, full_name: 'Reader', email: 'reader@example.uz' };
const stocks = ['UZTL', 'HMKB'].map(ticker => ({ ticker, name: ticker, sector: 'finance', price: 100, change_percent: 1, volume: 1000, turnover: 1e6, type: 'stock' }));

for (const late of [0, 9000]) test(`the tab highlight glides on, also when the choice changes the size of its group${late ? ', on a computer that draws the page 9 s late and 6 frames a second' : ''}`, async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => { localStorage.setItem('uz_stock_analyzer_token', 'x'); sessionStorage.setItem('uz_sponsor_seen', '1'); });
  if (late) await slowFrames(page, 150);
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (late && path === '/api/auth/me') await new Promise(resolve => setTimeout(resolve, late));
    return route.fulfill({ json: path === '/api/auth/me' ? { user: reader } : path === '/api/market/stocks' ? { stocks } : { ok: true } });
  });
  await page.goto('/market');
  const group = page.locator('.market-type-control');
  // The page is drawn first, on a busy computer 10 s after it loaded; the highlight has its own time from there.
  await expect(group).toBeVisible({ timeout: 45_000 });
  await expect(group.locator('.uzt-glide')).toBeAttached();
  await slowMotion(page);
  const highlight = '.market-type-control .uzt-glide', left = () => page.locator(highlight).evaluate(el => parseFloat(getComputedStyle(el).left));
  const atStocks = await left();
  // Акции → Облигации leaves the filter bar with fewer controls and the group resized.
  await group.getByRole('button', { name: 'Облигации' }).click();
  const toBonds = await stepsOf(page, highlight, 'left');
  expect(new Set(toBonds).size, `glides through ${toBonds}`).toBeGreaterThan(5);
  expect(await left()).toBeGreaterThan(atStocks + 20);
  await group.getByRole('button', { name: 'Акции' }).click();
  const toStocks = await stepsOf(page, highlight, 'left');
  expect(new Set(toStocks).size, `glides through ${toStocks}`).toBeGreaterThan(5);
  expect(await left()).toBe(atStocks);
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
