// The general feed below the front page: the whole period, its days, filters and two views.
import { test, expect } from '@playwright/test';
import { openSite, openTab, feed, readAll } from './helpers/site-tabs.js';

const TOTAL = 130;
const stories = feed({ size: TOTAL }).map((item, i) => ({ ...item, type: i % 4 ? 'market' : 'regulatory', tickers: i % 2 ? ['HMKB'] : [] }));

async function openNews(page, path = '/news', { fail = () => false } = {}) {
  await openSite(page, '/market');
  const asked = [];
  await page.route('**/api/news/feed?**', route => {
    const limit = Number(new URL(route.request().url()).searchParams.get('limit'));
    asked.push(limit);
    if (fail(limit)) return route.fulfill({ status: 500, json: { ok: false } });
    return route.fulfill({ json: { ok: true, items: stories.slice(0, limit), total: TOTAL, publishers: ['Spot.uz'], publisher_counts: { 'Spot.uz': TOTAL } } });
  });
  await page.goto(path);
  await expect(page.locator('.newsdesk-lead')).toBeVisible();
  return asked;
}
const rows = page => page.locator('.stream-story');
const drawn = page => rows(page).count();

test('every story of the period can be reached, 24 or so at a time', async ({ page }) => {
  const asked = await openNews(page);
  await expect(page.locator('.stream-head h2')).toContainText(`${TOTAL - 5} материалов`);
  expect(asked).toEqual([60, 2000]);
  expect(await drawn(page)).toBeGreaterThanOrEqual(24);
  expect(await drawn(page)).toBeLessThan(27);
  const first = await rows(page).evaluateAll(all => all.map(x => x.className + x.querySelector('a').href));
  await page.locator('.stream-more').click();
  // What was already read keeps its place and its look.
  expect((await rows(page).evaluateAll(all => all.map(x => x.className + x.querySelector('a').href))).slice(0, first.length)).toEqual(first);
  await readAll(page);
  await expect(rows(page)).toHaveCount(TOTAL - 5);
});

test('a day says how many stories it had in all, not how many are drawn', async ({ page }) => {
  await openNews(page);
  const front = await page.locator('.newsdesk-lead a, .newsdesk-card a').evaluateAll(all => all.map(x => Number(x.pathname.split('/').at(-1))));
  const days = new Map();
  for (const story of stories.filter(x => !front.includes(x.id))) days.set(story.published_at.slice(0, 10), (days.get(story.published_at.slice(0, 10)) || 0) + 1);
  const counts = await page.locator('.stream-day-count').allTextContents();
  expect(counts.map(text => parseInt(text, 10))).toEqual([...days.values()].slice(0, counts.length));
});

test('topic and tone are kept in the address, and a filter with no news offers the way back', async ({ page }) => {
  await openNews(page);
  const controls = page.getByRole('group', { name: 'Как показать ленту' });
  await controls.locator('[data-track-value="regulatory"]').click();
  await expect(page).toHaveURL(/\/news\?topic=regulatory$/);
  await controls.getByRole('button', { name: /Негативные/ }).click();
  await expect(page).toHaveURL(/\/news\?topic=regulatory&tone=negative$/);
  const expected = stories.slice(5).filter(x => x.type === 'regulatory' && x.tone === 'negative').length;
  await expect(page.locator('.stream-head h2')).toContainText(new RegExp(`\\D${expected} `));
  await page.reload();
  await expect(page.locator('.stream-head h2')).toContainText(new RegExp(`\\D${expected} `));
  await page.goto('/news?topic=financial_report');
  await page.getByRole('button', { name: 'Сбросить фильтры' }).click();
  await expect(page).toHaveURL(/\/news$/);
  await expect(page.locator('.stream-head h2')).toContainText(`${TOTAL - 5}`);
});

test('the short view is one line a story and is remembered', async ({ page }) => {
  await openNews(page);
  await page.getByRole('button', { name: 'Коротко' }).click();
  await expect(page.locator('.newsdesk-line')).toHaveCount(24);
  await page.reload();
  await expect(page.locator('.newsdesk-line')).toHaveCount(24);
  await expect(page.locator('.newsdesk-feature')).toHaveCount(0);
});

test('when the rest of the period fails, the first stories stay and the rest can be asked for again', async ({ page }) => {
  let broken = true;
  await openNews(page, '/news', { fail: limit => broken && limit > 60 });
  await expect(page.getByRole('alert')).toContainText('не загрузились');
  expect(await drawn(page)).toBeGreaterThanOrEqual(24);
  broken = false;
  await page.getByRole('button', { name: 'Повторить' }).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.locator('.stream-head h2')).toContainText(`${TOTAL - 5}`);
});

test('Back from a story far down returns to it', async ({ page }) => {
  await openNews(page);
  await page.locator('.stream-more').click();
  await page.locator('.stream-more').click();
  const story = rows(page).nth(60);
  await story.scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  const before = await page.evaluate(() => scrollY);
  await openTab(page, 'Рынок');
  await page.goBack();
  await expect(story).toBeInViewport();
  await expect.poll(async () => Math.abs(await page.evaluate(() => scrollY) - before)).toBeLessThan(150);
});

for (const width of [390, 1440]) test(`a search is answered on the first screen at ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 });
  await openNews(page);
  await page.getByRole('searchbox').fill('№119');
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page)).toBeInViewport();
  await expect(page.locator('.stream-head h2')).toContainText('Найдено');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
