import { test, expect } from '@playwright/test';
import { textContrast } from './helpers/contrast.js';

const companies = [
  { ticker: 'SQBN', company_name: 'Узпромстройбанк', sector: 'finance', nsbu_count: 3 },
  { ticker: 'UZTL', tickers: ['UZTL', 'UZTLP'], company_name: 'O‘zbektelekom aksiyadorlik kompaniyasi', sector: 'telecom' },
];
const locales = {
  ru: { hint: 'Название компании или тикер', label: 'Поиск компании', open: 'Открыть', help: 'Справка терминала', more: 'Ещё', helpMenu: 'Справка и горячие клавиши' },
  uz: { hint: 'Kompaniya nomi yoki tiker', label: 'Kompaniya qidiruvi', open: 'Ochish', help: 'Terminal yordami', more: 'Yana', helpMenu: 'Yordam va tezkor tugmalar' },
  en: { hint: 'Company name or ticker', label: 'Company search', open: 'Open', help: 'Terminal help', more: 'More', helpMenu: 'Help and keyboard shortcuts' },
};

async function setup(page, { lang = 'ru', theme = 'light', width = 1440, valuationResponse, status } = {}) {
  await page.setViewportSize({ width, height: 900 });
  await page.addInitScript(({ lang, theme }) => {
    localStorage.setItem('uz_stock_analyzer_token', 'admin-token');
    localStorage.setItem('uz_stock_analyzer_language', lang);
    localStorage.setItem('uz_stock_analyzer_theme', theme);
    localStorage.setItem('uz_track_internal', '1');
  }, { lang, theme });
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname;
    const json = body => route.fulfill({ json: body });
    if (path === '/api/site/switches') return json({ valuation: true, metrics: 'new' });
    if (path === '/api/auth/me') return json({ user: { id: 1, is_admin: true, email: 'admin@example.test' } });
    if (path === '/api/catalog/companies') return json({ ok: true, companies });
    if (path === '/api/catalog/status' && status) return json(status);
    if (path === '/api/admin/terminal/valuations' && valuationResponse) return valuationResponse(route);
    if (path.startsWith('/api/catalog/index/')) return json({ ok: true, availability: { NSBU: { annual: [], quarter: [] } } });
    return json({ ok: true, items: [], rows: [], periods: [], series: {}, companies_synced: 2, total_reports: 0 });
  });
  await page.goto(`${lang === 'uz' ? '/uz' : ''}/catalog?t=SQBN&f=SUM`);
}

// The customer's prototype «UZStock_katalog_uproshchennyy»: a title with the
// catalogue's counts, one search with a «/» hint, quiet tool links and a ⋯ menu,
// and a sidebar of sector select, folded extra filters, a switch and a plain list.
test('the catalogue shell matches the prototype head, tools menu and sidebar', async ({page}) => {
  await setup(page, {status:{companies_synced:84, total_reports:3432, last_sync:'2026-12-15T09:41:00Z'}});
  const head = page.locator('.cs-head');
  await expect(head.getByRole('heading', {level:1, name:'Каталог эмитентов'})).toBeVisible();
  await expect(head.locator('.cs-title p')).toHaveText('84 эмитента · 3\u00a0432 отчёта · обновлено 15 дек., 14:41');
  const form = page.getByRole('search', {name:locales.ru.label});
  await expect(form.getByRole('combobox', {name:locales.ru.label})).toHaveAttribute('placeholder', locales.ru.hint);
  await expect(form.locator('kbd')).toHaveText('/');
  await expect(form.getByRole('button', {name:locales.ru.open, exact:true})).toHaveCount(0);
  await expect(form.locator('.terminal-screen-label')).toHaveCount(0);
  const tools = page.getByRole('navigation', {name:'Инструменты каталога'});
  await expect(tools.getByRole('link')).toHaveText(['Скринер', 'Монитор', 'Панели']);
  const more = tools.getByRole('button', {name:'Ещё', exact:true});
  await expect(more).toHaveAttribute('aria-expanded', 'false');
  await more.click();
  const menu = page.getByRole('menu');
  await expect(menu.getByRole('menuitem')).toHaveText(['Последние экраны', 'Справка и горячие клавиши', 'Синхронизировать всё', 'Админка']);
  // Esc closes the menu and nothing else: the screen stays where it was.
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(page).toHaveURL(/t=SQBN/);
  await more.click();
  await page.locator('.cs-title').click();
  await expect(menu).toHaveCount(0);
  await more.click();
  await menu.getByRole('menuitem', {name:'Справка и горячие клавиши'}).click();
  await expect(menu).toHaveCount(0);
  await expect(page.getByRole('dialog', {name:locales.ru.help})).toBeVisible();
  await page.keyboard.press('Escape');

  const side = page.getByRole('complementary', {name:'Эмитенты'});
  const sector = side.getByRole('combobox', {name:'Отрасль', exact:true});
  await expect(sector.locator('option')).toHaveText(['Все отрасли · 2', 'Телеком · 1', 'Финансы · 1']);
  const extra = side.locator('details');
  await expect(extra.locator('summary')).toHaveText('Ещё фильтры');
  await expect(extra).not.toHaveAttribute('open', '');
  await expect(side.getByRole('combobox', {name:'Тип отчёта', exact:true})).toBeHidden();
  await extra.locator('summary').click();
  await expect(side.getByRole('combobox', {name:'Тип отчёта', exact:true})).toBeVisible();
  await expect(side.getByRole('combobox', {name:'Год', exact:true})).toBeVisible();
  await expect(side.getByRole('checkbox', {name:'Только недооценённые', exact:true})).toHaveCount(1);
  await expect(side.locator('.cs-lhead')).toHaveText(/Эмитенты\s*2/);
  await expect(side.getByText('Результаты')).toHaveCount(0);
  // Issuers with НСБУ statements first, then by name; no logo, no report count.
  const items = side.locator('.catalog-company-item');
  await expect(items).toHaveCount(2);
  // The issuer's own name, as in the prototype: the legal form is left to the source.
  await expect(items.locator('b')).toHaveText(['Узпромстройбанк', 'O‘zbektelekom']);
  await expect(items.locator('small')).toHaveText(['SQBN · Финансы', 'UZTL · UZTLP · Телеком']);
  await expect(items.nth(1).locator('small .mono')).toHaveText('UZTL · UZTLP');
  await expect(items.locator('img, .chip-logo, .chip-logo-fallback, .catalog-company-count')).toHaveCount(0);
  await expect(items.first()).toHaveAttribute('aria-pressed', 'true');
  await sector.selectOption({label:'Телеком · 1'});
  await expect(items).toHaveCount(1);
  await expect(side.locator('.cs-lhead')).toHaveText(/Эмитенты\s*1/);

  await tools.getByRole('link', {name:'Скринер'}).click();
  await expect(page).toHaveURL(/view=EQS/);
  await expect(tools.getByRole('link', {name:'Скринер'})).toHaveAttribute('aria-current', 'page');
  await expect(side).toHaveCount(0);
  await tools.getByRole('link', {name:'Каталог'}).click();
  await expect(page).not.toHaveURL(/view=/);
  await expect(tools.getByRole('link', {name:'Каталог'})).toHaveCount(0);
  await expect(side).toBeVisible();
});

test('undervalued issuers compose with sector and search on mobile and recover from a failed load', async ({page}) => {
  let reads = 0;
  await setup(page, {width:390, valuationResponse:route => {
    reads += 1;
    if (reads === 1) return route.fulfill({status:503, json:{ok:false}});
    return route.fulfill({json:{ok:true, rows:[{ticker:'SQBN', period:'2025', standard:'NSBU', scope:'separate', price_to_value_pct:80}]}});
  }});
  // On a narrow screen the issuer list is one select under the filters.
  const sidebar = page.getByRole('complementary', {name:'Эмитенты'});
  const list = sidebar.getByRole('combobox', {name:'Эмитент', exact:true}).locator('option:not([value=""])');
  const count = sidebar.locator('.cs-lhead span').last();
  const filter = sidebar.getByRole('checkbox', {name:'Только недооценённые', exact:true});
  await expect(filter).toBeVisible();
  await expect(list).toHaveCount(2);
  expect(reads).toBe(0);
  await filter.check();
  await expect(sidebar.getByRole('alert')).toContainText('Не удалось загрузить оценки');
  await expect(count).toHaveText('—');
  await sidebar.getByRole('button', {name:'Повторить', exact:true}).click();
  await expect(list).toHaveCount(1);
  await expect(list).toContainText('SQBN');
  const sector = sidebar.getByRole('combobox', {name:'Отрасль', exact:true});
  await sector.selectOption({label:'Телеком · 1'});
  await expect(count).toHaveText('0');
  await expect(sidebar.getByText('Нет подходящих эмитентов')).toBeVisible();
  await sector.selectOption({label:'Все отрасли · 2'});
  const search = page.getByRole('combobox', {name:locales.ru.label});
  await search.fill('UZTLP');
  await expect(list).toHaveCount(0);
  await search.fill('Узпром');
  await expect(list).toHaveCount(1);
  await search.fill('');
  await filter.uncheck();
  await expect(list).toHaveCount(2);
  await filter.check();
  await expect(list).toHaveCount(1);
  expect(reads).toBe(2);
});

for (const [lang, copy] of Object.entries(locales)) {
  for (const [theme, width] of [['light', 1440], ['dark', 390]]) {
    test(`company search is clear and opens named results in ${lang}, ${theme}, ${width}px`, async ({ page }, testInfo) => {
      await setup(page, { lang, theme, width });
      const search = page.getByRole('combobox', { name: copy.label, exact: true });
      await expect(page.locator('.catalog-layout .catalog-search-field input')).toHaveCount(1);
      await expect(page.locator('.cs-side input[type="search"]')).toHaveCount(0);
      await expect(search).toHaveAttribute('placeholder', copy.hint);
      const form = page.getByRole('search', { name: copy.label });
      // Enter submits; the field carries the «/» hint instead of a button.
      await expect(form.getByRole('button', { name: copy.open, exact: true })).toHaveCount(0);
      await expect(form.locator('kbd')).toHaveText('/');
      expect(await search.evaluate(el => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(width < 621 ? 16 : 14);
      // Browser transforms can produce a fractional-pixel rounding remainder.
      expect((await form.locator('.terminal-command-field').boundingBox()).height).toBeGreaterThanOrEqual(41.99);
      await search.fill('O‘zbektelekom aksiyadorlik');
      await expect(page.locator('.catalog-company-item')).toHaveCount(1);
      await expect(page.locator('.catalog-company-item')).toContainText('UZTL');
      const result = page.getByRole('option', { name: /UZTL.*O‘zbektelekom/ });
      await expect(result).toBeVisible();
      await expect(result).toBeInViewport();
      await result.click();
      await expect(page).toHaveURL(/t=UZTL/);
      await expect(search).toHaveValue('');
      await expect(page.locator('.catalog-company-item')).toHaveCount(2);
      await expect(search).toHaveAttribute('aria-expanded', 'false');
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
      await page.locator('.catalog-layout').screenshot({ path: testInfo.outputPath('single-company-search.png') });
      await page.locator('.cs-head').getByRole('button', { name: copy.more, exact: true }).click();
      await page.getByRole('menuitem', { name: copy.helpMenu, exact: true }).click();
      const help = page.getByRole('dialog', { name: copy.help });
      await expect(help).toBeVisible();
      await expect(help).toContainText('SQBN PL');
      await page.keyboard.press('Escape');
      await expect(help).toHaveCount(0);
    });
  }
}

test('company search supports Enter, keyboard suggestions, and existing commands', async ({ page }) => {
  await setup(page);
  const search = page.getByRole('combobox', { name: locales.ru.label });
  await search.fill(companies[1].company_name);
  await expect(page.getByRole('option', { name: /UZTL.*O‘zbektelekom/ })).toBeVisible();
  await search.press('Escape');
  await expect(search).toHaveValue(companies[1].company_name);
  await search.press('Enter');
  await expect(page).toHaveURL(/t=UZTL/);
  await search.fill('Узпром');
  await search.press('ArrowDown');
  await search.press('Enter');
  await expect(page).toHaveURL(/t=SQBN/);
  await expect(search).toHaveValue('');
  await search.fill('UZTL BS');
  await expect(page.locator('.catalog-company-item')).toHaveCount(1);
  await expect(page.locator('.catalog-company-item')).toContainText('UZTL');
  await search.press('Enter');
  await expect(page).toHaveURL(/t=UZTL&f=BS/);
  await search.fill('SQBX PL');
  await search.press('Enter');
  await expect(page.getByRole('search', {name:locales.ru.label}).getByRole('status')).toContainText('SQBX');
  await expect(page).toHaveURL(/t=UZTL&f=BS/);
  await search.fill('SQBN B');
  await search.press('Tab');
  await expect(search).toHaveValue('SQBN BS ');
  await search.press('Enter');
  await expect(page).toHaveURL(/t=SQBN&f=BS/);
});

for (const theme of ['light', 'dark']) test(`catalog controls stay readable and issuer browsing is optional on phones (${theme})`, async ({page}) => {
  await setup(page, {theme, width:390});
  const more = page.locator('.cs-head').getByRole('button', {name:'Ещё', exact:true});
  expect(await textContrast(more)).toBeGreaterThanOrEqual(4.5);
  expect(await textContrast(page.locator('.account-button'))).toBeGreaterThanOrEqual(4.5);
  // The tool links fold into the ⋯ menu on a narrow screen.
  await expect(page.getByRole('navigation', {name:'Инструменты каталога'}).getByRole('link', {name:'Скринер'})).toBeHidden();
  await more.click();
  await expect(page.getByRole('menuitem', {name:'Скринер', exact:true})).toBeInViewport();
  await page.keyboard.press('Escape');
  await expect(more).toBeFocused();
  // The issuer list is one select; the long list stays out of the way.
  const picker = page.getByRole('combobox', {name:'Эмитент', exact:true});
  await expect(picker).toBeInViewport();
  await expect(page.locator('.cs-list')).toBeHidden();
  await picker.selectOption('UZTL');
  await expect(page).toHaveURL(/t=UZTL/);
  await expect(picker).toHaveValue('UZTL');
  await expect(page.locator('.terminal-tab.active span')).toBeVisible();
  await page.getByRole('combobox', {name:locales.ru.label}).fill('UZTL DQ');
  await page.getByRole('combobox', {name:locales.ru.label}).press('Enter');
  await expect(page.locator('.terminal-tab.active')).toBeInViewport();
  expect(await textContrast(page.locator('.terminal-tab.active'))).toBeGreaterThanOrEqual(4.5);
  await page.setViewportSize({width:1440,height:900});
  await expect(page.locator('.cs-list')).toBeVisible();
  await expect(picker).toBeHidden();
  await page.getByRole('combobox', {name:locales.ru.label}).fill('UZTL');
  await expect(page.locator('.cs-lhead')).toHaveText(/Эмитенты\s*1/);
});

test('the single search filters aliases, clears results, and receives catalog shortcuts', async ({page}) => {
  await setup(page);
  const search = page.getByRole('combobox', {name: locales.ru.label});
  const list = page.locator('.cs-side');
  await search.fill('  o‘zbektelekom   aksiyadorlik  ');
  await expect(list.locator('.catalog-company-item')).toHaveCount(1);
  await expect(list).toContainText('UZTL');
  await search.fill('UZTLP');
  await expect(list.locator('.catalog-company-item')).toHaveCount(1);
  await search.press('Enter');
  await expect(page).toHaveURL(/t=UZTL/);
  await expect(search).toHaveValue('');
  await expect(list.locator('.catalog-company-item')).toHaveCount(2);
  await search.fill('missing-issuer');
  await expect(list.locator('.catalog-company-item')).toHaveCount(0);
  await search.fill('');
  await expect(list.locator('.catalog-company-item')).toHaveCount(2);
  await search.blur();
  await page.keyboard.press('/');
  await expect(search).toBeFocused();
  const tools = page.getByRole('navigation', {name:'Инструменты каталога'});
  await tools.getByRole('link', {name:'Скринер'}).click();
  await expect(page.locator('.cs-side')).toHaveCount(0);
  await tools.getByRole('link', {name:'Каталог'}).click();
  await expect(search).toBeFocused();
  await expect(page.locator('.cs-side')).toBeVisible();
  await expect(page.locator('.catalog-layout .catalog-search-field input')).toHaveCount(1);
});

test('an empty issuer summary explains missing data without six blank KPI cards', async ({page}) => {
  await setup(page);
  await expect(page.locator('.terminal-summary-empty')).toContainText('Нет показателей для выбранной отчётности');
  await expect(page.locator('.terminal-summary-kpis')).toHaveCount(0);
  await expect(page.locator('.terminal-summary-narrative')).toHaveCount(0);
});
