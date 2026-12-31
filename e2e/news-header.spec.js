// The news page's header: figures, the running line, the tabs, the search, the progress line and the entrances.
import { test, expect } from '@playwright/test';
import { openSite, feed } from './helpers/site-tabs.js';

const CODES = ['an', 'bu', 'fe', 'ji', 'kk', 'na', 'nm', 'qa', 'sa', 'si', 'su', 'tc', 'tr', 'xo'];
const TOTAL = 90;
const stories = feed({ size: TOTAL }).map((item, i) => ({ ...item, type: i % 4 ? 'market' : 'regulatory', tickers: i % 2 ? ['HMKB'] : i % 10 ? [] : ['UZMK'], regions: i % 3 ? [] : [i % 2 ? 'sa' : 'qa'], source: i % 5 ? 'Spot.uz' : 'Kun.uz' }));
const tone = name => stories.filter(item => item.tone === name).length;

async function openNews(page, path = '/news', { gate, width = 1440, language, broken = () => false, answer = () => ({}) } = {}) {
  await page.setViewportSize({ width, height: 900 });
  if (language) await page.addInitScript(value => localStorage.setItem('uz_stock_analyzer_language', value), language);
  const site = await openSite(page, '/market');
  await page.route('**/api/news/feed?**', async route => {
    const url = new URL(route.request().url()), region = url.searchParams.get('region'), limit = Number(url.searchParams.get('limit'));
    if (gate) await gate(limit);
    if (broken(limit)) return route.fulfill({ status: 500, json: { ok: false } });
    const items = stories.filter(item => !region || item.regions.includes(region));
    return route.fulfill({ json: { ok: true, items: items.slice(0, limit), total: TOTAL, newest: stories[0].published_at, placed: stories.filter(item => item.regions.length).length, tones: { positive: tone('positive'), negative: tone('negative') },
      regions: Object.fromEntries(CODES.map(code => [code, stories.filter(item => item.regions.includes(code)).length])), latest: {}, period: { start: '2026-11-16', end: '2026-12-15' },
      tickers: [{ ticker: 'HMKB', count: 45 }, { ticker: 'UZMK', count: 9 }], publishers: ['Kun.uz', 'Spot.uz'], publisher_counts: { 'Kun.uz': 18, 'Spot.uz': 72 }, ...answer(url) } });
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

for (const [width, language] of [[390], [820], [1440], [820, 'en'], [1440, 'en'], [390, 'uz'], [1440, 'uz']]) test(`the header keeps its height while it loads and between tabs at ${width}px ${language || ''}`, async ({ page }) => {
  let open;
  const closed = new Promise(resolve => { open = resolve; });
  await openNews(page, '/news', { gate: () => closed, width, language });
  const height = () => page.locator('.newsdesk-head').evaluate(el => el.offsetHeight);
  await expect(figures(page).first()).toHaveClass(/is-waiting/);
  await page.evaluate(() => document.fonts.ready);
  const first = await height(), places = () => page.locator('.newsdesk-tab').evaluateAll(all => all.map(el => Math.round(el.getBoundingClientRect().left))), tabs = await places();
  open();
  await expect(figures(page).first()).toContainText(String(TOTAL));
  expect(await height()).toBe(first);
  expect(await places()).toEqual(tabs);
  for (const tab of ['corporate', 'calendar']) {
    await page.locator(`[data-tab="${tab}"]`).click();
    await expect(page.locator('.newsdesk-figures .is-waiting')).toHaveCount(0);
    expect(await height(), tab).toBe(first);
    expect(await places(), tab).toEqual(tabs);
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
  // The keyboard goes on from the story, not from the line.
  const story = page.locator('[data-story]').filter({ has: page.locator('a:focus') });
  await expect(story).toContainText('№10');
  await expect(story).toBeInViewport();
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
  await expect(page.locator('.publisher-actions')).toContainText('Включено 2 из 2 · 90 материалов за месяц');
  // An answer kept from before the page named every source.
  await expect(page.locator('.publisher-silent')).toHaveCount(0);
});

// Kun.uz has stories only in the month; two sources have none in either period.
const quiet = url => ({ sources: ['Fitch Ratings', 'IMF News', 'Kun.uz', 'Spot.uz'],
  ...(url.searchParams.get('days') === '7' ? { publishers: ['Spot.uz'], publisher_counts: { 'Spot.uz': 72 } } : {}) });
const sourceBox = (page, name) => page.locator('.publisher-options label').filter({ hasText: name }).getByRole('checkbox');

test('a source without news in the period stays in the list and says so', async ({ page }) => {
  await openNews(page, '/news', { answer: quiet });
  await page.locator('.publisher-trigger').click();
  const rows = page.locator('.publisher-options label');
  await expect(rows).toHaveText([/Spot\.uz72$/, /Kun\.uz18$/, /Fitch Ratings$/, /IMF News$/]);
  await expect(page.locator('.publisher-actions')).toContainText('Включено 4 из 4 · 90 материалов за месяц');
  await expect(page.locator('.publisher-silent')).toHaveText('Нет новостей за месяц');
  await page.goto('/news?days=7');
  await page.locator('.publisher-trigger').click();
  await expect(rows).toHaveText([/Spot\.uz72$/, /Fitch Ratings$/, /IMF News$/, /Kun\.uz$/]);
  await expect(page.locator('.publisher-actions')).toContainText('Включено 4 из 4 · 72 материала за неделю');
  await expect(page.locator('.publisher-silent')).toHaveText('Нет новостей за неделю');
});

test('a source switched off in the week leaves the others of the month on', async ({ page }) => {
  await openNews(page, '/news?days=7', { answer: quiet });
  await page.locator('.publisher-trigger').click();
  await sourceBox(page, 'Fitch Ratings').uncheck();
  // Only what is off is dimmed; a silent source that is on stays readable.
  const dimmed = name => page.locator('.publisher-options label').filter({ hasText: name }).locator('span').last().evaluate(el => getComputedStyle(el).opacity);
  expect([await dimmed('Spot.uz'), await dimmed('IMF News'), await dimmed('Fitch Ratings')]).toEqual(['1', '1', '0.6']);
  await expect(page.locator('.publisher-trigger span')).toHaveText('3');
  await page.goto('/news');
  await page.locator('.publisher-trigger').click();
  await expect(page.locator('.publisher-actions')).toContainText('Включено 3 из 4 · 90 материалов за месяц');
  await expect(sourceBox(page, 'Kun.uz')).toBeChecked();
  await expect(sourceBox(page, 'Fitch Ratings')).not.toBeChecked();
  await page.getByRole('button', { name: 'Выбрать все' }).click();
  await expect(page.locator('.publisher-options input:checked')).toHaveCount(4);
  await expect(page.locator('.publisher-trigger span')).toHaveText('Все');
});

test('a choice made in one period keeps what only another period lists', async ({ page }) => {
  // «Old Wire» left the registry, its stories of the month did not.
  await page.addInitScript(() => localStorage.getItem('uz_news_publishers') ?? localStorage.setItem('uz_news_publishers', JSON.stringify(['Old Wire', 'Spot.uz', 'IMF News'])));
  await openNews(page, '/news?days=7', { answer: quiet });
  await page.locator('.publisher-trigger').click();
  await sourceBox(page, 'IMF News').uncheck();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('uz_news_publishers')))).toEqual(['Old Wire', 'Spot.uz']);
});

for (const [language, total, silent] of [['ru', '72 материала за неделю', 'Нет новостей за неделю'], ['en', '72 stories in a week', 'No news in a week'], ['uz', 'bir haftada 72 ta material', 'Bir haftada yangilik yo‘q']])
  for (const width of [390, 1440]) test(`the list of sources fits and is worded in ${language} at ${width}px`, async ({ page }) => {
    await openNews(page, '/news?days=7', { answer: quiet, language, width });
    await page.locator('.publisher-trigger').click();
    await expect(page.locator('.publisher-actions')).toContainText(total);
    await expect(page.locator('.publisher-silent')).toHaveText(silent);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    if (process.env.SHOT) for (const theme of ['dark', 'light']) {
      await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
      await page.locator('.publisher-panel').screenshot({ path: `${process.env.SHOT}-${language}-${width}-${theme}.png` });
    }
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

test('the line the keyboard reaches is wound into view before it is opened', async ({ page }) => {
  await openNews(page);
  await expect(lines(page).first()).toBeVisible();
  await lines(page).first().focus();
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press('Tab');
    const left = await page.evaluate(() => document.activeElement.getBoundingClientRect().left);
    expect(left, `line ${i + 2}`).toBeGreaterThan(40);
    expect(left, `line ${i + 2}`).toBeLessThan(400);
  }
});

test('a line that fits stands still and is shown once', async ({ page }) => {
  await openSite(page, '/market');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.route('**/api/news/feed?**', route => route.fulfill({ json: { ok: true, items: stories.slice(0, 1).map(item => ({ ...item, title: 'Короткая новость' })), total: 1, publishers: ['Spot.uz'] } }));
  await page.goto('/news');
  await expect(page.locator('.tape button')).toHaveCount(1);
  await expect(page.locator('.tape-track')).toHaveCSS('animation-name', 'none');
});

test('the time of the last update is that of the whole feed, whatever region is open', async ({ page }) => {
  await openNews(page);
  const said = await page.locator('.newsdesk-updated b').textContent();
  expect(said).toContain('12:00');
  await page.goto('/news?region=sa');
  await expect(page.locator('.newsdesk-updated b')).toHaveText(said);
  await page.goto('/news?region=xo');
  await expect(page.locator('.newsdesk-updated b')).toHaveText(said);
});

test('Back from a story finds the search as it was typed, and nothing of it in the address', async ({ page }) => {
  await openNews(page);
  await search(page).fill('№8');
  const found = await page.locator('.stream-story').count();
  expect(found).toBeGreaterThan(1);
  await page.mouse.wheel(0, 300);
  await page.waitForTimeout(400);
  const before = await page.evaluate(() => scrollY);
  await page.locator('.stream-story a').nth(1).evaluate(link => link.click());
  await expect(page).toHaveURL(/\/news\/\d+$/);
  await page.goBack();
  await expect(search(page)).toHaveValue('№8');
  await expect(page.locator('.stream-story')).toHaveCount(found);
  await expect(page).toHaveURL(/\/news$/);
  // Every page change opens at the top, Back too (home page specification, change 4).
  expect(before).toBeGreaterThan(0);
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
  // It belongs to that visit: the page opened anew is the whole feed.
  await page.goto('/market');
  await page.goto('/news');
  await expect(search(page)).toHaveValue('');
});

test('a search in a feed that came in part says so instead of claiming there is nothing', async ({ page }) => {
  let down = true;
  await openNews(page, '/news', { broken: limit => down && limit > 60 });
  await expect(page.getByRole('alert')).toContainText('не загрузились');
  await search(page).fill('№85');
  await expect(page.getByText('По вашему запросу новостей нет.')).toHaveCount(0);
  await expect(page.getByRole('alert')).toContainText('не загрузились');
  down = false;
  await page.getByRole('button', { name: 'Повторить' }).click();
  await expect(page.locator('.stream-story')).toHaveCount(1);
});

test('general news that did not load can be asked for again', async ({ page }) => {
  let down = true;
  await openNews(page, '/news', { broken: () => down });
  await expect(page.locator('.led-empty')).toContainText('Не удалось');
  down = false;
  await page.locator('.led-empty').getByRole('button', { name: 'Повторить' }).click();
  await expect(page.locator('.newsdesk-lead')).toBeVisible();
});

for (const to of [300, 1500]) test(`a reload finds the news where they were, ${to}px down`, async ({ page }) => {
  // The stories come late, as they do: the page is short at first and grows above its footer.
  await openNews(page, '/news', { gate: () => new Promise(resolve => setTimeout(resolve, 400)) });
  await expect(page.locator('.stream-story').first()).toBeVisible();
  await page.evaluate(top => window.scrollTo(0, top), to);
  await page.waitForTimeout(200);
  await page.reload();
  await expect(page.locator('.stream-story').first()).toBeAttached();
  await expect.poll(async () => Math.abs(await page.evaluate(() => scrollY) - to)).toBeLessThan(3);
  await page.waitForTimeout(600);
  expect(Math.abs(await page.evaluate(() => scrollY) - to)).toBeLessThan(3);
  // The reader is free to go on at once.
  await page.mouse.wheel(0, 200);
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(to + 100);
});

for (const language of ['ru', 'en', 'uz']) test(`the search says what it is in full on a small phone, ${language}`, async ({ page }) => {
  await openNews(page, '/news', { width: 360, language });
  // Measured, not looked at: a hint that does not fit is cut without a sign.
  const { text, room } = await search(page).evaluate(el => {
    const style = getComputedStyle(el), pen = document.createElement('canvas').getContext('2d');
    pen.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    return { text: pen.measureText(el.placeholder).width, room: el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) };
  });
  expect(text).toBeGreaterThan(20);
  expect(text).toBeLessThanOrEqual(room);
});
