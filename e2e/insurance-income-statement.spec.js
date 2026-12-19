import {test, expect} from '@playwright/test';

// ALSKOM 2025 from its insurance form (thousands of UZS × 1000): investment and
// other income (стр.140 + 160 + 220 + 280) between expenses and profit (ТЗ v2 §4.3).
const money = value => ({money: true, unit: 'UZS', values: {2025: value}});
const ALSM_2025 = {
  premiums_written: money(266551214150),
  net_revenue: {...money(218728844620), label_ru: 'Заработанные премии', label_uz: 'Ishlab topilgan mukofotlar', label_en: 'Earned premiums'},
  insurance_result: money(-7450975440),
  operating_expenses: money(31569739250),
  investment_other_income: {...money(55777894090), derived: true},
  profit_before_tax: money(16757179400),
  net_profit: money(14065147400),
};

test('an insurer shows investment income between expenses and profit', async ({page}, testInfo) => {
  await page.addInitScript(() => {
    localStorage.setItem('uz_stock_analyzer_token', 'member-documents');
    localStorage.setItem('uz_stock_analyzer_language', 'en');
    sessionStorage.setItem('uz_sponsor_seen', '1');
  });
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/auth/me') return route.fulfill({json: {user: {id: 7, email: 'reader@example.test'}}});
    if (url.pathname === '/api/company/ALSM/financials') {
      return route.fulfill({json: {ok: true, standard: 'NSBU', organization_type: 'insurance', income_layout: 'insurance',
        periods: ['2025'], series: ALSM_2025}});
    }
    return route.fulfill({json: {ok: true, items: [], companies: [], securities: {}}});
  });
  await page.goto('/company/ALSM?tab=financials');
  await page.getByRole('button', {name: 'Table', exact: true}).click();
  const table = page.locator('.fin-table');
  const rowLabels = (await table.locator('tbody th[scope="row"]').allInnerTexts()).map(label => label.trim());
  expect(rowLabels).toEqual([
    'Premiums Written', 'Earned premiums', 'Underwriting Result', 'Operating Expenses',
    'Investment and Other Income', 'Profit Before Tax', 'Net Profit',
  ]);
  await expect(table.getByRole('button', {name: '55.78', exact: true})).toBeVisible();
  await page.screenshot({path: testInfo.outputPath('alsm-insurance-income.png'), fullPage: true});
  await page.setViewportSize({width: 390, height: 844});
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
});
