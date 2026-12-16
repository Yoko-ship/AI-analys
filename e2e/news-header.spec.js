// The news page's header: figures, the running line, the tabs, the search, the progress line and the entrances.
import { test, expect } from '@playwright/test';
import { openSite, feed } from './helpers/site-tabs.js';

const CODES = ['an', 'bu', 'fe', 'ji', 'kk', 'na', 'nm', 'qa', 'sa', 'si', 'su', 'tc', 'tr', 'xo'];
const TOTAL = 90;
const stories = feed({ size: TOTAL }).map((item, i) => ({ ...item, type: i % 4 ? 'market' : 'regulatory', tickers: i % 2 ? ['HMKB'] : i % 10 ? [] : ['UZMK'], regions: i % 3 ? [] : [i % 2 ? 'sa' : 'qa'], source: i % 5 ? 'Spot.uz' : 'Kun.uz' }));
const tone = name => stories.filter(item => item.tone === name).length;

async function openNews(page, path = '/news', { gate, width = 1440 } = {}) {
  await page.setViewportSize({ width, height: 900 });
  const site = await openSite(page, '/market');
  await page.route('**/api/news/feed?**', async route => {
    const url = new URL(route.request().url()), region = url.searchParams.get('region'), limit = Number(url.searchParams.get('limit'));
    if (gate) await gate(limit);
    const items = stories.filter(item => !region || item.regions.includes(region));
    return route.fulfill({ json: { ok: true, items: items.slice(0, limit), total: TOTAL, placed: stories.filter(item => item.regions.length).length, tones: { positive: tone('positive'), negative: tone('negative') },
      regions: Object.fromEntries(CODES.map(code => [code, stories.filter(item => item.regions.includes(code)).length])), latest: {}, period: { start: '2026-11-16', end: '2026-12-15' },
      tickers: [{ ticker: 'HMKB', count: 45 }, { ticker: 'UZMK', count: 9 }], publishers: ['Kun.uz', 'Spot.uz'], publisher_counts: { 'Kun.uz': 18, 'Spot.uz': 72 } } });
  });
  await page.goto(path);
  await expect(page.locator('.newsdesk-head')).toBeVisible();
  return site;
}
const figures = page => page.locator('.newsdesk-figures li');
const search = page => page.locator('.newsdesk-search input');
const lines = page => page.locator('.tape-lines:not([aria-hidden]) button');

test('the figures are those of the whole country, and stay so when a region is chosen', async ({ page }) => {
  await openNews(page);
  const said = [`${TOTAL}материалов за месяц`, '30с местом события на карте', 'Кашкадарьинская областьчаще всего · 15 материалов', `↑${tone('positive')} ↓${tone('negative')}тон новостей`];
  await expect(figures(page)).toHaveText(said);
  await page.locator('.region-list button[data-region="sa"]').click();
  await expect(page.locator('.region-bar')).toBeVisible();
  await expect(figures(page)).toHaveText(said);
});

for (const width of [390, 820, 1440]) test(`the header keeps its height while it loads and between tabs at ${width}px`, async ({ page }) => {
  let open;
  const closed = new Promise(resolve => { open = resolve; });
  await openNews(page, '/news', { gate: () => closed, width });
  const height = () => page.locator('.newsdesk-head').evaluate(el => el.offsetHeight);
  await expect(figures(page).first()).toHaveClass(/is-waiting/);
  await page.evaluate(() => document.fonts.ready);
  const first = await height();
  open();
  await expect(figures(page).first()).toContainText(String(TOTAL));
  expect(await height()).toBe(first);
  for (const tab of ['corporate', 'calendar']) {
    await page.locator(`[data-tab="${tab}"]`).click();
    await expect(page.locator('.newsdesk-figures .is-waiting')).toHaveCount(0);
    expect(await height(), tab).toBe(first);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  if (width === 390) expect(first).toBeLessThan(240);
});

test('a headline in the running line leads to its story, whatever hid it', async ({ page }) => {
  await openNews(page, '/news?topic=regulatory');
  await expect(lines(page)).toHaveCount(16);
  await search(page).fill('ничего такого нет');
  // Not a regulatory one, so both the search and the topic hide it.
  const line = lines(page).nth(9);
  await line.focus();
  await expect(page.locator('.tape-track')).toHaveCSS('animation-play-state', 'paused');
  await page.keyboard.press('Enter');
  await expect(search(page)).toHaveValue('');
  await expect(page).toHaveURL(/\/news$/);
  await expect(page.locator('.is-found')).toBeInViewport();
  await expect(page.locator('.is-found')).toContainText('№10');
});

test('a headline whose story is not drawn opens the story itself', async ({ page }) => {
  await openNews(page, '/news?region=sa');
  await expect(lines(page).first()).toBeVisible();
  const ids = stories.filter(item => item.regions.includes('sa')).map(item => item.id);
  await page.evaluate(() => document.querySelectorAll('[data-story]').forEach(el => el.removeAttribute('data-story')));
  await lines(page).first().focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`/news/${ids[0]}`));
});

test('the second copy of the running line is for the eye alone', async ({ page }) => {
  await openNews(page);
  await expect(lines(page).first()).toBeVisible();
  expect(await page.locator('.tape-lines[aria-hidden] button').evaluateAll(all => all.length === 16 && all.every(el => el.tabIndex === -1))).toBe(true);
});

test('«/» goes to the search of the open tab and Escape leaves it', async ({ page }) => {
  await openNews(page);
  await page.locator('body').press('/');
  await expect(search(page)).toBeFocused();
  await page.keyboard.type('a/b');
  await expect(search(page)).toHaveValue('a/b');
  await page.keyboard.press('Escape');
  await expect(search(page)).toHaveValue('');
  await expect(search(page)).not.toBeFocused();
  await page.locator('[data-tab="calendar"]').click();
  await expect(page.locator('.newscal')).toBeVisible();
  await page.locator('body').press('/');
  await expect(page.locator('.newscal').getByRole('searchbox')).toBeFocused();
});

test('a security named often is one press away, and pressing it again shows everything', async ({ page }) => {
  await openNews(page);
  const chip = page.locator('.news-often button').filter({ hasText: 'UZMK' });
  await chip.click();
  await expect(search(page)).toHaveValue('UZMK');
  await expect(chip).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.stream-story')).toHaveCount(stories.filter(item => item.tickers.includes('UZMK')).length);
  await chip.click();
  await expect(search(page)).toHaveValue('');
  // A chosen region names its own securities in its bar instead.
  await page.locator('.region-list button[data-region="sa"]').click();
  await expect(page.locator('.news-often')).toHaveCount(0);
});

test('nothing is called missing until the whole period has been looked through', async ({ page }) => {
  let open;
  const closed = new Promise(resolve => { open = resolve; });
  await openNews(page, '/news', { gate: limit => limit > 60 ? closed : undefined });
  await search(page).fill('№85');
  await expect(page.locator('.led-empty')).toHaveCount(0);
  open();
  await expect(page.locator('.stream-story')).toHaveCount(1);
  await search(page).fill('№8500');
  await expect(page.locator('.led-empty')).toBeVisible();
});

test('sources show how much each has published, the largest first', async ({ page }) => {
  await openNews(page);
  await page.locator('.publisher-trigger').click();
  await expect(page.locator('.publisher-options label')).toHaveText([/Spot\.uz72$/, /Kun\.uz18$/]);
  await expect(page.locator('.publisher-actions')).toContainText('Включено 2 из 2 · 90 материалов');
});

test('the line under the tabs stands under the open one and follows the mouse', async ({ page }) => {
  await openNews(page);
  const under = async tab => {
    const line = await page.locator('.newsdesk-tab-line').boundingBox(), button = await page.locator(`[data-tab="${tab}"]`).boundingBox();
    return Math.abs(line.x - button.x) + Math.abs(line.width - button.width);
  };
  await expect(page.locator('.newsdesk-tab b')).toHaveText(String(TOTAL));
  await expect.poll(() => under('general')).toBeLessThan(2);
  await page.locator('[data-tab="calendar"]').hover();
  await expect.poll(() => under('calendar')).toBeLessThan(2);
  await page.mouse.move(5, 5);
  await expect.poll(() => under('general')).toBeLessThan(2);
});

test('the progress line follows the page and takes the colour of the chosen region', async ({ page }) => {
  await openNews(page);
  await expect(page.locator('.stream-story').first()).toBeVisible();
  const line = page.locator('.reading-progress'), share = () => line.evaluate(el => new DOMMatrix(getComputedStyle(el).transform).a);
  expect(await share()).toBeLessThan(.02);
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await expect.poll(share).toBeGreaterThan(.99);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.locator('.region-list button[data-region="sa"]').click();
  await expect.poll(() => line.evaluate(el => { const probe = document.body.appendChild(document.createElement('i')); probe.style.color = 'var(--region-sa)'; const region = getComputedStyle(probe).color; probe.remove(); return getComputedStyle(el).backgroundImage.split(region).length - 1; })).toBe(2);
});

for (const motion of ['no-preference', 'reduce']) test(`with motion «${motion}» stories below the screen are never left hidden`, async ({ page }) => {
  await page.addInitScript(() => { window.risen = 0; const animate = Element.prototype.animate; Element.prototype.animate = function (...args) { if (this.matches('.stream-story, .newsdesk-card, .newsdesk-lead')) window.risen++; return animate.apply(this, args); }; });
  await page.emulateMedia({ reducedMotion: motion });
  await openNews(page);
  const last = page.locator('.stream-story').last();
  await expect(last).toBeAttached();
  expect(await last.evaluate(el => getComputedStyle(el).opacity)).toBe('1');
  await last.scrollIntoViewIfNeeded();
  if (motion === 'reduce') {
    expect(await page.evaluate(() => window.risen)).toBe(0);
    await expect(page.locator('.tape-track')).toHaveCSS('animation-name', 'none');
    await expect(page.locator('.tape-lines[aria-hidden]')).toBeHidden();
  } else await expect.poll(() => page.evaluate(() => window.risen)).toBeGreaterThan(0);
  await expect(last).toHaveCSS('opacity', '1');
});
