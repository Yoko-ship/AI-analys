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
