import {test, expect} from '@playwright/test';

// Agrobank 2025 as its BANK_PL form files it (thousands of UZS × 1000).
const AGBA_2025 = {
  interest_income: 17518657821000,
  noninterest_income: 7671129146000,
  net_revenue: 25189786967000,
  net_interest_before_ecl: 1279640801000,
  credit_loss_expense: 2132918271000,
  income_before_opex: 3328764530000,
  operating_expenses: 3026553866000,
  profit_before_tax: 302210664000,
  net_profit: 98827172000,
};

test('a bank income statement shows total income as interest plus non-interest income', async ({page}, testInfo) => {
  await page.addInitScript(() => {
    localStorage.setItem('uz_stock_analyzer_token', 'member-documents');
    localStorage.setItem('uz_stock_analyzer_language', 'en');
    sessionStorage.setItem('uz_sponsor_seen', '1');
  });
  const series = Object.fromEntries(Object.entries(AGBA_2025).map(([field, value]) => [field, {
    money: true, unit: 'UZS', values: {2025: value},
    ...(field === 'net_revenue' ? {derived: true, label_ru: 'Совокупные доходы', label_uz: 'Jami daromad', label_en: 'Total income'} : {}),
  }]));
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/auth/me') return route.fulfill({json: {user: {id: 7, email: 'reader@example.test'}}});
    if (url.pathname === '/api/company/AGBA/financials') {
      return route.fulfill({json: {ok: true, standard: 'NSBU', organization_type: 'bank', periods: ['2025'], series}});
    }
    if (url.pathname.endsWith('/financials/passport')) return route.fulfill({json: {
      ok: true, status: 'DERIVED', formula: 'BANK_PL:1л + BANK_PL:4е', inputs: ['interest_income', 'noninterest_income'],
    }});
    return route.fulfill({json: {ok: true, items: [], companies: [], securities: {}}});
  });
  await page.goto('/company/AGBA?tab=financials');
  await page.getByRole('button', {name: 'Table', exact: true}).click();
  const table = page.locator('.fin-table');
  const rowLabels = await table.locator('tbody th[scope="row"]').allInnerTexts();
  expect(rowLabels.map(label => label.trim())).toEqual([
    'Interest Income', 'Non-interest Income', 'Total income', 'Net Interest Income', 'Credit Loss Provisions',
    'Net Operating Revenue', 'Operating Expenses', 'Profit Before Tax', 'Net Profit',
  ]);
  await expect(table).not.toContainText('Gross Profit');
  await expect(table).not.toContainText('Operating Income');
  const total = table.getByRole('button', {name: '25,189.79', exact: true});
  await expect(total).toBeVisible();
  await total.click();
  await expect(page.getByRole('dialog')).toContainText('BANK_PL:1л + BANK_PL:4е');
  // The passport names the value as its row does, not as a «Revenue».
  await expect(page.getByRole('dialog').getByRole('heading')).toHaveText('Total income');
  await page.getByRole('button', {name: 'Close source passport'}).click();
  await page.screenshot({path: testInfo.outputPath('agba-bank-income.png'), fullPage: true});
  await page.setViewportSize({width: 390, height: 844});
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  await page.screenshot({path: testInfo.outputPath('agba-bank-income-mobile.png'), fullPage: true});
});
