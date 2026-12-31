import { test, expect } from '@playwright/test';

// The app's own look, «Атлас» (uzstock-mobile docs/DESIGN.md §6): saffron and plum
// headers, a market map on the board, the price line in the company's header. The
// website keeps its look. Capacitor is stood in for, and nothing leaves the machine.

const DAY = '2026-08-07';
const stocks = [
  { ticker: 'UZTL', type: 'stock', isin: 'UZUZTL', name: '«O‘zbektelekom» AK', last_price: 22000, close_price: 21497, volume: 9e8, last_trade_date: DAY },
  { ticker: 'KVTS', type: 'stock', isin: 'UZKVTS', name: 'Kvarts AJ', last_price: 3099, close_price: 2900, volume: 5e8, last_trade_date: DAY },
  { ticker: 'HMKB', type: 'stock', isin: 'UZHMKB', name: 'Hamkorbank ATB', last_price: 85.5, close_price: 90, volume: 8e8, last_trade_date: DAY },
];
// Every session of two years: 100 at the start, 829 at the end.
const history = Array.from({ length: 730 }, (_, i) => {
  const date = new Date(Date.UTC(2026, 7, 7) - (729 - i) * 864e5).toISOString().slice(0, 10);
  return { date, close: 100 + i, value: 1e6 };
});

async function open(page, path = '/', { native = true, user = null, favorites = [], width = 360, height = 760, theme = 'light', admin = false } = {}) {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.setViewportSize({ width, height });
  await page.addInitScript(({ native, user, theme }) => {
    if (native) window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'android' };
    localStorage.setItem('uz_track_internal', '1');
    localStorage.setItem('uz_stock_analyzer_theme', theme);
    sessionStorage.setItem('uz_sponsor_seen', '1');
    if (user) localStorage.setItem('uz_stock_analyzer_token', 'app-member');
  }, { native, user, theme });
  await page.route('https://uzstock.uz/**', (route) => route.fulfill({ status: 404, body: '' }));
  await page.route('**/api/**', (route) => {
    const { pathname } = new URL(route.request().url());
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    const account = { id: 7, email: 'app@example.test', full_name: 'Анна Ким', is_admin: admin };
    if (pathname === '/api/app/guest') return json({ ok: true, pass: 'guest-pass', expires_at: Date.now() / 1000 + 30 * 86400 });
    if (pathname === '/api/auth/me') return user ? json({ user: account }) : json({ detail: 'no' }, 401);
    if (pathname === '/api/favorites') return json({ ok: true, favorites });
    if (pathname === '/api/profile') return json({ user: account, favorites, notes: [], preferences: {} });
    if (pathname === '/api/market/stocks') return json({ stocks, trade_date: DAY, updated_at: `${DAY}T10:00:00Z` });
    if (pathname === '/api/securities') return json({ ok: true, securities: Object.fromEntries(stocks.map((s) => [s.ticker, { ...s, security_type: 'stock' }])) });
    if (/^\/api\/securities\/\w+\/info$/.test(pathname)) return json({ ok: true, security: stocks.find((s) => pathname.includes(`/${s.ticker}/`)) });
    if (pathname === '/api/companies') return json({ companies: stocks.map((s) => ({ ticker: s.ticker, company_name: s.name })) });
    if (pathname.startsWith('/api/price-history/')) return json({ ok: true, points: history, adjustments: [], as_of: DAY });
    return json({ ok: true });
  });
  await page.goto(path);
  return errors;
}

const color = (locator, property = 'background-color') => locator.evaluate((el, name) => getComputedStyle(el).getPropertyValue(name), property);
const sideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const SAFFRON = 'rgb(255, 197, 34)', PLUM = 'rgb(36, 16, 31)';

test('the app wears its own colours and type, and the website keeps its own', async ({ page }) => {
  const errors = await open(page);
  await expect(page.locator('.market-table tbody tr').first()).toBeVisible();
  expect(await color(page.locator('.app-header'))).toBe(SAFFRON);
  expect(await color(page.locator('.app-tabbar'))).toBe(PLUM);
  expect(await color(page.locator('body'), 'font-family')).toMatch(/^"?Onest/);
  expect(await color(page.locator('.app-header h1'), 'font-family')).toMatch(/^"?Unbounded/);
  expect(errors).toEqual([]);

  const site = await page.context().newPage();
  await open(site, '/market', { native: false });
  await expect(site.locator('.topbar')).toBeVisible();
  await expect(site.locator('.app-header')).toHaveCount(0);
  expect(await color(site.locator('body'), 'font-family')).not.toMatch(/Onest/);
});

test('in the dark theme the header is plum and the page behind it darker', async ({ page }) => {
  await open(page, '/', { theme: 'dark' });
  expect(await color(page.locator('.app-header'))).toBe('rgb(45, 18, 41)');
  expect(await color(page.locator('body'))).toBe('rgb(23, 11, 21)');
});

for (const width of [320, 360, 412]) {
  test(`the board opens on the market map, the leaders and its first rows at ${width}px`, async ({ page }) => {
    const errors = await open(page, '/', { width });
    await expect(page.getByRole('heading', { level: 1, name: 'Рынок' })).toBeVisible();
    await expect(page.locator('.app-market-sum')).toHaveText(/7 августа: 2 выросли, 1 упала/);
    const map = page.getByRole('group', { name: 'Карта рынка' });
    await expect(map.getByRole('button')).toHaveCount(3);
    await expect(map.getByRole('button', { name: /UZTL/ })).toContainText('+2,3%');
    expect(await color(map.getByRole('button', { name: /UZTL/ }))).toBe('rgb(0, 117, 107)');
    expect(await color(map.getByRole('button', { name: /HMKB/ }))).toBe('rgb(189, 33, 73)');
    // The board itself starts on the first screen, above the tabs.
    const row = await page.locator('.market-table tbody tr').first().boundingBox();
    expect(row.y + row.height).toBeLessThanOrEqual((await page.locator('.app-tabbar').boundingBox()).y);
    // Security, price and move fit without a sideways scroll.
    const move = await page.locator('.market-table tbody tr').first().locator('.market-change-badge').first().boundingBox();
    expect(move.x + move.width).toBeLessThanOrEqual(width);
    expect(await sideways(page)).toBeLessThanOrEqual(0);
    await map.getByRole('button', { name: /UZTL/ }).click();
    await expect(page).toHaveURL(/\/company\/UZTL$/);
    expect(errors).toEqual([]);
  });
}

test('the leaders are switched between growth, fall and turnover', async ({ page }) => {
  await open(page);
  const leaders = page.locator('.app-leaders');
  await expect(leaders.getByRole('button', { name: 'Рост' })).toHaveAttribute('aria-pressed', 'true');
  await expect(leaders).toContainText('KVTS');
  await expect(leaders).not.toContainText('HMKB');
  await leaders.getByRole('button', { name: 'Падение' }).click();
  await expect(leaders).toContainText('HMKB');
  await expect(leaders).not.toContainText('KVTS');
  await leaders.getByRole('button', { name: 'Ликвидность' }).click();
  await expect(leaders.locator('.app-leader')).toHaveCount(3);
});

test('the search in the header filters the board and gives the map its place back', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'Поиск' }).click();
  const field = page.getByRole('searchbox');
  await expect(field).toBeFocused();
  await field.fill('HMKB');
  await expect(page.locator('.market-table tbody tr')).toHaveCount(1);
  await expect(page.getByRole('group', { name: 'Карта рынка' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Закрыть поиск' }).click();
  await expect(page.locator('.market-table tbody tr')).toHaveCount(3);
  await expect(page.getByRole('group', { name: 'Карта рынка' })).toBeVisible();
});

test('the period stays in sight when it is not the session', async ({ page }) => {
  await open(page);
  await expect(page.locator('.market-period-control')).toBeHidden();
  await page.getByText('Фильтры и инструменты', { exact: true }).click();
  await page.locator('.market-period-control').getByRole('button', { name: '1М' }).click();
  await page.getByText('Фильтры и инструменты', { exact: true }).click();
  await expect(page.locator('.market-period-control')).toBeVisible();
});

for (const width of [320, 360]) {
  test(`the company page shows the price and its line before anything else at ${width}px`, async ({ page }) => {
    const errors = await open(page, '/company/KVTS', { width });
    const head = page.locator('.app-company-head');
    await expect(head.getByRole('heading', { level: 1 })).toHaveText('Kvarts');
    await expect(head.locator('.app-company-price')).toHaveText(/3\s099\s*сум/);
    await expect(head.locator('.app-company-move')).toHaveText(/\+199 \(\+6,86%\) за сессию 7 августа/);
    const periods = head.getByRole('group', { name: 'Период графика' });
    await expect(periods.getByRole('button')).toHaveText(['1Н', '1М', '3М', '6М', 'YTD', '1Г', '3Г', '5Л', 'Макс']);
    const line = head.getByRole('img');
    await expect(line).toHaveAttribute('data-from', '2025-08-08');
    await periods.getByRole('button', { name: '1М' }).click();
    await expect(line).toHaveAttribute('data-from', '2026-07-08');
    const box = await periods.boundingBox();
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    expect(box.y + box.height).toBeLessThanOrEqual((await page.locator('.app-tabbar').boundingBox()).y);
    // The chart with candles, drawings and comparison is one tab away, not twice on one screen.
    await expect(page.getByTestId('price-chart')).toHaveCount(0);
    await page.getByRole('button', { name: 'История цен' }).click();
    await expect(page.getByTestId('price-chart')).toBeVisible();
    expect(await sideways(page)).toBeLessThanOrEqual(0);
    expect(errors).toEqual([]);
  });
}

test('a finger on the line reads the price of that day', async ({ page }) => {
  await open(page, '/company/KVTS');
  const line = page.locator('.app-company-head').getByRole('img');
  await expect(line).toHaveAttribute('data-from', '2025-08-08');
  const box = await line.boundingBox();
  await page.mouse.move(box.x, box.y + 60);
  await expect(page.locator('.app-company-move')).toHaveText(/465 сум, 8 августа 2025/);
  await page.mouse.move(box.x + 1, box.y + box.height + 200);
  await expect(page.locator('.app-company-move')).toContainText('за сессию');
});

test('«Уведомить» opens the price alert for this company, and the form asks a guest to sign in', async ({ page }) => {
  await open(page, '/company/KVTS', { user: true });
  await page.getByRole('button', { name: 'Уведомить' }).click();
  await expect(page.getByRole('dialog')).toContainText('KVTS');
  const guest = await page.context().newPage();
  await guest.addInitScript(() => localStorage.removeItem('uz_stock_analyzer_token'));
  await open(guest, '/company/KVTS');
  await guest.getByRole('button', { name: 'Уведомить' }).click();
  await expect(guest.locator('input[type="password"]').first()).toBeVisible();
});

test('news opens on the stories; the map of regions and the search are behind their buttons', async ({ page }) => {
  const errors = await open(page, '/news');
  await expect(page.getByRole('heading', { level: 1, name: 'Новости' })).toHaveCount(1);
  const search = page.locator('.newsdesk-tools');
  await expect(search).toBeHidden();
  await page.getByRole('button', { name: 'Поиск' }).click();
  await expect(search).toBeVisible();
  await page.getByRole('button', { name: 'Поиск' }).click();
  await expect(search).toBeHidden();
  expect(await sideways(page)).toBeLessThanOrEqual(0);
  expect(errors).toEqual([]);
});

test('the watchlist draws the session of the saved securities', async ({ page }) => {
  await open(page, '/watchlist', { user: true, width: 320, favorites: [{ ticker: 'KVTS' }, { ticker: 'HMKB', price_alert_enabled: true }] });
  await expect(page.locator('.app-screen-sub')).toHaveText(/7 августа: 1 из 2 ваших бумаг выросла/);
  const bars = page.getByRole('img', { name: /KVTS \+6,86%, HMKB -5%/ });
  await expect(bars).toBeVisible();
  await expect(bars.locator('.app-bar.is-up')).toHaveCount(1);
  await expect(bars.locator('.app-bar.is-down')).toHaveCount(1);
  expect(await sideways(page)).toBeLessThanOrEqual(0);
});

test('«Ещё» offers an account to a guest and the profile to its owner', async ({ page }) => {
  await open(page, '/', { width: 320 });
  const more = page.getByRole('dialog', { name: 'Ещё' });
  await page.getByRole('navigation', { name: 'Разделы' }).getByRole('button', { name: 'Ещё' }).click();
  for (const name of ['Тепловая карта', 'Эмитенты', 'Курсы валют в банках', 'Сравнение компаний', 'Бэктест стратегий', 'Обратная связь', 'Войти', 'Создать аккаунт']) {
    await expect(more.getByRole('button', { name, exact: true })).toBeVisible();
  }
  await expect(more.getByRole('button', { name: 'Каталог отчётов' })).toHaveCount(0);
  await more.getByRole('button', { name: 'Создать аккаунт' }).click();
  await expect(page.getByRole('heading', { name: 'Создайте аккаунт' })).toBeVisible();

  const owner = await page.context().newPage();
  await open(owner, '/', { user: true, admin: true });
  await owner.getByRole('navigation', { name: 'Разделы' }).getByRole('button', { name: 'Ещё' }).click();
  const mine = owner.getByRole('dialog', { name: 'Ещё' });
  await expect(mine).toContainText('Анна Ким');
  await expect(mine.getByRole('button', { name: 'Профиль' })).toBeVisible();
  await expect(mine.getByRole('button', { name: 'Каталог отчётов' })).toBeVisible();
});

test('a tool has a way back in its header, and the bell is there for an account only', async ({ page }) => {
  await open(page, '/issuers');
  const header = page.locator('.app-header');
  await expect(header.getByRole('heading', { level: 1 })).toHaveText('Эмитенты');
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
  await expect(header.getByRole('button', { name: 'Уведомления' })).toHaveCount(0);
  await header.getByRole('button', { name: 'Назад' }).click();
  await expect(page.getByRole('dialog', { name: 'Ещё' })).toBeVisible();

  const member = await page.context().newPage();
  await open(member, '/', { user: true });
  await member.locator('.app-header').getByRole('button', { name: 'Уведомления' }).click();
  await expect(member.locator('.notif-panel')).toBeVisible();
});

test('the privacy policy and account deletion are reached inside the app, without an account', async ({ page }) => {
  // Google Play asks for the policy in the app itself, not only on the website.
  const errors = await open(page, '/', { width: 320 });
  await page.getByRole('navigation', { name: 'Разделы' }).getByRole('button', { name: 'Ещё' }).click();
  await page.getByRole('dialog', { name: 'Ещё' }).getByRole('button', { name: 'Конфиденциальность' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Политика конфиденциальности');
  expect(await sideways(page)).toBe(0);
  await expect(page.locator('.app-legal-links')).toBeHidden();
  await page.locator('.legal-page').getByRole('link', { name: 'Удаление аккаунта' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Удаление аккаунта');
  await page.locator('.app-header').getByRole('button', { name: 'Назад' }).click();
  await expect(page.getByRole('dialog', { name: 'Ещё' })).toBeVisible();
  expect(errors).toEqual([]);
});
