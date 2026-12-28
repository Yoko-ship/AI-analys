import { test, expect } from '@playwright/test';

// ТЗ «единый расчёт», «Срочно»: «Оценка» is hidden everywhere until the owner turns it on.
const companies = ['HMKB', 'UZTL', 'AGBA', 'IPTB', 'URTS'].map(ticker => ({ ticker, company_name: ticker, sector: 'finance', nsbu_count: 3, total_count: 3 }));

async function setup(page, { valuation = false, width = 1280, url = '/catalog?t=HMKB&f=FV', admin = true, failSwitches = false } = {}) {
  const asked = [], errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width, height: 900 });
  await page.addInitScript(() => {
    localStorage.setItem('uz_stock_analyzer_token', 'token');
    localStorage.setItem('uz_stock_analyzer_language', 'ru');
  });
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname, json = (body, status = 200) => route.fulfill({ status, json: body });
    asked.push(path);
    if (path === '/api/site/switches') return failSwitches ? json({}, 500) : json({ valuation, metrics: 'new', catalog: 'open' });
    if (path === '/api/auth/me') return json({ user: { id: 1, is_admin: admin, email: 'reader@example.test' } });
    if (path === '/api/catalog/companies') return json({ ok: true, companies });
    if (path.startsWith('/api/catalog/index/')) return json({ ok: true, company_name: path.split('/').pop(), availability: { NSBU: { annual: [], quarter: [] } } });
    if (path.endsWith('/view')) return json({ supported: false });
    return json({ ok: true, items: [], rows: [], periods: [], series: {}, total_reports: 0 });
  });
  await page.goto(url);
  return { asked, errors };
}

for (const { ticker } of companies) {
  test(`an old link to «Оценка» opens the overview of ${ticker}`, async ({ page }) => {
    const { asked, errors } = await setup(page, { url: `/catalog?t=${ticker}&f=FV` });
    await expect(page.locator('.terminal-tab.active strong')).toHaveText('SUM');
    await expect(page).toHaveURL(new RegExp(`t=${ticker}(?!.*f=FV)`));
    await expect(page.locator('.terminal-tab strong').filter({ hasText: /^FV$/ })).toHaveCount(0);
    expect(asked.filter(path => path.includes('/valuation'))).toEqual([]);
    expect(errors).toEqual([]);
  });
}

test('its key, command, help line and filter are gone while the other tabs work', async ({ page }) => {
  await setup(page, { url: '/catalog?t=HMKB' });
  await expect(page.locator('.terminal-tab.active strong')).toHaveText('SUM');
  await expect(page.getByText('Только недооценённые')).toHaveCount(0);
  await page.locator('body').press('5');
  await expect(page.locator('.terminal-tab.active strong')).toHaveText('SUM');
  await page.locator('body').press('6');
  await expect(page.locator('.terminal-tab.active strong')).toHaveText('RV');
  const search = page.getByRole('combobox', { name: 'Поиск компании' });
  await search.fill('HMKB FV');
  await expect(page.getByRole('option').filter({ hasText: 'Оценка' })).toHaveCount(0);
  await search.press('Enter');
  await expect(page.locator('.terminal-tab.active strong')).toHaveText('SUM');
  await expect(page).not.toHaveURL(/f=FV/);
});

test('it stays hidden when the switches cannot be read', async ({ page }) => {
  await setup(page, { failSwitches: true });
  await expect(page.locator('.terminal-tab.active strong')).toHaveText('SUM');
  await expect(page).not.toHaveURL(/f=FV/);
});

test('the owner turns it back on and the same link opens it', async ({ page }) => {
  await setup(page, { valuation: true });
  await expect(page.locator('.terminal-tab.active strong')).toHaveText('FV');
  await expect(page).toHaveURL(/f=FV/);
  await expect(page.getByText('Только недооценённые')).toBeVisible();
});

test('turned back on, it is still an administrator\'s: a member\'s link opens the overview', async ({ page }) => {
  const { asked, errors } = await setup(page, { valuation: true, admin: false });
  await expect(page.locator('.terminal-tab.active strong')).toHaveText('SUM');
  await expect(page).not.toHaveURL(/f=FV/);
  await expect(page.locator('.terminal-tab strong').filter({ hasText: /^FV$/ })).toHaveCount(0);
  await expect(page.getByText('Только недооценённые')).toHaveCount(0);
  // The older screens' own refresh is an administrator's too.
  await expect(page.locator('.catalog-company-actions .ghost-btn')).toHaveCount(0);
  expect(asked.filter(path => path.startsWith('/api/admin/'))).toEqual([]);
  expect(errors).toEqual([]);
});
