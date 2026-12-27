import {test, expect} from '@playwright/test';
import {openMemberBoard, share, shares} from './helpers/member-board.js';

const line = (page, ticker) => page.locator('.market-table-wrap tbody tr', {has:page.locator(`[data-track-ticker="${ticker}"]`)});
const card = page => page.getByRole('dialog', {name:/карточка/i});
const search = page => page.locator('.market-session').getByRole('combobox');
const options = page => page.locator('.market-session').getByRole('option');
const settle = locator => locator.evaluate(el => Promise.all(el.getAnimations({subtree:true}).map(run => run.finished.catch(() => {}))));

test.beforeEach(({page}) => page.setViewportSize({width:1440, height:900}));

test('a row opens the card at the side, and the board stays in use', async ({page}, info) => {
  const {errors} = await openMemberBoard(page);
  await line(page, 'HMKB').locator('td').nth(3).click();
  await expect(card(page)).toBeVisible();
  await settle(card(page));
  const box = await card(page).boundingBox();
  expect(Math.round(box.x + box.width)).toBe(1440);
  await expect(card(page).getByRole('heading', {level:2})).toHaveText('HMKB');
  await expect(card(page).locator('.security-drawer-actions button')).toHaveCount(4);
  await expect(card(page).locator('.security-chart path').first()).toBeVisible();
  await page.screenshot({path:info.outputPath('card.png')});
  // Another row changes the card without closing it; the address never moves.
  await line(page, 'UZTL').locator('td').nth(2).click();
  await expect(card(page).getByRole('heading', {level:2})).toHaveText('UZTL');
  expect(new URL(page.url()).pathname).toBe('/market');
  const month = card(page).getByRole('button', {name:'1М', exact:true});
  await month.click();
  await expect(month).toHaveAttribute('aria-pressed', 'true');
  await card(page).getByRole('button', {name:'Закрыть'}).click();
  await expect(card(page)).toHaveCount(0);
  await line(page, 'GRBK').locator('td').nth(2).click();
  await expect(card(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(card(page)).toHaveCount(0);
  await line(page, 'GRBK').locator('td').nth(2).click();
  await card(page).locator('.security-drawer-actions button').last().click();
  await expect(page).toHaveURL(/GRBK/);
  await expect(card(page)).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('a thread of the cloth opens the same card', async ({page}) => {
  await openMemberBoard(page);
  await page.locator('.market-session-thread[data-ticker="HMKB"]').click();
  await expect(card(page).getByRole('heading', {level:2})).toHaveText('HMKB');
  await expect(page.locator('.market-session-thread[data-ticker="HMKB"]')).toHaveAttribute('aria-pressed', 'true');
});

test('the bell and the plus come out under the pointer and by the keyboard', async ({page}, info) => {
  const {server} = await openMemberBoard(page);
  const tools = line(page, 'GRBK').locator('.market-row-actions > div');
  await expect(tools).toHaveCSS('opacity', '0');
  await line(page, 'GRBK').hover();
  await expect(tools).toHaveCSS('opacity', '1');
  const box = await tools.boundingBox();
  expect(box.x + box.width).toBeLessThanOrEqual(1440);
  await page.screenshot({path:info.outputPath('hover.png')});
  await tools.getByRole('button').first().click();
  const dialog = page.getByRole('dialog', {name:'Уведомление по цене'});
  await expect(dialog).toContainText('GRBK');
  await expect(dialog).toContainText('Бумага добавится в избранное');
  await expect(card(page)).toHaveCount(0);
  await dialog.getByLabel(/выше/).fill('3000');
  await dialog.getByLabel(/ниже/).fill('3500');
  await dialog.getByRole('button', {name:'Сохранить'}).click();
  await expect(dialog.getByRole('alert')).toContainText('больше нижней');
  await dialog.getByLabel(/выше/).fill('3500');
  await dialog.getByLabel(/ниже/).fill('');
  await page.screenshot({path:info.outputPath('alert.png')});
  await dialog.getByRole('button', {name:'Сохранить'}).click();
  await expect(dialog).toHaveCount(0);
  expect(server.favorites.find(item => item.ticker === 'GRBK')).toMatchObject({price_alert_enabled:true, price_alert_above:3500, price_alert_below:null});
});

test('the search opens a panel with sectors and up to eight companies', async ({page}, info) => {
  const many = [...shares, ...Array.from({length:9}, (_, i) => share(`S00${i}`, 1000, 990, 1000 * (i + 1)))];
  await openMemberBoard(page, {board:many});
  await search(page).click();
  await expect(options(page)).toHaveCount(8);
  await expect(options(page).first()).toHaveAttribute('data-ticker', 'HMKB');
  await page.screenshot({path:info.outputPath('panel.png')});
  const sectors = page.locator('.market-session-sectors button');
  expect(await sectors.count()).toBeGreaterThan(1);
  await sectors.first().click();
  await expect(sectors.first()).toHaveAttribute('aria-pressed', 'true');
  await search(page).fill('нет такой');
  await expect(page.locator('.market-session')).toContainText('Ничего не найдено. Снимите фильтр отрасли или проверьте тикер.');
  await sectors.first().click();
  await search(page).fill('');
  await search(page).press('ArrowDown');
  await search(page).press('ArrowDown');
  await expect(options(page).nth(1)).toHaveAttribute('aria-selected', 'true');
  const chosen = await options(page).nth(1).getAttribute('data-ticker');
  await search(page).press('Enter');
  await expect(card(page).getByRole('heading', {level:2})).toHaveText(chosen);
});

test('Enter with nothing typed or chosen opens nothing', async ({page}) => {
  await openMemberBoard(page);
  await search(page).click();
  await search(page).press('Enter');
  await expect(card(page)).toHaveCount(0);
});

test('favourites are dragged by the handle, and the order is kept in the profile', async ({page}, info) => {
  const {server} = await openMemberBoard(page);
  await page.locator('.market-layout').getByRole('button', {name:/избранн/i}).first().click();
  const tickers = page.locator('.market-table-wrap .market-ticker-btn');
  await expect(tickers).toHaveText(['HMKB', 'UZMK', 'UZTL']);
  const handle = line(page, 'HMKB').locator('.drag-handle');
  const from = await handle.boundingBox(), to = await line(page, 'UZTL').boundingBox();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + 10, to.y + to.height / 2 + 6, {steps:12});
  await page.waitForTimeout(400);
  await page.screenshot({path:info.outputPath('drag.png')});
  await page.mouse.up();
  await expect(tickers).toHaveText(['UZMK', 'UZTL', 'HMKB']);
  await expect.poll(() => server.favorites.map(item => item.ticker)).toEqual(['UZMK', 'UZTL', 'HMKB']);
  await page.reload();
  await page.locator('.market-layout').getByRole('button', {name:/избранн/i}).first().click();
  await expect(tickers).toHaveText(['UZMK', 'UZTL', 'HMKB']);
  // The same by the keyboard.
  await line(page, 'HMKB').locator('.drag-handle').focus();
  await page.keyboard.press('ArrowUp');
  await expect(tickers).toHaveText(['UZMK', 'HMKB', 'UZTL']);
  await expect(line(page, 'HMKB').locator('.drag-handle')).toBeFocused();
  await expect.poll(() => server.favorites.map(item => item.ticker)).toEqual(['UZMK', 'HMKB', 'UZTL']);
});

test('a removed favourite can be taken back with its alert and its place', async ({page}, info) => {
  const {server} = await openMemberBoard(page, {favorites:['HMKB', {ticker:'UZMK', price_alert_enabled:true, price_alert_above:9000}, 'UZTL']});
  await page.locator('.market-layout').getByRole('button', {name:/избранн/i}).first().click();
  const tickers = page.locator('.market-table-wrap .market-ticker-btn');
  await expect(tickers).toHaveText(['HMKB', 'UZMK', 'UZTL']);
  await line(page, 'UZMK').locator('.market-star, [aria-pressed="true"], .fav-btn').first().click();
  await expect(tickers).toHaveText(['HMKB', 'UZTL']);
  const toast = page.locator('.undo-toast');
  await expect(toast).toContainText('UZMK удалена');
  await page.waitForTimeout(450);
  await page.screenshot({path:info.outputPath('undo.png')});
  await toast.getByRole('button', {name:'Отменить'}).click();
  await expect(tickers).toHaveText(['HMKB', 'UZMK', 'UZTL']);
  await expect(toast).toHaveCount(0);
  expect(server.favorites[1]).toMatchObject({ticker:'UZMK', price_alert_enabled:true, price_alert_above:9000});
});

for (const language of ['en', 'uz']) test(`the card and the panel speak ${language}`, async ({page}) => {
  await openMemberBoard(page, {language});
  await line(page, 'HMKB').locator('td').nth(3).click();
  const aside = page.locator('.security-drawer');
  await expect(aside.locator('.security-chart path').first()).toBeVisible();
  expect(await aside.innerText()).not.toMatch(/[а-яё]/i);
  await page.keyboard.press('Escape');
  await search(page).click();
  expect(await page.locator('.market-session-suggestions').innerText()).not.toMatch(/[а-яё]/i);
});
