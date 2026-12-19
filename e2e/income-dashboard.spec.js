import {test, expect} from '@playwright/test';
import {readFileSync} from 'node:fs';

const load = name => JSON.parse(readFileSync(new URL(`./fixtures/${name}-income-dashboard.json`, import.meta.url), 'utf8'));
const feeds = {QZSM: load('qzsm'), AGBA: load('agba')};

async function setup(page, url, {theme = 'dark', lang = 'ru', layout = [], interim = 'ok'} = {}) {
  await page.addInitScript(([theme, lang]) => {
    localStorage.setItem('uz_stock_analyzer_token', 'admin-token');
    localStorage.setItem('uz_stock_analyzer_theme', theme);
    localStorage.setItem('uz_stock_analyzer_language', lang);
    sessionStorage.setItem('uz_sponsor_seen', '1');
  }, [theme, lang]);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/api/**', route => {
    const u = new URL(route.request().url()), path = u.pathname;
    const json = body => route.fulfill({json: body});
    if (path === '/api/auth/me') return json({user: {id: 1, is_admin: true}});
    if (path === '/api/profile') return json({preferences: {terminal_layout: layout}});
    if (path === '/api/catalog/companies') return json({ok: true, companies: [
      {ticker: 'QZSM', company_name: 'Кызылкумцемент', sector: 'manufacturing'}, {ticker: 'AGBA', company_name: 'Агробанк', sector: 'finance'}]});
    if (path.startsWith('/api/catalog/index/')) return json({ok: true, company_name: 'Эмитент', availability: {NSBU: {annual: [{year: 2025, quarter: 0}], quarter: []}}});
    // The published report is withheld for QZSM: the dashboard must not depend on it.
    if (path.endsWith('/ai-report')) return json({status: 'quality_blocked', period: '2026', verified_facts: [], ratios: []});
    const ticker = /\/api\/company\/(\w+)\/financials\/columns$/.exec(path)?.[1];
    if (ticker) {
      const freq = u.searchParams.get('freq');
      if (freq === 'interim' && interim === 'fail') return route.fulfill({status: 503, json: {detail: 'unavailable'}});
      return json(feeds[ticker][freq] || feeds[ticker].annual);
    }
    return json({ok: true, items: [], rows: [], companies: [], companies_synced: 1, total_reports: 2, periods: [], series: {}});
  });
  await page.goto(url);
  return errors;
}

for (const width of [1440, 1660]) test(`the whole bridge shows in a PNL panel without scrolling (${width}px)`, async ({page}) => {
  await page.setViewportSize({width, height: width === 1440 ? 900 : 950});
  await setup(page, '/catalog?view=PNL', {layout: [
    {ticker: 'AGBA', func: 'PL'}, {ticker: 'QZSM', func: 'PL'}, {ticker: 'QZSM', func: 'BS'}, {ticker: 'AGBA', func: 'BS'}]});
  for (const index of [0, 1]) {
    const panel = page.locator('.terminal-work-panel').nth(index);
    await expect(panel.locator('[data-step="net_income"]')).toBeVisible();
    await expect.poll(() => panel.evaluate(el => {
      const bottom = el.querySelector('.terminal-panel-content').getBoundingClientRect().bottom;
      return [...el.querySelectorAll('.idb-bridge li')].filter(li => li.getBoundingClientRect().bottom > bottom).length;
    })).toBe(0);
    // Names stay on one line and are not cut.
    expect(await panel.locator('.idb-name').evaluateAll(all => all.filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.textContent))).toEqual([]);
    await expect(panel.locator('.fc-income-sankey').first()).toBeAttached();
  }
});

test('every PNL panel set to PL shows the same dashboard, readable at panel width', async ({page}, info) => {
  await page.setViewportSize({width: 1660, height: 950});
  const errors = await setup(page, '/catalog?view=PNL', {layout: [
    {ticker: 'AGBA', func: 'SUM'}, {ticker: 'QZSM', func: 'PL'}, {ticker: 'QZSM', func: 'BS'}, {ticker: 'AGBA', func: 'PL'}]});
  const panels = page.locator('.terminal-work-panel');
  await expect(panels).toHaveCount(4);
  for (const index of [1, 3]) {
    const dashboard = panels.nth(index).getByTestId('income-dashboard');
    // The comparison arrives in a second render; it must not leave a stale copy behind.
    await expect(dashboard.getByText('Загрузка прошлогоднего периода…')).toHaveCount(0);
    await expect(dashboard).toHaveCount(1);
    await expect(dashboard.locator('[data-step="net_income"]')).toBeVisible();
    // Bridge and margins sit side by side, inside the panel.
    const [bridge, margins] = await Promise.all([0, 1].map(i => dashboard.getByRole('region').nth(i).boundingBox()));
    expect(Math.abs(bridge.y - margins.y)).toBeLessThan(2);
    expect(margins.x).toBeGreaterThanOrEqual(bridge.x + bridge.width);
    expect(await panels.nth(index).locator('.terminal-panel-content').evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  }
  await expect(panels.nth(1).locator('[data-step="revenue"]')).toBeInViewport();
  await expect(panels.nth(0).getByTestId('income-dashboard')).toHaveCount(0);
  await expect(panels.nth(2).getByTestId('income-dashboard')).toHaveCount(0);
  await page.screenshot({path: info.outputPath('pnl-panels.png')});
  expect(errors).toEqual([]);
});

for (const width of [1440, 390]) test(`the admin sync action leaves the title and search alone (${width}px)`, async ({page}, info) => {
  await page.setViewportSize({width, height: 900});
  await setup(page, '/catalog?t=QZSM&f=PL');
  // A phone issuer page hides the catalogue title, search and tools (ТЗ каталога, «Мобильная версия»).
  const head = page.locator('.cs-head');
  await expect(page.locator(':is(.cs-head, .uzc.is-phone):visible').first()).toBeVisible();
  if (await head.isVisible()) {
    // «Синхронизировать всё» lives in the ⋯ menu, over the page, not in the title row.
    const before = await head.boundingBox();
    expect(before.height).toBeLessThan(width > 1100 ? 70 : 130);
    await head.getByRole('button', {name:'Ещё', exact:true}).click();
    const sync = page.getByRole('menuitem', {name:'Синхронизировать всё', exact:true});
    await expect(sync).toBeVisible();
    await expect(sync).toHaveClass(/catalog-sync-all/);
    // The open menu floats over the page: the title row keeps its height.
    expect((await head.boundingBox()).height).toBeCloseTo(before.height, 0);
    await expect(sync).toBeInViewport({ratio:1});
  } else {
    await expect(page.getByTestId('issuer-page')).toHaveClass(/is-phone/);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  await page.screenshot({path: info.outputPath('admin-header.png')});
});
