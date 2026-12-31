import {test, expect} from '@playwright/test';
import {openBoard, row} from './helpers/market-board.js';

// Specification of 28.12.2026: the reader sees whether the list goes on or has ended. 93 shares, as on that day.
const share = (i) => ({...row(`T${String(i).padStart(3, '0')}`, 1000 + i, 1000, 1e6 * (i + 1)), last_trade_date: '2026-12-28', close_date: '2026-12-25'});
const BOARD = Array.from({length: 93}, (_, i) => share(i));
const BONDS = {ok: true, count: 3, items: ['DMMT2B', 'IFMT4', 'DMMT3'].map(ticker => ({ticker, issuer: `${ticker} issuer`, name: ticker,
  isin: `UZ${ticker}`, price: 1000, nominal: 1000, last_trade_date: '2026-12-28', state: 'active'}))};

const end = page => page.locator('.list-end');
const rows = page => page.locator('.market-table-wrap tbody tr');
const up = page => end(page).getByRole('button', {name: 'Наверх'});
const scrollY = page => page.evaluate(() => window.scrollY);
const search = page => page.locator('.market-session').getByRole('combobox');

async function open(page) {
  const errors = await openBoard(page, ['change', 'volume', 'date'], null, '2026-12-28T11:04:00Z', BOARD.slice(0, 2));
  await page.route(url => url.pathname === '/api/market/stocks', route => route.fulfill({json: {stocks: BOARD}}));
  await page.route(url => url.pathname === '/api/securities', route => route.fulfill({json: {ok: true,
    securities: Object.fromEntries(BOARD.map((r, i) => [r.ticker, {...r, security_type: 'stock', is_preferred: i % 8 === 0}]))}}));
  await page.route(url => url.pathname === '/api/bonds', route => route.fulfill({json: BONDS}));
  await page.reload();
  await expect(rows(page)).toHaveCount(40);
  return errors;
}
const toTheEnd = page => expect.poll(async () => {
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  return rows(page).count();
}).toBe(93);

test('the line under the table counts the rows drawn, then says the list is over', async ({page}) => {
  const errors = await open(page);
  await expect(end(page)).toHaveText('Показано 40 из 93');
  await expect(up(page)).toHaveCount(0);
  await toTheEnd(page);
  await expect(end(page).locator('> span')).toHaveText('Это все бумаги в списке');
  await up(page).click();
  await expect.poll(() => scrollY(page)).toBe(0);
  await expect(rows(page)).toHaveCount(93);
  expect(errors).toEqual([]);
});

test('a filter or a search counts what was found, and the way up keeps it', async ({page}) => {
  await page.setViewportSize({width: 1280, height: 500});
  await open(page);
  await page.getByRole('button', {name: 'Привилегированные', exact: true}).click();
  await expect(rows(page)).toHaveCount(12);
  await expect(end(page).locator('> span')).toHaveText('Найдено: 12');
  await page.locator('th[data-sort-key="volume"]').getByText('Объём').click();
  const order = await page.locator('.market-table-wrap .market-ticker-btn').allInnerTexts();
  await end(page).scrollIntoViewIfNeeded();
  await up(page).click();
  await expect.poll(() => scrollY(page)).toBe(0);
  await expect(page.locator('.market-table-wrap .market-ticker-btn')).toHaveText(order);
  await expect(rows(page)).toHaveCount(12);
  await page.getByRole('button', {name: 'Акции', exact: true}).click();
  await search(page).fill('T042');
  await expect(rows(page)).toHaveCount(1);
  await expect(end(page).locator('> span')).toHaveText('Найдено: 1');
  await search(page).fill('нет такой');
  await expect(page.locator('.market-empty-cell')).toContainText('Нет данных по выбранному фильтру');
  await expect(end(page)).toHaveCount(0);
});

test('with animation turned off the page goes up at once', async ({page}) => {
  await page.emulateMedia({reducedMotion: 'reduce'});
  await open(page);
  await toTheEnd(page);
  await up(page).focus();
  expect(await up(page).evaluate(el => { el.click(); return window.scrollY; })).toBe(0);
});

test('the way up is reached from the keyboard', async ({page}) => {
  await open(page);
  await toTheEnd(page);
  await page.locator('.site-footer').getByRole('link').first().focus();
  await up(page).focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await expect(up(page)).toBeFocused();
  expect(await up(page).evaluate(el => getComputedStyle(el).outlineStyle)).not.toBe('none');
  await page.keyboard.press('Enter');
  await expect.poll(() => scrollY(page)).toBe(0);
});

test('bonds are counted as issues, by their own filters', async ({page}) => {
  await open(page);
  await page.getByRole('button', {name: 'Облигации', exact: true}).click();
  await expect(page.locator('.bonds-table tbody tr')).toHaveCount(3);
  await expect(end(page).locator('> span')).toHaveText('Это все выпуски в списке');
  await expect(up(page)).toBeVisible();
  await page.locator('.bondsec-search').fill('DMMT');
  await expect(end(page).locator('> span')).toHaveText('Найдено: 2');
  await page.locator('.bondsec-search').fill('нет такой');
  await expect(end(page)).toHaveCount(0);
  await expect(page.locator('.bondsec .market-empty-cell')).toHaveText('Нет данных по выбранному фильтру');
  await page.locator('.bondsec-search').fill('');
  await page.getByRole('button', {name: 'Карта доходности', exact: true}).click();
  await expect(end(page)).toHaveCount(0);
});

test('the map, the sectors, a load under way and a failed one carry no such line', async ({page}) => {
  await open(page);
  await page.getByRole('button', {name: 'Карта', exact: true}).click();
  await expect(page.locator('.view-heatmap')).toBeVisible();
  await expect(end(page)).toHaveCount(0);
  await page.goto('/market?view=performance');
  await expect(page.locator('.market-board h1')).toBeVisible();
  await expect(end(page)).toHaveCount(0);
  let release;
  const answered = new Promise(done => { release = done; });
  await page.route(url => url.pathname === '/api/market/stocks', async route => { await answered; await route.fulfill({status: 500, json: {detail: 'boom'}}); });
  await page.goto('/market');
  await expect(page.locator('.market-empty-cell').first()).toBeVisible();
  await expect(end(page)).toHaveCount(0);
  release();
  await expect(page.locator('.market-load-error')).toBeVisible();
  await expect(end(page)).toHaveCount(0);
});

for (const [language, going, over] of [['en', 'Shown 40 of 93', 'These are all the securities in the list'], ['uz', '93 tadan 40 tasi ko‘rsatildi', 'Ro‘yxatdagi barcha qog‘ozlar shu']])
  test(`the line speaks ${language}`, async ({page}) => {
    await page.addInitScript(value => localStorage.setItem('uz_stock_analyzer_language', value), language);
    await open(page);
    await expect(end(page)).toHaveText(going);
    await toTheEnd(page);
    await expect(end(page).locator('> span')).toHaveText(over);
  });
