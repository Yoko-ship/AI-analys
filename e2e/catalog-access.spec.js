import { test, expect } from '@playwright/test';
import { setupCatalogPages } from './helpers/catalog-pages.js';

// `catalog` is what the owner's switch says; null is a request that failed.
async function accessFixture(page, { signedIn = false, admin = false, pro = false, ready = Promise.resolve(), catalog = 'admins', switchesReady = Promise.resolve() } = {}) {
  await page.addInitScript(({ signedIn }) => {
    localStorage.setItem('uz_stock_analyzer_language', 'en');
    if (signedIn) localStorage.setItem('uz_stock_analyzer_token', 'catalog-access-session');
  }, { signedIn });
  const requests = [];
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    const json = body => route.fulfill({ json: body });
    if (path === '/api/auth/me') {
      await ready;
      return json({ user: { id: 1, email: 'catalog@example.test', is_admin: admin, pro_access: pro } });
    }
    if (path === '/api/site/switches') {
      await switchesReady;
      return catalog === null ? route.fulfill({ status: 503, json: {} }) : json({ valuation: true, metrics: 'new', catalog });
    }
    if (path.startsWith('/api/catalog/') || path.startsWith('/api/terminal/')) requests.push(path);
    if (path === '/api/catalog/companies') return json({ ok: true, companies: [{ ticker: 'HMKB', company_name: 'Hamkorbank', sector: 'finance' }] });
    if (path === '/api/catalog/index/HMKB') return json({ ok: true, company_name: 'Hamkorbank', availability: { NSBU: { annual: [{ year: 2025, quarter: 0 }], quarter: [] } } });
    return json({ ok: true, companies: [], securities: {}, items: [], rows: [], points: [], rates: [] });
  });
  return requests;
}

for (const role of ['guest', 'member', 'pro']) {
  test(`company directory and comparison menu entries stay hidden for ${role}`, async ({page}) => {
    await accessFixture(page, {signedIn:role !== 'guest', pro:role === 'pro'});
    await page.goto('/');
    await expect(page.locator('.lv-h1')).toBeVisible();
    if(role !== 'guest') await expect(page.locator('.account-button')).toBeVisible();
    await page.locator('.topbar-nav').getByRole('button',{name:'Market',exact:true}).hover();
    const menu=page.getByRole('menu');
    await expect(menu.getByRole('menuitem',{name:'Exchange instruments',exact:true})).toBeVisible();
    for(const name of ['Company directory','Compare companies']) {
      await expect(menu.getByRole('menuitem',{name,exact:true})).toHaveCount(0);
      await expect(page.locator('.nav-dd-mobile-item').filter({hasText:name})).toHaveCount(0);
    }
    await page.setViewportSize({width:390,height:844});
    await page.getByRole('button',{name:'Open menu',exact:true}).click();
    for(const name of ['Company directory','Compare companies'])
      await expect(page.locator('.topbar-nav').getByRole('button',{name,exact:true})).toHaveCount(0);
    await expect(page.locator('.topbar-nav').getByRole('button',{name:'Market map',exact:true})).toBeVisible();
  });
}

test('company menu entries stay removed before and after admin verification and logout',async({page})=>{
  let verify;
  const ready=new Promise(resolve=>{verify=resolve;});
  await accessFixture(page,{signedIn:true,admin:true,ready});
  await page.goto('/');
  const market=page.locator('.topbar-nav').getByRole('button',{name:'Market',exact:true});
  try {
    await market.hover();
    await expect(page.getByRole('menu')).toBeVisible();
    await expect(page.getByRole('menuitem',{name:'Company directory',exact:true})).toHaveCount(0);
    await expect(page.getByRole('menuitem',{name:'Compare companies',exact:true})).toHaveCount(0);
  } finally {verify();}
  await expect(page.locator('.account-button')).toBeVisible();
  await market.hover();
  await expect(page.locator('#header-menu-market').getByRole('menuitem')).toHaveText(['Exchange instruments','Market map','Bank exchange rates']);
  await expect(page.getByRole('menuitem',{name:'Company directory',exact:true})).toHaveCount(0);
  await expect(page.getByRole('menuitem',{name:'Compare companies',exact:true})).toHaveCount(0);
  await page.setViewportSize({width:390,height:844});
  await page.getByRole('button',{name:'Open menu',exact:true}).click();
  for(const name of ['Company directory','Compare companies'])
    await expect(page.locator('.topbar-nav').getByRole('button',{name,exact:true})).toHaveCount(0);
  await page.getByRole('button',{name:'Close menu',exact:true}).click();
  await page.locator('.account-button').click();
  await page.getByRole('button',{name:'Log out',exact:true}).click();
  await expect(page.locator('.account-avatar-guest')).toBeVisible();
  await expect(page.getByRole('banner').getByRole('button',{name:'Sign in',exact:true})).toBeVisible();
  for(const name of ['Company directory','Compare companies'])
    await expect(page.locator('.nav-dd-mobile-item').filter({hasText:name})).toHaveCount(0);
});

const denied = page => page.getByRole('heading', { name: 'Administrators only', exact: true });
const signIn = page => page.locator('input[type="password"]').first();

for (const role of ['member', 'pro']) for (const catalog of ['admins', null]) {
  test(`${role} cannot open the catalog or find it in either menu while it is ${catalog ? 'closed' : 'not known to be open'}`, async ({ page }) => {
    const requests = await accessFixture(page, { signedIn: true, pro: role === 'pro', catalog });
    await page.goto('/catalog?t=HMKB&f=SUM');
    await expect(page.locator('.account-button')).toBeVisible();
    await expect(denied(page)).toBeVisible();
    await expect(page.locator('.nav-catalog-wrap')).toHaveCount(0);
    await expect(page.locator('.terminal-command')).toHaveCount(0);
    expect(requests).toEqual([]);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole('button', { name: 'Open menu', exact: true }).click();
    await expect(page.locator('.nav-catalog-wrap')).toHaveCount(0);
    await page.getByRole('button', { name: 'Close menu', exact: true }).click();
    await page.getByRole('button', { name: 'Back to the site', exact: true }).click();
    await expect(page.locator('.lv-h1')).toBeVisible();
    await page.goBack();
    await expect(denied(page)).toBeVisible();
    await page.goto('/uz/catalog?t=HMKB&f=PL');
    await expect(page.getByRole('heading', { name: 'Faqat administratorlar uchun', exact: true })).toBeVisible();
    await expect(page.locator('.terminal-command')).toHaveCount(0);
  });
}

for (const catalog of ['open', 'admins']) test(`a visitor without an account is asked to sign in and reads nothing (${catalog})`, async ({ page }) => {
  const requests = await accessFixture(page, { catalog });
  await page.goto('/catalog?t=HMKB&f=SUM');
  await expect(signIn(page)).toBeVisible();
  await expect(page.locator('.nav-catalog-wrap, .terminal-command')).toHaveCount(0);
  expect(requests).toEqual([]);
});

test('the catalog waits for the owner\'s switch without a denial or a sign-in page', async ({ page }) => {
  let answer;
  const requests = await accessFixture(page, { signedIn: true, catalog: 'open', switchesReady: new Promise(resolve => { answer = resolve; }) });
  await page.goto('/catalog?t=HMKB&f=CF');
  try {
    await expect(page.locator('.account-button')).toBeVisible();
    await expect(page.getByRole('status').filter({ hasText: 'Checking access' })).toBeVisible();
    await expect(denied(page)).toHaveCount(0);
    await expect(signIn(page)).toHaveCount(0);
    expect(requests).toEqual([]);
  } finally { answer(); }
  await expect(page.getByRole('heading', { name: 'Hamkorbank', exact: true })).toBeVisible();
  await page.locator('.account-button').click();
  await page.getByRole('button', { name: 'Log out', exact: true }).click();
  await expect(page.locator('.nav-catalog-wrap')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Hamkorbank', exact: true })).toHaveCount(0);
  await expect(page).not.toHaveURL(/\/catalog/); // signing out leaves the page a moment after it clears it
  await page.goBack();
  await expect(signIn(page)).toBeVisible();
});

// The open catalog: every ordinary tab for any account, its four tools for administrators alone.
const TOOLS = /^(Скринер|Монитор|Панели|Админка|Оценка)$/;
const READERS = { member: { id: 2, email: 'member@example.test' }, pro: { id: 3, email: 'pro@example.test', pro_access: true } };
async function openAs(page, role, options = {}) {
  const asked = [];
  page.on('request', request => asked.push(new URL(request.url()).pathname));
  await setupCatalogPages(page, { user: READERS[role], switches: { valuation: true, metrics: 'new', catalog: 'open' }, func: 'SUM', ...options });
  return { closed: () => asked.filter(path => path.startsWith('/api/admin/') || path === '/api/terminal/screener') };
}

for (const role of ['member', 'pro']) test(`${role} browses the open catalog on a computer without its four tools`, async ({ page }, info) => {
  const { closed } = await openAs(page, role);
  await expect(page.locator('.nav-catalog-wrap')).toBeVisible();
  const issuer = page.getByTestId('issuer-page');
  for (const [name, code] of [['Прибыль и убыток', 'PL'], ['Баланс', 'BS'], ['Коэффициенты', 'RAT'], ['Аналоги', 'RV'], ['Дивиденды', 'DVD'], ['Отчёты', 'CF'], ['Новости', 'CN'], ['Обзор', null]]) {
    await issuer.getByRole('tab', { name, exact: true }).click();
    await expect(issuer.getByRole('tab', { name, exact: true })).toHaveAttribute('aria-selected', 'true');
    await expect(issuer.locator('.tabc-root')).toBeVisible();
    await expect.poll(() => new URL(page.url()).searchParams.get('f')).toBe(code);
  }
  await expect(issuer.getByRole('tab', { name: TOOLS })).toHaveCount(0);
  await expect(issuer.getByRole('button', { name: 'Обновить данные компании' })).toHaveCount(0);
  await expect(page.locator('.cs-tools a')).toHaveCount(0);
  await expect(page.getByText('Только недооценённые')).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('catalog-open.png') });

  await page.locator('.cs-more-btn').click();
  await expect(page.locator('.cs-menu').getByRole('menuitem')).toHaveText(['Последние экраны', 'Справка и горячие клавиши']);
  await page.locator('.cs-menu').getByRole('menuitem').last().click();
  const help = page.locator('.terminal-help-grid');
  await expect(help.getByRole('button', { name: 'RAT', exact: true })).toBeVisible();
  await expect(help.getByRole('button', { name: /^(EQS|MON|PNL|ADM|FV)$/ })).toHaveCount(0);
  await page.keyboard.press('Escape');

  await page.locator('body').press('5'); // «Оценка» for an administrator
  await expect(issuer.getByRole('tab', { name: 'Обзор', exact: true })).toHaveAttribute('aria-selected', 'true');
  const search = page.locator('.terminal-command').getByRole('combobox');
  for (const code of ['EQS', 'MON', 'PNL', 'ADM']) {
    await search.fill(code);
    await expect(page.locator('#terminal-command-suggestions [role="option"]')).toHaveCount(0);
    await search.press('Enter');
    await expect(page.locator('#terminal-search-message')).toContainText(`«${code}» не найдено`);
  }
  await search.fill('HMKB FV');
  await expect(page.locator('#terminal-command-suggestions [role="option"]')).toHaveCount(0);
  await search.press('Enter');
  await expect(issuer.locator('.tabc-root')).toBeVisible();
  await expect(page).not.toHaveURL(/view=|f=FV/);
  expect(closed()).toEqual([]);
});

for (const role of ['member', 'pro']) test(`${role} browses the open catalog on a phone without its four tools`, async ({ page }, info) => {
  const { closed } = await openAs(page, role, { width: 390 });
  const issuer = page.getByTestId('issuer-page'), sections = issuer.getByRole('navigation', { name: 'Разделы' });
  await expect(sections.getByRole('button')).toHaveText(['Обзор', 'Финансы', 'Сравнение', 'Дивиденды', 'Ещё']);
  for (const [section, tab] of [['Финансы', 'Баланс'], ['Сравнение', 'Аналоги']]) {
    await sections.getByRole('button', { name: section, exact: true }).click();
    await issuer.getByRole('tab', { name: tab, exact: true }).click();
    await expect(issuer.getByRole('tab', { name: tab, exact: true })).toHaveAttribute('aria-selected', 'true');
  }
  await sections.getByRole('button', { name: 'Дивиденды', exact: true }).click();
  await expect(page).toHaveURL(/f=DVD/);
  for (const [name, code] of [['Отчёты', 'CF'], ['Новости', 'CN']]) {
    await sections.getByRole('button', { name: /Ещё$/ }).click(); // the warning's own words come before it
    await page.getByRole('dialog', { name: 'Ещё' }).getByRole('button', { name }).click();
    await expect(page).toHaveURL(new RegExp(`f=${code}`));
  }
  await expect(page.getByRole('button', { name: TOOLS })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  await page.screenshot({ path: info.outputPath('catalog-open-phone.png') });
  await page.getByRole('button', { name: 'Открыть меню', exact: true }).click();
  await expect(page.locator('.nav-catalog-wrap')).toBeVisible();
  expect(closed()).toEqual([]);
});

for (const width of [1440, 390]) for (const link of ['view=EQS', 'view=MON', 'view=PNL', 'view=ADM', 'f=FV']) {
  test(`an old link to ${link} opens the company page for a member (${width}px)`, async ({ page }) => {
    const { closed } = await openAs(page, 'member', { width, start: `/catalog?t=AGBA&${link}` });
    await expect(page.locator('.terminal-market-screen, .terminal-work-panel, .terminal-admin-tabs, .terminal-valuation')).toHaveCount(0);
    await expect(page).toHaveURL(/t=AGBA(?!.*(view=|f=FV))/);
    expect(closed()).toEqual([]);
  });
}

test('screens an administrator left in the tab stay closed to the next reader', async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem('uz_terminal_last', JSON.stringify([
    { ticker: 'HMKB', func: 'SUM', market: 'EQS', form: 'NSBU', text: 'EQS' }, { ticker: 'HMKB', func: 'FV', form: 'NSBU', text: 'HMKB FV' }, { ticker: 'HMKB', func: 'BS', form: 'NSBU', text: 'HMKB BS' }])));
  const { closed } = await openAs(page, 'member');
  await page.evaluate(() => { history.pushState(history.state, '', '/catalog?t=HMKB&view=EQS'); history.pushState(history.state, '', '/catalog?t=HMKB'); });
  await page.goBack();
  await expect(page).toHaveURL(/t=HMKB(?!.*view=)/);
  await expect(page.locator('.terminal-market-screen')).toHaveCount(0);
  await page.locator('.cs-more-btn').click();
  await page.getByRole('menuitem', { name: 'Последние экраны' }).click();
  await expect(page.locator('.terminal-last strong')).toHaveText(['HMKB BS']);
  expect(closed()).toEqual([]);
});

test('an administrator keeps every tool and bookmark whichever way the switch stands', async ({ page }) => {
  test.setTimeout(90_000); // nine full loads of the catalog: too many for 30 s on a busy computer
  const switches = { valuation: true, metrics: 'new', catalog: 'open' };
  await setupCatalogPages(page, { switches, start: '/catalog?t=HMKB&view=EQS', waitFor: '.terminal-market-screen' });
  for (switches.catalog of ['open', 'admins']) {
    await page.goto('/catalog?t=HMKB&view=EQS');
    await expect(page.locator('.terminal-market-screen')).toBeVisible();
    await expect(page.locator('.cs-tools a')).toHaveText(['Каталог', 'Скринер', 'Монитор', 'Панели']);
    await page.reload();
    await expect(page.locator('.terminal-market-screen')).toBeVisible();
    await expect(page).toHaveURL(/view=EQS/);
    await page.goto('/catalog?t=HMKB&f=FV');
    await expect(page.getByRole('tab', { name: 'Оценка', exact: true })).toHaveAttribute('aria-selected', 'true');
    await page.reload();
    await expect(page.getByRole('tab', { name: 'Оценка', exact: true })).toHaveAttribute('aria-selected', 'true');
    await expect(page).toHaveURL(/f=FV/);
    await expect(page.getByRole('button', { name: 'Обновить данные компании' })).toBeVisible();
  }
});

test('the owner closes and reopens the catalog in the admin panel', async ({ page }) => {
  const put = [];
  let state = { valuation: 'hidden', metrics: 'new', catalog: 'open' };
  await setupCatalogPages(page, { start: '/catalog?t=HMKB&view=ADM', waitFor: '.terminal-admin-tabs', beforeNavigate: () => page.route('**/api/admin/terminal/switches**', route => {
    if (route.request().method() === 'PUT') {
      const name = new URL(route.request().url()).pathname.split('/').at(-1), { value } = route.request().postDataJSON();
      put.push([name, value]);
      state = { ...state, [name]: value };
    }
    return route.fulfill({ json: { ok: true, switches: state } });
  }) });
  await page.locator('.terminal-admin-tabs').getByRole('button', { name: 'Переключатели', exact: true }).click();
  const group = page.getByRole('group', { name: 'Каталог', exact: true });
  await expect(group.getByRole('button', { name: 'Открыт', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.terminal-switches')).toContainText('Скринер, монитор, панели и вкладка «Оценка» остаются только у администраторов');
  await group.getByRole('button', { name: 'Только администраторам', exact: true }).click();
  await expect(group.getByRole('button', { name: 'Только администраторам', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await group.getByRole('button', { name: 'Открыт', exact: true }).click();
  await expect(group.getByRole('button', { name: 'Открыт', exact: true })).toHaveAttribute('aria-pressed', 'true');
  expect(put).toEqual([['catalog', 'admins'], ['catalog', 'open']]);
});

test('the owner sees which figures would get a warning before turning them on', async ({ page }) => {
  let state = { valuation: 'hidden', metrics: 'new', warnings: 'off', catalog: 'open' }, asked = 0;
  await setupCatalogPages(page, { start: '/catalog?t=HMKB&view=ADM', waitFor: '.terminal-admin-tabs', beforeNavigate: async () => {
    await page.route('**/api/admin/terminal/switches**', route => {
      if (route.request().method() === 'PUT') state = { ...state, warnings: route.request().postDataJSON().value };
      return route.fulfill({ json: { ok: true, switches: state } });
    });
    await page.route('**/api/admin/audit/warnings', route => { asked++; return route.fulfill({ json: { ok: true, figures: 2, companies: [
      { ticker: 'AAAA', figures: [{ metric: 'roe', kind: 'sound_year', value: 30, year: 2025 }] }, { ticker: 'BBBB', figures: [{ metric: 'cir', kind: 'one_off', value: 15.1, year: null }] }] } }); });
  } });
  await page.locator('.terminal-admin-tabs').getByRole('button', { name: 'Переключатели', exact: true }).click();
  const group = page.getByRole('group', { name: 'Предупреждения ⚠ для читателей' });
  await expect(group.getByRole('button', { name: 'Не показывать', exact: true })).toHaveAttribute('aria-pressed', 'true');
  expect(asked, 'the list is made only when it is opened').toBe(0);
  await page.getByText('Какие показатели получат ⚠').click();
  const list = page.locator('.switch-warnings li');
  await expect(list).toHaveText(['AAAA ROE 30% (за 2025 год, свежий отчёт не сходится)', /^BBBB Расходы \/ доходы 15,1% \(разовая операция\)$/]);
  await group.getByRole('button', { name: 'Показывать', exact: true }).click();
  await expect(group.getByRole('button', { name: 'Показывать', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText('Какие показатели сейчас с ⚠')).toBeVisible();
});

for (const warnings of [true, false]) test(`the screener can leave out companies with warnings only while they are ${warnings ? 'on' : 'off'}`, async ({ page }) => {
  const unified = { base: { kind: 'ttm', year: 2026, end: '2026-09-30' }, end: '2026-09-30' };
  const row = (ticker, extra) => ({ ticker, name: ticker, kind: 'bank', standard: 'NSBU', scope: 'separate', period: '2025', roe: 20, roa: 3, pb: 1, pe: 5, unified, marks: {}, ...extra });
  const rows = [row('GOOD'), row('LOSS', { pe: null, marks: { pe: { value: null, status: 'loss' } } }),
    row('DOUB', { roe: null, marks: { roe: { value: 30, status: 'sound_year', refuted: 'balance', about: 'equity', instead: '2026-09-30', period: { kind: 'last_year', year: 2025, end: '2025-12-31' } } } })];
  await setupCatalogPages(page, { switches: { valuation: true, metrics: 'new', catalog: 'open', warnings }, start: '/catalog?t=HMKB&view=EQS', waitFor: '.terminal-market-screen',
    beforeNavigate: () => page.route('**/api/terminal/screener?**', route => route.fulfill({ json: { ok: true, rows, years: ['2025'] } })) });
  const named = page.locator('.terminal-screener tbody tr'), box = page.getByRole('checkbox', { name: 'Скрыть с предупреждениями' });
  await expect(named).toHaveCount(3);
  await expect(named.filter({ hasText: 'DOUB' })).toContainText('⚠ за 2025 год');
  if (!warnings) return expect(box).toHaveCount(0);
  await expect(box).not.toBeChecked();
  await box.check();
  await expect(named).toHaveCount(2);
  await expect(named.filter({ hasText: 'DOUB' })).toHaveCount(0);
  await box.uncheck();
  await expect(named).toHaveCount(3);
});

test('an admin bookmark waits for verified access, survives reload, and closes on logout', async ({ page }, testInfo) => {
  let verify;
  const ready = new Promise(resolve => { verify = resolve; });
  const requests = await accessFixture(page, { signedIn: true, admin: true, ready });
  await page.goto('/catalog?t=HMKB&f=CF');
  try {
    await expect(page.getByRole('status').filter({ hasText: 'Checking access' })).toBeVisible();
    await expect(page.locator('.nav-catalog-wrap')).toHaveCount(0);
    expect(requests).toEqual([]);
  } finally { verify(); }
  await expect(page.getByRole('heading', { name: 'Hamkorbank', exact: true })).toBeVisible();
  await expect(page.locator('.nav-catalog-wrap')).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Hamkorbank', exact: true })).toBeVisible();
  await expect(page).toHaveURL(/t=HMKB.*f=CF/);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Open menu', exact: true }).click();
  await expect(page.locator('.nav-catalog-wrap')).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('catalog-admin-mobile.png'), fullPage: true, animations: 'disabled' });
  await page.getByRole('button', { name: 'Close menu', exact: true }).click();
  await page.locator('.account-button').click();
  await page.getByRole('button', { name: 'Log out', exact: true }).click();
  await expect(page.locator('.nav-catalog-wrap')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Hamkorbank', exact: true })).toHaveCount(0);
  await expect(page).not.toHaveURL(/\/catalog/); // signing out leaves the page a moment after it clears it
  await page.goBack();
  await expect(signIn(page)).toBeVisible();
});

test('a session the server cannot check ends at the sign-in page, not in a wait', async ({ page }) => {
  await accessFixture(page, { signedIn: true, catalog: 'open' });
  await page.route('**/api/auth/me', route => route.fulfill({ status: 503, json: {} }));
  await page.goto('/catalog?t=HMKB&f=SUM');
  await expect(signIn(page)).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Checking access' })).toHaveCount(0);
});

test('a member can add watchlist companies without being sent to the hidden catalog', async ({ page }) => {
  await accessFixture(page, { signedIn: true });
  await page.goto('/profile');
  await page.getByRole('button', { name: /Add company/ }).click();
  await expect(page).toHaveURL(/\/market$/);
  await expect(page.locator('.nav-catalog-wrap')).toHaveCount(0);
});
