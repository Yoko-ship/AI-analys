import { test, expect } from '@playwright/test';
import { pythonJson } from './helpers/python.js';
import { openBoard } from './helpers/market-board.js';

test('UZTL shows the complete filtered session when the market feed drops trades', async ({ page }, testInfo) => {
  const data = pythonJson(`
import gzip, json
from pathlib import Path
from unittest.mock import patch
from collectors.openinfo import market_fallback as archive
from server.market.routes import _validated_trade_stats
evidence = json.loads(gzip.decompress(Path('tests/fixtures/openinfo/market_20261130_uztl.json.gz').read_bytes()))
pages = {r['params']['page']: r['response'] for r in evidence['requests']}
with patch.object(archive, '_json_get', side_effect=lambda client, path, params: pages[params['page']]):
    read = lambda isin: archive._read_executions(object(), evidence['session'], still_newest=False, isin=isin)
    trades, withheld = archive._verified_securities({evidence['isin']: evidence['raw']}, evidence['session'], read)
    grouped = {evidence['isin']: trades} if trades else {}
    validation = {'trade_date': '20261130', 'partial': bool(withheld), 'withheld': withheld}
    boards = {evidence['isin']: {(b['market_id'], b['board_id']): b for b in evidence['boards']}}
    archive._verify_provisional_turnover(evidence['session'], grouped, validation, boards, read)
stats = _validated_trade_stats({isin: archive.ts._aggregate(isin, rows, '20261130') for isin, rows in grouped.items()}, validation)
print(json.dumps({'stock': evidence['stock'], 'stats': stats}))
`);
  const errors = await openBoard(page, ['volume', 'volQty', 'avgShare', 'avgTrade', 'bigTrade', 'volShare'],
    null, '2026-11-30T13:52:06Z', [data.stock], { tradeStats: data.stats });
  const cells = page.locator('.market-table tbody tr').first().locator('td');
  const headers = await page.locator('.market-table th').evaluateAll(nodes => nodes.map(node => node.dataset.sortKey));
  const cell = key => cells.nth(headers.indexOf(key));
  await expect(cell('volume')).toHaveText(/^90\s*961\s*778\s*239 сделок$/);
  await expect(cell('volQty')).toHaveText(/4\s*240/);
  await expect(cell('avgShare')).toContainText(/21\s*453,25/);
  await expect(cell('avgTrade')).toContainText(/380\s*593/);
  await expect(cell('bigTrade')).toContainText(/10\s*970\s*610/);
  await expect(cell('volShare')).toContainText('100');
  expect(errors).toEqual([]);
  await page.screenshot({ path: testInfo.outputPath('uztl-recovered.png'), fullPage: true });
});

// 23.12.2026, 11:55: during the session every row showed «—» for the average and
// the largest deal, because the two-minute prints count no deals.
const deals = { as_of: '2026-12-23T11:05:00.000000+05:00', trade_count: 64, turnover: 58000000, largest_value: 17899881, largest_qty: 1349, source: 'uzse.uz' };
const print = (ticker, isin, price, close, volume, quantity, session_deals) => ({ ticker, isin, type: 'stock', name: `${ticker} issuer`,
  last_price: price, close_price: close, volume, quantity, trade_count: null, last_trade_only: true, last_trade_date: '2026-12-23',
  close_date: '2026-12-22', industry: 'finance', session_deals });
const live = [print('URTS', 'UZ7043200003', 13180, 13150, 80052765, 6049, deals),
  print('UZTL', 'UZ7011340005', 20649, 20350, 53015228, 2594, null),
  // uzse.uz was late for this one: the hourly openinfo.uz read stands in.
  print('SQBN', 'UZ7037560008', 59.39, 59, 17156469, 290250, { ...deals, source: 'openinfo.uz' }),
  // A quiet share: its last session is over, so nothing is on its way.
  { ...print('OLDS', 'UZOLDS', 100, 99, 1e6, 10, undefined), last_trade_only: undefined, last_trade_date: '2026-12-10', close_date: '2026-12-09' }];
const cellOf = async (page, ticker, key) => {
  const headers = await page.locator('.market-table th').evaluateAll(nodes => nodes.map(node => node.dataset.sortKey));
  return page.locator('.market-table tbody tr').filter({ has: page.getByRole('button', { name: ticker, exact: true }) })
    .locator('td').nth(headers.indexOf(key));
};

// 23.12.2026: the contact asked why these are taken from openinfo. The exchange's
// own feed comes first, and each row names the source its deals are from.
for (const [lang, asOf, pending, hourly] of [['ru', 'на 11:05', 'ожидается', /раз в час/], ['en', 'as of 11:05', 'pending', /every hour|hourly/],
  ['uz', '11:05 holatiga', 'kutilmoqda', /har soatda/]]) {
  test(`the session's average and largest deal state their time and source, and a missing one says why (${lang})`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.addInitScript(language => localStorage.setItem('uz_stock_analyzer_language', language), lang);
    const errors = await openBoard(page, ['volume', 'volQty', 'avgTrade', 'bigTrade'], null, '2026-12-23T06:55:00Z', live);
    // The deals' own turnover over their own count, not the board's 80 052 765.
    await expect(await cellOf(page, 'URTS', 'avgTrade')).toHaveText(new RegExp(`^906[\\s,]*250${asOf}$`));
    const big = await cellOf(page, 'URTS', 'bigTrade');
    await expect(big).toContainText(/17[\s,]*899[\s,]*881/);
    await expect(big).toContainText(/1[\s,]*349/);
    await expect(big).toContainText(/30[.,]9%/);
    await expect(big).toContainText(asOf);
    for (const key of ['avgTrade', 'bigTrade']) {
      const [own, backup] = [await cellOf(page, 'URTS', key), await cellOf(page, 'SQBN', key)];
      await expect(own).toHaveAttribute('title', /uzse\.uz/);
      await expect(own).not.toHaveAttribute('title', /openinfo|\{/);
      await expect(backup).toHaveAttribute('title', /openinfo\.uz/);
      await expect(backup).not.toHaveAttribute('title', /uzse|\{/);
    }
    await expect(await cellOf(page, 'URTS', 'volume')).toHaveText(/^80[\s,]*052[\s,]*765$/);
    for (const key of ['avgTrade', 'bigTrade']) {
      await expect(await cellOf(page, 'UZTL', key)).toHaveText(pending);
      const status = (await cellOf(page, 'UZTL', key)).locator('.cell-status');
      await expect(status).toHaveAttribute('title', /uzse\.uz.*openinfo\.uz/);
      await expect(status).not.toHaveAttribute('title', hourly);
      await expect(await cellOf(page, 'OLDS', key)).toHaveText('—');
    }
    await page.screenshot({ path: testInfo.outputPath('live-deals.png') });
    expect(errors).toEqual([]);
  });
}

test('a period never shows the deals of the session still trading', async ({ page }) => {
  const errors = await openBoard(page, ['volume', 'avgTrade', 'bigTrade'], null, '2026-12-23T06:55:00Z', live);
  await expect(await cellOf(page, 'URTS', 'bigTrade')).toContainText('на 11:05');
  await page.getByRole('button', { name: '1М', exact: true }).first().click();
  for (const ticker of ['URTS', 'UZTL']) for (const key of ['avgTrade', 'bigTrade']) {
    await expect(await cellOf(page, ticker, key)).toHaveText('—');
  }
  expect(errors).toEqual([]);
});

// 23.12.2026: «Мин.» was «—» in every row of the session. The deals read so far state
// the range with its time; the day's statistics state it whole, even before the quote.
const ranged = [{ ...live[0], session_deals: { ...deals, open: 13150, high: 13400, low: 13000 } }, live[1],
  print('UZPN', 'UZ7005950009', 7360, 9200, 8176459, 1094, null)];
const uzpnStats = { UZ7005950009: { trade_date: '20261223', total_value: 8176459, total_qty: 1094, trade_count: 67, vwap: 7473.91,
  open_price: 10000, high_price: 10000, low_price: 7360, close_price: 7360, largest_value: 1000000, largest_qty: 100 } };
for (const [lang, asOf, pending] of [['ru', 'на 11:05', 'ожидается'], ['en', 'as of 11:05', 'pending'], ['uz', '11:05 holatiga', 'kutilmoqda']]) {
  test(`the day's open, high and low are filled during the session and after it (${lang})`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.addInitScript(language => localStorage.setItem('uz_stock_analyzer_language', language), lang);
    const errors = await openBoard(page, ['open', 'high', 'low', 'volume'], null, '2026-12-23T11:00:00Z', ranged, { tradeStats: uzpnStats });
    for (const [key, sofar, whole] of [['open', '13[\\s,]*150', '10[\\s,]*000'], ['high', '13[\\s,]*400', '10[\\s,]*000'], ['low', '13[\\s,]*000', '7[\\s,]*360']]) {
      const cell = await cellOf(page, 'URTS', key);
      await expect(cell).toHaveText(new RegExp(`^${sofar}${asOf}$`));
      await expect(cell).toHaveAttribute('title', /uzse\.uz.*11:05|11:05.*uzse\.uz/);
      await expect(await cellOf(page, 'UZTL', key)).toHaveText(pending);
      await expect(await cellOf(page, 'UZPN', key)).toHaveText(new RegExp(`^${whole}$`));
    }
    await page.screenshot({ path: testInfo.outputPath('live-range.png') });
    if (lang === 'ru') {
      await page.getByRole('button', { name: '1М', exact: true }).first().click();
      for (const ticker of ['URTS', 'UZTL', 'UZPN']) for (const key of ['open', 'high', 'low']) {
        await expect(await cellOf(page, ticker, key)).toHaveText('—');
      }
    }
    expect(errors).toEqual([]);
  });
}

test('the map states the hour of the same deals', async ({ page }) => {
  await openBoard(page, ['volume'], null, '2026-12-23T06:55:00Z', live);
  await page.goto('/heatmap');
  await page.locator('.heatmap-tree-tile[data-ticker="URTS"]').hover();
  for (const [key, value] of [['avgTrade', /906\s*250 UZS/], ['bigTrade', /17\s*899\s*881 UZS/]]) {
    const metric = page.locator(`.heatmap-metric-details [data-metric="${key}"]`);
    await expect(metric).toContainText(value);
    await expect(metric).toContainText('на 11:05');
  }
  await expect(page.locator('.heatmap-metric-details [data-metric="volume"]')).not.toContainText('на 11:05');
});
