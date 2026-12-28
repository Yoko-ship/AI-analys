import {test, expect} from '@playwright/test';

// Qizilqumsement 2025 from its form №2 (thousands of UZS × 1000): every step
// from revenue to net profit, so each subtotal is the lines above it (ТЗ v2 §4.2).
const money = value => ({money: true, unit: 'UZS', values: {2025: value}});
const QZSM_2025 = {
  net_revenue: money(1421648942000), cost_of_sales: money(995864988000), gross_profit: money(425783954000),
  operating_expenses: money(319828189000), other_operating_income: money(18977105000),
  operating_income: money(124932870000), finance_other_result: {...money(-123037886000), derived: true},
  profit_before_tax: money(1894984000), income_tax: money(876362000), net_profit: money(1018622000),
};

test('a company income statement carries every step to net profit', async ({page}) => {
  await page.addInitScript(() => {
    localStorage.setItem('uz_stock_analyzer_token', 'member-documents');
    localStorage.setItem('uz_stock_analyzer_language', 'en');
    sessionStorage.setItem('uz_sponsor_seen', '1');
  });
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/auth/me') return route.fulfill({json: {user: {id: 7, email: 'reader@example.test'}}});
    if (url.pathname === '/api/company/QZSM/financials') {
      return route.fulfill({json: {ok: true, standard: 'NSBU', organization_type: 'industry', income_layout: 'commercial',
        periods: ['2025'], series: QZSM_2025}});
    }
    return route.fulfill({json: {ok: true, items: [], companies: [], securities: {}}});
  });
  await page.goto('/company/QZSM?tab=financials');
  await page.getByRole('button', {name: 'Table', exact: true}).click();
  const rowLabels = (await page.locator('.fin-table tbody th[scope="row"]').allInnerTexts()).map(label => label.trim());
  expect(rowLabels).toEqual(['Revenue', 'Cost of Sales', 'Gross Profit', 'Operating Expenses', 'Other Operating Income',
    'Operating Income', 'Finance and Other Result', 'Profit Before Tax', 'Income and Other Taxes', 'Net Profit']);
});

test('on a phone the statement shows a figure beside its label', async ({page}) => {
  // Review 19.12.2026: «Прочие доходы основной деятельности» kept the label
  // column ~310px wide at 390px, so no figure was on screen.
  await page.setViewportSize({width: 390, height: 844});
  await page.addInitScript(() => {
    localStorage.setItem('uz_stock_analyzer_token', 'member-documents');
    localStorage.setItem('uz_stock_analyzer_language', 'ru');
    sessionStorage.setItem('uz_sponsor_seen', '1');
  });
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/auth/me') return route.fulfill({json: {user: {id: 7, email: 'reader@example.test'}}});
    if (url.pathname === '/api/company/QZSM/financials') {
      // Five years, as on the real page: the table is wider than the phone.
      const years = ['2025', '2024', '2023', '2022', '2021'];
      const series = Object.fromEntries(Object.entries(QZSM_2025).map(([field, entry]) => [field,
        {...entry, values: Object.fromEntries(years.map(year => [year, entry.values[2025]]))}]));
      return route.fulfill({json: {ok: true, standard: 'NSBU', organization_type: 'industry', income_layout: 'commercial',
        periods: years, series}});
    }
    return route.fulfill({json: {ok: true, items: [], companies: [], securities: {}}});
  });
  await page.goto('/company/QZSM?tab=financials');
  await page.getByRole('button', {name: 'Таблица', exact: true}).click();
  const row = page.locator('.fin-table tbody tr').filter({has: page.locator('th', {hasText: 'Прочие доходы основной деятельности'})}).first();
  const figure = await row.locator('td').first().boundingBox();
  expect(figure.x + figure.width).toBeLessThanOrEqual(390);
  const label = await row.locator('th').boundingBox();
  expect(label.width).toBeLessThanOrEqual(195);   // about half the screen
  // Round 2: swiped sideways, figures slid under a see-through label.
  const opaque = await row.locator('th').evaluate(th => {
    const colour = getComputedStyle(th).backgroundColor;
    return colour !== 'transparent' && !/rgba\(.*,\s*0\)$/.test(colour);
  });
  expect(opaque).toBe(true);
});

test('a row without its own source passport explains itself in the reader\'s language', async ({page}) => {
  // Review 19.12.2026: the new rows' passport read, in English on a Russian
  // page, «No filing-level passport is defined for this indicator.»
  await page.addInitScript(() => {
    localStorage.setItem('uz_stock_analyzer_token', 'member-documents');
    localStorage.setItem('uz_stock_analyzer_language', 'ru');
    sessionStorage.setItem('uz_sponsor_seen', '1');
  });
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/auth/me') return route.fulfill({json: {user: {id: 7, email: 'reader@example.test'}}});
    if (url.pathname.endsWith('/financials/passport')) return route.fulfill({json: {
      status: 'NO_SOURCE_PASSPORT', period: '2025', field: 'other_operating_income', standard: 'NSBU',
      reason: 'No filing-level passport is defined for this indicator.'}});
    if (url.pathname === '/api/company/QZSM/financials') {
      return route.fulfill({json: {ok: true, standard: 'NSBU', organization_type: 'industry', income_layout: 'commercial',
        periods: ['2025'], series: QZSM_2025}});
    }
    return route.fulfill({json: {ok: true, items: [], companies: [], securities: {}}});
  });
  await page.goto('/company/QZSM?tab=financials');
  await page.getByRole('button', {name: 'Таблица', exact: true}).click();
  const row = page.locator('.fin-table tbody tr').filter({has: page.locator('th', {hasText: 'Прочие доходы основной деятельности'})}).first();
  await row.locator('td button').first().click();
  const reason = page.locator('.financial-passport-reason');
  await expect(reason).toContainText('строк формы');
  await expect(reason).not.toContainText('No filing-level');
});

test('a total from another filing is withheld while a form that adds up keeps its lines', async ({page}) => {
  // QZSM 2019: gross profit 569.11 bn came from another filing than the
  // form №2, whose own lines add up (1 682.70 − 1 023.59 = 659.11). The
  // form's lines stay; only the total is blank, and the note says why.
  await page.addInitScript(() => {
    localStorage.setItem('uz_stock_analyzer_token', 'member-documents');
    localStorage.setItem('uz_stock_analyzer_language', 'en');
    sessionStorage.setItem('uz_sponsor_seen', '1');
  });
  const year = value => ({money: true, unit: 'UZS', values: {2019: value}});
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/auth/me') return route.fulfill({json: {user: {id: 7, email: 'reader@example.test'}}});
    if (url.pathname === '/api/company/QZSM/financials') {
      return route.fulfill({json: {ok: true, standard: 'NSBU', organization_type: 'industry', income_layout: 'commercial',
        periods: ['2020', '2019'], series: {net_revenue: year(1682700000000), cost_of_sales: year(1023590000000),
          gross_profit: {money: true, unit: 'UZS', values: {2020: 987290000000}}, operating_expenses: year(378290000000),
          other_operating_income: year(18310000000), operating_income: year(299130000000), net_profit: year(274490000000)},
        data_gaps: [{period: '2019', code: 'SOURCES_DISAGREE', fields: ['gross_profit'], form_adds_up: true}]}});
    }
    return route.fulfill({json: {ok: true, items: [], companies: [], securities: {}}});
  });
  await page.goto('/company/QZSM?tab=financials');
  await page.getByRole('button', {name: 'Table', exact: true}).click();
  const cell = label => page.locator('.fin-table tbody tr').filter({has: page.locator('th', {hasText: label})}).first().locator('td').first();
  await expect(cell('Gross Profit')).toHaveText('—');
  await expect(cell('Gross Profit')).toHaveAttribute('title', /form's own lines add up/);
  await expect(cell('Cost of Sales')).not.toHaveText('—');
  await expect(page.locator('details.panel')).toContainText("form's own lines add up");
});

for (const [language, words] of [['ru', /Сумма исправлена.*1\s226,23 млрд.*себестоимость прошлого года/], ['uz', /Summa tuzatilgan/], ['en', /The amount is corrected/]])
  test(`a corrected cost is shown, and the notes say what the report gives (${language})`, async ({page}) => {
    // UZMK, third quarter of 2026: line 020 of the nine months repeated the cost of a year before.
    await page.addInitScript(language => {
      localStorage.setItem('uz_stock_analyzer_token', 'member-documents');
      localStorage.setItem('uz_stock_analyzer_language', language);
      sessionStorage.setItem('uz_sponsor_seen', '1');
    }, language);
    await page.route('**/api/**', route => {
      const url = new URL(route.request().url());
      if (url.pathname === '/api/auth/me') return route.fulfill({json: {user: {id: 7, email: 'reader@example.test'}}});
      if (url.pathname === '/api/company/UZMK/financials') {
        const series = Object.fromEntries(Object.entries(QZSM_2025).map(([field, entry]) => [field, {...entry, values: {'2026Q3': entry.values[2025]}}]));
        series.cost_of_sales.values['2026Q3'] = 1866854479000;
        return route.fulfill({json: {ok: true, standard: 'NSBU', organization_type: 'industry', income_layout: 'commercial', periods: ['2026Q3'], series,
          data_gaps: [{period: '2026Q3', code: 'LINE_CORRECTED', severity: 'info', fields: ['cost_of_sales'], filed_value: 1226233813000, reason: 'PRIOR_YEAR_COST'}]}});
      }
      return route.fulfill({json: {ok: true, items: [], companies: [], securities: {}}});
    });
    await page.goto('/company/UZMK?tab=financials');
    await page.getByRole('button', {name: {ru: 'Таблица', uz: 'Jadval', en: 'Table'}[language], exact: true}).click();
    const note = page.locator('details.panel li');
    await expect(note).toHaveCount(1);
    await expect(note).toHaveText(words);
    if (language !== 'ru') expect(await note.textContent()).not.toMatch(/[А-Яа-яЁё]/);
  });
