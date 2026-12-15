import {test, expect} from '@playwright/test';
import {openSite, openTab, feed, BOARD_SIZE, FEED_SIZE} from './helpers/site-tabs.js';

const rows = page => page.locator('.market-table-wrap tbody tr');
const stories = page => page.locator('.newsdesk-lead, .newsdesk-card, .newsdesk-row');
const issuers = page => page.locator('.catalog-company-item');

test('a visited tab opens from what the reader already loaded while the server is still answering', async ({page}) => {
  const site = await openSite(page, '/market');
  await expect(rows(page).first()).toBeVisible();
  await openTab(page, 'Новости');
  await expect(stories(page).first()).toBeVisible();
  await openTab(page, 'Каталог');
  await expect(issuers(page).first()).toBeVisible();
  await page.waitForLoadState('networkidle');

  site.hold();
  const before = {news: site.count('/api/news/feed'), market: site.count('/api/market/stocks'), catalog: site.count('/api/catalog/companies')};
  await openTab(page, 'Новости');
  await expect(stories(page).first()).toBeVisible({timeout: 1500});
  await openTab(page, 'Рынок');
  await expect(rows(page).first()).toBeVisible({timeout: 1500});
  await openTab(page, 'Каталог');
  await expect(issuers(page).first()).toBeVisible({timeout: 1500});
  // Shown at once is not shown for good: every return still asks for fresh data.
  await expect.poll(() => site.count('/api/news/feed')).toBeGreaterThan(before.news);
  await expect.poll(() => site.count('/api/market/stocks')).toBeGreaterThan(before.market);
  await expect.poll(() => site.count('/api/catalog/companies')).toBeGreaterThan(before.catalog);
  site.release();
  expect(site.errors).toEqual([]);
});

test('returning to the news replaces the kept feed with the collected one', async ({page}) => {
  const site = await openSite(page, '/news');
  await expect(stories(page).first()).toBeVisible();
  await openTab(page, 'Главная');
  site.items = [{...feed()[0], id: 9999, title: 'Новая публикация после возвращения'}, ...feed()];
  await openTab(page, 'Новости');
  await expect(page.getByText('Новая публикация после возвращения')).toBeVisible();
});

test('a failed refresh keeps the stories the reader already had', async ({page}) => {
  await openSite(page, '/news');
  await expect(stories(page).first()).toBeVisible();
  await openTab(page, 'Главная');
  await page.route('**/api/news/feed?**', route => route.fulfill({status: 503, json: {ok: false}}));
  const answered = page.waitForResponse('**/api/news/feed?*include_publishers*');
  await openTab(page, 'Новости');
  await answered;
  await expect(stories(page).first()).toBeVisible();
  await expect(page.getByText('Не удалось загрузить новости.')).toHaveCount(0);
});

test('the main tabs are downloaded before the reader asks for them', async ({page}) => {
  await openSite(page, '/');
  await page.waitForLoadState('networkidle');
  await expect.poll(() => page.evaluate(() => performance.getEntriesByType('resource').map(r => r.name).filter(name => /(MarketView|NewsView|CatalogView)-.*\.mjs/.test(name)).length)).toBe(3);
  await page.route('**/assets/*.mjs', route => route.abort());
  for (const [name, selector] of [['Новости', '.newsdesk'], ['Рынок', '.market-layout'], ['Каталог', '.catalog-layout']]) {
    await openTab(page, name);
    await expect(page.locator(selector)).toBeVisible({timeout: 1500});
  }
});

test('a reader on a data-saving connection downloads only the tabs they open', async ({page}) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'connection', {configurable: true, value: {saveData: true, effectiveType: '4g'}}));
  await openSite(page, '/');
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(1500);
  const downloaded = await page.evaluate(() => performance.getEntriesByType('resource').map(r => r.name).filter(name => /(MarketView|NewsView|CatalogView)-.*\.mjs/.test(name)));
  expect(downloaded).toEqual([]);
});

test('the board paints its first screen and adds rows as the reader scrolls', async ({page}) => {
  const site = await openSite(page, '/market');
  await expect(rows(page).first()).toBeVisible();
  expect(await rows(page).count()).toBeLessThan(BOARD_SIZE / 2);
  await expect(page.locator('.market-board-head .status-badge')).toContainText(`${BOARD_SIZE}/${BOARD_SIZE}`);
  for (let i = 0; i < 40 && await rows(page).count() < BOARD_SIZE; i++) {
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await page.waitForTimeout(60);
  }
  await expect(rows(page)).toHaveCount(BOARD_SIZE);
  // Search always covers the whole board, not only the rows drawn so far.
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.locator('.market-hero-search input').fill('T299');
  await expect(rows(page)).toHaveCount(1);
  expect(site.errors).toEqual([]);
});

test('the news feed grows as the reader scrolls and leaves distant pictures alone', async ({page}) => {
  const site = await openSite(page, '/news');
  await expect(stories(page).first()).toBeVisible();
  expect(await stories(page).count()).toBeLessThan(FEED_SIZE / 2);
  await page.waitForLoadState('networkidle');
  expect(site.images.length).toBeLessThan(20);
  for (let i = 0; i < 40 && await stories(page).count() < FEED_SIZE; i++) {
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await page.waitForTimeout(60);
  }
  await expect(stories(page)).toHaveCount(FEED_SIZE);
  await page.getByRole('searchbox').fill('№60');
  await expect(stories(page)).toHaveCount(1);
});

test('the home page asks for its news only when the reader gets near them', async ({page}) => {
  const site = await openSite(page, '/');
  await expect(page.locator('.landing-table-wrap tbody tr').first()).toBeAttached();
  expect(site.count('/api/news/feed')).toBe(0);
  await page.locator('.landing-market').scrollIntoViewIfNeeded();
  await page.locator('.landing-news').scrollIntoViewIfNeeded();
  await expect(page.locator('.landing-news-row')).toHaveCount(3);
});

test('another account never sees what the previous one loaded', async ({page}) => {
  const site = await openSite(page, '/news');
  await expect(stories(page).first()).toBeVisible();
  await openTab(page, 'Главная');
  await page.evaluate(() => {
    const token = localStorage.getItem('uz_stock_analyzer_token');
    window.dispatchEvent(new CustomEvent('uz-session-expired', {detail: token}));
  });
  await expect(page.locator('.account-signin')).toBeVisible();
  site.hold();
  await openTab(page, 'Новости');
  await expect(stories(page)).toHaveCount(0);
  site.release();
});

test('opening another tab starts at the top of it', async ({page}) => {
  await openSite(page, '/market');
  await expect(rows(page).first()).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 900));
  await openTab(page, 'Новости');
  await expect(page.locator('.newsdesk-head h1')).toBeInViewport();
  expect(await page.evaluate(() => window.scrollY)).toBeLessThan(5);
});
