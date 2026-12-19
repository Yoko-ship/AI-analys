import {test, expect} from '@playwright/test';

// UZNF 2025 from its form №2 (thousands of UZS × 1000): a fund's income is
// dividends and revaluation, not «revenue»; net assets are its equity (ТЗ v2 §4.6).
const money = value => ({money: true, unit: 'UZS', values: {2025: value}});
const UZNF_2025 = {
  fund_income: {...money(1833835000000), derived: true},
  dividend_income: money(171535000000),
  revaluation_other_income: {...money(1662300000000), derived: true},
  fund_expenses: {...money(203250000000), derived: true},
  profit_before_tax: money(1630585000000),
  net_profit: money(1403150000000),
  total_equity: {...money(29861540000000), label_ru: 'Стоимость чистых активов', label_uz: 'Sof aktivlar qiymati', label_en: 'Net asset value'},
};

test('a fund shows its income lines and net asset value', async ({page}) => {
  await page.addInitScript(() => {
    localStorage.setItem('uz_stock_analyzer_token', 'member-documents');
    localStorage.setItem('uz_stock_analyzer_language', 'en');
    sessionStorage.setItem('uz_sponsor_seen', '1');
  });
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/auth/me') return route.fulfill({json: {user: {id: 7, email: 'reader@example.test'}}});
    if (url.pathname === '/api/company/UZNF/financials') {
      return route.fulfill({json: {ok: true, standard: 'NSBU', organization_type: 'fund', income_layout: 'fund',
        periods: ['2025'], series: UZNF_2025}});
    }
    return route.fulfill({json: {ok: true, items: [], companies: [], securities: {}}});
  });
  await page.goto('/company/UZNF?tab=financials');
  await page.getByRole('button', {name: 'Table', exact: true}).click();
  const table = page.locator('.fin-table');
  const rowLabels = (await table.locator('tbody th[scope="row"]').allInnerTexts()).map(label => label.trim());
  expect(rowLabels).toEqual(['Fund Income', 'Dividends Received', 'Revaluation and Other Income', 'Fund Expenses',
    'Profit Before Tax', 'Net Profit']);
  await page.getByRole('button', {name: 'Balance Sheet', exact: true}).click();
  await expect(page.locator('.fin-table')).toContainText('Net asset value');
});
