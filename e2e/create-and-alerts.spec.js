// «+ Создать», the trade form, the pill under the header, the profile's own order and the portfolio's bar.
import {test, expect} from '@playwright/test';
import {openMemberBoard, share, shares} from './helpers/member-board.js';

const create = page => page.locator('.create-button');
const items = page => page.getByRole('menuitem');
const rest = page => page.waitForTimeout(700);
test.beforeEach(({page}) => page.setViewportSize({width:1440, height:900}));

const comparison = page => page.route('**/api/company-comparison**', route => {
  const url = new URL(route.request().url()), companies = shares.map(({ticker, name}) => ({ticker, name, family:'bank'}));
  if (url.pathname.endsWith('/options')) return route.fulfill({json:{ok:true, companies, periods:['2026Q3']}});
  const named = url.searchParams.get('tickers').split(',');
  return route.fulfill({json:{ok:true, standard:'NSBU', scope:'separate', period:'2026Q3', companies:companies.filter(item => named.includes(item.ticker)).map(item => ({...item, status:'available', metrics:{}}))}});
});

for (const [width, language, admin] of [[1280, 'ru', false], [1366, 'uz', false], [1280, 'en', false], [1366, 'ru', true], [1280, 'uz', true]]) {
  test(`the button is written out and clear of the menu at ${width}px (${language}${admin ? ', administrator' : ''})`, async ({page}) => {
    await page.setViewportSize({width, height:800});
    await openMemberBoard(page, {language, admin});
    expect(await page.locator('.create-word').evaluate(el => el.getBoundingClientRect().width)).toBeGreaterThan(30);
    const nav = await page.locator('.topbar-nav').boundingBox(), end = await page.locator('.topbar-actions').boundingBox();
    expect(end.x).toBeGreaterThan(nav.x + nav.width + 8);
    expect(end.x + end.width).toBeLessThanOrEqual(width);
  });
}

test('the create menu offers a trade, a price alert and a comparison', async ({page}, info) => {
  const {errors} = await openMemberBoard(page, {extra:comparison});
  await create(page).click();
  await expect(items(page)).toHaveText(['Добавить сделку', 'Уведомление по цене', 'Сравнить две бумаги']);
  await rest(page);
  await page.screenshot({path:info.outputPath('menu.png')});
  await page.mouse.click(300, 500);
  await expect(items(page)).toHaveCount(0);
  // By the keyboard: the arrows walk, Escape gives the focus back.
  await create(page).focus();
  await page.keyboard.press('ArrowDown');
  await expect(items(page).first()).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(items(page).last()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(create(page)).toBeFocused();
  await expect(items(page)).toHaveCount(0);
  await page.keyboard.press('Enter');
  await expect(items(page).first()).toBeFocused();
  await items(page).last().click();
  // Two shares the reader names, not a ready set of three.
  const picker = page.getByRole('dialog', {name:/Выберите компанию/});
  await expect(picker).toHaveAccessibleName('Выберите компанию · 1 / 2');
  await expect(picker.getByRole('searchbox')).toBeFocused();
  await picker.getByRole('button', {name:/HMKB/}).click();
  await expect(picker).toHaveAccessibleName('Выберите компанию · 2 / 2');
  await picker.getByRole('button', {name:/UZTL/}).click();
  await expect(picker).toHaveCount(0);
  await expect(page).toHaveURL(/\/compare\?companies=HMKB%2CUZTL&/);
  expect(errors).toEqual([]);
});

test('a trade is counted in shares or lots, with − and + and the sum', async ({page}, info) => {
  const {server} = await openMemberBoard(page);
  await create(page).click();
  await items(page).first().click();
  const dialog = page.getByRole('dialog', {name:/сделк|операц/i});
  // A named share brings its price; a price of the reader's own stays.
  await dialog.getByLabel('Тикер', {exact:true}).fill('UZMK');
  await expect(dialog.getByLabel(/^Цена/)).toHaveValue('7800');
  await dialog.getByLabel('Тикер', {exact:true}).fill('HMKB');
  await expect(dialog.getByLabel(/^Цена/)).toHaveValue('109.3');
  const amount = dialog.getByLabel('Количество', {exact:true});
  await dialog.getByRole('button', {name:'1000', exact:true}).click();
  await expect(amount).toHaveValue('1000');
  await dialog.getByRole('button', {name:'Больше'}).click();
  await expect(amount).toHaveValue('1001');
  await dialog.getByRole('button', {name:'Лоты'}).click();
  await expect(amount).toHaveValue('10');
  await expect(dialog.getByRole('group', {name:'Быстрые количества'}).getByRole('button')).toHaveText(['1', '5', '10']);
  await amount.fill('20');
  await expect(dialog.locator('.trade-sum')).toHaveText(/HMKB, лот 100 шт\. Сумма 218\s600 сум/);
  await dialog.getByRole('button', {name:'Меньше'}).click();
  await expect(amount).toHaveValue('19');
  await dialog.getByRole('button', {name:'Больше'}).click();
  await rest(page);
  await page.screenshot({path:info.outputPath('trade.png')});
  await dialog.locator('button[type=submit]').click();
  await expect(dialog).toHaveCount(0);
  expect(server.calls.at(-1)).toMatchObject({method:'POST', name:'transaction', body:{ticker:'HMKB', quantity:'2000', price:'109.3'}});
});

test('the plus of a row opens the trade with its share and price', async ({page}) => {
  await openMemberBoard(page);
  const row = page.locator('.market-table-wrap tbody tr', {has:page.locator('[data-track-ticker="UZMK"]')});
  await row.hover();
  await row.locator('.market-row-actions button').last().click();
  const dialog = page.locator('dialog[open]');
  await expect(dialog.getByLabel('Тикер', {exact:true})).toHaveValue('UZMK');
  await expect(dialog.getByLabel(/^Цена/)).toHaveValue('7800');
  await expect(dialog.getByLabel('Количество', {exact:true})).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
});

test('an alert from the menu takes a ticker, and says when the plan does not deliver it', async ({page}) => {
  const {server} = await openMemberBoard(page, {pro:false});
  await create(page).click();
  await items(page).nth(1).click();
  const dialog = page.getByRole('dialog', {name:'Уведомление по цене'});
  await expect(dialog.getByLabel('Тикер')).toBeFocused();
  await dialog.getByLabel('Тикер').fill('hmkb');
  await expect(dialog).toContainText('109,3 UZS');
  await expect(dialog).toContainText('на тарифе Pro');
  await dialog.getByLabel(/выше/).fill('100');
  await expect(dialog).toContainText('Цена уже выше этой');
  await dialog.getByLabel(/выше/).fill('120');
  await expect(dialog).not.toContainText('Цена уже выше этой');
  await dialog.getByRole('button', {name:'Сохранить'}).click();
  await expect(dialog).toHaveCount(0);
  expect(server.favorites[0]).toMatchObject({ticker:'HMKB', price_alert_enabled:true, price_alert_above:120});
});

const big = shares.map(item => item.ticker === 'UZMK' ? share('UZMK', 3142, 3504, 3e8, {name:'O‘zmetkombinat'}) : item);
test('the pill tells of a favourite that moved more than 5%, once', async ({page}, info) => {
  await openMemberBoard(page, {board:big});
  const pill = page.locator('.island');
  await expect(pill).toContainText('UZMK');
  await expect(pill).toContainText('Изменение больше 5%');
  await expect(pill.locator('.island-change')).toHaveText(/^[-−]10,33%$/);
  // It drops from above the header, whatever entrance the pages beside it have.
  await expect(pill).toHaveCSS('animation-name', 'island-in');
  await rest(page);
  await page.waitForTimeout(400);
  await page.screenshot({path:info.outputPath('island.png')});
  const header = await page.locator('.topbar').evaluate(el => el.getBoundingClientRect().bottom);
  expect((await pill.boundingBox()).y).toBeGreaterThanOrEqual(header);
  await pill.getByRole('button', {name:'Закрыть уведомление'}).click();
  await expect(pill).toHaveCount(0);
  await page.reload();
  await expect(page.locator('.market-table tbody tr').first()).toBeVisible();
  await page.waitForTimeout(1200);
  await expect(pill).toHaveCount(0);
});

test('a fired price comes first in the pill and opens the company', async ({page}) => {
  await openMemberBoard(page, {board:big, notifications:[{id:'p1', kind:'price_threshold', ticker:'HMKB', price:109.3, threshold:109, detected_at:'2026-12-25T08:00:00Z', read:false}]});
  const pill = page.locator('.island');
  // The notifications may arrive a moment after the board.
  if (/UZMK/.test(await pill.innerText())) await pill.getByRole('button', {name:'Закрыть уведомление'}).click();
  await expect(pill).toContainText('Цена дошла до 109');
  await pill.locator('.island-main').click();
  await expect(page).toHaveURL(/HMKB/);
});

test('a small move or somebody else’s share stays quiet', async ({page}) => {
  await openMemberBoard(page, {board:big, favorites:['HMKB', 'UZTL']});
  await page.waitForTimeout(1200);
  await expect(page.locator('.island')).toHaveCount(0);
});

test('the profile keeps the favourites in the order they are dragged into', async ({page}, info) => {
  const {server} = await openMemberBoard(page, {path:'/profile'});
  const list = page.locator('.pf-watch-list > li');
  await expect(list).toHaveCount(3);
  await page.locator('.pf-watch').scrollIntoViewIfNeeded();
  const from = await list.first().locator('.drag-handle').boundingBox(), to = await list.last().boundingBox();
  await page.mouse.move(from.x + 10, from.y + 20);
  await page.mouse.down();
  await page.mouse.move(from.x + 10, to.y + to.height / 2 + 4, {steps:10});
  await page.waitForTimeout(400);
  await page.screenshot({path:info.outputPath('profile-drag.png')});
  await page.mouse.up();
  await expect.poll(() => server.favorites.map(item => item.ticker)).toEqual(['UZMK', 'UZTL', 'HMKB']);
  await expect(list.locator('strong')).toHaveText(['UZMK', 'UZTL', 'HMKB']);
});

for (const language of ['ru', 'uz', 'en']) test(`the portfolio is drawn as one bar with its legend (${language})`, async ({page}, info) => {
  await openMemberBoard(page, {path:'/profile', language});
  await expect(page.locator('.portfolio-preview .distribution li')).toHaveCount(3);
  await page.locator('.portfolio-preview').scrollIntoViewIfNeeded();
  await rest(page); await rest(page);
  if (language === 'ru') await page.locator('.portfolio-preview').screenshot({path:info.outputPath('preview.png')});
  await page.getByRole('button', {name:{ru:'Мой портфель', uz:/ortfel/, en:'My portfolio'}[language], exact:true}).first().click();
  const bar = page.locator('.portfolio-summary .distribution');
  await expect(bar.locator('.distribution-bar i')).toHaveCount(3);
  await expect(bar.locator('li')).toHaveText(['HMKB 50%', 'UZTL 30%', 'URTS 20%']);
  const widths = await bar.locator('.distribution-bar i').evaluateAll(all => all.map(el => el.offsetWidth));
  expect(widths[0] / widths[2]).toBeCloseTo(2.5, 1);
  await bar.scrollIntoViewIfNeeded();
  await rest(page); await rest(page);
  if (language === 'ru') await page.screenshot({path:info.outputPath('portfolio.png')});
});

test('less motion: the menu, the pill and the dialogs come without moving', async ({page}) => {
  await page.emulateMedia({reducedMotion:'reduce'});
  await openMemberBoard(page, {board:big});
  await expect(page.locator('.island')).toBeVisible();
  await create(page).click();
  await expect(items(page)).toHaveCount(3);
  for (const part of ['.island', '.create-wrap']) expect(await page.locator(part).evaluate(el => el.getAnimations({subtree:true}).filter(run => run.effect.getTiming().duration > 1).length)).toBe(0);
});

test('a lost connection is told in the reader’s language, and nothing typed is lost', async ({page}) => {
  await openMemberBoard(page, {extra:async page => {
    await page.route('**/api/portfolio/transactions**', route => route.abort());
    await page.route('**/api/favorites/*', route => route.abort());
  }});
  await create(page).click();
  await items(page).first().click();
  const dialog = page.locator('dialog[open]');
  await dialog.getByLabel('Тикер', {exact:true}).fill('HMKB');
  await dialog.getByLabel('Количество', {exact:true}).fill('5');
  await dialog.locator('button[type=submit]').click();
  await expect(dialog.getByRole('alert')).toHaveText('Не удалось сохранить. Повторите попытку.');
  await expect(dialog.getByLabel('Количество', {exact:true})).toHaveValue('5');
  await page.keyboard.press('Escape');
  await create(page).click();
  await items(page).nth(1).click();
  await dialog.getByLabel('Тикер').fill('HMKB');
  await dialog.getByLabel(/выше/).fill('120');
  await dialog.getByRole('button', {name:'Сохранить'}).click();
  await expect(dialog.getByRole('alert')).toHaveText('Не удалось сохранить. Повторите попытку.');
});

test('a message is read over the card, and a sector goes with its panel', async ({page}) => {
  await openMemberBoard(page, {favorites:['UZTL']});
  await page.locator('.market-table-wrap tbody tr', {has:page.locator('[data-track-ticker="HMKB"]')}).locator('td').nth(2).click();
  await page.locator('.security-drawer').getByRole('button', {name:'В избранное'}).click();
  const toast = page.locator('.toast');
  await expect(toast).toContainText('HMKB');
  await expect(page.locator('.security-drawer')).toBeVisible();
  await rest(page);
  expect(await toast.evaluate(el => { const box = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)); })).toBe(true);
  await page.keyboard.press('Escape');
  await expect(page.locator('.security-drawer')).toHaveCount(0);
  const search = page.locator('.market-hero-search input'), sector = page.locator('.market-session-sectors button').first();
  await page.keyboard.press('/');
  await sector.click();
  await expect(sector).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  await search.click();
  await expect(sector).toHaveAttribute('aria-pressed', 'false');
});
