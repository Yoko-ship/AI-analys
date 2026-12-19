import {test, expect} from '@playwright/test';

// O'zagrolizing 2025 from its form №2 (thousands of UZS × 1000): interest
// (стр.180) under revenue, no gross profit (ТЗ v2 §4.4).
const money = value => ({money: true, unit: 'UZS', values: {2025: value}});
const UZAL_2025 = {
  net_revenue: money(694333485100),
  interest_expense: {...money(529246344700), derived: true},
  net_leasing_income: {...money(165087140400), derived: true},
  operating_expenses: money(123000000000),
  operating_income: {...money(42119001200), derived: true},
  net_profit: money(28065468300),
  operating_margin: {money: false, unit: '%', derived: true, values: {2025: 6.066}},
  net_margin: {money: false, unit: '%', derived: true, values: {2025: 4.042}},
};

test('a leasing company shows interest under revenue and no gross profit', async ({page}, testInfo) => {
  await page.addInitScript(() => {
    localStorage.setItem('uz_stock_analyzer_token', 'member-documents');
    localStorage.setItem('uz_stock_analyzer_language', 'en');
    sessionStorage.setItem('uz_sponsor_seen', '1');
  });
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/auth/me') return route.fulfill({json: {user: {id: 7, email: 'reader@example.test'}}});
    if (url.pathname === '/api/company/UZAL/financials') {
      return route.fulfill({json: {ok: true, standard: 'NSBU', organization_type: 'financial', income_layout: 'leasing',
        periods: ['2025'], series: UZAL_2025}});
    }
    return route.fulfill({json: {ok: true, items: [], companies: [], securities: {}}});
  });
  await page.goto('/company/UZAL?tab=financials');
  await page.getByRole('button', {name: 'Table', exact: true}).click();
  const table = page.locator('.fin-table');
  const rowLabels = (await table.locator('tbody th[scope="row"]').allInnerTexts()).map(label => label.trim());
  expect(rowLabels.slice(0, 6)).toEqual([
    'Revenue', 'Interest Expense', 'Net Leasing Income', 'Operating Expenses', 'Operating Income', 'Net Profit',
  ]);
  await expect(table).not.toContainText('Gross Profit');
  await expect(table.getByRole('button', {name: '165.09', exact: true})).toBeVisible();
  await expect(table).toContainText('Operating Margin');
  await page.screenshot({path: testInfo.outputPath('uzal-leasing-income.png'), fullPage: true});
  await page.setViewportSize({width: 390, height: 844});
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
});
