import {test, expect} from '@playwright/test';

// Shaped on Agrobank 2025's BANK_PL form (thousands of UZS × 1000);
// illustrative 4б gains of 2 000 bn against 1 500 bn of 5б losses.
const AGBA_2025 = {
  interest_income: 17518657821000,
  noninterest_income: 7671129146000,
  net_revenue: 25189786967000,
  fx_income: 2000000000000,
  fx_expense: 1500000000000,
  net_interest_before_ecl: 1279640801000,
  credit_loss_expense: 2132918271000,
  income_before_opex: 3328764530000,
  operating_expenses: 3026553866000,
  profit_before_tax: 302210664000,
  net_profit: 98827172000,
};

// The names the server gives a bank's rows (server.company.financials).
const LABELS = {
  net_revenue: 'Total income',
  fx_income: 'Currency dealing: gains, gross (line 4b)', fx_expense: 'Currency dealing: losses, gross (line 5b)',
};
const FORMULA = 'BANK_PL:1л + BANK_PL:4е';

test('a bank income statement shows total income as interest plus non-interest income', async ({page}, testInfo) => {
  await page.addInitScript(() => {
    localStorage.setItem('uz_stock_analyzer_token', 'member-documents');
    localStorage.setItem('uz_stock_analyzer_language', 'en');
    sessionStorage.setItem('uz_sponsor_seen', '1');
  });
  const series = Object.fromEntries(Object.entries(AGBA_2025).map(([field, value]) => [field, {
    money: true, unit: 'UZS', values: {2025: value},
    ...(LABELS[field] ? {label_en: LABELS[field]} : {}),
    ...(field === 'net_revenue' ? {derived: true, label_ru: 'Совокупные доходы', label_uz: 'Jami daromad'} : {}),
  }]));
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/auth/me') return route.fulfill({json: {user: {id: 7, email: 'reader@example.test'}}});
    if (url.pathname === '/api/company/AGBA/financials') {
      return route.fulfill({json: {ok: true, standard: 'NSBU', organization_type: 'bank', periods: ['2025'], series}});
    }
    if (url.pathname.endsWith('/financials/passport')) return route.fulfill({json: {
      ok: true, status: 'DERIVED', formula: FORMULA, inputs: ['interest_income', 'noninterest_income'],
    }});
    return route.fulfill({json: {ok: true, items: [], companies: [], securities: {}}});
  });
  await page.goto('/company/AGBA?tab=financials');
  await page.getByRole('button', {name: 'Table', exact: true}).click();
  const table = page.locator('.fin-table');
  const rowLabels = await table.locator('tbody th[scope="row"]').allInnerTexts();
  expect(rowLabels.map(label => label.trim())).toEqual([
    'Interest Income', 'Non-interest Income', 'Total income',
    'Currency dealing: gains, gross (line 4b)', 'Currency dealing: losses, gross (line 5b)',
    'Net Interest Income', 'Credit Loss Provisions',
    'Net Operating Revenue', 'Operating Expenses', 'Profit Before Tax', 'Net Profit',
  ]);
  await expect(table).not.toContainText('Gross Profit');
  await expect(table).not.toContainText('Operating Income');
  const total = table.getByRole('button', {name: '25,189.79', exact: true});
  await expect(total).toBeVisible();
  await total.click();
  await expect(page.getByRole('dialog')).toContainText(FORMULA);
  // The passport names the value as its row does, not as a «Revenue».
  await expect(page.getByRole('dialog').getByRole('heading')).toHaveText('Total income');
  await page.getByRole('button', {name: 'Close source passport'}).click();
  await page.screenshot({path: testInfo.outputPath('agba-bank-income.png'), fullPage: true});
  await page.setViewportSize({width: 390, height: 844});
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  await page.screenshot({path: testInfo.outputPath('agba-bank-income-mobile.png'), fullPage: true});
});


test('a year the bank filed blank says so under the table', async ({page}) => {
  // SQBN 2024 (Openinfo 362): every balance line nought.
  await page.addInitScript(() => {
    localStorage.setItem('uz_stock_analyzer_token', 'member-documents');
    localStorage.setItem('uz_stock_analyzer_language', 'ru');
    sessionStorage.setItem('uz_sponsor_seen', '1');
  });
  const series = {net_profit: {money: true, unit: 'UZS', values: {2025: 4265600000000, 2023: 1, 2022: 2}}};
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/auth/me') return route.fulfill({json: {user: {id: 7, email: 'reader@example.test'}}});
    if (url.pathname === '/api/company/SQBN/financials') {
      return route.fulfill({json: {ok: true, standard: 'NSBU', organization_type: 'bank', periods: ['2025', '2023', '2022'], series,
        data_gaps: [{period: '2024', code: 'EMPTY_SOURCE_FILING'}]}});
    }
    return route.fulfill({json: {ok: true, items: [], companies: [], securities: {}}});
  });
  await page.goto('/company/SQBN?tab=financials');
  await page.getByRole('button', {name: 'Таблица', exact: true}).click();
  const note = page.locator('.fin-note');
  await expect(note).toContainText('2024: В источнике опубликован пустой баланс. Рост к этим годам не рассчитывается.');
  await expect(note).not.toContainText('годовые данные недоступны');
});

for (const [freq, periods] of [['annual', ['2025', '2024']], ['quarterly', ['2026Q3', '2026Q2']]]) {
  test(`a bank's chart opens with its total income (${freq})`, async ({page}, testInfo) => {
    await page.addInitScript(() => {
      localStorage.setItem('uz_stock_analyzer_token', 'member-documents');
      localStorage.setItem('uz_stock_analyzer_language', 'ru');
      sessionStorage.setItem('uz_sponsor_seen', '1');
    });
    const series = Object.fromEntries(Object.entries(AGBA_2025).map(([field, value]) => [field, {
      money: true, unit: 'UZS', values: Object.fromEntries(periods.map((p, i) => [p, value / (i + 1)])),
      ...(field === 'net_revenue' ? {derived: true, label_ru: 'Совокупные доходы'} : {}),
    }]));
    await page.route('**/api/**', route => {
      const url = new URL(route.request().url());
      if (url.pathname === '/api/auth/me') return route.fulfill({json: {user: {id: 7, email: 'reader@example.test'}}});
      if (url.pathname === '/api/company/AGBA/financials') {
        const own = (url.searchParams.get('freq') || 'annual') === freq;
        return route.fulfill({json: {ok: true, standard: 'NSBU', organization_type: 'bank', freq,
          periods: own ? periods : [], series: own ? series : {}}});
      }
      return route.fulfill({json: {ok: true, items: [], companies: [], securities: {}}});
    });
    await page.goto('/company/AGBA?tab=financials');
    if (freq === 'quarterly') await page.getByRole('button', {name: /Квартал/}).first().click();
    const on = page.locator('.fin-picker-chip[aria-pressed="true"]');
    await expect(on).toHaveText(['Процентные доходы', 'Непроцентные доходы', 'Совокупные доходы', 'Чистая прибыль']);
    // Interest income and net profit were one blue: the palette had fewer colours than the statement has lines.
    const colours = await on.locator('i').evaluateAll(dots => dots.map(dot => getComputedStyle(dot).backgroundColor));
    expect(new Set(colours).size).toBe(4);
    await page.setViewportSize({width: 390, height: 844});
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    await page.screenshot({path: testInfo.outputPath(`bank-chart-${freq}-390.png`), fullPage: true});
  });
}
