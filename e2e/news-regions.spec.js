// The region map on the general news tab: choose a place, a period, and read only its news.
import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';
import { openSite, feed } from './helpers/site-tabs.js';

const CODES = ['an', 'nm', 'fe', 'kk', 'xo', 'na', 'su', 'sa', 'tr', 'si', 'ji', 'bu', 'qa', 'tc'];
const real = JSON.parse(readFileSync('tests/fixtures/news-regions.json', 'utf8'));
// Real stories over the last months: the newest ones carry the pages that need a front.
const stories = real.map((story, i) => ({ ...feed({ size: 60 })[i], ...story, title_ru: null, image_url: null,
  source: i % 4 === 3 ? 'Kun.uz' : 'Spot.uz', tickers: i % 2 ? ['SQBN', 'HMKB'] : ['SQBN'], age: i < 30 ? Math.floor(i / 5) : i < 35 ? 20 : 60 }));

function answer(url) {
  const days = Number(url.searchParams.get('days')), region = url.searchParams.get('region');
  const chosen = url.searchParams.getAll('publisher');
  const counted = stories.filter(s => s.age < days && (!chosen.length || chosen.includes(s.source)));
  const regions = Object.fromEntries(CODES.map(code => [code, counted.filter(s => s.regions.includes(code)).length]));
  const items = counted.filter(s => !region || s.regions.includes(region)).slice(0, Number(url.searchParams.get('limit')));
  const period = { start: { 7: '2026-12-09', 30: '2026-11-16', 90: '2026-09-17' }[days], end: '2026-12-15' };
  const latest = Object.fromEntries(CODES.map(code => [code, counted.find(s => s.regions.includes(code))]).filter(([, s]) => s)
    .map(([code, { id, title, lang }]) => [code, { id, title, lang, title_ru: null, translatable: false }]));
  const here = counted.filter(s => s.regions.includes(region));
  const tickers = ['SQBN', 'HMKB'].map(ticker => ({ ticker, count: here.filter(s => s.tickers.includes(ticker)).length })).filter(t => t.count);
  return { ok: true, count: items.length, items, publishers: ['Kun.uz', 'Spot.uz'], regions, total: counted.length, period, latest,
    ...(region ? { tickers } : {}) };
}
const openRegion = (page, code) => page.locator(`.region-list button[data-region="${code}"]`).click();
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
const links = page => page.locator('.newsdesk-lead, .newsdesk-card, .stream-story');
// The country and every region are also named on story labels, in the bar and in the floating panel.
const country = page => page.locator('.region-all');
const inList = (page, code) => page.locator(`.region-list button[data-region="${code}"]`);

test('choosing a region on the map leaves only its stories until the whole country is chosen again', async ({ page }) => {
  const { asked } = await openNews(page);
  await expect(page.locator('.newsdesk-lead')).toHaveCount(1);
  await expect(page.locator('.newsdesk-card')).toHaveCount(5);
  await expect(page.locator('.region-list button[data-region]')).toHaveCount(14);
  await expect(inList(page, 'sa')).toContainText(String(expected('sa')));
  expect(asked.at(-1).get('include_regions')).toBe('true');

  // Beside the count, on the bare shape.
  const shape = page.locator('.region-shape[data-region="sa"]');
  const { width, height } = await shape.boundingBox();
  await shape.click({ position: { x: width * .25, y: height * .76 } });
  await expect(page).toHaveURL(/\/news\?region=sa$/);
  await expect(links(page)).toHaveCount(expected('sa'));
  await expect(page.locator('.newsdesk-lead')).toHaveCount(1);
  // The bar names the region once; its stories name only the others they concern.
  await expect(page.locator('.region-bar h2')).toHaveText('Самаркандская область');
  await expect(page.locator('.newsdesk-row-region[data-track-value="sa"]')).toHaveCount(0);
  await expect(inList(page, 'sa')).toHaveAttribute('aria-pressed', 'true');
  // The other regions keep their counts, so the reader can move straight to one.
  await expect(inList(page, 'tc')).toContainText(String(expected('tc')));

  await country(page).click();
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
  // The other tab has no regions, and the reader comes back to the one they were reading.
  await page.locator('[data-tab="general"]').click();
  await expect(page).toHaveURL(/region=sa&days=90$/);
  await expect(links(page)).toHaveCount(expected('sa', 90));
});

test('a region without stories says so and offers the whole country', async ({ page }) => {
  await openNews(page, '/news?region=xo');
  await expect(page.getByText('За этот период новостей о регионе нет.')).toBeVisible();
  await expect(page.locator('.region-shape[data-region="xo"]')).toHaveClass(/is-empty/);
  await page.locator('.led-empty').getByRole('button', { name: 'Вся страна' }).click();
  await expect(page.locator('.newsdesk-lead')).toHaveCount(1);
  // A longer period first: it keeps the region the reader asked for.
  await openRegion(page, 'xo');
  await page.getByRole('button', { name: 'Показать за квартал' }).click();
  await expect(page).toHaveURL(/region=xo&days=90$/);
  if (!expected('xo', 90)) await expect(page.locator('.led-empty').getByRole('button')).toHaveText(['Вся страна']);
});

for (const [path, language, said] of [
  ['/news?region=sa', undefined, '3 материала'], ['/news?region=si', undefined, '1 материал'], ['/news?region=xo', undefined, '0 материалов'],
  ['/uz/news?region=sa', undefined, '3 material'], ['/news?region=si', 'en', '1 story'],
]) test(`the count reads «${said}» in the region bar`, async ({ page }) => {
  await openNews(page, path, { language });
  await expect(page.locator('.region-bar-count')).toHaveText(said);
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
  await country(page).click();
  await expect(page.locator('.newsdesk-lead')).toHaveCount(1);
});

test('the region list works from the keyboard and the drawing is not read twice', async ({ page }) => {
  await openNews(page);
  await expect(page.locator('.region-map svg.region-drawing')).toHaveAttribute('aria-hidden', 'true');
  await inList(page, 'bu').focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/region=bu$/);
  await expect(inList(page, 'bu')).toBeFocused();
  await expect(page.locator('.region-list').getByRole('button', { name: /Бухарская область/ })).toHaveAttribute('aria-pressed', 'true');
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
    // Colours change over a moment; a picture taken in between shows neither theme.
    await expect.poll(() => page.locator('.region-head h2').first().evaluate(el => getComputedStyle(el).color)).toBe(theme === 'light' ? 'rgb(24, 33, 55)' : 'rgb(243, 245, 251)');
    await expect(page.locator('.region-drawing.is-arriving')).toHaveCount(0);
    const map = await page.locator('.region-map').boundingBox();
    const drawing = await page.locator('.region-drawing').boundingBox();
    expect(drawing.x).toBeGreaterThanOrEqual(map.x);
    expect(drawing.x + drawing.width).toBeLessThanOrEqual(map.x + map.width + 1);
    expect(drawing.height).toBeLessThanOrEqual(570);
    // The names stand clear of one another and inside the drawing; on a phone the row below has them.
    const names = await page.locator('.region-name').evaluateAll(all => all.map(x => x.getBoundingClientRect()).filter(b => b.width).map(b => [b.left, b.top, b.right, b.bottom]));
    expect(names.length).toBe(width < 621 ? 0 : 9);
    expect(names.filter((a, i) => names.slice(i + 1).some(b => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3]))).toEqual([]);
    expect(names.filter(b => b[0] < drawing.x || b[2] > drawing.x + drawing.width || b[3] > drawing.y + drawing.height)).toEqual([]);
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

test('a chosen region is drawn large, and the whole map comes back', async ({ page }) => {
  await openNews(page);
  const shape = page.locator('.region-shape[data-region="si"]');
  const before = (await shape.boundingBox()).width;
  await inList(page, 'si').click();
  await expect.poll(async () => (await shape.boundingBox()).width).toBeGreaterThan(before * 3);
  await page.getByRole('button', { name: 'Вся карта' }).click();
  await expect(page).toHaveURL(/\/news$/);
  await expect.poll(async () => Math.round((await shape.boundingBox()).width)).toBe(Math.round(before));
  await expect(page.getByRole('button', { name: 'Вся карта' })).toHaveCount(0);
});

test('each region has its own colour, and one without stories is grey', async ({ page }) => {
  await openNews(page);
  const fills = await page.locator('.region-drawing .region-shape').evaluateAll(all => all.map(x => [x.dataset.region, getComputedStyle(x).fill]));
  const coloured = fills.filter(([code]) => expected(code)), grey = fills.filter(([code]) => !expected(code));
  expect(new Set(coloured.map(([, fill]) => fill)).size).toBe(coloured.length);
  expect(grey.length).toBeGreaterThan(0);
  expect(new Set(grey.map(([, fill]) => fill)).size).toBe(1);
  for (const [code] of grey) await expect(page.locator(`.region-mark[data-region="${code}"] .region-dot + text`)).toHaveText('0');
});

for (const [path, language, said] of [['/news', undefined, '16 ноября — 15 декабря'], ['/uz/news', undefined, '16-noyabr — 15-dekabr'], ['/news', 'en', '16 November — 15 December']])
  test(`the dates of the period stand under its switch on ${path} ${language || ''}`, async ({ page }) => {
    await openNews(page, path, { language });
    await expect(page.locator('.region-dates')).toHaveText(said);
  });

test('pointing at a region shows its name, count and latest headline', async ({ page }) => {
  await openNews(page);
  await page.locator('.region-mark[data-region="tc"]').hover();
  const caption = page.locator('.region-caption');
  await expect(caption).toContainText('Город Ташкент');
  await expect(caption).toContainText(stories.find(s => s.regions.includes('tc')).title);
});

test('the region bar names the region, its count and its companies, and leads back', async ({ page }) => {
  await openNews(page, '/news?region=tc');
  const bar = page.locator('.region-bar'), n = expected('tc');
  await expect(bar.getByRole('heading', { name: 'Город Ташкент' })).toBeVisible();
  await expect(bar.locator('.region-bar-count')).toContainText(String(n));
  await expect(page.locator('.region-mark[data-region="tc"] .region-dot + text')).toHaveText(String(n));
  await expect(bar.getByRole('button', { name: /SQBN/ })).toBeVisible();
  const hrefs = await links(page).getByRole('link').evaluateAll(all => all.map(a => a.getAttribute('href')));
  expect(new Set(hrefs).size).toBe(hrefs.length);
  await bar.getByRole('button', { name: '← Вся страна' }).click();
  await expect(page).toHaveURL(/\/news$/);
  await expect(bar).toHaveCount(0);
});

for (const n of [1, 2, 3, 4, 5, 6]) for (const width of [360, 820, 1440]) test(`a region with ${n} stories has a tidy front at ${width}px`, async ({ page }, info) => {
  // Cards rise as they appear; here their final places are measured.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width, height: 900 });
  await openNews(page);
  const chosen = stories.filter(s => s.age < 30).slice(0, n).map((s, i) => ({ ...s, regions: ['sa'],
    image_url: i % 2 ? null : 'https://images.example.test/odd.svg' }));
  await page.route('**/api/news/feed?**', route => route.fulfill({ json: { ...answer(new URL(route.request().url())), items: chosen } }));
  await inList(page, 'sa').click();
  await expect(links(page)).toHaveCount(n);
  await expect(page.locator('.newsdesk-card')).toHaveCount(n - 1);
  await expect(page.locator('.newsdesk-stream')).toHaveCount(0);
  const front = await page.locator('.newsdesk-front').boundingBox();
  const boxes = await Promise.all((await links(page).all()).map(x => x.boundingBox()));
  // No empty corner: something reaches the right edge at the top and at the bottom.
  for (const edge of ['top', 'bottom']) {
    const y = edge === 'top' ? front.y + 2 : front.y + front.height - 10;
    expect(boxes.some(b => b.y <= y && b.y + b.height >= y && Math.abs(b.x + b.width - front.x - front.width) < 2), edge).toBe(true);
  }
  await page.locator('.newsdesk-front').screenshot({ path: info.outputPath('front.png') });
});

test('a region label on a story chooses the region, and the story itself still opens', async ({ page }) => {
  await openNews(page);
  const story = links(page).filter({ has: page.locator('button.newsdesk-row-region[data-track-value="tc"]') }).first();
  await story.getByRole('button', { name: 'Город Ташкент' }).click();
  await expect(page).toHaveURL(/\/news\?region=tc$/);
  await expect(page.locator('a button, button a')).toHaveCount(0);
  await expect(links(page)).toHaveCount(expected('tc'));
  // Anywhere else on the card opens the story.
  const box = await links(page).first().boundingBox();
  await links(page).first().click({ position: { x: box.width - 12, y: box.height - 12 } });
  await expect(page).toHaveURL(/\/news\/\d+/);
});

for (const width of [360, 820, 1440]) test(`the small panel follows the reader past the map at ${width}px`, async ({ page }, info) => {
  await page.setViewportSize({ width, height: 800 });
  await openNews(page, '/news?days=90');
  const panel = page.locator('.region-float');
  await expect(links(page).first()).toBeVisible();
  await expect(panel).toHaveCount(0);
  await page.locator('.stream-story').nth(1).scrollIntoViewIfNeeded();
  await page.mouse.wheel(0, 500);
  await expect(panel).toBeVisible();
  await expect(panel).toContainText('Вся страна');
  await expect(panel.getByRole('button', { name: 'Сбросить регион' })).toHaveCount(0);
  await expect(panel.locator('.region-periods')).toBeVisible({ visible: width > 620 });
  const box = await panel.boundingBox(), header = await page.locator('.topbar').boundingBox();
  // One row right under the header.
  expect(box.y).toBeGreaterThan(header.y + header.height);
  expect(box.y).toBeLessThan(header.y + header.height + 24);
  expect(box.height).toBeLessThan(80);
  // The day's date stays on screen while its stories are read, clear of the panel.
  if (width > 620) {
    const covered = () => page.locator('.stream-day').evaluateAll((all, b) => all.map(h => h.getBoundingClientRect())
      .filter(h => h.bottom > b.y && h.top < b.y + b.height && h.right > b.x && h.left < b.x + b.width).length, box);
    await expect.poll(covered).toBe(0);
  }
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(width);
  for (const theme of ['light', 'dark']) {
    await page.evaluate(value => { document.documentElement.dataset.theme = document.body.dataset.theme = value; }, theme);
    // Colours change over a moment; a picture taken in between shows neither theme.
    await expect.poll(() => page.locator('.region-head h2').first().evaluate(el => getComputedStyle(el).color)).toBe(theme === 'light' ? 'rgb(24, 33, 55)' : 'rgb(243, 245, 251)');
    await expect(page.locator('.region-drawing.is-arriving')).toHaveCount(0);
    await page.screenshot({ path: info.outputPath(`float-${theme}.png`) });
  }

  // The label of a story further down; the panel's own map is tried below.
  await page.locator('.stream-story button[data-track-value="tc"]').first().click();
  await expect(page).toHaveURL(/region=tc/);
  // The new stories are read from the top, not from where the old list was left.
  await expect(page.locator('.region-bar')).toBeInViewport();
  await expect(page.locator('.region-bar')).toContainText('Город Ташкент');
  await expect(links(page)).toHaveCount(expected('tc', 90));
  await expect(panel).toBeVisible();
  await expect.poll(async () => { const p = await panel.boundingBox(); return (await page.locator('.region-bar').boundingBox()).y - p.y - p.height; }).toBeGreaterThanOrEqual(0);
  await page.mouse.wheel(0, 400);
  await expect(panel).toContainText('Город Ташкент');
  await panel.getByRole('button', { name: 'Сбросить регион' }).click();
  await expect(page).not.toHaveURL(/region=/);
  await page.mouse.wheel(0, 400);
  const mini = await panel.locator('.region-shape[data-region="bu"]').boundingBox();
  await page.mouse.click(mini.x + mini.width * .6, mini.y + mini.height * .6);
  await expect(page).toHaveURL(/region=bu/);
  await inList(page, 'bu').click();
  await page.locator('.stream-story').nth(3).scrollIntoViewIfNeeded();
  await page.mouse.wheel(0, 300);
  await panel.getByRole('button', { name: 'Карта' }).click();
  await expect(page.locator('.region-drawing')).toBeInViewport();
  await expect(panel).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Новости по регионам' })).toBeFocused();
});

test('the small panel belongs to general news only', async ({ page }) => {
  await openNews(page, '/news?tab=corporate').catch(() => {});
  await page.mouse.wheel(0, 2000);
  await expect(page.locator('.region-float')).toHaveCount(0);
});

test('the region row scrolls by arrows and by its bar, and centres the chosen region', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openNews(page);
  const row = page.locator('.region-list'), left = () => row.evaluate(el => el.scrollLeft);
  await page.getByRole('button', { name: 'Следующие регионы' }).click();
  await expect.poll(left).toBeGreaterThan(100);
  await page.getByRole('button', { name: 'Предыдущие регионы' }).click();
  await expect.poll(left).toBe(0);
  const bar = await page.locator('.region-track').boundingBox();
  await page.mouse.move(bar.x + 10, bar.y + bar.height / 2);
  await page.mouse.down();
  await page.mouse.move(bar.x + bar.width - 4, bar.y + bar.height / 2, { steps: 5 });
  await page.mouse.up();
  await expect.poll(() => row.evaluate(el => Math.round(el.scrollWidth - el.clientWidth - el.scrollLeft))).toBeLessThan(12);
  // The bar runs from the first region in sight to the last, or is the chosen one's colour.
  const paint = () => page.locator('.region-track span').evaluate(el => ({ image: getComputedStyle(el).backgroundImage, colour: getComputedStyle(el).backgroundColor }));
  const colourOf = code => page.locator(`.region-list [data-region="${code}"] span`).evaluate(el => getComputedStyle(el, '::before').backgroundColor);
  const seen = await row.evaluate(el => { const r = el.getBoundingClientRect();
    return [...el.querySelectorAll('[data-region]')].filter(b => { const x = b.getBoundingClientRect(); return (x.left + x.right) / 2 > r.left && (x.left + x.right) / 2 < r.right; }).map(b => b.dataset.region); });
  expect((await paint()).image).toBe(`linear-gradient(90deg, ${await colourOf(seen[0])}, ${await colourOf(seen.at(-1))})`);
  // A vertical wheel over the row still moves the page.
  await row.hover();
  const y = await page.evaluate(() => scrollY);
  await page.mouse.wheel(0, 200);
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(y);
  await page.goto('/news?region=sa');
  const off = () => row.evaluate(el => { const b = el.querySelector('[data-region="sa"]').getBoundingClientRect(), r = el.getBoundingClientRect();
    return Math.abs(b.left + b.width / 2 - r.left - r.width / 2); });
  await expect.poll(off).toBeLessThan(30);
  // A wider screen shows more regions beside the chosen one.
  await page.setViewportSize({ width: 820, height: 900 });
  await expect.poll(paint).toEqual({ image: 'none', colour: await colourOf('sa') });
  await page.getByRole('button', { name: 'Вся страна' }).first().click();
  await expect.poll(async () => (await paint()).image).toMatch(/^linear-gradient\(90deg, rgb\([^)]+\), rgb\([^)]+\)\)$/);
});

for (const motion of ['no-preference', 'reduce']) test(`the first view with motion «${motion}» ends on the right numbers`, async ({ page }) => {
  await page.emulateMedia({ reducedMotion: motion });
  await openNews(page);
  // The list never counts up: it is what a screen reader reads.
  expect(await inList(page, 'tc').locator('b').textContent()).toBe(String(expected('tc')));
  // The map plays its entrance when the reader gets to it, not below the fold.
  if (motion === 'reduce') expect(await page.locator('.region-drawing:is(.is-waiting, .is-arriving)').count()).toBe(0);
  await page.locator('.region-drawing').scrollIntoViewIfNeeded();
  await expect(page.locator('.region-mark[data-region="tc"] .region-dot + text')).toHaveText(String(expected('tc')));
  await expect(page.locator('.region-drawing.is-arriving')).toHaveCount(0);
  // Once a visit: returning from another tab shows the map as it is.
  await page.locator('[data-tab="corporate"]').click();
  await page.locator('[data-tab="general"]').click();
  expect(await page.locator('.region-mark[data-region="tc"] .region-dot + text').textContent()).toBe(String(expected('tc')));
});

test('the page works as before when the answer carries no region counts', async ({ page }) => {
  await openSite(page, '/news');
  await expect(page.locator('.newsdesk-lead')).toBeVisible();
  await expect(page.locator('.region-map')).toHaveCount(0);
});

test('the region that slides under a resting mouse after a press is not taken as pointed at', async ({ page }) => {
  await openNews(page);
  await page.locator('.region-drawing').evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
  await expect(page.locator('.region-mark[data-region="tc"] .region-dot + text')).toHaveText(String(expected('tc')));
  const box = await page.locator('.region-mark[data-region="nm"] .region-dot').boundingBox();
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await expect(page.locator('.region-caption')).toContainText('Наманганская область');
  await page.mouse.click(x, y);
  await expect(page).toHaveURL(/region=nm/);
  await page.waitForTimeout(800);
  await expect(page.locator('.region-caption')).toHaveCount(0);
  await expect(page.locator('.region-drawing .is-pointed')).toHaveCount(0);
  // A real move points again.
  await page.mouse.move(x - 30, y + 10, { steps: 4 });
  await page.mouse.move(x - 60, y + 20, { steps: 4 });
  await expect(page.locator('.region-caption')).toHaveCount(1);
});

// Every page change opens at the top, Back too (home page specification of 18.12.2026, change 4).
for (const width of [390, 820, 1440]) test(`Back from a story opens the news at its top at ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 850 });
  await openNews(page);
  await page.waitForTimeout(500);
  await page.evaluate(() => window.scrollTo(0, 1900));
  await page.waitForTimeout(200);
  const before = await page.evaluate(() => scrollY);
  await page.locator('.stream-story a').first().evaluate(link => link.click());
  await expect(page).toHaveURL(/\/news\/\d+/);
  await page.goBack();
  await expect(page.locator('.region-map')).toBeVisible();
  await page.waitForTimeout(700);
  expect(before).toBeGreaterThan(0);
  expect(await page.evaluate(() => scrollY)).toBe(0);
});

test('the map is drawn as soon as its edge is on the screen', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openNews(page);
  // The window ends just inside the drawing.
  const top = await page.locator('.region-drawing').evaluate(el => el.getBoundingClientRect().top + scrollY);
  await page.setViewportSize({ width: 1440, height: Math.round(top) + 60 });
  await page.reload();
  await expect(page.locator('.region-drawing.is-waiting')).toHaveCount(0);
  await expect(page.locator('.region-mark[data-region="tc"] .region-dot + text')).toHaveText(String(expected('tc')));
});
