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
  await expect(cell('volume')).toContainText(/90\s*961\s*778/);
  await expect(cell('volume')).toContainText(/239/);
  await expect(cell('volume')).toContainText('предварительно');
  await expect(cell('volQty')).toHaveText(/4\s*240/);
  await expect(cell('avgShare')).toContainText(/21\s*453,25/);
  await expect(cell('avgTrade')).toContainText(/380\s*593/);
  await expect(cell('bigTrade')).toContainText(/10\s*970\s*610/);
  await expect(cell('volShare')).toContainText('100');
  expect(errors).toEqual([]);
  await page.screenshot({ path: testInfo.outputPath('uztl-recovered.png'), fullPage: true });
});
