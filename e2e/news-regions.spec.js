// The region map on the general news tab: choose a place, a period, and read only its news.
import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';
import { openSite, feed } from './helpers/site-tabs.js';

const CODES = ['an', 'nm', 'fe', 'kk', 'xo', 'na', 'su', 'sa', 'tr', 'si', 'ji', 'bu', 'qa', 'tc'];
const real = JSON.parse(readFileSync('tests/fixtures/news-regions.json', 'utf8'));
// Real stories over the last months: the newest ones carry the pages that need a front.
const stories = real.map((story, i) => ({ ...feed({ size: 60 })[i], ...story, title_ru: null, image_url: null,
  source: i % 4 === 3 ? 'Kun.uz' : 'Spot.uz', age: i < 30 ? Math.floor(i / 5) : i < 35 ? 20 : 60 }));

function answer(url) {
  const days = Number(url.searchParams.get('days')), region = url.searchParams.get('region');
  const chosen = url.searchParams.getAll('publisher');
  const counted = stories.filter(s => s.age < days && (!chosen.length || chosen.includes(s.source)));
  const regions = Object.fromEntries(CODES.map(code => [code, counted.filter(s => s.regions.includes(code)).length]));
  const items = counted.filter(s => !region || s.regions.includes(region)).slice(0, Number(url.searchParams.get('limit')));
  return { ok: true, count: items.length, items, publishers: ['Kun.uz', 'Spot.uz'], regions, total: counted.length };
}
const expected = (region, days = 30) => stories.filter(s => s.age < days && s.regions.includes(region)).length;

async function openNews(page, path = '/news', { language } = {}) {
  if (language) await page.addInitScript(value => localStorage.setItem('uz_stock_analyzer_language', value), language);
  const site = await openSite(page, '/market');
  const asked = [];
  await page.route('**/api/news/feed?**', route => {
    const url = new URL(route.request().url());
    asked.push(url.searchParams);
    return route.fulfill({ json: answer(url) });
  });
  await page.goto(path);
  await expect(page.locator('.region-map')).toBeVisible();
  return { site, asked };
}
const links = page => page.locator('.newsdesk-lead, .newsdesk-card, .newsdesk-row');
const inList = (page, code) => page.locator(`.region-list button[data-region="${code}"]`);

test('choosing a region on the map leaves only its stories until the whole country is chosen again', async ({ page }) => {
  const { asked } = await openNews(page);
  await expect(page.locator('.newsdesk-lead')).toHaveCount(1);
  await expect(page.locator('.newsdesk-card')).toHaveCount(4);
  await expect(page.locator('.region-list button[data-region]')).toHaveCount(14);
  await expect(inList(page, 'sa')).toContainText(String(expected('sa')));
  expect(asked.at(-1).get('include_regions')).toBe('true');

  // Beside the count, on the bare shape.
  const shape = page.locator('.region-shape[data-region="sa"]');
  const { width, height } = await shape.boundingBox();
  await shape.click({ position: { x: width * .25, y: height * .76 } });
  await expect(page).toHaveURL(/\/news\?region=sa$/);
  await expect(links(page)).toHaveCount(expected('sa'));
  await expect(page.locator('.newsdesk-front')).toHaveCount(0);
  await expect(links(page).first()).toContainText('Самаркандская область');
  await expect(inList(page, 'sa')).toHaveAttribute('aria-pressed', 'true');
  // The other regions keep their counts, so the reader can move straight to one.
  await expect(inList(page, 'tc')).toContainText(String(expected('tc')));

  await page.getByRole('button', { name: /Вся страна/ }).click();
  await expect(page).toHaveURL(/\/news$/);
  await expect(page.locator('.newsdesk-lead')).toHaveCount(1);
});

test('the small capital can be hit on the map, and choosing a region twice clears it', async ({ page }) => {
  await openNews(page);
  const dot = page.locator('.region-mark[data-region="tc"]');
  const box = await dot.boundingBox();
  expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(24);
  await dot.click();
  await expect(page).toHaveURL(/region=tc$/);
  await dot.click();
  await expect(page).toHaveURL(/\/news$/);
});

test('the period changes the counts and the stories, and works with sources and search', async ({ page }) => {
  const { asked } = await openNews(page);
  await page.getByRole('button', { name: 'Квартал', exact: true }).click();
  await expect(page).toHaveURL(/\/news\?days=90$/);
  await inList(page, 'sa').click();
  await expect(links(page)).toHaveCount(expected('sa', 90));
  await expect(page).toHaveURL(/region=sa&days=90$/);

  await page.locator('.publisher-trigger').click();
  await page.getByRole('checkbox', { name: 'Kun.uz' }).uncheck();
  const spot = stories.filter(s => s.regions.includes('sa') && s.source === 'Spot.uz');
  await expect(links(page)).toHaveCount(spot.length);
  expect(asked.at(-1).getAll('publisher')).toEqual(['Spot.uz']);
  expect([asked.at(-1).get('region'), asked.at(-1).get('days')]).toEqual(['sa', '90']);

  await page.getByRole('searchbox').fill('кредитов');
  await expect(links(page)).toHaveCount(spot.filter(s => s.title.includes('кредитов')).length);
});

test('a link to a region survives a reload, Back and another tab', async ({ page }) => {
  const { asked } = await openNews(page, '/news?region=sa&days=90');
  expect([asked[0].get('region'), asked[0].get('days')]).toEqual(['sa', '90']);
  await expect(links(page)).toHaveCount(expected('sa', 90));
  await page.reload();
  await expect(inList(page, 'sa')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: 'Квартал', exact: true })).toHaveAttribute('aria-pressed', 'true');

  await links(page).first().click();
  await expect(page).toHaveURL(/\/news\/.+/);
  await page.goBack();
  await expect(page).toHaveURL(/region=sa&days=90$/);
  await expect(links(page)).toHaveCount(expected('sa', 90));

  await page.locator('[data-tab="corporate"]').click();
  await expect(page).toHaveURL(/\/news\?tab=corporate$/);
  await expect(page.locator('.region-map')).toHaveCount(0);
  await page.locator('[data-tab="general"]').click();
  await expect(page).toHaveURL(/\/news$/);
  await expect(page.locator('.newsdesk-lead')).toHaveCount(1);
});

test('a region without stories says so and offers the whole country', async ({ page }) => {
  await openNews(page, '/news?region=xo');
  await expect(page.getByText('За этот период новостей о регионе нет.')).toBeVisible();
  await expect(page.locator('.region-shape[data-region="xo"]')).toHaveClass(/is-empty/);
  await page.locator('.led-empty').getByRole('button', { name: 'Вся страна' }).click();
  await expect(page.locator('.newsdesk-lead')).toHaveCount(1);
});

for (const [path, language, said] of [
  ['/news?region=sa', undefined, '3 материала'], ['/news?region=ji', undefined, '1 материал'], ['/news?region=xo', undefined, '0 материалов'],
  ['/uz/news?region=sa', undefined, '3 material'], ['/news?region=ji', 'en', '1 story'],
]) test(`the count reads «${said}» in the header and on the map`, async ({ page }) => {
  await openNews(page, path, { language });
  await expect(page.locator('.region-caption span')).toHaveText(said);
  await expect(page.locator('.newsdesk-updated span').last()).toHaveText(said);
});

test('the map stays while a region loads and when its request fails', async ({ page }) => {
  await openNews(page);
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  await page.route('**/api/news/feed?**', async route => { await gate; return route.fulfill({ status: 503, json: { ok: false } }); });
  const count = await inList(page, 'tc').textContent();
  await inList(page, 'sa').click();
  await expect(page.locator('.newsdesk-loading')).toBeVisible();
  await expect(inList(page, 'tc')).toHaveText(count);
  release();
  await expect(page.getByText('Не удалось загрузить новости.')).toBeVisible();
  await page.unroute('**/api/news/feed?**');
  await page.route('**/api/news/feed?**', route => route.fulfill({ json: answer(new URL(route.request().url())) }));
  await page.getByRole('button', { name: /Вся страна/ }).click();
  await expect(page.locator('.newsdesk-lead')).toHaveCount(1);
});

test('the region list works from the keyboard and the drawing is not read twice', async ({ page }) => {
  await openNews(page);
  await expect(page.locator('.region-map svg.region-drawing')).toHaveAttribute('aria-hidden', 'true');
  await inList(page, 'bu').focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/region=bu$/);
  await expect(inList(page, 'bu')).toBeFocused();
  await expect(page.getByRole('button', { name: /Бухарская область/ })).toHaveAttribute('aria-pressed', 'true');
});

for (const [path, language, heading, credit] of [
  ['/news', undefined, 'Новости по регионам', /geoBoundaries, CC BY 4\.0/],
  ['/uz/news', undefined, 'Hududlar bo‘yicha yangiliklar', /geoBoundaries, CC BY 4\.0/],
  ['/news', 'en', 'News by region', /geoBoundaries, CC BY 4\.0/],
]) for (const width of [360, 820, 1440]) test(`the map fits ${path} ${language || ''} at ${width}px in both themes`, async ({ page }, info) => {
  await page.setViewportSize({ width, height: 900 });
  await openNews(page, path, { language });
  await expect(page.getByRole('heading', { name: heading })).toBeVisible();
  await expect(page.getByText(credit)).toBeVisible();
  for (const theme of ['light', 'dark']) {
    await page.evaluate(value => { document.documentElement.dataset.theme = document.body.dataset.theme = value; }, theme);
    const map = await page.locator('.region-map').boundingBox();
    const drawing = await page.locator('.region-drawing').boundingBox();
    expect(drawing.x).toBeGreaterThanOrEqual(map.x);
    expect(drawing.x + drawing.width).toBeLessThanOrEqual(map.x + map.width + 1);
    expect(drawing.height).toBeLessThanOrEqual(440);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    for (const button of await page.locator('.region-periods button').all())
      expect(await button.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.screenshot({ path: info.outputPath(`map-${theme}.png`), fullPage: true });
  }
  await inList(page, 'sa').click();
  await expect(links(page)).toHaveCount(expected('sa'));
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath('region.png'), fullPage: true });
});

test('the page works as before when the answer carries no region counts', async ({ page }) => {
  await openSite(page, '/news');
  await expect(page.locator('.newsdesk-lead')).toBeVisible();
  await expect(page.locator('.region-map')).toHaveCount(0);
});
