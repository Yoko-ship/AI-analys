import {test, expect} from '@playwright/test';
import {row} from './helpers/market-board.js';

// Off-listing («Вне листинга», market SMS) board: administrators only, a board of
// its own that never mixes with the listed shares.
const session = {
  market: 'SMS', trade_date: '20261207', sessions: ['20261207', '20261204'],
  rows: [
    {isin: 'UZ7016550004', ticker: 'KYEZ', name: "Kogon yog'-ekstraksiya zavodi", trade_date: '20261207',
      close_price: 347, high_price: 350, low_price: 300, quantity: 152530, turnover: 52928486.18,
      change_value: 47, change_percent: 15.666667, prev_close: 300, prev_close_date: '20261204',
      trade_count: 31, last_trade_time: '2026-12-07T15:58:12', source: 'screener'},
    {isin: 'UZ7056300005', ticker: null, name: 'Nameless issuer AJ', trade_date: '20261207',
      close_price: 831, high_price: 851.01, low_price: 820, quantity: 9900, turnover: 8203434.82,
      change_value: -20.01, change_percent: -2.351324, prev_close: 851.01, prev_close_date: '20261204',
      trade_count: null, last_trade_time: '2026-12-07T14:02:00', source: 'screener'},
  ],
};
const older = {...session, trade_date: '20261204', rows: [{...session.rows[0], trade_date: '20261204', close_price: 300,
  change_percent: null, change_value: null, turnover: 1000}]};

async function setup(page, {role = 'administrator'} = {}) {
  const otcRequests = [];
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const stocks = [row('HMKB', 118, 116, 12000), row('SQBNP', 89, 90, 0)];
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    if (path === '/api/market/otc') {
      otcRequests.push(url.search);
      return route.fulfill({json: url.searchParams.get('date') === '20261204' ? older : session});
    }
    const data = path === '/api/market/stocks' ? {stocks}
      : path === '/api/securities' ? {securities: Object.fromEntries(stocks.map(s => [s.ticker, s]))}
      : path === '/api/companies' ? {companies: stocks.map(s => ({...s, company_name: s.name}))}
      : {items: [], stats: {}, financials: {}};
    return route.fulfill({json: {ok: true, ...data}});
  });
  await page.addInitScript(() => {
    localStorage.setItem('uz_stock_analyzer_token', 'otc-session');
    sessionStorage.setItem('uz_sponsor_seen', '1');
    localStorage.setItem('uz_track_internal', '1');
  });
  await page.route('**/api/auth/me', route => route.fulfill({json: {user: {id: 1, email: `${role}@example.test`,
    admin_role: role, is_admin: role === 'administrator'}}}));
  await page.goto('/market');
  await expect(page.locator('.market-table tbody tr')).toHaveCount(2);
  return {otcRequests, errors};
}

test('administrators open the off-listing board and come back to the listed shares', async ({page}) => {
  const {otcRequests, errors} = await setup(page);
  const tab = page.getByTestId('market-otc-tab');
  await expect(tab).toHaveText('Вне листинга');
  await tab.click();
  const board = page.getByTestId('otc-board');
  await expect(board.locator('tbody tr')).toHaveCount(2);
  await expect(page.getByRole('heading', {name: 'Вне листинга'})).toBeVisible();
  // Default order: turnover, largest first. A security without a ticker shows its ISIN.
  await expect(board.locator('tbody tr').first()).toContainText('KYEZ');
  await expect(board.locator('tbody tr').nth(1)).toContainText('UZ7056300005');
  await expect(board.locator('tbody tr').first()).toContainText('+15.67%');
  // The listed board's filters are not offered here.
  await expect(page.locator('.market-subtype-control')).toHaveCount(0);
  // Search narrows the board.
  await board.getByRole('searchbox').fill('nameless');
  await expect(board.locator('tbody tr')).toHaveCount(1);
  await board.getByRole('searchbox').fill('');
  // Another session is a request for that day.
  await board.getByLabel('Сессия').selectOption('20261204');
  await expect(board.locator('tbody tr')).toHaveCount(1);
  expect(otcRequests).toContain('?date=20261204');
  // Back to the listed shares.
  await page.getByRole('button', {name: 'Акции'}).first().click();
  await expect(page.getByTestId('otc-board')).toHaveCount(0);
  await expect(page.locator('.market-table tbody tr')).toHaveCount(2);
  expect(errors).toEqual([]);
});

test('readers never see the off-listing switch nor request its data', async ({page}) => {
  const {otcRequests, errors} = await setup(page, {role: 'viewer'});
  await expect(page.getByTestId('market-otc-tab')).toHaveCount(0);
  expect(otcRequests).toEqual([]);
  expect(errors).toEqual([]);
});

test('the off-listing board fits a phone without page-level overflow', async ({page}) => {
  await page.setViewportSize({width: 375, height: 812});
  await setup(page);
  await page.getByTestId('market-otc-tab').click();
  await expect(page.getByTestId('otc-board').locator('tbody tr')).toHaveCount(2);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
