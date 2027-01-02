import {test, expect} from '@playwright/test';
import {openBoard, row} from './helpers/market-board.js';

const traded = (ticker, price, prev, volume, extra = {}) => ({...row(ticker, price, prev, volume),
  last_trade_date:'2026-12-16', close_date:'2026-12-15', ...extra});
const named = [
  traded('UZTL', 20502.1, 20795, 95299985, {name:"O'zbektelekom", isin:'UZ7011340005'}),
  traded('UZTLP', 12680, 12000, 4e7, {name:"O'zbektelekom", isin:'UZ7011340013', share_type:'preferred', is_preferred:true}),
  traded('HMKB', 95.5, 95.5, 8e8, {name:'Hamkorbank'}),
  traded('GRBK', 60, 75, 2e6, {name:'Garant bank'}),
];
// As many threads as a real session has (65 on 16.12.2026), so phones meet the real crowd.
const crowd = Array.from({length:61}, (_, i) => traded(`S${String(i).padStart(3,'0')}`, 1000 + (i % 21 - 10) * 8, 1000, 1e5 * (i + 1)));
const quiet = {...row('QUIET', 500, 400, 7e9), last_trade_date:'2026-12-10', close_date:'2026-12-09'};
// ORFI, 27.07.2021: a fall of 54 % from another year beside its preferred share's fresh session.
const stale = {...row('ORFI', 573.95, 1250, 1e6), last_trade_date:'2021-07-27', close_date:'2021-07-26'};
const board = [...named, ...crowd, quiet, stale];
const refreshed = '2026-12-16T11:12:00Z';

const hero = page => page.locator('.market-session');
const search = page => hero(page).getByRole('combobox');
const options = page => hero(page).getByRole('option');
const tickers = page => page.locator('.market-table-wrap .market-ticker-btn');
const thread = (page, ticker) => hero(page).locator(`.market-session-thread[data-ticker="${ticker}"]`);
const openMany = async (page, options) => {
  // openBoard waits for every row; a full board draws its first screen only.
  const opened = await openBoard(page, ['change','volume'], null, refreshed, named, options);
  await page.unroute('**/api/market/stocks**');
  await page.route('**/api/market/stocks**', route => route.fulfill({json:{stocks:board, updated_at:refreshed}}));
  await page.reload();
  await expect(thread(page, 'UZTL')).toBeVisible();
  return opened;
};

test('the session block heads the shares table with one title, one search and the session totals', async ({page}, info) => {
  await page.setViewportSize({width:1440, height:900});
  const violations = [];
  page.on('console', m => /Content Security|Warning:/.test(m.text()) && violations.push(m.text()));
  const errors = await openMany(page);
  await expect(page.getByRole('heading', {level:1})).toHaveText(['Рынок акций за сессию']);
  await expect(page.locator('input[type="search"]:visible')).toHaveCount(1);
  await expect(hero(page)).toContainText('РФБ «Тошкент»');
  await expect(page.getByTestId('market-last-update')).toContainText('16 декабря 2026, котировки на 16:12');
  const sum = board.filter(s => s !== quiet && s !== stale).reduce((total, s) => total + s.volume, 0) / 1e9;
  await expect(hero(page).locator('.market-session-stats')).toContainText(sum.toLocaleString('ru-RU', {maximumFractionDigits:2}));
  await expect(hero(page).locator('.market-session-stats')).toContainText('из 65');
  await expect(hero(page).locator('.market-session-thread')).toHaveCount(65);
  await expect(thread(page, 'QUIET')).toHaveCount(0);
  // The table stays on the first screen.
  await expect.poll(async () => (await page.locator('.market-table-wrap tbody tr').first().boundingBox()).y).toBeLessThan(860);
  await page.screenshot({path:info.outputPath('session-desktop.png')});
  expect(errors).toEqual([]);
  expect(violations).toEqual([]);
});

test('the counter and the threads tell moves, and say so when no move is known', async ({page}) => {
  await page.setViewportSize({width:1440, height:900});
  await openMany(page);
  const breadth = hero(page).locator('.market-session-stats > div').last();
  // 23.12.2026: every thread was violet beside «0 / 0 из 69».
  const [up, down] = [board, board].map((rows, i) => rows.filter(s => s !== quiet && s !== stale)
    .filter(s => (i ? -1 : 1) * (s.last_price / s.close_price - 1) > 0.0005).length);
  await expect(breadth.locator('.tone-good')).toHaveText(String(up));
  await expect(breadth.locator('.tone-danger')).toHaveText(String(down));
  const colour = ticker => thread(page, ticker).evaluate(el => getComputedStyle(el).backgroundColor);
  expect(await colour('GRBK')).toBe('rgb(224, 128, 111)');
  expect(await colour('HMKB')).toBe('rgb(74, 64, 98)');
  expect(new Set([await colour('GRBK'), await colour('HMKB'), await colour('UZTLP')]).size).toBe(3);

  const unknown = named.map(s => ({...s, close_price:null, close_date:null}));
  await page.route('**/api/market/stocks**', route => route.fulfill({json:{stocks:unknown, updated_at:refreshed}}));
  await page.reload();
  await expect(breadth).toContainText('из 4');
  await expect(breadth.locator('dd')).toHaveText(/^—\s*из 4$/);
  expect(await colour('GRBK')).toBe('rgb(78, 76, 84)');
  await thread(page, 'GRBK').hover();
  await expect(page.getByRole('tooltip')).toContainText('нет данных');
});

test('typing filters the table, and Escape first closes the suggestions, then clears both', async ({page}) => {
  await openMany(page);
  await page.keyboard.press('/');
  await expect(search(page)).toBeFocused();
  await search(page).pressSequentially('uztl');
  await expect(options(page)).toHaveCount(2);
  await expect(tickers(page)).toHaveText(['UZTLP','UZTL']);
  await page.keyboard.press('Escape');
  await expect(options(page)).toHaveCount(0);
  await expect(search(page)).toHaveValue('uztl');
  await expect(tickers(page)).toHaveCount(2);
  await page.keyboard.press('Escape');
  await expect(search(page)).toHaveValue('');
  await expect.poll(() => tickers(page).count()).toBeGreaterThan(2);
  for (const [query, found] of [['UZ7011340005',['UZTL']], ['Хамкорбанк',['HMKB']]]) {
    await search(page).fill(query);
    await expect(options(page)).toHaveCount(found.length);
    await expect(tickers(page)).toHaveText(found);
  }
  await search(page).fill('нет такой');
  await expect(hero(page)).toContainText('Ничего не найдено. Снимите фильтр отрасли или проверьте тикер.');
});

// 02.01.2027: «АЛКБ» said «Ничего не найдено» while ALKB was on the board.
for (const width of [1440, 375]) test(`a ticker typed in Cyrillic is found at once at ${width}px`, async ({page}, info) => {
  await page.setViewportSize({width, height:812});
  await openBoard(page, ['change','volume'], null, refreshed, [...named,
    traded('ALKBP', 1, 1, 9e8, {name:'Aloqabank', isin:'UZ7011030028', share_type:'preferred', is_preferred:true}),
    traded('ALKB', 1, 1, 1e6, {name:'Aloqabank', isin:'UZ7011030002'})]);
  await search(page).click();
  await search(page).pressSequentially('АЛ');
  await expect(options(page)).toHaveCount(2);
  await search(page).pressSequentially('КБ');
  // The very ticker first, though its preferred share is the busier one.
  await expect(options(page)).toHaveCount(2);
  await expect(options(page).nth(0)).toHaveAttribute('data-ticker', 'ALKB');
  await expect(options(page).nth(1)).toHaveAttribute('data-ticker', 'ALKBP');
  await expect.poll(async () => (await tickers(page).allTextContents()).sort()).toEqual(['ALKB', 'ALKBP']);
  await page.screenshot({path:info.outputPath('cyrillic-ticker.png')});
  if (width < 600) {
    await search(page).press('Enter');
    await expect(search(page)).toHaveValue('ALKB');
  }
});

// Beside a table the same presses open the card at the side: market-card.spec.js.
test('on a phone Enter and a click on a thread bring the security into view', async ({page}) => {
  await page.setViewportSize({width:375, height:812});
  await openMany(page);
  await search(page).fill('uzt');
  await expect(options(page)).toHaveCount(2);
  await search(page).press('ArrowDown');
  await expect(options(page).nth(1)).toHaveAttribute('aria-selected', 'true');
  const chosen = await options(page).nth(1).getAttribute('data-ticker');
  await search(page).press('Enter');
  await expect(search(page)).toHaveValue(chosen);
  await expect(options(page)).toHaveCount(0);
  const line = ticker => page.locator(`.market-table-wrap .market-ticker-btn[data-track-ticker="${ticker}"]`);
  await expect(line(chosen)).toBeInViewport({ratio:1});
  // Let the page finish gliding to the row before going back up.
  let last = -1;
  await expect.poll(async () => { const before = last; last = await page.evaluate(() => scrollY); return last === before; }, {intervals:[150]}).toBe(true);

  await page.evaluate(() => window.scrollTo(0, 0));
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
  await thread(page, 'HMKB').click();
  await expect(search(page)).toHaveValue('HMKB');
  await expect(line('HMKB')).toBeInViewport({ratio:1});
  await expect(thread(page, 'HMKB')).toHaveAttribute('aria-pressed', 'true');
});

test('a suggestion never passes an old move off as this session\'s', async ({page}) => {
  await openMany(page);
  await search(page).fill('orfi');
  const old = options(page).first();
  await expect(old).toContainText('-54,08%');
  await expect(old).toContainText('27.07.2021');
  await expect(old.locator('.tone-danger')).toHaveCount(0);
  await search(page).fill('uztl');
  await expect(options(page).first()).toHaveAttribute('data-ticker', 'UZTL');
  await expect(options(page).first()).not.toContainText('2026');
  await expect(options(page).first().locator('.tone-danger')).toHaveText('-1,41%');
});

// Specification of 28.12.2026: an old move read as today's fall (ORFI, −54,08 % from 27.07.2021).
const line = (page, ticker) => page.locator('.market-table-wrap tbody tr', {has:page.locator(`.market-ticker-btn[data-track-ticker="${ticker}"]`)});
const openIdle = async (page, rows = [...named, quiet, stale]) => {
  await openBoard(page, ['change','date'], null, refreshed, rows);
  await expect(thread(page, 'UZTL')).toBeVisible();
};

test('a share with no trade in the latest session says so instead of an old fall', async ({page}) => {
  await openIdle(page);
  await expect(line(page, 'ORFI')).toContainText(/573,95/);
  await expect(line(page, 'ORFI')).toContainText('нет сделок');
  await expect(line(page, 'ORFI')).toContainText('27.07.2021');
  await expect(line(page, 'ORFI')).not.toContainText(/%|-676|закр\.|2021-07/);
  await expect(line(page, 'ORFI').locator('.market-change-badge, .tone-danger')).toHaveCount(0);
  // Its price is grey, a traded share's is not.
  const ink = locator => locator.evaluate(el => getComputedStyle(el).color);
  const price = ticker => line(page, ticker).locator('td.num').first();
  expect(await ink(price('ORFI'))).toBe(await ink(line(page, 'ORFI').locator('.market-no-trade')));
  expect(await ink(price('ORFI'))).not.toBe(await ink(price('UZTL')));
  await expect(line(page, 'UZTL')).toContainText('-1,41%');
  await expect(line(page, 'UZTL')).toContainText('16.12.2026');
  await expect(line(page, 'UZTL')).toContainText('закр. 15.12.2026');
});

test('shares with no trade stand last in both orders, the latest traded first', async ({page}) => {
  // GONE has no known change, yet it traded: it stays above those that did not.
  await openIdle(page, [stale, quiet, ...named, traded('GONE', 100, null, 1e6, {close_date:null})]);
  const head = page.locator('th[data-sort-key="change"]').getByText('Изм.').first();
  const orders = [];
  for (let i = 0; i < 2; i += 1) {
    await head.click();
    await expect(page.locator('th[data-sort-key="change"]').first()).toHaveAttribute('aria-sort', /ascending|descending/);
    orders.push(await tickers(page).allInnerTexts());
    expect(orders[i].slice(-3)).toEqual(['GONE', 'QUIET', 'ORFI']);
  }
  expect(orders[0].slice(0, 4)).toEqual([...orders[1].slice(0, 4)].reverse());
});

test('over a period the change of a share that has not traded lately is shown as before', async ({page}) => {
  await openIdle(page);
  await page.route('**/api/market/changes', route => route.fulfill({json:{ok:true, changes:{
    ORFI:{'1m':{pct:-12.5, from:'20261116'}}, UZTL:{'1m':{pct:3.1, from:'20261116'}}}}}));
  await page.evaluate(() => localStorage.setItem('uz_market_change_period', '1m'));
  await page.reload();
  await expect(line(page, 'ORFI').locator('.market-change-pct')).toHaveText('-12,5%');
  await expect(line(page, 'ORFI')).not.toContainText('нет сделок');
  await expect(line(page, 'ORFI')).toContainText('27.07.2021');
});

test('on a day off the latest session still shows its moves', async ({page}) => {
  // 16.12.2026 was the last session; the reader comes on Sunday the 20th.
  await page.clock.setFixedTime(new Date('2026-12-20T09:00:00Z'));
  await openIdle(page);
  await expect(line(page, 'UZTL')).toContainText('-1,41%');
  await expect(line(page, 'HMKB')).toContainText('0%');
  await expect(page.locator('.market-no-trade')).toHaveCount(2);
});

test('the session is the market\'s, whatever class of shares the table is narrowed to', async ({page}) => {
  // Preferred shares last traded a day before the ordinary ones did.
  await openIdle(page, [...named, {...row('ORFIP', 640, 650, 1e6), share_type:'preferred', is_preferred:true, last_trade_date:'2026-12-15', close_date:'2026-12-14'}]);
  await page.getByRole('button', {name:'Привилегированные', exact:true}).click();
  await expect(tickers(page)).toHaveCount(2);
  await expect(line(page, 'ORFIP')).toContainText('нет сделок');
  await expect(line(page, 'UZTLP')).toContainText('+5,67%');
});

test('the search key works on a Russian keyboard, where it types a dot', async ({page}) => {
  await openMany(page);
  await page.evaluate(() => document.body.dispatchEvent(new KeyboardEvent('keydown', {key:'.', code:'Slash', bubbles:true, cancelable:true})));
  await expect(search(page)).toBeFocused();
});

for (const width of [360,375,390,393,430]) test(`a phone ${width}px wide reads the price and the move without a swipe`, async ({page}) => {
  await page.setViewportSize({width, height:812});
  await openBoard(page, ['change','change1w','change1m','nominal','volume','open','high','low','date'], null, refreshed,
    [traded('NGQS', 104017.92, 86681.6, 3e6), traded('UZNGP', 5954.69, 6720, 3e6), ...named]);
  const edge = await page.locator('.market-table-wrap').evaluate(el => el.getBoundingClientRect().right);
  const moves = await page.locator('.market-change-badge').evaluateAll(all => all.map(el => el.getBoundingClientRect().right));
  expect(Math.max(...moves.slice(0, 6))).toBeLessThanOrEqual(edge);
  // Tickers stay clear of the «i» beside them, which is drawn in the middle of its button.
  const clear = await page.locator('.market-table-wrap .market-ticker-cell-inner').evaluateAll(all => all.map(cell => {
    const text = document.createRange(); text.selectNodeContents(cell.querySelector('.market-ticker-btn'));
    const mark = document.createRange(); mark.selectNodeContents(cell.querySelector('.market-info-btn'));
    return mark.getBoundingClientRect().left - text.getBoundingClientRect().right;
  }));
  expect(Math.min(...clear)).toBeGreaterThanOrEqual(0);
  // The pinned copy of the header keeps every label and control inside its own column.
  // Under the site's footer the board is out of sight, and its header with it.
  await page.locator('.market-table-wrap tbody tr').last().evaluate(el => window.scrollTo(0, scrollY + el.getBoundingClientRect().top - 220));
  const pinned = page.locator('.market-sticky-head th[data-sort-key="last"], .market-sticky-head th[data-sort-key="change"]');
  await expect(pinned).toHaveCount(2);
  expect(await pinned.evaluateAll(all => all.every(th => [...th.querySelectorAll('.market-th-inner > *')].filter(el => el.offsetWidth).every(el =>
    el.getBoundingClientRect().left >= th.getBoundingClientRect().left - 1 && el.getBoundingClientRect().right <= th.getBoundingClientRect().right + 1)))).toBe(true);
});

test('a very large yearly move does not push the column off a phone', async ({page}) => {
  // UZPN, 16.12.2026: +5 131,32 % over a year.
  await page.setViewportSize({width:360, height:812});
  await page.addInitScript(() => localStorage.setItem('uz_market_change_period', '1y'));
  await openBoard(page, ['change','change1w','change1m','nominal','volume','open','high','low','date'], null, refreshed, named);
  await page.route('**/api/market/changes', route => route.fulfill({json:{ok:true, changes:{
    UZTL:{'1y':{pct:5131.32, from:'20251216'}}, HMKB:{'1y':{pct:-12.05, from:'20251216'}}}}}));
  await page.reload();
  const move = ticker => page.locator('.market-table-wrap tbody tr', {has:page.locator(`[data-track-ticker="${ticker}"]`)}).locator('.market-change-pct').first();
  await expect(move('UZTL')).toHaveText(/^\+5\s131%$/);
  await expect(move('HMKB')).toHaveText('-12,05%');
  const edge = await page.locator('.market-table-wrap').evaluate(el => el.getBoundingClientRect().right);
  for (const ticker of ['UZTL','HMKB']) { const box = await move(ticker).boundingBox(); expect(box.x + box.width).toBeLessThanOrEqual(edge); }
});

test('a chosen security opens its card even when the table filters hide it', async ({page}) => {
  await page.setViewportSize({width:1440, height:900});
  await openMany(page);
  await page.getByRole('button', {name:'Привилегированные', exact:true}).click();
  await expect(tickers(page)).toHaveText(['UZTLP']);
  await thread(page, 'HMKB').click();
  await expect(page.locator('.security-drawer h2')).toHaveText('HMKB');
  await expect(tickers(page)).toHaveText(['UZTLP']);
  // The block describes the session, whatever the table is narrowed to.
  await expect(hero(page).locator('.market-session-thread')).toHaveCount(65);
});

test('pointing at a thread tells the security, and the arrows walk along the cloth', async ({page}) => {
  await page.setViewportSize({width:1440, height:900});
  await openMany(page);
  await thread(page, 'UZTL').hover();
  const tip = page.getByRole('tooltip');
  for (const text of ["O'zbektelekom", '-1,41%', /20\s502,1/, /95,3\sмлн/]) await expect(tip).toContainText(text);
  await page.mouse.move(5, 5);
  await expect(tip).toHaveCount(0);
  const first = hero(page).locator('.market-session-thread').first();
  await expect(first).toHaveAttribute('data-ticker', 'GRBK');
  await first.focus();
  await expect(tip).toContainText('Garant bank');
  await page.keyboard.press('ArrowRight');
  await expect(hero(page).locator('.market-session-thread').nth(1)).toBeFocused();
});

test('a refresh changes the totals and the cloth without a reload', async ({page}) => {
  await openMany(page, {admin:true});
  await page.route('**/api/market/stocks**', route => route.fulfill({json:{stocks:[
    traded('UZTL', 22000, 20000, 2e9, {last_trade_date:'2026-12-17', close_date:'2026-12-16'}), ...named.slice(1)], updated_at:refreshed}}));
  await hero(page).getByRole('button', {name:'Обновить'}).click();
  await expect(hero(page).locator('.market-session-thread')).toHaveCount(1);
  await expect(page.getByTestId('market-last-update')).toContainText('17 декабря 2026');
  await expect(hero(page).locator('.market-session-stats')).toContainText('из 1');
});

test('a phone shows every thread, with widths that still follow turnover, and no sideways scroll', async ({page}, info) => {
  await page.setViewportSize({width:375, height:812});
  await openMany(page);
  const cloth = await hero(page).locator('.market-session-weave').evaluate(el => {
    const box = el.getBoundingClientRect();
    return {right:box.right, threads:[...el.children].map(t => ({ticker:t.dataset.ticker, width:t.getBoundingClientRect().width, right:t.getBoundingClientRect().right}))};
  });
  expect(Math.max(...cloth.threads.map(t => t.right))).toBeLessThanOrEqual(cloth.right + 1);
  const width = ticker => cloth.threads.find(t => t.ticker === ticker).width;
  expect(width('HMKB')).toBeGreaterThan(width('S000') * 3);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  // The block leaves the lower half of the screen to the board.
  expect((await hero(page).boundingBox()).height).toBeLessThanOrEqual(812 / 2);
  await page.screenshot({path:info.outputPath('session-phone.png')});
});

for (const [language, title, query] of [['en','Stock market this session','uztl'],['uz','Sessiyadagi aksiyalar bozori','uztl']])
  test(`the block speaks ${language} and its search works there`, async ({page}) => {
    await page.addInitScript(value => localStorage.setItem('uz_stock_analyzer_language', value), language);
    await openBoard(page, ['change'], null, refreshed, named);
    await expect(page.getByRole('heading', {level:1})).toHaveText([title]);
    await expect(page.getByTestId('market-last-update')).toContainText(language === 'uz' ? '2026-yil 16-dekabr' : 'December 16, 2026');
    expect(await page.getByTestId('market-last-update').getAttribute('title')).not.toMatch(/M12/);
    expect(await hero(page).innerText()).not.toMatch(/[а-яё]/i);
    await search(page).fill(query);
    await expect(tickers(page)).toHaveCount(2);
  });

for (const [theme, width] of [['light',1440],['dark',1440],['dark',375]]) test(`the change column is set like the Technical ones, amount on its own line (${theme}, ${width}px)`, async ({page}, info) => {
  await page.setViewportSize({width, height:900});
  await page.addInitScript(value => localStorage.setItem('uz_stock_analyzer_theme', value), theme);
  const value = percent => ({as_of:'2026-12-16', observations:240, values:{sma20:percent}, missing:{}});
  await openBoard(page, ['change','sma20','change1w','change1m','volume','open','high'], null, refreshed, named, {admin:true});
  await page.route('**/api/market/technical', route => route.fulfill({json:{ok:true, as_of:'2026-12-16',
    technical:{UZTL:value(-1.41), UZTLP:value(5.67), HMKB:value(0)}}}));
  await page.reload();
  const look = locator => locator.evaluate(el => { const s = getComputedStyle(el); return [s.fontSize, s.fontWeight, s.color, s.fontFamily, s.letterSpacing]; });
  for (const ticker of ['UZTL','UZTLP','HMKB']) {
    const line = page.locator('.market-table-wrap tbody tr', {has:page.locator(`[data-track-ticker="${ticker}"]`)});
    await expect(line.locator('[data-technical="sma20"]')).toContainText('%');
    expect(await look(line.locator('.market-change-pct')), ticker).toEqual(await look(line.locator('[data-technical="sma20"]')));
  }
  const line = page.locator('.market-table-wrap tbody tr', {has:page.locator('[data-track-ticker="UZTLP"]')});
  await expect(line.locator('.market-change-pct')).toHaveText('+5,67%');
  await expect(line.locator('.market-change-abs')).toHaveText('+680');
  const [pct, abs] = [await line.locator('.market-change-pct').boundingBox(), await line.locator('.market-change-abs').boundingBox()];
  expect(abs.y).toBeGreaterThanOrEqual(pct.y + pct.height - 1);
  expect(await line.locator('.market-change-badge').evaluate(el => getComputedStyle(el).backgroundColor)).toBe('rgba(0, 0, 0, 0)');
  // On a phone the move is read without a sideways swipe.
  expect(pct.x + pct.width).toBeLessThanOrEqual(width);
  await page.locator('.market-table-wrap').screenshot({path:info.outputPath(`change-${theme}-${width}.png`)});
});

test('bonds, the map and a failed load carry no session block or invented totals', async ({page}) => {
  await openBoard(page, ['change'], null, refreshed, named);
  await page.getByRole('button', {name:'Облигации', exact:true}).click();
  await expect(hero(page)).toHaveCount(0);
  await page.getByRole('button', {name:'Акции', exact:true}).click();
  await expect(hero(page)).toBeVisible();
  await page.getByRole('button', {name:'Карта', exact:true}).click();
  await expect(hero(page)).toHaveCount(0);
  await page.route('**/api/market/stocks**', route => route.fulfill({status:500, json:{detail:'boom'}}));
  await page.goto('/market');
  await expect(page.locator('.market-load-error')).toBeVisible();
  await expect(hero(page).locator('.market-session-stats, .market-session-weave')).toHaveCount(0);
});
