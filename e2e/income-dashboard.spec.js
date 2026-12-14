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

for (const [theme, width] of [['dark', 1440], ['light', 1440], ['dark', 390]]) test(`PL opens on the bridge, margins and year-on-year table (${theme}, ${width}px)`, async ({page}, info) => {
  await page.setViewportSize({width, height: 1000});
  const errors = await setup(page, '/catalog?t=QZSM&f=PL', {theme});
  const dashboard = page.getByTestId('income-dashboard');
  // Nothing has to be opened first: the overview used to sit in a closed fallback.
  const bridge = dashboard.getByRole('region', {name: 'Мост: от доходов к чистой прибыли'});
  await expect(bridge).toBeVisible();
  await expect(bridge.locator('[data-step="revenue"]')).toContainText('682,2');
  await expect(bridge.locator('[data-step="cost_of_sales"]')).toContainText('−481,2');
  await expect(bridge.locator('[data-step="net_income"]')).toContainText('4,7');
  // Subtotals are orange, apart from the red costs and green income.
  const colour = step => bridge.locator(`[data-step="${step}"] .idb-bar`).evaluate(el => getComputedStyle(el).backgroundColor);
  for (const step of ['revenue', 'gross_profit', 'net_income']) expect(await colour(step)).toBe(theme === 'dark' ? 'rgb(255, 176, 32)' : 'rgb(232, 113, 10)');
  expect(await colour('cost_of_sales')).not.toBe(await colour('revenue'));
  await expect(dashboard.getByRole('region', {name: 'Маржинальность по годам'}).getByRole('img')).toBeVisible();
  const table = dashboard.getByRole('table', {name: /Отчёт о прибылях/});
  await expect(table.getByRole('row').filter({hasText: 'Чистая выручка'})).toContainText('1 115');
  await expect(table.getByRole('row').filter({hasText: 'Чистая выручка'})).toContainText('−38,8%');
  await expect(table.getByRole('columnheader', {name: '2025 · 9M', exact: true})).toBeVisible();
  expect(await table.evaluate(el => el.scrollWidth <= el.parentElement.clientWidth && el.getBoundingClientRect().right <= el.parentElement.getBoundingClientRect().right)).toBe(true);
  await expect(dashboard).toContainText('Итоги в отчёте не сходятся: 2026 · 9M');
  // The detailed year columns stay below it.
  await expect(page.getByTestId('financial-columns').locator('.fc-table')).toBeVisible();
  expect((await dashboard.boundingBox()).y).toBeLessThan((await page.locator('.fc-table').boundingBox()).y);
  for (const text of await bridge.locator('[data-step]').all())
    expect(await text.evaluate(el => [...el.children].every(c => c.scrollWidth <= c.clientWidth + 1))).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  await dashboard.screenshot({path: info.outputPath('pl-dashboard.png')});
  expect(errors).toEqual([]);
});

test('a reporting period switch updates the bridge and compares only like with like', async ({page}) => {
  await setup(page, '/catalog?t=QZSM&f=PL');
  const dashboard = page.getByTestId('income-dashboard');
  const periods = dashboard.getByRole('group', {name: 'Период'});
  await expect(periods.getByRole('button', {name: /^2026 · 9M/})).toHaveAttribute('aria-pressed', 'true');
  await periods.getByRole('button', {name: '2023', exact: true}).click();
  await expect(dashboard.getByRole('table')).toContainText('2022');
  await periods.getByRole('button', {name: '2021', exact: true}).click();
  await expect(dashboard).toContainText('Нет сопоставимого отчёта за прошлый год');
});

for (const interim of ['ok', 'fail']) test(`a bank without a prior-year column still shows its bridge (interim ${interim})`, async ({page}) => {
  await setup(page, '/catalog?t=AGBA&f=PL', {interim});
  const dashboard = page.getByTestId('income-dashboard');
  await expect(dashboard.locator('[data-step="credit_loss_expense"]')).toContainText('−6 347,9');
  // A failed request must not be reported as a missing filing.
  await expect(dashboard).toContainText(interim === 'ok' ? 'Нет сопоставимого отчёта за прошлый год' : 'Не удалось загрузить прошлогодний период');
  await expect(dashboard.locator('[data-step="net_income"]')).toBeVisible();
});

for (const width of [1440, 390]) test(`«График» puts the flow diagram where the bridge was (${width}px)`, async ({page}, info) => {
  await page.setViewportSize({width, height: 900});
  const errors = await setup(page, '/catalog?t=QZSM&f=PL');
  const terminal = page.getByTestId('financial-columns'), dashboard = page.getByTestId('income-dashboard');
  await expect(dashboard.locator('.idb-bridge')).toBeVisible();
  // The screen fades in with a short slide; measure where it settles.
  await page.locator('.catalog-terminal-ui').evaluate(el => Promise.all(el.getAnimations({subtree: true}).map(animation => animation.finished)));
  const top = (await dashboard.boundingBox()).y;
  await terminal.getByRole('button', {name: 'График', exact: true}).click();
  const diagram = terminal.getByRole('region', {name: 'Выручка и расходы'});
  await expect(diagram.getByRole('img')).toBeVisible();
  // The button changes what is in front of the reader, not something a screen below.
  await expect.poll(async () => Math.round((await diagram.boundingBox()).y - top)).toBe(0);
  await expect(dashboard).toHaveCount(1);
  await expect(dashboard.locator('.idb-bridge')).toHaveCount(0);
  const margins = dashboard.getByRole('region', {name: 'Маржинальность по годам'}), table = dashboard.getByRole('table', {name: /Отчёт о прибылях/});
  const all = terminal.getByRole('table', {name: 'Все строки отчёта'});
  await expect(table).toContainText('−38,8%');
  const boxes = await Promise.all([diagram, margins, table, terminal.getByRole('tablist'), all].map(item => item.boundingBox()));
  boxes.slice(1).forEach((box, i) => expect(box.y).toBeGreaterThanOrEqual(boxes[i].y + boxes[i].height));
  await page.screenshot({path: info.outputPath('pl-flow.png'), fullPage: true});
  // One period picker drives everything on the screen.
  await expect(page.getByRole('group', {name: 'Период', exact: true})).toHaveCount(0);
  const pick = diagram.getByRole('group', {name: 'Отчётный период'}).getByRole('button', {name: '2023', exact: true});
  await pick.click();
  await expect(table.getByRole('columnheader', {name: '2023', exact: true})).toBeVisible();
  await expect(table.getByRole('columnheader', {name: '2022', exact: true})).toBeVisible();
  await expect(all.getByRole('columnheader', {name: '2023', exact: true})).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  // The tabs below replace the rows, not the diagram or its period.
  await terminal.getByRole('tab', {name: 'Исходные строки форм'}).click();
  await expect(all).toHaveCount(0);
  await expect(pick).toHaveAttribute('aria-pressed', 'true');
  await terminal.getByRole('button', {name: 'Таблица', exact: true}).click();
  await expect(diagram).toHaveCount(0);
  await expect(dashboard.locator('.idb-bridge')).toBeVisible();
  expect(errors).toEqual([]);
});

test('margin points can be read by pointer and keyboard', async ({page}) => {
  await setup(page, '/catalog?t=QZSM&f=PL');
  const margins = page.getByTestId('income-dashboard').getByRole('region', {name: 'Маржинальность по годам'});
  await margins.getByRole('button', {name: /^2023/}).hover();
  const reading = margins.getByTestId('margin-reading');
  await expect(reading).toContainText('2023');
  await margins.getByRole('button', {name: /^2022/}).focus();
  await expect(reading).toContainText('2022');
  await expect(reading).toContainText('Валовая');
  // Reading a point never covers the lines, and leaving returns to the latest period.
  expect(await margins.evaluate(el => el.querySelector('[data-testid="margin-reading"]').getBoundingClientRect().bottom <= el.querySelector('svg').getBoundingClientRect().top)).toBe(true);
  await margins.getByRole('button', {name: /^2022/}).blur();
  await expect(reading).toContainText('2026 · 9M');
});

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

test('the dashboard stays while the tabs below it change', async ({page}) => {
  await setup(page, '/catalog?t=QZSM&f=PL');
  const dashboard = page.getByTestId('income-dashboard');
  await dashboard.getByRole('button', {name: '2023', exact: true}).first().click();
  await page.getByRole('tab', {name: 'Исходные строки форм'}).click();
  await expect(dashboard.getByRole('button', {name: '2023', exact: true}).first()).toHaveAttribute('aria-pressed', 'true');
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

test('a laptop shows the whole bridge first, under one header shared by every catalog page', async ({page}) => {
  await page.setViewportSize({width: 1440, height: 900});
  await setup(page, '/catalog?t=QZSM&f=PL');
  const last = page.locator('.idb-bridge li').last();
  await expect(last).toBeVisible();
  await expect.poll(async () => { const box = await last.boundingBox(); return box.y + box.height; }).toBeLessThanOrEqual(900);
  const command = page.locator('.terminal-command');
  // The screen fades in with a short slide; measure where it settles.
  const top = async () => {
    await page.locator('.catalog-terminal-ui').evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)));
    return Math.round((await command.boundingBox()).y);
  };
  const issuer = await top();
  // The search field does not move between screens.
  for (const code of ['EQS', 'MON', 'PNL']) {
    await page.locator('.terminal-market-nav button').filter({hasText: code}).click();
    await expect.poll(top).toBe(issuer);
  }
});

for (const width of [1440, 390]) test(`the admin sync action leaves the title and search alone (${width}px)`, async ({page}, info) => {
  await page.setViewportSize({width, height: 900});
  await setup(page, '/catalog?t=QZSM&f=PL');
  const sync = page.locator('.catalog-sync-all'), nav = page.locator('.terminal-market-nav');
  await expect(sync).toBeVisible();
  const [syncBox, navBox, head] = await Promise.all([sync, nav, page.locator('.catalog-terminal-head')].map(l => l.boundingBox()));
  expect(head.height).toBeLessThan(70);
  expect(syncBox.x >= navBox.x + navBox.width || syncBox.y >= navBox.y + navBox.height).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  await page.screenshot({path: info.outputPath('admin-header.png')});
});
