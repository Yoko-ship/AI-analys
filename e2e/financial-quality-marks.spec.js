import {test, expect} from '@playwright/test';

// ТЗ v2 §5: a doubtful figure keeps its number, marked «?» with the reason on
// hover, and no growth is formed to or from it. UZHM's 2025 revenue repeats
// 2024's to the sum — a filing copied forward.
const bn = 1e9;
const UZHM = {
  net_revenue: {money: true, unit: 'UZS', values: {2023: 118.32 * bn, 2024: 245.6 * bn, 2025: 245.6 * bn},
    warnings: {2025: 'REPEATED_VALUE'}},
  net_profit: {money: true, unit: 'UZS', values: {2023: 0.28 * bn, 2024: 6.92 * bn, 2025: 7.1 * bn}},
};

test('a repeated figure is marked «?» and gets no growth', async ({page}) => {
  await page.addInitScript(() => {
    localStorage.setItem('uz_stock_analyzer_token', 'member-documents');
    localStorage.setItem('uz_stock_analyzer_language', 'en');
    sessionStorage.setItem('uz_sponsor_seen', '1');
  });
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/auth/me') return route.fulfill({json: {user: {id: 7, email: 'reader@example.test'}}});
    if (url.pathname === '/api/company/UZHM/financials') {
      return route.fulfill({json: {ok: true, standard: 'NSBU', organization_type: 'industry',
        periods: ['2025', '2024', '2023'], series: UZHM}});
    }
    return route.fulfill({json: {ok: true, items: [], companies: [], securities: {}}});
  });
  await page.goto('/company/UZHM?tab=financials');
  await page.getByRole('button', {name: 'Table', exact: true}).click();
  const table = page.locator('.fin-table');
  const revenueRow = table.locator('tbody tr').filter({has: page.locator('th', {hasText: /^Revenue/})}).first();
  const mark = revenueRow.locator('.fin-doubt');
  await expect(mark).toHaveCount(1);
  await expect(mark).toHaveAttribute('title', /same as the previous period/i);
  const growthRow = revenueRow.locator('xpath=following-sibling::tr[1]');
  const growth = (await growthRow.locator('td').allInnerTexts()).map(s => s.trim());
  // Columns oldest → newest: 2023, 2024, 2025. 2024's growth is real; 2025's is not formed.
  expect(growth[2]).toBe('—');
  expect(growth[1]).not.toBe('—');
});

test('a blank cell explains its own line when its period has two notes', async ({page}) => {
  // DRBK 2021: demand and term deposits carry one sum (withheld as copied),
  // and savings deposits read a false nought — two notes for one year.
  await page.addInitScript(() => {
    localStorage.setItem('uz_stock_analyzer_token', 'member-documents');
    localStorage.setItem('uz_stock_analyzer_language', 'en');
    sessionStorage.setItem('uz_sponsor_seen', '1');
  });
  const money = values => ({money: true, unit: 'UZS', values});
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/auth/me') return route.fulfill({json: {user: {id: 7, email: 'reader@example.test'}}});
    if (url.pathname === '/api/company/DRBK/financials') {
      return route.fulfill({json: {ok: true, standard: 'NSBU', organization_type: 'bank', periods: ['2021', '2020'],
        series: {total_assets: money({2020: 1769e9, 2021: 2662e9}), demand_deposits: money({2020: 570e9}),
          savings_deposits: money({2020: 39e9}), term_deposits: money({2020: 337e9}), customer_funds: money({2020: 947e9, 2021: 1239e9})},
        data_gaps: [{period: '2021', code: 'FALSE_ZERO', fields: ['savings_deposits']},
                    {period: '2021', code: 'LINES_COPIED', fields: ['demand_deposits', 'term_deposits']}]}});
    }
    return route.fulfill({json: {ok: true, items: [], companies: [], securities: {}}});
  });
  await page.goto('/company/DRBK?tab=financials');
  await page.getByRole('button', {name: 'Table', exact: true}).click();
  await page.getByRole('button', {name: 'Balance Sheet', exact: true}).click();
  const cell = label => page.locator('.fin-table tbody tr').filter({has: page.locator('th', {hasText: label})}).first().locator('td').last();
  await expect(cell('Demand deposits')).toHaveAttribute('title', /copied/i);
  await expect(cell('Savings deposits')).not.toHaveAttribute('title', /copied/i);
});

test('notes name their line, merge repeated years and never print undefined', async ({page}) => {
  // Review 19.12.2026: AGBA listed one savings-deposit sentence per year
  // without naming the line; ALSM 2020's blank cells said «…за undefined».
  await page.addInitScript(() => {
    localStorage.setItem('uz_stock_analyzer_token', 'member-documents');
    localStorage.setItem('uz_stock_analyzer_language', 'en');
    sessionStorage.setItem('uz_sponsor_seen', '1');
  });
  const money = values => ({money: true, unit: 'UZS', values});
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/auth/me') return route.fulfill({json: {user: {id: 7, email: 'reader@example.test'}}});
    if (url.pathname === '/api/company/ALSM/financials') {
      return route.fulfill({json: {ok: true, standard: 'NSBU', organization_type: 'insurance', income_layout: 'insurance',
        periods: ['2024', '2023', '2022', '2021', '2020'],
        // A row on screen: the notes name only lines the table shows.
        series: {savings_deposits: money({2020: 3e9}), net_revenue: money({2020: 50e9, 2021: 60e9, 2022: 70e9, 2023: 80e9}),
          profit_before_tax: money({2021: 9e9, 2022: 8e9, 2023: 7e9}),
          net_profit: money({2020: 5e9, 2021: 6e9, 2022: 7e9, 2023: 8e9})},
        data_gaps: [{period: '2020', code: 'FROM_COMPARATIVE', source_year: 2021},
                    {period: '2021', code: 'FALSE_ZERO', fields: ['savings_deposits']},
                    {period: '2022', code: 'FALSE_ZERO', fields: ['savings_deposits']},
                    {period: '2023', code: 'FALSE_ZERO', fields: ['savings_deposits']},
                    // Round 2: an internal estimate has no row and no label, and a
                    // year whose note names another line too still joins its line.
                    {period: '2024', code: 'FALSE_ZERO', fields: ['earning_assets_estimate', 'savings_deposits']}]}});
    }
    return route.fulfill({json: {ok: true, items: [], companies: [], securities: {}}});
  });
  await page.goto('/company/ALSM?tab=financials');
  await page.getByRole('button', {name: 'Table', exact: true}).click();
  const blank = page.locator('.fin-table tbody tr').filter({has: page.locator('th', {hasText: 'Profit Before Tax'})}).first().locator('td').first();
  await expect(blank).toHaveText('—');
  await expect(blank).not.toHaveAttribute('title', /undefined|taken from/);
  const notes = page.locator('details.panel li');
  // Savings deposits are a balance line: their note is on the balance tab.
  await page.getByRole('button', {name: 'Balance Sheet', exact: true}).click();
  await expect(notes).toHaveCount(2);
  await expect(notes.filter({hasText: '2021, 2022, 2023, 2024'})).toContainText('Savings deposits');
  await expect(page.locator('details.panel')).not.toContainText('earning_assets_estimate');
  await expect(notes.filter({hasText: '2020'})).toContainText('2021 annual');
});

test('a balance whose sides disagree is blank with its reason; a settled year-end names its source', async ({page}) => {
  // BNGP 2018 (report 2708): «Всего по активу» 107.9 bn against 480 + 770 =
  // 109.9 bn. BIOK 2024 (report 5494) repeats 2023's assets; the year-end is
  // the opening of its 2025 quarterlies.
  await page.addInitScript(() => {
    localStorage.setItem('uz_stock_analyzer_token', 'member-documents');
    localStorage.setItem('uz_stock_analyzer_language', 'en');
    sessionStorage.setItem('uz_sponsor_seen', '1');
  });
  const money = values => ({money: true, unit: 'UZS', values});
  const fields = ['total_assets', 'total_equity', 'total_liabilities'];
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/auth/me') return route.fulfill({json: {user: {id: 7, email: 'reader@example.test'}}});
    if (url.pathname === '/api/company/BNGP/financials') {
      return route.fulfill({json: {ok: true, standard: 'NSBU', organization_type: 'industry', periods: ['2018', '2017'],
        series: {net_revenue: money({2017: 90e9, 2018: 95e9}), total_assets: money({2017: 190.14e9}),
          total_equity: money({2017: 117.04e9}), total_liabilities: money({2017: 73.1e9})},
        data_gaps: [{period: '2018', code: 'BALANCE_MISMATCH', fields, assets: 107.889e9, equity_and_liabilities: 109.854e9}]}});
    }
    if (url.pathname === '/api/company/BIOK/financials') {
      return route.fulfill({json: {ok: true, standard: 'NSBU', organization_type: 'industry', periods: ['2024', '2023'],
        series: {total_assets: money({2023: 94.8e9, 2024: 137.39e9}), total_equity: money({2023: 93.73e9, 2024: 111.18e9}),
          total_liabilities: money({2023: 1.07e9, 2024: 26.21e9})},
        data_gaps: [{period: '2024', code: 'ASSETS_FROM_NEXT_OPENING', fields: ['total_assets'], severity: 'info',
          filed_value: 94.8e9, source_periods: ['2025Q1', '2025Q3']}]}});
    }
    if (url.pathname === '/api/company/BIOK/financials/passport') {
      return route.fulfill({json: {ok: true, status: 'NEXT_OPENING', period: '2024', field: 'total_assets',
        value: 137.39e9, filed_value: 94.8e9, source_periods: ['2025Q1', '2025Q3'],
        filing_links: [{url: 'https://new-api.openinfo.uz/api/v2/reports/export-excel/?report_id=16816', period: '2025Q1', code: ''}]}});
    }
    return route.fulfill({json: {ok: true, items: [], companies: [], securities: {}}});
  });
  const row = label => page.locator('.fin-table tbody tr').filter({has: page.locator('th', {hasText: label})}).first();

  await page.goto('/company/BNGP?tab=financials');
  await page.getByRole('button', {name: 'Table', exact: true}).click();
  await page.getByRole('button', {name: 'Balance Sheet', exact: true}).click();
  const assets2018 = row('Total Assets').locator('td').last();
  await expect(assets2018).toHaveText('—');
  await expect(assets2018).toHaveAttribute('title', /Total assets \(107\.89 bn\) do not equal equity plus liabilities \(109\.85 bn\)/);
  await expect(page.locator('details.panel')).toContainText('2018');
  await expect(page.locator('details.panel')).not.toContainText('undefined');

  await page.goto('/company/BIOK?tab=financials');
  await page.getByRole('button', {name: 'Table', exact: true}).click();
  await page.getByRole('button', {name: 'Balance Sheet', exact: true}).click();
  await expect(row('Total Assets').locator('td').last()).not.toHaveText('—');
  const note = page.locator('details.panel li').filter({hasText: 'opening balance'});
  await expect(note).toContainText('(94.8 bn)');
  await expect(note).toContainText('the 3-month and 9-month 2025 filings');
  await expect(note).not.toContainText('undefined');
  // The value's passport names the opening, not the rejected filed cell.
  await row('Total Assets').locator('td').last().getByRole('button').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText("Next year's opening balance");
  await expect(dialog).toContainText('total assets of 94.8 bn');
  await expect(dialog).toContainText('Shown is 137.39 bn');
  // The link names its filing's period as the table does.
  await expect(dialog.getByRole('link')).toContainText('Q1\u00a02025');
  await expect(dialog).not.toContainText('2025Q1');
});

test('a repeated balance, a nought asset total and the lines of a replaced asset side say why they are blank', async ({page}) => {
  // IPKY's 2021 annual repeats its 2020 balance to the thousand; GRBK's 2024
  // annual states «Итого активов» 0; BIOK's 2024 cash belongs to the asset
  // side its next opening replaced.
  await page.addInitScript(() => {
    localStorage.setItem('uz_stock_analyzer_token', 'member-documents');
    localStorage.setItem('uz_stock_analyzer_language', 'en');
    sessionStorage.setItem('uz_sponsor_seen', '1');
  });
  const money = values => ({money: true, unit: 'UZS', values});
  const fields = ['total_assets', 'total_equity', 'total_liabilities'];
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/auth/me') return route.fulfill({json: {user: {id: 7, email: 'reader@example.test'}}});
    if (url.pathname === '/api/company/IPKY/financials') {
      return route.fulfill({json: {ok: true, standard: 'NSBU', organization_type: 'bank', periods: ['2021', '2020'],
        series: {total_assets: money({2020: 6956.69e9}), total_equity: money({2020: 1191.17e9}),
          total_liabilities: money({2020: 5765.51e9}), net_profit: money({2020: 251.19e9, 2021: 366.27e9})},
        data_gaps: [{period: '2021', code: 'BALANCE_REPEATED', source_period: '2020', fields}]}});
    }
    if (url.pathname === '/api/company/GRBK/financials') {
      return route.fulfill({json: {ok: true, standard: 'NSBU', organization_type: 'bank', periods: ['2024', '2022'],
        series: {total_assets: money({2022: 1583.66e9}), total_equity: money({2022: 285.21e9}),
          total_liabilities: money({2022: 1298.45e9}), net_profit: money({2022: 20e9, 2024: -64.34e9})},
        data_gaps: [{period: '2024', code: 'NO_ASSET_TOTAL', fields}]}});
    }
    if (url.pathname === '/api/company/BIOK/financials') {
      return route.fulfill({json: {ok: true, standard: 'NSBU', organization_type: 'industry', periods: ['2024', '2023'],
        series: {total_assets: money({2023: 94.8e9, 2024: 137.39e9}), total_equity: money({2023: 93.73e9, 2024: 111.18e9}),
          total_liabilities: money({2023: 1.07e9, 2024: 26.21e9}), cash: money({2023: 17.44e9})},
        data_gaps: [{period: '2024', code: 'ASSETS_FROM_NEXT_OPENING', fields: ['total_assets'], severity: 'info',
          filed_value: 94.8e9, source_periods: ['2025Q1', '2025Q3']},
          {period: '2024', code: 'ASSET_SIDE_REJECTED', fields: ['cash'], filed_value: 94.8e9}]}});
    }
    return route.fulfill({json: {ok: true, items: [], companies: [], securities: {}}});
  });
  const row = label => page.locator('.fin-table tbody tr').filter({has: page.locator('th', {hasText: label})}).first();
  const open = async ticker => {
    await page.goto(`/company/${ticker}?tab=financials`);
    await page.getByRole('button', {name: 'Table', exact: true}).click();
    await page.getByRole('button', {name: 'Balance Sheet', exact: true}).click();
  };

  await open('IPKY');
  const assets2021 = row('Total Assets').locator('td').last();
  await expect(assets2021).toHaveText('—');
  await expect(assets2021).toHaveAttribute('title', /identical to the 2020 balance sheet/);
  await expect(page.locator('details.panel')).not.toContainText('not been fully collected');

  await open('GRBK');
  const assets2024 = row('Total Assets').locator('td').last();
  await expect(assets2024).toHaveText('—');
  await expect(assets2024).toHaveAttribute('title', /total assets line is blank or zero/);

  await open('BIOK');
  const opening = page.locator('details.panel li').filter({hasText: "next year's opening balance"});
  await expect(opening).toContainText('(94.8 bn)');
  // Cash is no row of this table: the note on its withheld figure names a
  // line the reader cannot see, so it is not listed.
  await expect(page.locator('details.panel')).not.toContainText('asset side is rejected');
  await expect(page.locator('details.panel')).not.toContainText('undefined');
});

test('a note names only the rows on screen and stays short on a phone, in every language', async ({page}) => {
  // GRBK 2024 (Openinfo 382) leaves «Итого активов» at 0, so its balance and
  // the bank lines read off the same shifted form are withheld. Savings
  // deposits had a figure in 2024 alone and the earning-asset estimate is no
  // row at all: the note named both, sending the reader after rows that are
  // not on the page. TNBN 2017 (to_pdf7696) shows line 31 for the same blank.
  await page.setViewportSize({width: 390, height: 844});
  const money = values => ({money: true, unit: 'UZS', values});
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/auth/me') return route.fulfill({json: {user: {id: 7, email: 'reader@example.test'}}});
    if (url.pathname === '/api/company/GRBK/financials') {
      return route.fulfill({json: {ok: true, standard: 'NSBU', organization_type: 'bank', periods: ['2025', '2024', '2022'],
        series: {total_assets: money({2022: 1583.66e9, 2025: 4358.52e9}), total_equity: money({2022: 285.21e9, 2025: 552.06e9}),
          total_liabilities: money({2022: 1298.45e9, 2025: 3806.49e9}), loans_gross: money({2025: 2900e9}),
          customer_funds: money({2025: 2100e9}), term_deposits: money({2025: 1500e9}),
          loans_to_deposits: {unit: 'x', money: false, values: {2025: 1.38}}, net_profit: money({2022: 20e9, 2025: 30e9})},
        data_gaps: [{period: '2024', code: 'NO_ASSET_TOTAL', fields: ['total_assets', 'total_equity', 'total_liabilities',
          'loans_gross', 'customer_funds', 'savings_deposits', 'term_deposits', 'earning_assets_estimate', 'loans_to_deposits']},
          {period: '2024', code: 'FALSE_ZERO', fields: ['earning_assets_estimate']}]}});
    }
    if (url.pathname === '/api/company/TNBN/financials') {
      return route.fulfill({json: {ok: true, standard: 'NSBU', organization_type: 'bank', periods: ['2018', '2017'],
        series: {total_assets: money({2017: 1564.8e9, 2018: 2100e9}), total_equity: money({2017: 368.87e9, 2018: 400e9}),
          total_liabilities: money({2017: 1195.93e9, 2018: 1700e9})},
        data_gaps: [{period: '2017', code: 'ASSETS_FROM_PASSIVE_TOTAL', fields: ['total_assets'], severity: 'info'}]}});
    }
    return route.fulfill({json: {ok: true, items: [], companies: [], securities: {}}});
  });
  const cases = [
    {lang: 'ru', table: 'Таблица', balance: 'Баланс', named: ['Активы', 'Кредиты брутто', 'Срочные депозиты', 'Кредиты / депозиты'],
      absent: ['Сберегательные депозиты', 'earning_assets_estimate', 'Доходные'], line31: 'строка 31',
      order: ['Активы', 'Обязательства', 'Капитал']},
    {lang: 'uz', table: 'Jadval', balance: 'Balans', named: ['Aktivlar', 'Yalpi kreditlar', 'Muddatli depozitlar', 'Kreditlar / depozitlar'],
      absent: ['Jamg‘arma depozitlari', 'earning_assets_estimate'], line31: '31-satr',
      order: ['Aktivlar', 'Majburiyatlar', 'Kapital']},
    {lang: 'en', table: 'Table', balance: 'Balance Sheet', named: ['Total Assets', 'Gross loans', 'Term deposits', 'Loans / deposits'],
      absent: ['Savings deposits', 'earning_assets_estimate', 'Earning'], line31: 'line 31',
      order: ['Total Assets', 'Total Liabilities', 'Total Equity']},
  ];
  for (const {lang, table, balance, named, absent, line31, order} of cases) {
    await page.addInitScript(language => {
      localStorage.setItem('uz_stock_analyzer_token', 'member-documents');
      localStorage.setItem('uz_stock_analyzer_language', language);
      sessionStorage.setItem('uz_sponsor_seen', '1');
    }, lang);
    await page.goto('/company/GRBK?tab=financials');
    await page.getByRole('button', {name: table, exact: true}).click();
    await page.getByRole('button', {name: balance, exact: true}).click();
    const panel = page.locator('details.panel');
    await panel.locator('summary').click();
    const notes = panel.locator('li');
    // The false nought of a line with no row is no bullet of its own.
    await expect(notes).toHaveCount(1);
    for (const label of named) await expect(notes.first()).toContainText(label);
    // Named in the table's row order: assets, liabilities, equity.
    const text = await notes.first().innerText();
    const [assets, liabilities, equity] = order.map(label => text.indexOf(label));
    expect(assets).toBeLessThan(liabilities);
    expect(liabilities).toBeLessThan(equity);
    for (const label of absent) await expect(panel).not.toContainText(label);
    // Short on a phone: the bullet fits in a few lines and nothing overflows.
    const box = await notes.first().boundingBox();
    const lineHeight = await notes.first().evaluate(el => parseFloat(getComputedStyle(el).lineHeight) || 20);
    expect(box.height / lineHeight).toBeLessThanOrEqual(7);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    await page.goto('/company/TNBN?tab=financials');
    await page.getByRole('button', {name: table, exact: true}).click();
    await page.getByRole('button', {name: balance, exact: true}).click();
    await page.locator('details.panel summary').click();
    await expect(page.locator('details.panel li')).toContainText(line31);
  }
});

test('a note on a headline line keeps naming it when that line has no figure anywhere', async ({page}) => {
  // UZMK files 2025 alone, and only its liabilities survive: assets, equity,
  // revenue and profit are withheld. Those lines have no row then, yet they
  // are what the statement is read for — the note must still name them, or
  // the table loses half the statement without a word. An internal figure
  // (earning_assets_estimate) is still left out.
  const money = values => ({money: true, unit: 'UZS', values});
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/auth/me') return route.fulfill({json: {user: {id: 7, email: 'reader@example.test'}}});
    if (url.pathname === '/api/company/UZMK/financials') {
      return route.fulfill({json: {ok: true, standard: 'NSBU', periods: ['2025'],
        series: {total_liabilities: money({2025: 38.08e9})},
        data_gaps: [{period: '2025', code: 'MISSING_FINANCIAL_FIELDS', fields: ['total_assets', 'total_equity', 'earning_assets_estimate']},
          {period: '2025', code: 'SOURCES_DISAGREE', fields: ['net_revenue', 'net_profit']}]}});
    }
    return route.fulfill({json: {ok: true, items: [], companies: [], securities: {}}});
  });
  await page.addInitScript(() => {
    localStorage.setItem('uz_stock_analyzer_token', 'member-documents');
    localStorage.setItem('uz_stock_analyzer_language', 'en');
    sessionStorage.setItem('uz_sponsor_seen', '1');
  });
  await page.goto('/company/UZMK?tab=financials');
  await page.getByRole('button', {name: 'Table', exact: true}).click();
  const panel = page.locator('details.panel');
  await panel.locator('summary').click();
  for (const label of ['Total Assets', 'Total Equity', 'Net Profit']) await expect(panel).toContainText(label);
  await expect(panel.locator('li').filter({hasText: 'does not agree'})).toContainText('Net Profit');
  await expect(panel).not.toContainText('earning_assets_estimate');
});

test('each tab lists only the notes on its own rows and columns, under the columns\' labels', async ({page}) => {
  // Review 21.12.2026: DRBK's Баланс tab listed «(Совокупные доходы, Чистая
  // прибыль)», every tab listed years with no column, and quarterly notes
  // said «2026Q3» under a header «Q3 2026».
  const money = values => ({money: true, unit: 'UZS', values});
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/auth/me') return route.fulfill({json: {user: {id: 7, email: 'reader@example.test'}}});
    if (url.pathname === '/api/company/DRBK/financials') {
      return route.fulfill({json: {ok: true, standard: 'NSBU', freq: 'quarterly', organization_type: 'bank',
        periods: ['2026Q3', '2026Q2'],
        series: {interest_income: money({'2026Q2': 90e9}), net_profit: money({'2026Q2': 10e9}),
          total_assets: money({'2026Q2': 4000e9}), total_liabilities: money({'2026Q2': 3500e9}),
          total_equity: money({'2026Q2': 500e9})},
        data_gaps: [{period: '2026Q3', code: 'MISSING_COMPARATIVE_INPUT', fields: ['net_revenue', 'net_profit']},
          // OCBK: the same reason, one note with the quarter it needs and one
          // without, read as one sentence and are one bullet.
          {period: '2026Q2', code: 'FALSE_ZERO', fields: ['interest_income']},
          {period: '2026Q2', code: 'MISSING_COMPARATIVE_INPUT', field: 'net_profit', required_period: '2026Q1'},
          {period: '2026Q3', code: 'BALANCE_MISMATCH', fields: ['total_assets', 'total_equity', 'total_liabilities'],
            assets: 4620e9, equity_and_liabilities: 4300e9},
          {period: '2025Q4', code: 'MISSING_FINANCIAL_FIELDS', fields: ['net_profit']}]}});
    }
    return route.fulfill({json: {ok: true, items: [], companies: [], securities: {}}});
  });
  for (const [lang, table, balance, income] of [['ru', 'Таблица', 'Баланс', 'Прибыли и убытки'],
    ['uz', 'Jadval', 'Balans', 'Foyda va zarar'], ['en', 'Table', 'Balance Sheet', 'Income Statement']]) {
    await page.addInitScript(language => {
      localStorage.setItem('uz_stock_analyzer_token', 'member-documents');
      localStorage.setItem('uz_stock_analyzer_language', language);
      sessionStorage.setItem('uz_sponsor_seen', '1');
    }, lang);
    await page.goto('/company/DRBK?tab=financials');
    await page.getByRole('button', {name: table, exact: true}).click();
    const panel = page.locator('details.panel');
    await page.getByRole('button', {name: balance, exact: true}).click();
    await panel.locator('summary').click();
    // One note, the balance one, under the column's own label.
    await expect(panel.locator('li')).toHaveCount(1);
    await expect(panel.locator('li')).toContainText('Q3\u00a02026');
    await expect(panel).not.toContainText('2026Q3');
    await expect(panel).not.toContainText('2025');
    await page.getByRole('button', {name: income, exact: true}).click();
    // One bullet a reason, its periods in order, a quarter kept on one line
    // with its year; the bullet of the newest period comes first.
    await expect(panel.locator('li')).toHaveCount(2);
    await expect(panel.locator('li').first()).toContainText('Q2\u00a02026, Q3\u00a02026');
    await expect(panel.locator('li').last()).toContainText('Q2\u00a02026:');
    await expect(panel).not.toContainText('4.62');
    await expect(panel).not.toContainText('4,62');
  }
});
