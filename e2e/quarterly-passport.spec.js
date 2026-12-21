import {test, expect} from '@playwright/test';

// KVTS as the quarterly tab serves it: two quarters on the axis, income only
// in Q3 (there is no Q1 to difference Q2 from); the balance in both.
const quarter = values => ({money: true, unit: 'UZS', values});
const KVTS = {
  net_revenue: quarter({'2026Q3': 211761000000}),
  operating_income: quarter({'2026Q3': 33660000000}),
  net_profit: quarter({'2026Q3': 22440000000}),
  total_assets: quarter({'2026Q2': 1046000000000, '2026Q3': 1101000000000}),
  total_equity: quarter({'2026Q2': 600000000000, '2026Q3': 620000000000}),
  total_liabilities: quarter({'2026Q2': 446000000000, '2026Q3': 481000000000}),
};
// A passport built from the stored form (catalogue.evidence): no provenance
// register row, so no receipt time, extraction version or file hash.
const PASSPORT = {ok: true, status: 'SOURCED', period: '2026Q3', field: 'net_revenue', standard: 'NSBU',
  source_field: 'revenue', value: 519401371.4, source: {
    title: 'НСБУ, 2026 Q3', report_form: 'NSBU', standard: 'NSBU', perimeter: 'separate', source_ticker: 'KVTS',
    period_type: 'quarter', period_year: 2026, period_quarter: 3, stated_period: '2026Q3', state: 'validated',
    excel_url: 'https://new-api.openinfo.uz/api/v2/reports/export-excel/?report_type=quarter&org_type=jsc&report_id=19069&lang=ru',
    source_published_at: '2026-10-28T10:00:00', sheet: 'Квартальный отчет АО рус', row: 112, line: '010',
    raw_label: 'Чистая выручка от реализации продукции (товаров, работ и услуг)', raw_value: 519401371.4,
    unit_scale: 1000, currency: 'UZS', normalized_value: 519401371400, normalization_formula: 'raw_value × unit_scale',
    sign: 'positive'}};

for (const [lang, oneLine, received, table, checked] of [
  ['ru', 'Линейный график появится', 'Получен платформой', 'Таблица', 'Проверен'],
  ['uz', 'Chiziqli grafik kamida ikki', 'Platforma olgan sana', 'Jadval', 'Tekshirilgan'],
  ['en', 'A line chart needs at least two', 'Received by platform', 'Table', 'Checked']]) {
  test(`a quarterly tab with one quarter of income says so, and its passport names the quarter (${lang})`, async ({page}) => {
    await page.addInitScript(language => {
      localStorage.setItem('uz_stock_analyzer_token', 'member-documents');
      localStorage.setItem('uz_stock_analyzer_language', language);
      sessionStorage.setItem('uz_sponsor_seen', '1');
    }, lang);
    await page.route('**/api/**', route => {
      const url = new URL(route.request().url());
      if (url.pathname === '/api/auth/me') return route.fulfill({json: {user: {id: 7, email: 'reader@example.test'}}});
      if (url.pathname.endsWith('/financials/passport')) return route.fulfill({json: PASSPORT});
      if (url.pathname === '/api/company/KVTS/financials') {
        return route.fulfill({json: url.searchParams.get('freq') === 'quarterly'
          ? {ok: true, standard: 'NSBU', organization_type: 'industry', income_layout: 'commercial',
            periods: ['2026Q3', '2026Q2'], series: KVTS}
          : {ok: true, standard: 'NSBU', periods: [], series: {}}});
      }
      return route.fulfill({json: {ok: true, items: [], companies: [], securities: {}}});
    });
    await page.goto('/company/KVTS?tab=financials&freq=quarterly');
    // Review 21.12.2026: the axis had two quarters, the lines one, and the
    // chart drew loose dots instead of saying so.
    await expect(page.locator('.fin-note', {hasText: oneLine})).toBeVisible();
    await page.getByRole('button', {name: table, exact: true}).click();
    const row = page.locator('.fin-table tbody tr').filter({has: page.locator('td button')}).first();
    await row.locator('td button').last().click();
    const dialog = page.locator('.financial-passport-dialog');
    await expect(dialog.locator('header p')).toHaveText('Q3 2026');
    await expect(dialog.locator('dt', {hasText: received})).toHaveCount(0);
    await expect(dialog.locator('dd', {hasText: /^—$/})).toHaveCount(0);
    // Review 21.12.2026, round 2: «validated», «positive», «raw_value ×
    // unit_scale» and «2026 Q3» beside the «Q3 2026» subtitle.
    await expect(dialog.locator('dd', {hasText: checked})).toHaveCount(1);
    await expect(dialog.locator('dd', {hasText: /^Q3\s2026$/})).toHaveCount(1);
    await expect(dialog).not.toContainText(/validated|positive|raw_value|unit_scale|separate|2026 Q3/);
  });
}
