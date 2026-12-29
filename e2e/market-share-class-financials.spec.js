import { test, expect } from '@playwright/test';
import { pythonJson } from './helpers/python.js';
import { readFileSync } from 'node:fs';
import { csvRows, readDownload } from './helpers/download.js';

async function openBoard(page, columns, theme = 'light', fixturePath = 'tests/fixtures/uztl_share_classes.json', mirror = false, records = null) {
  const fixture = JSON.parse(readFileSync(fixturePath, 'utf8'));
  // Exercise the real cache reader and API scaling; the browser receives their
  // output, not a fixture that already assumes the share classes agree.
  const financials = pythonJson(`
import asyncio, dbx, json, os, sys, tempfile
from pathlib import Path
from unittest.mock import patch
from catalogue import financial_store, read_batch
from server.market.routes import api_market_financials, api_market_ratios
from catalogue import switches
from server.metrics import base
fixture = json.loads(Path(sys.argv[1]).read_text())
with tempfile.TemporaryDirectory() as directory:
    os.environ['CATALOG_DB_PATH'] = directory + '/catalog.db'
    os.environ['FINANCIALS_ENRICH_ON_READ'] = '0'
    financial_store.bulk_upsert_financials(fixture['rows'])
    if sys.argv[2] == 'mirror':
        from collectors.financials.refresh import collect_rows
        pushed = collect_rows()
        os.environ['CATALOG_DB_PATH'] = directory + '/deployment.db'
        financial_store.bulk_upsert_financials([r for r in fixture['rows'] if r.get('quarter') == 2])
        financial_store.bulk_upsert_financials(pushed)
    # Without records these fixtures hold filings alone, which is what the owner's old calculation reads.
    records = json.loads(sys.argv[3])
    with patch.object(read_batch, 'securities', return_value=fixture['securities']), \\
         patch.object(switches, 'unified', return_value=records is not None), \\
         patch.object(base, 'read', return_value=records), \\
         patch.object(financial_store, '_maybe_seed_financials'), \\
         patch('catalogue.refresh.refresh_financials_cache'):
        print(json.dumps({'financials': asyncio.run(api_market_financials()),
                          'ratios': asyncio.run(api_market_ratios())}))
    # Release pooled SQLite handles before Windows removes the temporary DB.
    dbx.reset_pools()
`, [fixturePath, mirror ? 'mirror' : 'direct', JSON.stringify(records)]);
  const stocks = Object.entries(fixture.securities).map(([ticker, security]) => ({
    ...security, ticker, name: 'Uzbektelecom', last_price: ticker === 'UZTL' ? 20980 : 12680,
    close_price: 12000, volume: 1000000, quantity: 1000, trade_count: 4,
    last_trade_date: '2026-10-28', industry: 'telecom',
  }));
  await page.addInitScript(({ columns, theme }) => {
    sessionStorage.setItem('uz_sponsor_seen', '1');
    localStorage.setItem('uz_stock_analyzer_token', 'market-member');
    localStorage.setItem('uz_track_internal', '1');
    localStorage.setItem('uz_market_cols_v3', JSON.stringify(columns));
    localStorage.setItem('uz_stock_analyzer_theme', theme);
  }, { columns, theme });
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname;
    const json = body => route.fulfill({ json: body });
    if (path === '/api/companies') return json({ companies: stocks.map(r => ({ ...r, company_name: r.name })) });
    if (path === '/api/securities') return json({ ok: true, securities: fixture.securities });
    if (path === '/api/market/stocks') return json({ stocks });
    if (path === '/api/market/financials') return json(financials.financials);
    if (path === '/api/market/ratios') return json(financials.ratios);
    if (path === '/api/market/trade-stats') return json({ ok: true, stats: {} });
    if (path === '/api/market/multiples') return json({ ok: true, items: [] });
    if (path === '/api/auth/me') return json({user:{id:7,email:'reader@example.test'}});
    return json({ ok: true });
  });
  await page.goto('/market');
  const rows = page.locator('.market-table tbody tr');
  await expect(rows).toHaveCount(stocks.length);
  return rows;
}

test('Q3 ROCE uses insurer filings and explains TGPG non-positive capital without stale Q2', async ({ page }) => {
  const rows = await openBoard(page, ['roce'], 'light', 'tests/fixtures/roce_q3_filings.json');
  for (const row of await rows.all()) {
    await expect(row.locator('.fin-cell-period')).toContainText('2026Q3');
    await expect(row).not.toContainText('2026Q2');
  }
  const tgpg = rows.filter({ has: page.getByText('TGPG', { exact: true }) });
  await expect(tgpg).toContainText('Капитал ≤ 0');
  await expect(tgpg.locator('[title*="ROCE"]')).toHaveAttribute('title', /Активы.*обязательств/i);
  const insurer = rows.filter({ has: page.getByText('KFSK', { exact: true }) });
  await expect(insurer).toContainText(/0[,.]04/);
  const [download] = await Promise.all([
    page.waitForEvent('download'), page.getByRole('button', { name: /Экспорт CSV/ }).click(),
  ]);
  const csv = await readDownload(download);
  expect(csv).toContain('Капитал ≤ 0');
  expect(csv).not.toContain('2026Q2');
  const [header, tgpgExport] = ['Тикер', 'TGPG'].map(start => csvRows(csv).find(([first]) => first === start));
  expect(tgpgExport[header.indexOf('ROCE')]).toBe('');
  expect(tgpgExport[header.indexOf('Примечание')]).toMatch(/^ROCE: .*Капитал ≤ 0.*ROCE не рассчитывается/);
  expect(tgpgExport[header.indexOf('Расчёт')]).toBe('');
  // The same words in the table, a press away on a phone too.
  await tgpg.locator('.figure-info').click();
  await expect(page.getByRole('tooltip')).toContainText('ROCE не рассчитывается');
  await expect(page.locator('.security-drawer')).toHaveCount(0);
});

test('ordinary and preferred shares show the latest issuer filing with their own prices', async ({ page }) => {
  const rows = await openBoard(page, ['finRevenue', 'finCash']);
  for (const ticker of ['UZTL', 'UZTLP']) {
    const row = rows.filter({ has: page.getByText(ticker, { exact: true }) });
    await expect(row).toContainText('2026 Q3');
    await expect(row).not.toContainText('2026 Q2');
    await expect(row).toContainText(/8[,.]8\s*трлн/);
    await expect(row).toContainText(/4[,.]5\s*млрд/);
    await expect(row).toContainText(ticker === 'UZTL' ? /20\s*980/ : /12\s*680/);
  }
});

test('EQQU ROCE and liquidity keep Q3 after daily collector delivery, including CSV', async ({ page }) => {
  const rows = await openBoard(page, ['assetTurnover', 'roce', 'currentRatio', 'quickRatio'], 'light',
    'tests/fixtures/roce_q3_filings.json', true);
  const eqqu = rows.filter({ has: page.getByText('EQQU', { exact: true }) });
  await expect(eqqu.locator('.fin-cell-period')).toHaveText(Array(4).fill(/2026Q3/));
  await expect(eqqu).not.toContainText('2026Q2');
  await expect(eqqu).toContainText(/0[,.]25/);
  const [download] = await Promise.all([
    page.waitForEvent('download'), page.getByRole('button', { name: /Экспорт CSV/ }).click(),
  ]);
  const csv = await readDownload(download);
  const line = csv.split(/\r?\n/).find(line => line.startsWith('EQQU;'));
  expect(line).toContain('0,25');
  expect(csv).not.toContain('EQQU ·');
  const calculations = csvRows(line)[0].at(-1).split(' | ');
  expect(calculations).toHaveLength(4);
  for (const basis of calculations) {
    expect(basis).toContain('2026Q3');
    expect(basis).not.toContain('2026Q2');
  }
});

for (const theme of ['light', 'dark']) test(`issuer coefficients have no help markers beside values (${theme})`, async ({ page }, testInfo) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const columns = ['currentRatio', 'quickRatio', 'debtAssets', 'assetTurnover', 'roce'];
  const rows = await openBoard(page, columns, theme);
  for (const ticker of ['UZTL', 'UZTLP']) {
    const row = rows.filter({ has: page.getByText(ticker, { exact: true }) });
    await expect(row).toContainText(/0[,.]78/);
    await expect(row).toContainText(/0[,.]55/);
    await expect(row).toContainText(/75[,.]7%/);
    await expect(row).toContainText(/0[,.]65/);
    await expect(row).toContainText(/0[,.]18/);
    await expect(row.locator('.fin-cell-period')).toHaveCount(5);
    for (const cell of await row.locator('.fin-cell-period').all()) await expect(cell).toContainText('2026Q3');
    await expect(row).toContainText('год.');
    await expect(row.locator('.term-info-btn')).toHaveCount(0);
    await expect(row).not.toContainText('!');
  }
  for (const column of columns) {
    await expect(page.locator(`.market-table th[data-sort-key="${column}"] .term-info-btn`)).toHaveCount(1);
  }
  const [download] = await Promise.all([
    page.waitForEvent('download'), page.getByRole('button', { name: /Экспорт CSV/ }).click(),
  ]);
  const csv = await readDownload(download);
  expect(csv).toContain('2026Q3');
  expect(csv).toContain('× 12 / 9');
  expect(csv).toContain('Операционная прибыль / (Активы - Текущие обязательства)');
  expect(csv).toContain('тыс. сум');
  await rows.first().locator('td').last().scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath('coefficients-desktop.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(rows.locator('.term-info-btn')).toHaveCount(0);
  const marker = page.locator('.market-table th[data-sort-key="roce"] .term-info-btn');
  await marker.scrollIntoViewIfNeeded();
  await marker.click();
  const tip = page.getByRole('tooltip');
  await expect(tip).toBeVisible();
  await expect(tip).toHaveCSS('opacity', '1');
  const box = await tip.boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  await page.keyboard.press('Escape');
  await expect(tip).toBeHidden();
  await page.screenshot({ path: testInfo.outputPath('coefficients-mobile.png'), animations: 'disabled' });
  expect(errors).toEqual([]);
});

test('turnover and ROCE stand on the unified twelve months, with an old report marked', async ({ page }) => {
  const end = '2026-09-30', base = { kind: 'ttm', year: 2026, end };
  const record = old => ({ kind: 'industry', end, base, old, old_balance: old, flows: { rev: 11500019, op: 2021482 }, average: { A: 15806454 },
    metrics: { at: { value: 0.7276, status: old ? 'old_report' : 'ok', marks: old ? ['old_report'] : [] } } });
  const rows = await openBoard(page, ['assetTurnover', 'roce'], 'light', undefined, false, { UZTL: record(false), UZTLP: record(true) });
  const [fresh, old] = [rows.filter({ hasText: 'обыкновенный' }), rows.filter({ hasText: 'привилегированный' })];
  await expect(fresh).toContainText(/0[,.]73/);
  for (const key of ['assetTurnover', 'roce']) {
    const column = await page.locator('.market-table thead th').evaluateAll((all, k) => all.findIndex(th => th.dataset.sortKey === k), key);
    const cell = fresh.locator('td').nth(column);
    await expect(cell.locator('.fin-cell-period')).toHaveText('2026Q3');
    await expect(cell).toHaveAttribute('title', /12 мес\. до сентября 2026/);
  }
  await expect(fresh).not.toContainText('12 мес. до');
  await expect(fresh).not.toContainText('Старый отчёт');
  await expect(old).toContainText('Старый отчёт');
});

test('a bank shows no gross profit, on screen, in the order and in the file', async ({ page }) => {
  const rows = await openBoard(page, ['finGross', 'finNet'], 'light', 'tests/fixtures/bank_gross_profit.json');
  const row = ticker => rows.filter({ has: page.getByText(ticker, { exact: true }) });
  const column = await page.locator('.market-table thead th').evaluateAll(all => all.findIndex(th => th.dataset.sortKey === 'finGross'));
  const gross = ticker => row(ticker).locator('td').nth(column);
  for (const ticker of ['HMKB', 'HMKBP']) {
    await expect(gross(ticker)).toHaveText('н/п');
    await expect(gross(ticker).locator('[title]')).toHaveAttribute('title', /банк.*валовой прибыли/i);
    await expect(row(ticker).locator('td').nth(column + 1)).toContainText(/1[,.]5\s*трлн/);
  }
  await expect(gross('UZTL')).toContainText(/3[,.]5\s*трлн/);
  await expect(gross('UZTL')).toContainText('2026 Q3');

  const header = page.locator('.market-table th[data-sort-key="finGross"]');
  for (const order of ['descending', 'ascending']) {
    for (let i = 0; i < 3 && await header.getAttribute('aria-sort') !== order; i += 1) await header.click({ position: { x: 4, y: 4 } });
    await expect(header).toHaveAttribute('aria-sort', order);
    await expect(rows.first()).toContainText('UZTL');
  }

  const [download] = await Promise.all([
    page.waitForEvent('download'), page.getByRole('button', { name: /Экспорт CSV/ }).click(),
  ]);
  const lines = (await readDownload(download)).split(/\r?\n/);
  const at = lines.find(line => line.startsWith('Тикер;')).split(';').indexOf('Валовая прибыль');
  const cell = ticker => lines.find(line => line.startsWith(`${ticker};`)).split(';')[at];
  expect([cell('HMKB'), cell('HMKBP'), cell('UZTL')]).toEqual(['', '', '3543961536000']);

  await header.locator('.term-info-btn').click();
  const tip = page.getByRole('tooltip');
  await expect(tip).toContainText('банк');
  await expect(tip).toContainText('«н/п»');
  await expect(tip).not.toContainText('финансовых компаний');
});

for (const theme of ['light', 'dark']) test(`a bank's top line is its total income on the board, in its order and in the file (${theme})`, async ({ page }, testInfo) => {
  const rows = await openBoard(page, ['change', 'volume', 'finRevenue', 'finGross', 'finNet', 'finLiab', 'mktCap', 'pe', 'pb'], theme, 'tests/fixtures/market_bank_total_income.json');
  const of = ticker => rows.filter({ has: page.getByText(ticker, { exact: true }) });
  for (const ticker of ['HMKB', 'HMKBP']) {
    await expect(of(ticker)).toContainText(/9(,0)?\s*трлн/);
    await expect(of(ticker)).toContainText('2026 Q3 · 9 мес.');
    await expect(of(ticker)).toContainText('совокупный доход');
    await expect(of(ticker).locator('td[title*="1л + 4е"]')).toHaveCount(1);
    await expect(of(ticker)).not.toContainText(/4[,.]6\d*\s*трлн/);
    await expect(of(ticker)).toContainText('н/п');
  }
  await expect(of('UZTL')).toContainText(/8[,.]8\s*трлн/);
  await expect(of('UZTL')).not.toContainText('совокупный доход');
  await expect(of('MCBA')).not.toContainText(/4[,.]2\d*\s*трлн/);
  await expect(of('MCBA').locator('td[title*="4е"]')).toHaveText('—');

  // By interest income alone both classes of HMKB stood below UZTL.
  await page.locator('.market-table th[data-sort-key="finRevenue"] .market-th-label').click();
  const order = async () => (await rows.allInnerTexts()).map(text => /HMKBP|HMKB|UZTL|MCBA/.exec(text)[0]);
  await expect.poll(async () => (await order()).indexOf('UZTL')).toBe(2);
  expect((await order()).at(-1)).toBe('MCBA');

  const [download] = await Promise.all([
    page.waitForEvent('download'), page.getByRole('button', { name: /Экспорт CSV/ }).click(),
  ]);
  const lines = (await readDownload(download)).split(/\r?\n/);
  const cells = ticker => lines.find(line => line.startsWith(`${ticker};`)).split(';');
  for (const ticker of ['HMKB', 'HMKBP']) expect(cells(ticker)).toContain('8963059614000');
  expect(cells('MCBA')).not.toContain('4236207000000');
  expect(lines.some(line => /совокупный доход/.test(line))).toBe(true);
  const top = of('HMKB').locator('td[title*="1л + 4е"]');
  await of('MCBA').scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath(`bank-total-${theme}.png`) });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  // Past the pinned ticker column, where a phone reader scrolls to.
  await top.evaluate(cell => {
    cell.scrollIntoView({ block: 'center' });
    let box = cell.parentElement;
    while (box.scrollWidth <= box.clientWidth + 1 || !/auto|scroll/.test(getComputedStyle(box).overflowX)) box = box.parentElement;
    box.scrollLeft += cell.getBoundingClientRect().right - box.getBoundingClientRect().right;
  });
  await expect.poll(() => top.locator('strong').evaluate(figure => {
    const at = figure.getBoundingClientRect();
    return figure.contains(document.elementFromPoint(at.x + at.width / 2, at.y + at.height / 2));
  })).toBe(true);
  await page.screenshot({ path: testInfo.outputPath(`bank-total-${theme}-390.png`), animations: 'disabled' });
});
