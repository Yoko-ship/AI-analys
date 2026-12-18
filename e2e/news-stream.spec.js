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
  await expect(page.locator('.stream-head h2')).toContainText(`${TOTAL - 6} материала`);
  expect(asked).toEqual([60, 2000]);
  expect(await drawn(page)).toBeGreaterThanOrEqual(24);
  expect(await drawn(page)).toBeLessThan(27);
  const first = await rows(page).evaluateAll(all => all.map(x => x.className + x.querySelector('a').href));
  await page.locator('.stream-more').click();
  // What was already read keeps its place and its look.
  expect((await rows(page).evaluateAll(all => all.map(x => x.className + x.querySelector('a').href))).slice(0, first.length)).toEqual(first);
  await readAll(page);
  await expect(rows(page)).toHaveCount(TOTAL - 6);
});

test('a day speaks of all its stories, those on the front page included', async ({ page }) => {
  await openNews(page);
  await readAll(page);
  const front = await page.locator('.newsdesk-lead a, .newsdesk-card a').evaluateAll(all => all.map(x => Number(x.pathname.split('/').at(-1))));
  const days = new Map();
  for (const story of stories) {
    const day = story.published_at.slice(0, 10), had = days.get(day) || { all: 0, above: 0, up: 0 };
    days.set(day, { all: had.all + 1, above: had.above + front.includes(story.id), up: had.up + (story.tone === 'positive') });
  }
  const listed = [...days.values()].filter(day => day.all > day.above);
  expect(listed[0].above).toBeGreaterThan(0);
  const counts = await page.locator('.stream-day-count').allTextContents();
  expect(counts.map(text => parseInt(text, 10))).toEqual(listed.map(day => day.all));
  expect(counts[0]).toContain(`${listed[0].above} выше, в главном`);
  expect(counts.at(-1)).not.toContain('выше');
  expect(await page.locator('.stream-day-marks .pos').first().textContent()).toBe(`↑ ${listed[0].up}`);
});

test('only stories close to the newest one of all are called fresh', async ({ page }) => {
  // The six newest are on the front page, a day ahead of the list.
  const spread = feed({ size: 20 }).map((item, i) => ({ ...item, image_url: null, published_at: i < 6 ? `2026-12-15T1${i}:00:00` : `2026-12-14T0${i % 10}:30:00` }));
  await openSite(page, '/market');
  await page.route('**/api/news/feed?**', route => route.fulfill({ json: { ok: true, items: spread, total: 20, publishers: ['Spot.uz'] } }));
  await page.goto('/news');
  await expect(page.locator('.stream-story')).toHaveCount(14);
  await expect(page.locator('.story-fresh')).toHaveCount(0);
});

test('the stories already received are shown while the rest load, without numbers that would be wrong', async ({ page }) => {
  let open;
  const closed = new Promise(resolve => { open = resolve; });
  await openSite(page, '/market');
  await page.route('**/api/news/feed?**', async route => {
    const limit = Number(new URL(route.request().url()).searchParams.get('limit'));
    if (limit > 60) await closed;
    return route.fulfill({ json: { ok: true, items: stories.slice(0, limit), total: TOTAL, publishers: ['Spot.uz'] } });
  });
  await page.goto('/news');
  await expect(rows(page).first()).toBeVisible();
  await expect(page.locator('.stream-head h2')).toHaveText('Лента');
  await expect(page.locator('.stream-day-count')).toHaveCount(0);
  open();
  await expect(page.locator('.stream-head h2')).toContainText(`${TOTAL - 6} материала`);
});

test('after the last stories are asked for, the keyboard goes on from the first of them', async ({ page }) => {
  await openNews(page);
  const more = page.locator('.stream-more');
  let seen = 0;
  while (await more.count()) { seen = await drawn(page); await more.press('Enter'); }
  await expect(rows(page).nth(seen).locator('a').first()).toBeFocused();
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
  await expect(page.locator('.stream-head h2')).toContainText(`${TOTAL - 6}`);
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
  await page.locator('.stream-more').click();
  // Another failure and then the rest: neither takes away what was read nor moves the page.
  const read = await drawn(page), retry = page.getByRole('button', { name: 'Повторить' });
  await retry.scrollIntoViewIfNeeded();
  const before = await page.evaluate(() => scrollY);
  await retry.click();
  await expect(retry).toBeVisible();
  expect(await drawn(page)).toBe(read);
  broken = false;
  await retry.click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.locator('.stream-head h2')).toContainText(`${TOTAL - 6}`);
  expect(await drawn(page)).toBeGreaterThanOrEqual(read);
  expect(await page.evaluate(() => scrollY)).toBeGreaterThan(before - 600);
});

test('Back from a story that was reloaded still opens the feed as far as it was read', async ({ page }) => {
  await openNews(page);
  await page.locator('.stream-more').click();
  await expect(rows(page).nth(45)).toBeAttached();
  const read = await drawn(page);
  await rows(page).nth(40).locator('a').first().evaluate(link => link.click());
  await expect(page).toHaveURL(/\/news\/\d+/);
  await page.reload();
  await page.goBack();
  await expect(rows(page)).toHaveCount(read);
});

test('a filter from the address works in a region with few stories, and an empty period offers a longer one', async ({ page }) => {
  const few = stories.slice(0, 4).map((item, i) => ({ ...item, regions: ['na'], tone: i === 2 ? 'negative' : 'positive' }));
  await openSite(page, '/market');
  await page.route('**/api/news/feed?**', route => {
    const query = new URL(route.request().url()).searchParams, items = query.get('days') === '7' ? [] : few;
    return route.fulfill({ json: { ok: true, items, total: items.length, regions: { na: items.length }, latest: {}, tickers: [], publishers: ['Spot.uz'], period: { start: '2026-11-16', end: '2026-12-15' } } });
  });
  await page.goto('/news?region=na&tone=negative');
  await expect(rows(page)).toHaveCount(1);
  await expect(page.locator('.newsdesk-front')).toHaveCount(0);
  await page.goto('/news?region=na');
  await expect(page.locator('.newsdesk-lead, .newsdesk-card')).toHaveCount(4);
  await page.goto('/news?days=7');
  await page.locator('.led-empty').getByRole('button', { name: 'Показать за месяц' }).click();
  await expect(page.locator('.newsdesk-lead, .newsdesk-card, .stream-story')).toHaveCount(4);
});

// Every page change opens at the top, Back too (home page specification of 18.12.2026,
// change 4); the stories already loaded are still there.
test('Back to a feed read far down opens it at its top with the loaded stories kept', async ({ page }) => {
  await openNews(page);
  await page.locator('.stream-more').click();
  await page.locator('.stream-more').click();
  const story = rows(page).nth(60);
  await story.scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  const before = await page.evaluate(() => scrollY);
  await openTab(page, 'Рынок');
  expect(before).toBeGreaterThan(0);
  await page.goBack();
  await expect(story).toBeAttached();
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
});

for (const [width, height] of [[360, 740], [390, 844], [820, 1000], [1280, 720], [1440, 900]]) test(`a search is answered on the first screen at ${width}x${height}`, async ({ page }) => {
  await page.setViewportSize({ width, height });
  await openNews(page);
  await page.getByRole('searchbox').pressSequentially('№119');
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).locator('strong').first()).toBeInViewport({ ratio: .9 });
  await expect(page.getByRole('searchbox')).toBeInViewport();
  await expect(page.getByRole('searchbox')).toBeFocused();
  // A single match must not stretch what stands above it.
  expect((await page.locator('.newsdesk-tools').boundingBox()).height).toBeLessThan(60);
  await expect(page.locator('.stream-head h2')).toContainText('Найдено');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('a search whose matches are days old calls none of them fresh', async ({ page }) => {
  await openSite(page, '/market');
  await page.route('**/api/news/feed?**', route => route.fulfill({ json: { ok: true, items: stories.slice(0, 60), total: 60, publishers: ['Spot.uz'], publisher_counts: { 'Spot.uz': 60 }, newest: stories[0].published_at } }));
  await page.goto('/news');
  await page.getByRole('searchbox').fill('№55');
  await expect(rows(page)).toHaveCount(1);
  await expect(page.locator('.story-fresh')).toHaveCount(0);
});
