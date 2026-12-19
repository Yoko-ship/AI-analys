import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { expectPlainActiveNavigation } from './header-navigation.js';

const investorReport = JSON.parse(readFileSync('e2e/fixtures/ifrs-investor.json', 'utf8'));

async function setup(page, theme = 'light') {
  await page.emulateMedia({reducedMotion: 'reduce'});
  await page.addInitScript(theme => {
    localStorage.setItem('uz_stock_analyzer_token', 'purple-ui-test');
    localStorage.setItem('uz_stock_analyzer_language', 'en');
    localStorage.setItem('uz_stock_analyzer_theme', theme);
    sessionStorage.setItem('uz_sponsor_seen', '1');
  }, theme);
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url()), path = url.pathname;
    const user = {id: 1, is_admin: true, email: 'reader@example.test'};
    const company = {ticker: 'UZMK', company_name: 'Uzmetkombinat', name: 'Uzmetkombinat', sector: 'manufacturing', total_count: 24, type: 'stock', last_price: 100, close_price: 90};
    const payload = path === '/api/auth/me' ? {user}
      : path === '/api/profile' ? {user, preferences: {}, favorites: [], notes: [], security: {}}
      : path === '/api/companies' || path === '/api/catalog/companies' ? {ok: true, companies: [company]}
      : path === '/api/market/stocks' ? {ok: true, stocks: [company]}
      : path === '/api/securities' ? {ok: true, securities: {UZMK: company}}
      : path.startsWith('/api/catalog/index/') ? {ok: true, company_name: company.name, availability: {NSBU: {annual: [{year: 2025, quarter: 0}], quarter: []}}}
      : path.endsWith('/financials/columns') && url.searchParams.get('view') === 'investor' ? investorReport
      : path.endsWith('/financials') ? {ok: true, standard: 'NSBU', scope: 'separate', periods: ['2025'], series: {net_profit: {money: true, values: {'2025': 1000000000}}}}
      : path.endsWith('/ai-report') ? {ok: true, ticker: 'UZMK', company_name: company.name, sections: {}, metrics: {}}
      : {ok: true, items: [], rows: [], stats: {}, companies_synced: 1, total_reports: 24};
    return route.fulfill({json: payload});
  });
}

for (const theme of ['light', 'dark']) {
  test(`catalog uses Purple surfaces, violet controls and semantic chart colors in ${theme}`, async ({page}, testInfo) => {
    await setup(page, theme);
    await page.goto('/catalog?t=UZMK&f=SUM&std=NSBU');
    const catalog = page.locator('.catalog-terminal-ui');
    await expect(catalog).toBeVisible();
    await expectPlainActiveNavigation(page, theme, theme === 'light' ? 'rgb(81, 69, 183)' : 'rgb(182, 170, 255)');
    const tokens = await catalog.evaluate(el => {
      const s = getComputedStyle(el), root = getComputedStyle(el.closest('.app-shell-wrap'));
      return {accent: s.getPropertyValue('--accent').trim(), pageAccent: root.getPropertyValue('--accent').trim(),
        panel: s.getPropertyValue('--panel').trim(), pagePanel: root.getPropertyValue('--panel').trim(),
        font: s.fontFamily, chart: s.getPropertyValue('--terminal-chart').trim(), positive: s.getPropertyValue('--positive').trim(), success: root.getPropertyValue('--success').trim()};
    });
    // The catalogue keeps the prototype's calmer palette inside its own section;
    // the header and the rest of the site keep theirs.
    expect(tokens.accent).toBe(theme === 'light' ? '#5d55c9' : '#9189e3');
    expect(tokens.panel).toBe(theme === 'light' ? '#ffffff' : '#171a20');
    expect(tokens.pageAccent).toBe(theme === 'light' ? '#5145b7' : '#b6aaff');
    expect(tokens.chart).toBe(tokens.accent);
    expect(tokens.positive).toBe(tokens.success);
    expect(tokens.font).toContain('Inter');
    // The selected issuer: a 14% accent tint, no border or bar.
    const active = catalog.locator('.catalog-company-item[aria-pressed="true"]');
    await expect(active).toHaveCSS('background-color', /\/ 0\.14\)$/);
    await expect(active).toHaveCSS('box-shadow', 'none');
    await expect(active).toHaveCSS('border-top-width', '0px');
    const control = catalog.locator('.terminal-tab').first();
    await expect(control).toBeVisible();
    // Root zoom can leave a fractional pixel below the 40px minimum.
    expect((await control.boundingBox()).height).toBeGreaterThanOrEqual(39.99);
    expect(await catalog.locator('.cs-side').evaluate(el => getComputedStyle(el).borderRadius)).toBe('14px');
    await page.screenshot({path: testInfo.outputPath(`catalog-${theme}.png`)});
    await page.setViewportSize({width:390, height:1000});
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await expect(catalog.locator('.cs-mobsel')).toHaveValue('UZMK');
    await page.screenshot({path: testInfo.outputPath(`catalog-${theme}-mobile.png`)});
  });
}

test('workspace cards retain their layout and share the landing header color', async ({page}) => {
  await setup(page);
  for (const path of ['/issuers', '/currency', '/news', '/profile', '/catalog?t=UZMK']) {
    await page.goto(path);
    await expect(page.locator('.app-shell-wrap')).toHaveAttribute('data-ui', 'purple');
    const header = page.locator('.topbar');
    await expect(header).toBeVisible();
    await expectPlainActiveNavigation(page, 'light', path.startsWith('/catalog') ? 'rgb(81, 69, 183)' : undefined);
    await expect(header).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  }
  await page.goto('/market');
  await expect(page.locator('.app-shell-wrap')).not.toHaveAttribute('data-ui', 'purple');
  await expect(page.locator('.market-table-wrap')).toBeVisible();
  await expect(page.locator('.topbar')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
});

for (const theme of ['light','dark']) {
  test(`embedded financial screens and primary actions follow Purple in ${theme}`, async ({page}) => {
    await setup(page, theme);
    await page.goto('/catalog?t=UZMK&f=SUM&std=NSBU');
    // The search has no button (Enter submits); its focus ring is the catalogue accent.
    await expect(page.locator('.terminal-run')).toHaveCount(0);
    await page.getByRole('combobox', {name:'Company search', exact:true}).focus();
    await expect(page.locator('.cs-search .terminal-command-field')).toHaveCSS('border-top-color', theme === 'light' ? 'rgb(93, 85, 201)' : 'rgb(145, 137, 227)');
    const period = page.locator('.fc-segment button').first();
    await expect(period).toBeVisible();
    expect((await period.boundingBox()).height).toBeGreaterThanOrEqual(40);
    // Existing IFRS report links retain their report presentation.
    await page.goto('/company/HMKB?tab=financials&standard=MSFO');
    const investor = page.getByTestId('ifrs-investor');
    await expect(investor).toBeVisible();
    const palette = await investor.evaluate(el => {
      const s = getComputedStyle(el), page = getComputedStyle(document.body);
      return ['--iv-panel','--iv-text','--iv-line','--iv-purple'].map((token,i) => [s.getPropertyValue(token).trim(),page.getPropertyValue(['--panel','--text','--border','--accent'][i]).trim()]);
    });
    for (const [actual, expected] of palette) expect(actual).toBe(expected);
  });
}
