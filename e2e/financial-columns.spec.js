import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import {filedBalance} from '../tests/fixtures/financial_columns/nsbu-balance.js';

const fixture = JSON.parse(readFileSync('e2e/fixtures/financial-columns.json', 'utf8'));
const templateFixture = JSON.parse(readFileSync('e2e/fixtures/financial-columns-template.json', 'utf8'));
const original = JSON.parse(readFileSync('tests/fixtures/openinfo/iptb_2026q3_complete_rows.json', 'utf8'));
const hmkbFixture = JSON.parse(readFileSync('e2e/fixtures/hmkb-overview.json', 'utf8'));
const hmkbLabels = JSON.parse(readFileSync('tests/fixtures/financial_columns/hmkb_overview_labels.json', 'utf8'));
const recentReports = JSON.parse(readFileSync('e2e/fixtures/hmkb-recent-reports.json', 'utf8'));

const publishedRatioCopy = {
  ru: {tab:'Коэффициенты',title:'Коэффициенты из отчётов компании',metric:'Показатель',roe:'Рентабельность капитала (ROE)',roa:'Рентабельность активов (ROA)',liquidity:'Текущая ликвидность',clear:'Сбросить поиск',empty:'Показатели не найдены'},
  uz: {tab:'Koeffitsiyentlar',title:'Kompaniya hisobotlaridagi koeffitsiyentlar',metric:'Ko‘rsatkich',roe:'Kapital rentabelligi (ROE)',roa:'Aktivlar rentabelligi (ROA)',liquidity:'Joriy likvidlik',clear:'Qidiruvni tozalash',empty:'Ko‘rsatkichlar topilmadi'},
  en: {tab:'Ratios',title:'Ratios reported by the company',metric:'Metric',roe:'Return on equity (ROE)',roa:'Return on assets (ROA)',liquidity:'Current Ratio',clear:'Clear search',empty:'No indicators found'},
};

test('ABKZ annual gross margin uses the filed profit and revenue in the Ratios tab', async ({page}) => {
  const reports = JSON.parse(readFileSync('e2e/fixtures/abkz-income-statement.json', 'utf8'));
  const components = ['gross_profit', 'revenue'].map(metric => {
    const row = reports.rows.find(r => r.metric_id === metric);
    return {...row.cells['2025'], source_code:row.source_code, raw_label:row.label,
      period_start:'2025-01-01', period_end:'2025-12-31'};
  });
  reports.ratios = [{id:'ratio:gross_margin', metric_id:'gross_margin', kind:'ratio',
    source_form:'RAT', label:'Gross margin', unit:'percent', cells:{'2025':{
      value:'19.90758959033495965188690326', quality:'valid', basis:'annual', annualized:false,
      period_start:'2025-01-01', period_end:'2025-12-31', formula:'gross_profit / revenue × 100', components,
    }}}];
  await setup(page, {ticker:'ABKZ', reports});
  const terminal = page.getByTestId('financial-columns');
  await terminal.getByRole('tab', {name:'Ratios', exact:true}).click();
  const value = terminal.locator('tr[data-metric="gross_margin"] td').nth(1).getByRole('button');
  await expect(value).toHaveText('19.91');
  await value.click();
  await expect(page.getByRole('dialog')).toContainText('gross_profit / revenue');
});

test('Form 1 shows asset components above every filed row on mobile', async ({page}) => {
  const definitions = [
    ['012', 'ppe', 30], ['022', 'intangibles', 0], ['030', 'long_term_investments', 30],
    ['050', 'investments_subsidiaries', 20], ['130', 'noncurrent_assets', 60],
    ['140', 'inventory', 35], ['320', 'cash', 5], ['381', null, null],
    ['390', 'current_assets', 40], ['400', 'total_assets', 100],
    ['480', 'total_equity', 20], ['770', 'total_liabilities', 80],
  ];
  const chart_rows = definitions.map(([source_code, metric_id, value]) => ({
    id: `F1:${source_code}`, source_form: 'F1', source_code, metric_id, label: metric_id || 'Unmapped filed row',
    kind: 'stock', unit: 'UZS_thousand', cells: {
      '2025': {value, quality: value == null ? 'missing' : 'valid', period_end: '2025-12-31',
        currency: 'UZS', unit_scale: '1000', source_version: 'filed-form-1'},
    },
  }));
  const reports = {ok: true, presentation: 'template', ticker: 'TEST', issuer_id: 'test-issuer',
    scope: 'separate', standard: 'NSBU', chart_rows,
    rows: chart_rows.filter(row => ['total_assets', 'ppe', 'cash'].includes(row.metric_id)),
    columns: [{key: '2025', label: '2025', end: '2025-12-31', basis: 'annual'}]};
  await page.setViewportSize({width: 390, height: 844});
  await setup(page, {ticker: 'TEST', func: 'BS', reports});
  const terminal = page.getByTestId('financial-columns');
  await terminal.getByRole('button', {name: 'Chart', exact: true}).click();
  const balance = terminal.getByRole('region', {name: 'Balance composition'});
  const assets = balance.locator('[data-balance-chart="assets"]');
  await expect(assets.locator('[data-pie-slice="long_term_investments"]')).toHaveAttribute('aria-label', /30%/);
  await expect(assets.locator('[data-pie-slice="inventory"]')).toHaveAttribute('aria-label', /35%/);
  await expect(assets.locator('[data-pie-slice="noncurrent_assets"], [data-pie-slice="investments_subsidiaries"]')).toHaveCount(0);
  await revealBalanceDetails(balance);
  const table = balance.getByRole('table', {name: 'All statement rows'});
  await expect(table.locator('tbody tr')).toHaveCount(chart_rows.length);
  await expect(table.locator('[data-statement-row="F1:050"] td')).toContainText('20');
  await expect(table.locator('[data-statement-row="F1:022"] td')).toContainText('0');
  await expect(table.locator('[data-statement-row="F1:381"] td')).toContainText('—');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
});

for (const ticker of ['UZAL', 'UZTL', 'KFSK']) test(`${ticker} shows balance pies and every filed row on mobile`, async ({page}, testInfo) => {
  const reports = filedBalance(ticker);
  await page.setViewportSize({width: 390, height: 844});
  await setup(page, {ticker, func: 'BS', reports});
  const terminal = page.getByTestId('financial-columns');
  await terminal.getByRole('button', {name: 'Chart', exact: true}).click();
  const balance = terminal.getByRole('region', {name: 'Balance composition'});
  await expect(balance.getByRole('img')).toHaveCount(3);
  await revealBalanceDetails(balance);
  const table = balance.getByRole('table', {name: 'All statement rows'});
  await expect(table.locator('tbody tr')).toHaveCount(reports.chart_rows.length);
  for (const row of reports.chart_rows) {
    await expect(table.locator(`[data-statement-row="${row.id}"] th`)).toContainText(row.label);
  }
  const equity = balance.locator('[data-balance-chart="equity"]');
  await expect(equity.getByRole('heading', {name: 'Sources of equity', exact: true})).toBeVisible();
  await expect(equity.locator('[data-balance-value]')).toHaveCount(7);
  const shareCapital = reports.rows.find(row => row.metric_id === 'share_capital').cells['2025'].value;
  await expect(equity.locator('[data-pie-slice="share_capital"]')).toHaveAttribute('aria-label',
    new RegExp(new Intl.NumberFormat('en-US', {maximumFractionDigits: 2}).format(shareCapital)));
  await expect(equity.locator('[data-pie-slice="total_equity"]')).toHaveCount(0);
  await expect(equity.locator('[data-balance-value="treasury_shares"]')).toContainText('0');
  await equity.locator('[data-pie-slice="share_capital"]').focus();
  await expect(equity.getByRole('status')).toContainText('%');
  await equity.locator('[data-balance-value="reserve_capital"] button').click();
  await expect(equity.getByRole('status')).toContainText('Reserve capital');
  await equity.screenshot({path: testInfo.outputPath('equity-mobile.png')});
  if (ticker === 'KFSK') {
    const funding = balance.locator('[data-balance-chart="funding"]');
    await expect(funding.locator('[data-pie-slice="insurance_reserves_net"]')).toHaveAttribute('aria-label', /259,436,970.5/);
    await expect(funding.locator('[data-pie-slice="nonreserve_liabilities"]')).toHaveAttribute('aria-label', /126,355,416.5/);
    await expect(funding.locator('[data-pie-slice="insurance_reserves_gross"]')).toHaveCount(0);
    await expect(table.locator('[data-statement-row="INSURANCE_BS:580"] td')).toContainText('728,597,206.3');
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  await balance.screenshot({path: testInfo.outputPath('issuer-balance.png')});
  if (ticker === 'KFSK') {
    await page.setViewportSize({width: 1440, height: 1000});
    await equity.screenshot({path: testInfo.outputPath('equity-desktop.png')});
    for (const details of await balance.locator('details').all()) await details.locator(':scope > summary').click();
    await expect(balance.locator('details[open]')).toHaveCount(0);
    const tops = await balance.getByRole('img').evaluateAll(images => images.map(image => image.getBoundingClientRect().top));
    expect(Math.max(...tops) - Math.min(...tops)).toBeLessThan(1);
    await balance.screenshot({path: testInfo.outputPath('balance-desktop-compact.png')});
  }
});

for (const width of [1440, 390]) test(`balance tolerance and warnings follow the selected filing at ${width}px`, async ({page}, testInfo) => {
  const reports = filedBalance('UZTL');
  reports.ticker = 'DEMO';
  // The 2025 filing is untouched. The adjacent periods exercise both sides of the cutoff.
  const synthetic = [
    ['2024', '2024', '2024-12-31', 'annual', {
      total_assets: 12700, noncurrent_assets: 10000.25, current_assets: 2720, ppe: 10000.25, inventory: 2720,
      total_liabilities: 5700, total_equity: 6000, share_capital: 6020.01,
    }],
    ['2026-09-30', '2026 · 9M', '2026-09-30', 'ytd', {
      total_assets: 13900000000.25, noncurrent_assets: 10000000000.25, current_assets: 3900001020,
      total_liabilities: 7300000000, total_equity: 6599999000.125,
    }],
  ];
  for (const [key, label, end, basis, amounts] of synthetic) {
    reports.columns.push({key, label, end, basis});
    for (const row of reports.chart_rows) {
      const value = amounts[row.metric_id] ?? 0;
      row.cells[key] = {...row.cells['2025'], period_end: end, quality: 'valid', value, raw_value: value,
        source_url: null, source_version: `fixture-${key}`};
    }
  }
  reports.columns.sort((a, b) => a.end.localeCompare(b.end));
  await page.setViewportSize({width, height: 950});
  await setup(page, {ticker: 'DEMO', func: 'BS', lang: 'ru', reports, theme: 'dark'});
  const terminal = page.getByTestId('financial-columns');
  await terminal.getByRole('button', {name: 'График', exact: true}).click();
  const balance = terminal.getByRole('region', {name: 'Структура баланса'});
  const periods = balance.getByRole('group', {name: 'Отчётный период'});
  const assets = balance.locator('[data-balance-chart="assets"]');
  const funding = balance.locator('[data-balance-chart="funding"]');
  const equity = balance.locator('[data-balance-chart="equity"]');
  const stats = terminal.locator('.fc-stats');
  const statsAssets = stats.locator('div').filter({hasText: 'Активы'});

  await expect(periods.getByRole('button', {name: '2026 · 9M', exact: true})).toHaveAttribute('aria-pressed', 'true');
  await periods.getByRole('button', {name: '2024', exact: true}).click();
  await expect(statsAssets).toContainText('12 700');
  await expect(statsAssets).toContainText('2024 · тыс. UZS');
  for (const [panel, total] of [[assets, '12 700'], [funding, '12 700'], [equity, '6 000']]) {
    await expect(panel.getByRole('img')).toBeVisible();
    await expect(panel.locator('.fc-balance-total')).toHaveText(`${total} тыс. UZS`);
    await expect(panel.locator('.fc-balance-unavailable')).toHaveCount(0);
  }
  await expect(equity.locator('[data-pie-slice="share_capital"]')).toHaveAttribute('aria-label', /6\s020,01/);
  await expect(funding.locator('[data-pie-slice="total_equity"]')).toHaveAttribute('aria-label', /51,28%/);
  await balance.screenshot({path: testInfo.outputPath('balance-within-tolerance.png')});

  await periods.getByRole('button', {name: '2026 · 9M', exact: true}).click();
  await expect(funding.getByRole('img')).toHaveCount(0);
  const fundingWarning = funding.getByRole('status');
  await expect(fundingWarning).toContainText('Обязательства и капитал не сходятся с итогом активов.');
  await expect(fundingWarning).toContainText('DEMO · 2026 · 9M');
  for (const line of ['Обязательства · F1 770', 'Капитал · F1 480', 'Итог активов · F1 400'])
    await expect(fundingWarning).toContainText(line);
  await expect(fundingWarning).toContainText('7 300 000 000 + 6 599 999 000,125 = 13 899 999 000,125 тыс. UZS');
  await expect(fundingWarning).toContainText('13 899 999 000,125 − 13 900 000 000,25 = −1 000,125 тыс. UZS');
  await funding.screenshot({path: testInfo.outputPath('fixture-funding-warning.png')});

  await expect(assets.getByRole('img')).toHaveCount(0);
  const assetWarning = assets.getByRole('status');
  await expect(assetWarning).toContainText('Разделы активов не сходятся с итогом активов.');
  await expect(assetWarning).toContainText('DEMO · 2026 · 9M');
  for (const line of ['Долгосрочные активы · F1 130', 'Текущие активы · F1 390', 'Итог активов · F1 400'])
    await expect(assetWarning).toContainText(line);
  await expect(assetWarning).toContainText('10 000 000 000,25 + 3 900 001 020 = 13 900 001 020,25 тыс. UZS');
  await expect(assetWarning).toContainText('13 900 001 020,25 − 13 900 000 000,25 = +1 020 тыс. UZS');
  await assets.screenshot({path: testInfo.outputPath('fixture-assets-warning.png')});
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);

  await periods.getByRole('button', {name: '2025', exact: true}).click();
  await expect(balance.getByRole('img')).toHaveCount(3);
  await expect(balance.locator('.fc-balance-unavailable')).toHaveCount(0);
});

test('a non-admin cannot open balance charts through the catalog', async ({page}) => {
  const requests = [];
  page.on('request', request => {
    if (new URL(request.url()).pathname.endsWith('/financials/columns')) requests.push(request.url());
  });
  await setup(page, {ticker: 'HMKB', func: 'BS', reports: recentReports, isAdmin: false});
  await expect(page.getByRole('heading', {name: 'Administrators only'})).toBeVisible();
  await expect(page.getByTestId('financial-columns')).toHaveCount(0);
  expect(requests).toEqual([]);
});

async function revealBalanceDetails(balance) {
  for (const details of await balance.locator('details').all()) {
    if (await details.getAttribute('open') === null) await details.locator(':scope > summary').click();
  }
}

async function setup(page, { fail = false, theme = 'light', lang = 'en', func = 'PL', ticker = 'IPTB', reports, isAdmin = true } = {}) {
  await page.addInitScript(theme => localStorage.setItem('uz_stock_analyzer_theme', theme), theme);
  await page.addInitScript(lang => {
    sessionStorage.setItem('uz_sponsor_seen', '1');
    localStorage.setItem('uz_stock_analyzer_language', lang);
    localStorage.setItem('uz_stock_analyzer_token', 'columns-admin');
  }, lang);
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url()), path = url.pathname;
    const json = value => route.fulfill({ json: value });
    if (path === '/api/auth/me') return json({ user: { id: 1, is_admin: isAdmin } });
    if (path === '/api/catalog/companies') return json({ ok: true, total: 1, companies: [{ ticker, company_name: ticker === 'HMKB' ? 'Hamkorbank' : 'Ipoteka bank', sector: 'finance' }] });
    if (path === `/api/catalog/index/${ticker}`) return json({ ok: true, company_name: ticker === 'HMKB' ? 'Hamkorbank' : 'Ipoteka bank', availability: { NSBU: { annual: [{ year: 2025 }], quarter: [{ year: 2026, quarter: 3 }] } } });
    if (path.endsWith('/financials/columns')) {
      if (fail) return route.fulfill({ status: 503, json: { detail: 'Source temporarily unavailable' } });
      const data = (typeof reports === 'function' ? reports(url) : reports) || (ticker === 'HMKB' ? hmkbFixture : (url.searchParams.get('view') === 'template' ? templateFixture : fixture)[url.searchParams.get('freq') || 'annual']);
      if (url.searchParams.get('form') === 'MSFO') return json({ ...data, presentation:'investor',statements:{pl:[],bs:[],cf:[],equity:[]},standard: 'MSFO', rows: [], overview_rows: [], ratios: [], source_forms: [], coverage: { complete: false, notes: 'missing', issues: ['NOTES_MISSING'] } });
      return route.fulfill({ headers: {'Cache-Control':'public, max-age=300'}, json: { ...data,
        source_forms: url.searchParams.get('include_sources') === 'false' ? [] : [{ period_end: '2026-09-30', documents: [original] }],
        ratios: url.searchParams.get('include_ratios') === 'false' ? [] : data.ratios,
        published_ratios: url.searchParams.get('include_ratios') === 'false' ? [] : data.published_ratios,
      } });
    }
    return json({ ok: true, companies_synced: 1, total_reports: 2, companies: [], rows: [], items: [], series: {}, periods: [], rates: [], availability: {} });
  });
  await page.goto(`/catalog?t=${ticker}&f=${func}`);
}

test('BIOK downloads the displayed table with periods, language and active filters', async ({page}) => {
  const biok = JSON.parse(readFileSync('tests/fixtures/financial_columns/biok_export_matrix.json', 'utf8'));
  await setup(page, {ticker:'BIOK', lang:'ru', reports:biok});
  const terminal = page.getByTestId('financial-columns');
  const excel = terminal.getByRole('link', {name:'XLSX', exact:true});
  await expect(excel).toHaveAttribute('href', /[?&]v=[^&]+/);
  await expect(excel).toHaveAttribute('href', /layout=table/);
  await expect(excel).toHaveAttribute('href', /lang=ru/);
  await expect(excel).toHaveAttribute('href', /tab=summary/);
  await expect(excel).toHaveAttribute('href', /statement=income/);
  await terminal.getByRole('tab', {name:'Исходные строки форм', exact:true}).click();
  await terminal.getByRole('searchbox').fill('Расходы периода');
  await expect(terminal.locator('tr[data-metric="operating_expenses"]')).toHaveCount(1);
  const params = new URL(await excel.getAttribute('href'), 'http://localhost').searchParams;
  expect(params.get('query')).toBe('Расходы периода');
  expect(params.get('tab')).toBe('original');
  expect(params.get('from_year')).toBe('2020');
  let exportAuthorization;
  await page.route('**/api/company/BIOK/financials/columns.csv?**', route => {
    exportAuthorization = route.request().headers().authorization;
    return route.fulfill({
    contentType:'text/csv; charset=utf-8', headers:{'Content-Disposition':'attachment; filename="BIOK-NSBU-annual.csv"'},
    body:'\ufeffПоказатель;Код;Единица;2024;2025;2026 · 9M\r\nРасходы периода;040;тыс. UZS;-20714060;-18645393;-11675525\r\n',
  }); });

  const csv = terminal.getByRole('link', {name:'CSV', exact:true});
  await expect(csv).toHaveAttribute('download', '');
  const downloading = page.waitForEvent('download');
  await csv.click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe('BIOK-NSBU-annual.csv');
  expect(exportAuthorization).toMatch(/^Bearer /);
  expect(await download.failure()).toBeNull();
});

test('SUM workspace panels include the same year columns', async ({ page }) => {
  await setup(page, { func: 'SUM' });
  await page.getByRole('link', { name: 'Panels', exact: true }).click();
  const panel = page.locator('.terminal-work-panel').first();
  await expect(panel).toHaveAttribute('data-terminal-function', 'SUM');
  await expect(panel.getByTestId('financial-columns').locator('.fc-table thead')).toContainText('2025');
  await expect(panel.locator('tr[data-metric="interest_income"]')).toBeVisible();
  await expect(panel.locator('.terminal-summary')).toBeVisible();
  await expect(panel.locator('tr[data-metric="cash"]')).toHaveCount(0);
  await panel.getByLabel(/^Function/).selectOption('BS');
  await expect(panel.locator('tr[data-metric="cash"]')).toBeVisible();
  await expect(panel.locator('tr[data-metric="interest_income"]')).toHaveCount(0);
});

for (const fallback of [false, true]) test(`report panels expand and restore without losing state (fallback=${fallback})`, async ({ page }, testInfo) => {
  if (fallback) await page.addInitScript(() => {
    Element.prototype.requestFullscreen = () => Promise.reject(new Error('Fullscreen unavailable'));
  });
  await setup(page, { ticker: 'HMKB', func: 'SUM', theme: fallback ? 'light' : 'dark', reports: recentReports });
  await page.route('**/api/profile',route=>route.fulfill({json:{preferences:{terminal_layout:[{ticker:'HMKB',func:'SUM'}]}}}));
  await page.getByRole('link', { name: 'Panels', exact: true }).click();
  const panels = page.locator('.terminal-work-panel'), first = panels.first();
  await expect(panels).toHaveCount(1);
  const grid = await page.locator('.terminal-panel-grid').boundingBox();
  expect((await first.boundingBox()).width).toBeGreaterThan(grid.width - 2);
  await page.getByRole('button', { name: 'Add panel', exact: true }).click();
  await expect(panels).toHaveCount(2);
  const second = panels.nth(1);
  const search = second.getByRole('searchbox');
  await search.fill('процентных доходов');
  const assertExpanded = async () => {
    await expect(second).toHaveClass(/is-expanded/);
    const box = await second.boundingBox(), viewport = page.viewportSize();
    expect(Math.abs(box.width - viewport.width)).toBeLessThanOrEqual(1);
    expect(Math.abs(box.height - viewport.height)).toBeLessThanOrEqual(1);
    expect(Math.abs(box.x) + Math.abs(box.y)).toBeLessThanOrEqual(1);
    await expect(second.getByRole('button', { name: 'Restore', exact: true })).toBeInViewport();
    await expect(second.locator('.fc-table thead')).toContainText('2026 · 9M');
  };
  await second.getByRole('button', { name: 'Full screen', exact: true }).click();
  await assertExpanded();
  if (fallback) {
    await page.evaluate(() => {
      const overlay = document.createElement('aside');
      overlay.className = 'sponsor-overlay'; overlay.dataset.fullscreenTest = 'true';
      overlay.style.height = '390px'; overlay.textContent = 'Advertisement';
      document.body.append(overlay);
    });
    await expect(page.locator('[data-fullscreen-test]')).toBeHidden();
  }
  if (!fallback) await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(true);
  await second.locator('.fc-table tbody td').last().getByRole('button').click();
  await expect(page.getByRole('dialog', { name: 'Source passport' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Source passport' })).toHaveCount(0);
  await assertExpanded();
  await page.screenshot({ path: testInfo.outputPath(`panel-fullscreen-${fallback}.png`), animations: 'disabled' });
  await second.getByRole('button', { name: 'Restore', exact: true }).click();
  await expect(second).not.toHaveClass(/is-expanded/);
  if (fallback) await page.locator('[data-fullscreen-test]').evaluate(el => el.remove());
  await expect(search).toHaveValue('процентных доходов');
  await expect.poll(() => page.evaluate(() => document.fullscreenElement === null)).toBe(true);
  expect((await second.boundingBox()).width).toBeLessThan(grid.width * .6);
  if (!fallback) {
    await second.getByRole('button', { name: 'Full screen', exact: true }).click();
    await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(true);
    await page.evaluate(() => document.exitFullscreen());
    await expect(second).not.toHaveClass(/is-expanded/);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await second.getByRole('button', { name: 'Full screen', exact: true }).click();
  await assertExpanded();
  await page.screenshot({ path: testInfo.outputPath(`panel-fullscreen-${fallback}-mobile.png`), animations: 'disabled' });
  await page.keyboard.press('Escape');
  await expect(second).not.toHaveClass(/is-expanded/);
  await expect(search).toHaveValue('процентных доходов');
  expect(await page.evaluate(() => document.body.style.overflow)).not.toBe('hidden');
  await first.getByRole('button', { name: 'Full screen', exact: true }).click();
  await first.getByRole('button', { name: 'Remove panel', exact: true }).click();
  await expect(panels).toHaveCount(1);
  await expect(panels.first()).not.toHaveClass(/is-expanded/);
  expect(await page.evaluate(() => document.body.style.overflow)).not.toBe('hidden');
});

test('Form 2 detail rows verify reporting intervals, currency and numeric amounts', async ({page}) => {
  const reports = JSON.parse(readFileSync('e2e/fixtures/abkz-income-statement.json', 'utf8'));
  const end = '2026-09-30';
  const base = {quality: 'valid', period_start: '2026-01-01', period_end: end, currency: 'UZS', unit_scale: 1000};
  const fx = {currency: 'USD', as_of: end, effective_date: end, basis: 'period_end_presentation',
    source_url: 'https://cbu.uz/ru/arkhiv-kursov-valyut/json/all/2026-09-30/', rate: 12000};
  const cases = {
    unconverted: {...base, value: 11, raw_value: 11, currency: 'USD', unit_scale: 1},
    converted: {...base, value: 24, raw_value: 2, currency: 'USD', unit_scale: 1, fx},
    'wrong-scale': {...base, value: 52, raw_value: 52, unit_scale: 1},
    'filed-income-pair': {...base, value: '112957111', raw_value: [112957111, 0], source_form: 'F2', standard: 'NSBU'},
    'invalid-income-pair': {...base, value: 6, raw_value: [6, false], source_form: 'F2', standard: 'NSBU'},
    boolean: {...base, value: true}, array: {...base, value: []},
    blank: {...base, value: '  '}, zero: {...base, value: '0', raw_value: '0'},
    'missing-start': {...base, value: 15, period_start: undefined},
    'same-end-ytd': {...base, value: 120, raw_value: 120},
    'reported-quarter': {...base, value: 40, raw_value: 40, period_start: '2026-07-01', basis: 'reported_quarter'},
    'derived-quarter': {...base, value: 40, raw_value: 120, period_start: '2026-07-01', basis: 'quarter',
      components: [{...base, value: 120, raw_value: 120, coefficient: 1},
        {...base, value: 80, raw_value: 80, period_end: '2026-06-30', coefficient: -1}]},
  };
  reports.columns = [reports.columns.at(-1), {key: 'standalone', label: '2026 Q3', basis: 'quarter', end}];
  reports.chart_rows = Object.entries(cases).map(([id, cell]) => ({id, label: id, kind: 'flow', source_form: 'F2',
    unit: 'UZS_thousand', cells: {[end]: cell, standalone: cell}}));
  await setup(page, {ticker: 'ABKZ', reports});
  const terminal = page.getByTestId('financial-columns');
  await terminal.getByRole('button', {name: 'Chart', exact: true}).click();
  const table = terminal.getByRole('table', {name: 'All statement rows'});
  const amount = id => table.locator('[data-statement-row="' + id + '"]').getByRole('button');
  for (const id of ['unconverted','wrong-scale','invalid-income-pair','boolean','array','blank','missing-start',
    'reported-quarter','derived-quarter']) {
    await expect(amount(id)).toContainText('—');
  }
  await expect(amount('converted')).toHaveText('24');
  await expect(amount('zero')).toHaveText('0');
  await expect(amount('same-end-ytd')).toHaveText('120');
  await expect(amount('filed-income-pair')).toHaveText('112,957,111');
  await terminal.getByRole('button', {name: '2026 Q3', exact: true}).click();
  await expect(amount('same-end-ytd')).toContainText('—');
  await expect(amount('reported-quarter')).toHaveText('40');
  await expect(amount('derived-quarter')).toHaveText('40');
});

test('ABKZ overview shows only the income breakdown in chart mode', async ({page}, testInfo) => {
  const reports = JSON.parse(readFileSync('e2e/fixtures/abkz-income-statement.json', 'utf8'));
  reports.chart_rows = structuredClone([...reports.rows, ...reports.income_flow_rows]);
  // The table's reference projection omits filed finance details.
  await page.setViewportSize({width: 1440, height: 1050});
  await setup(page, {ticker: 'ABKZ', func: 'BS', reports, theme: 'dark'});
  await page.getByRole('button', {name: /PL Profit/}).click();
  const terminal = page.getByTestId('financial-columns');
  const breakdown = terminal.getByRole('region', {name: 'Revenue & expenses breakdown'});
  await expect(breakdown).toHaveCount(0);
  await terminal.getByRole('button', {name: 'Chart', exact: true}).click();

  const period = breakdown.getByRole('group', {name: 'Reporting period'});
  const diagram = breakdown.getByRole('img');
  await expect(period.getByRole('button', {name: '2026 · 9M', exact: true})).toHaveAttribute('aria-pressed', 'true');
  await expect(diagram).toContainText('Net income');
  await expect(diagram).toContainText('6.32');
  const statementRows = terminal.getByRole('table', {name: 'All statement rows'});
  await expect(statementRows).toBeVisible();
  await expect(statementRows.locator('tbody tr')).toHaveCount(reports.chart_rows.filter(row => row.kind === 'flow' && row.source_form !== 'DERIVED').length);
  await expect(statementRows.locator('[data-statement-row="F2:200"]')).toBeVisible();
  await expect(statementRows.getByRole('columnheader').last()).toHaveText('2026 · 9M');
  const search = terminal.getByRole('searchbox', {name: 'Search metrics'});
  await search.fill('QA_NO_MATCH_9472');
  await expect(statementRows.locator('[data-statement-row]')).toHaveCount(0);
  await expect(statementRows).toContainText('No matching rows');
  await expect(diagram).toBeVisible();
  await search.fill('валютных курсовых');
  await expect(statementRows.locator('[data-statement-row="F2:200"]')).toBeVisible();
  await expect(statementRows.locator('[data-statement-row]')).not.toHaveCount(reports.chart_rows.length);
  await period.getByRole('button', {name: '2024', exact: true}).click();
  await statementRows.locator('[data-statement-row="F2:200"] td button').click();
  await expect(page.getByRole('dialog', {name: 'Source passport'})).toBeVisible();
  // Review 21.12.2026, round 2: a passport says its source in the reader's
  // words, its period as the table's column names it.
  const passport = page.getByRole('dialog', {name: 'Source passport'});
  await expect(passport).toContainText('2024');
  await expect(passport).not.toContainText(/\bseparate\b|raw ×|unit_scale|Source version|T\d\d:\d\d/);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', {name: 'Source passport'})).toHaveCount(0);
  await expect(search).toHaveValue('валютных курсовых');
  await expect(statementRows.getByRole('columnheader').last()).toHaveText('2024');
  await period.getByRole('button', {name: '2026 · 9M', exact: true}).click();
  await search.clear();
  const grossProfit = diagram.locator('.fc-sankey-node').filter({has: page.getByText('Gross profit', {exact: true})});
  await grossProfit.locator('rect').hover();
  const tooltip = breakdown.getByRole('tooltip');
  await expect(tooltip).toContainText('2026 · 9M');
  await expect(tooltip).toContainText('17,826,767');
  await expect(tooltip).toContainText('15.78%');
  await diagram.locator('.fc-sankey-ribbon.is-inspected').first().hover();
  await expect(tooltip).toContainText('Gross profit');
  await period.getByRole('button', {name: '2025', exact: true}).click();
  await expect(statementRows.getByRole('columnheader').last()).toHaveText('2025');
  await expect(tooltip).toHaveCount(0);
  await expect(diagram).toContainText('142.43');
  await grossProfit.focus();
  await expect(tooltip).toContainText('2025');
  await expect(tooltip).toContainText('28,355,210');
  await expect(tooltip).toContainText('19.91%');
  await page.keyboard.press('Escape');
  await expect(tooltip).toHaveCount(0);
  await expect(diagram).toContainText('Cost of sales');
  await expect(diagram).toContainText('114.08');
  await expect(diagram).toContainText('Income tax');
  await expect(diagram).toContainText('8.70');
  await expect(diagram).toContainText('Foreign exchange expenses');
  await expect(diagram).not.toContainText('Unreconciled difference');
  const barHeight = async label => Number(await diagram.locator('g')
    .filter({has: page.getByText(label, {exact: true})}).locator('rect').getAttribute('height'));
  expect(await barHeight('Cost of sales') / await barHeight('Revenue')).toBeCloseTo(114078960 / 142434170, 6);
  await expect(terminal.locator('.fc-chart')).toHaveCount(0);
  await breakdown.screenshot({path: testInfo.outputPath('abkz-income-breakdown-desktop.png')});

  await page.setViewportSize({width: 390, height: 844});
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  const scroll = breakdown.getByRole('region', {name: 'Income flow diagram'});
  await scroll.focus();
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => scroll.evaluate(el => el.scrollLeft)).toBeGreaterThan(0);
  await breakdown.locator('summary').click();
  await expect(breakdown.locator('.fc-sankey-amounts').getByText('8,704,704', {exact: true})).toBeVisible();
  await breakdown.screenshot({path: testInfo.outputPath('abkz-income-breakdown-mobile.png')});

  // The tabs below the diagram replace its rows, not the diagram.
  await terminal.getByRole('tab', {name: 'Ratios', exact: true}).click();
  await expect(statementRows).toHaveCount(0);
  await expect(breakdown).toBeVisible();

  await page.setViewportSize({width: 1440, height: 1050});
  await page.getByRole('link', {name: 'Panels', exact: true}).click();
  const panel = page.locator('.terminal-work-panel').first();
  await panel.getByLabel(/^Function/).selectOption('PL');
  await panel.getByText('Report settings',{exact:true}).click();
  await panel.getByRole('button', {name: 'Chart', exact: true}).click();
  await expect(panel.getByRole('region', {name: 'Revenue & expenses breakdown'}).getByRole('img')).toBeVisible();
  await expect(panel.locator('.fc-chart')).toHaveCount(0);
});

for (const width of [1440, 390]) test(`AGMKP chart labels stay readable and missing annual data keeps the layout stable at ${width}px`, async ({page}, testInfo) => {
  await page.setViewportSize({width, height: 844});
  // OpenInfo filing 19164 contains the 2026 nine-month results. The annual
  // columns in the reported case have balance data but no income statement.
  const reports = {
    ok: true, presentation: 'template',
    columns: [
      {key: '2024', label: '2024', end: '2024-12-31', basis: 'annual'},
      {key: '2025', label: '2025', end: '2025-12-31', basis: 'annual'},
      {key: '2026-09-30', label: '2026 · 9M', end: '2026-09-30', basis: 'ytd'},
    ],
    rows: [
      ['010', 'revenue', '47110374792'], ['020', 'cost_of_sales', '-14967467124'],
      ['030', 'gross_profit', '32142907668'], ['050', 'selling_expense', '-88256073'],
      ['060', 'admin_expense', '-448680613'], ['070', 'other_operating_expense', '-7467730773'],
      ['090', 'other_operating_income', '159658840'], ['100', 'operating_income', '24297899049'],
      ['110', 'finance_income', '3643895287'], ['170', 'finance_cost', '-4118496303'],
      ['180', 'interest_expense', '-914007329'], ['200', 'fx_expense', '-2892131781'],
      ['210', 'other_finance_cost', '-312357193'], ['240', 'profit_before_tax', '23823298033'],
      ['250', 'income_tax', '-10116235222'], ['270', 'net_income', '13707062811.24'],
    ].map(([source_code, metric_id, value]) => ({
      id: `F2:${source_code}`, source_form: 'F2', source_code, metric_id,
      label: metric_id, kind: 'flow', unit: 'UZS_thousand',
      cells: {'2026-09-30': {value, quality: 'valid'}},
    })),
  };
  await setup(page, {ticker: 'AGMKP', reports, lang: 'ru'});
  const terminal = page.getByTestId('financial-columns');
  await terminal.getByRole('button', {name: 'График', exact: true}).click();
  const breakdown = terminal.getByRole('region', {name: 'Выручка и расходы'});
  const period = breakdown.getByRole('group', {name: 'Отчётный период'});
  const diagram = breakdown.getByRole('img');
  const recent = period.getByRole('button', {name: '2026 · 9M', exact: true});
  await expect(recent).toHaveAttribute('aria-pressed', 'true');
  await expect(diagram).toContainText(/13\s707,06/);
  await page.evaluate(() => document.fonts.ready.then(() => true));
  const collisions = await diagram.evaluate(svg => {
    const bounds = svg.getBoundingClientRect();
    const labels = [...svg.querySelectorAll('.fc-sankey-node text, .fc-sankey-label')].map(el => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const container = el.closest('foreignObject')?.getBoundingClientRect() || bounds;
      return {name: el.textContent, box: range.getBoundingClientRect(), container};
    });
    const problems = [];
    for (const [i, {name, box, container}] of labels.entries()) {
      if (box.left < container.left - 1 || box.right > container.right + 1 ||
          box.top < container.top - 1 || box.bottom > container.bottom + 1) {
        problems.push(`Clipped label: ${name}`);
      }
      for (const other of labels.slice(i + 1)) {
        const horizontalGap = Math.max(box.left, other.box.left) - Math.min(box.right, other.box.right);
        const verticalGap = Math.max(box.top, other.box.top) - Math.min(box.bottom, other.box.bottom);
        if (horizontalGap < 8 && verticalGap < 4) problems.push(`${name} / ${other.name}`);
      }
    }
    return problems;
  });
  expect(collisions).toEqual([]);
  const coveredLabels = await diagram.evaluate(svg => {
    const toSvg = svg.getScreenCTM().inverse();
    const ribbons = [...svg.querySelectorAll('.fc-sankey-ribbon')];
    return [...svg.querySelectorAll('.fc-sankey-label')].filter(label => {
      const range = document.createRange();
      range.selectNodeContents(label);
      return [...range.getClientRects()].some(rect => {
        for (let x = rect.left + 1; x < rect.right; x += 2) {
          for (let y = rect.top + 1; y < rect.bottom; y += 2) {
            const point = new DOMPoint(x, y).matrixTransform(toSvg);
            if (ribbons.some(ribbon => ribbon.isPointInFill(point))) return true;
          }
        }
        return false;
      });
    }).map(label => label.innerText);
  });
  expect(coveredLabels).toEqual([]);
  await breakdown.screenshot({path: testInfo.outputPath('agmkp-chart-labels.png')});
  await expect(terminal.locator('.fc-chart')).toHaveCount(0);
  const height = () => breakdown.evaluate(el => el.getBoundingClientRect().height);
  const initialHeight = await height();
  const annual = period.getByRole('button', {name: '2025', exact: true});
  await annual.click();
  await expect(annual).toBeFocused();
  await expect(breakdown.getByRole('status')).toContainText('не хватает отчётных данных');
  await expect(diagram).toHaveCount(0);
  expect(Math.abs(await height() - initialHeight)).toBeLessThanOrEqual(1);
  await expect(terminal.locator('.fc-chart')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  await breakdown.screenshot({path: testInfo.outputPath('agmkp-missing-annual.png')});
  await recent.click();
  await expect(diagram).toContainText(/13\s707,06/);
  expect(Math.abs(await height() - initialHeight)).toBeLessThanOrEqual(1);
});

test('income breakdown preserves a reported loss and shows unreconciled amounts to admins', async ({page}) => {
  const reports = JSON.parse(readFileSync('e2e/fixtures/abkz-income-statement.json', 'utf8'));
  const net = reports.rows.find(row => row.metric_id === 'net_income');
  net.cells['2025'] = {value: '-3000000', quality: 'warn'};
  net.cells['2026-09-30'] = {value: null, quality: 'blocked'};
  await setup(page, {ticker: 'ABKZ', reports});
  const terminal = page.getByTestId('financial-columns');
  await terminal.getByRole('button', {name: 'Chart', exact: true}).click();
  const breakdown = terminal.getByRole('region', {name: 'Revenue & expenses breakdown'});
  const period = breakdown.getByRole('group', {name: 'Reporting period'});
  await expect(period.getByRole('button', {name: '2025', exact: true})).toHaveAttribute('aria-pressed', 'true');
  await expect(breakdown.getByRole('img')).toContainText('Net loss');
  await expect(breakdown.getByRole('img')).toContainText('Unreconciled difference');
  await expect(breakdown.locator('.fc-sankey-note')).toContainText('An unreconciled difference');
  await breakdown.locator('summary').click();
  await expect(breakdown.locator('dt').filter({hasText: 'Unreconciled difference'}).first()).toBeVisible();
  await period.getByRole('button', {name: '2026 · 9M', exact: true}).click();
  await expect(breakdown.getByRole('status')).toContainText('Not enough reported figures');
  await expect(breakdown.getByRole('img')).toHaveCount(0);
});

