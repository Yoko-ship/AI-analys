import { test, expect } from '@playwright/test';

// The Android app (github.com/Yoko-ship/uzstock-mobile) runs this build inside
// Capacitor. Here Capacitor is stood in for by window.Capacitor, and every
// request that would reach uzstock.uz is answered locally: nothing leaves.

const stocks = [
  { ticker: 'KVTS', type: 'stock', isin: 'UZKVTS', name: 'Kvarts', last_price: 3099, close_price: 2900, volume: 5e8, last_trade_date: '2026-08-07' },
  { ticker: 'HMKB', type: 'stock', isin: 'UZHMKB', name: 'Hamkorbank', last_price: 95.49, close_price: 90, volume: 8e8, last_trade_date: '2026-08-07' },
];

async function openApp(page, { native = true, signedIn = true, path = '/', favorites = [], width = 360 } = {}) {
  const errors = [];
  const serverCalls = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.setViewportSize({ width, height: 800 });
  await page.addInitScript(({ native, signedIn }) => {
    if (native) window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'android' };
    try {
      localStorage.setItem('uz_track_internal', '1');
      sessionStorage.setItem('uz_sponsor_seen', '1');
      if (signedIn) localStorage.setItem('uz_stock_analyzer_token', 'app-member');
    } catch { /* storage blocked */ }
  }, { native, signedIn });
  // Anything addressed to the real server that the handlers below miss.
  await page.route('https://uzstock.uz/**', (route) => route.fulfill({ status: 404, body: '' }));
  await page.route('**/api/**', (route) => {
    const url = new URL(route.request().url());
    serverCalls.push(url.origin + url.pathname);
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (url.pathname === '/api/auth/me') return signedIn ? json({ user: { id: 7, email: 'app@example.test' } }) : json({ detail: 'no' }, 401);
    if (url.pathname === '/api/market/stocks') return json({ stocks, updated_at: '2026-08-07T10:00:00Z' });
    if (url.pathname === '/api/securities') return json({ ok: true, securities: Object.fromEntries(stocks.map((s) => [s.ticker, { ...s, security_type: 'stock' }])) });
    if (url.pathname === '/api/companies') return json({ companies: stocks.map((s) => ({ ticker: s.ticker, company_name: s.name })) });
    if (url.pathname === '/api/profile') return json({ user: { id: 7, email: 'app@example.test' }, favorites, notes: [], preferences: {} });
    return json({ ok: true });
  });
  await page.goto(path);
  return { errors, serverCalls };
}

test('the website keeps its own header and gets no app tab bar', async ({ page }) => {
  const { errors } = await openApp(page, { native: false, path: '/market' });
  await expect(page.locator('.market-table tbody tr').first()).toBeVisible();
  await expect(page.locator('nav.app-tabbar')).toHaveCount(0);
  await expect(page.locator('.topbar-burger')).toBeVisible();
  expect(errors).toEqual([]);
});

test('the app opens on the login screen when nobody is signed in', async ({ page }) => {
  const { errors, serverCalls } = await openApp(page, { signedIn: false });
  await expect(page.locator('input[type="password"]').first()).toBeVisible();
  // The app's own origin is https://localhost, which is not a developer's
  // machine: it must not ask production for the local demo session.
  expect(serverCalls.filter((call) => call.endsWith('/api/auth/local-session'))).toEqual([]);
  // The login screen is the app's first screen (DESIGN.md screen 9); the web's
  // «why sign in» dialog for visitors who clicked the board does not cover it.
  await expect(page.locator('dialog.guest-welcome[open]')).toHaveCount(0);
  await expect(page.locator('nav.app-tabbar')).toHaveCount(0);
  // Test credentials are not given to this build, so there is no guest entry.
  await expect(page.getByRole('button', { name: /Войти как гость/ })).toHaveCount(0);
  // The form is the whole screen (DESIGN.md screen 9): the site header, whose
  // «Войти» points at this very screen, and the quote strip, which has nothing
  // to show before sign-in, are not drawn.
  await expect(page.locator('.topbar')).toBeHidden();
  await expect(page.locator('.auth-market-strip')).toBeHidden();
  // The language is chosen before signing in, from the pill at the top.
  const language = page.getByRole('combobox', { name: 'Язык' });
  await expect(language).toBeInViewport();
  await language.selectOption('en');
  await expect(page.getByRole('combobox', { name: 'Language' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('a signed-in app opens on the board, talks to uzstock.uz and navigates by tabs', async ({ page }) => {
  const { errors, serverCalls } = await openApp(page);
  await expect(page.locator('.market-table tbody tr').first()).toBeVisible();
  expect(serverCalls).toContain('https://uzstock.uz/api/market/stocks');
  expect(serverCalls.every((call) => call.startsWith('https://uzstock.uz/'))).toBe(true);

  const tabs = page.locator('nav.app-tabbar');
  await expect(tabs.getByRole('button')).toHaveText(['Рынок', 'Избранное', 'Новости', 'Ещё']);
  await expect(tabs.getByRole('button', { name: 'Рынок' })).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('.topbar-burger')).toBeHidden();
  // Profile, theme, language and sign-out live under «Ещё»; the header's
  // account button would be a second door to the same rooms.
  await expect(page.locator('.account-button')).toBeHidden();
  // The areas under Android's status and gesture bars show the page's own
  // background, not the browser's white canvas.
  const [htmlBg, bodyBg] = await page.evaluate(() => [document.documentElement, document.body].map((el) => getComputedStyle(el).backgroundColor));
  expect(htmlBg).toBe(bodyBg);
  const bar = await tabs.boundingBox();
  expect(bar.y + bar.height).toBeLessThanOrEqual(800);
  expect(bar.y).toBeGreaterThan(700);

  await tabs.getByRole('button', { name: 'Новости' }).click();
  await expect(page).toHaveURL(/\/news/);
  await expect(tabs.getByRole('button', { name: 'Новости' })).toHaveAttribute('aria-current', 'page');

  await tabs.getByRole('button', { name: 'Ещё' }).click();
  const more = page.getByRole('dialog', { name: 'Ещё' });
  await expect(more).toBeVisible();
  for (const name of ['Тепловая карта', 'Курсы валют в банках', 'Эмитенты', 'Сравнение компаний', 'Обратная связь', 'Профиль']) {
    await expect(more.getByRole('button', { name })).toBeVisible();
  }
  await more.getByRole('button', { name: 'Курсы валют в банках' }).click();
  await expect(more).toBeHidden();
  await expect(page).toHaveURL(/\/currency/);
  // A tool opened from «Ещё» keeps that tab lit, not «Рынок».
  await expect(tabs.getByRole('button', { name: 'Ещё' })).toHaveAttribute('aria-current', 'page');

  await tabs.getByRole('button', { name: 'Избранное' }).click();
  await expect(page).toHaveURL(/\/watchlist$/);
  await expect(tabs.getByRole('button', { name: 'Избранное' })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('heading', { name: 'Избранное', level: 1 })).toBeVisible();
  expect(errors).toEqual([]);
});

// The board in the app (DESIGN.md screen 1): the leaders strip sits above the
// table, since the app has no main page to carry it; the map and sector views
// are under «Ещё»; a CSV download has nowhere to land in a WebView.
test('the app board leads with the movers strip and leaves out desktop tools', async ({ page }) => {
  const { errors } = await openApp(page);
  const board = page.locator('.market-board');
  await expect(board.locator('tbody tr').first()).toBeVisible();
  const movers = page.locator('.market-top-movers');
  await expect(movers).toBeVisible();
  await expect(movers.locator('.market-movers-col.up')).toContainText('KVTS');
  expect((await movers.boundingBox()).y).toBeLessThan((await board.boundingBox()).y);
  await expect(page.locator('.market-view-toggle')).toHaveCount(0);
  await expect(board.locator('.status-badge')).toHaveCount(0);
  await page.getByText('Фильтры и инструменты', { exact: true }).click();
  await expect(page.locator('.market-export-btn')).toHaveCount(0);
  // The page itself never scrolls sideways; only the table does.
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  expect(errors).toEqual([]);
});

test('the website board keeps its map switch, count and CSV export', async ({ page }) => {
  await openApp(page, { native: false, path: '/market' });
  await expect(page.locator('.market-table tbody tr').first()).toBeVisible();
  await expect(page.locator('.market-view-toggle')).toBeVisible();
  await page.getByText('Фильтры и инструменты', { exact: true }).click();
  await expect(page.locator('.market-export-btn')).toBeVisible();
});

// DESIGN.md screen 3: the reader's securities with the board's own price and
// session move, a tap away from the company and from their alert settings.
for (const width of [320, 360]) {
  test(`the watchlist tab lists saved securities with price and move at ${width}px`, async ({ page }) => {
    const { errors } = await openApp(page, { path: '/watchlist', width, favorites: [
      { ticker: 'KVTS', company_name: 'Kvarts', price_alert_enabled: true },
      { ticker: 'HMKB', company_name: 'Hamkorbank' },
    ] });
    const rows = page.locator('.app-watchlist-item');
    await expect(rows).toHaveCount(2);
    await expect(page.getByText('2 бумаги · по итогам сессии 07.08.2026')).toBeVisible();
    await expect(rows.nth(0)).toContainText('KVTS');
    await expect(rows.nth(0)).toContainText('3 099');
    await expect(rows.nth(0)).toContainText('+6,86%');
    await expect(rows.nth(1)).toContainText('95,49');
    await expect(rows.nth(0).getByRole('button', { name: /Настройки уведомлений: KVTS/ })).toHaveAttribute('aria-pressed', 'true');
    for (const row of await rows.all()) await expect(row).toBeInViewport({ ratio: 1 });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    await rows.nth(1).getByRole('button', { name: /HMKB/ }).first().click();
    await expect(page).toHaveURL(/\/company\/HMKB/);
    await expect(page.locator('nav.app-tabbar').getByRole('button', { name: 'Рынок' })).toHaveAttribute('aria-current', 'page');
    expect(errors).toEqual([]);
  });
}

// Starring is how a security reaches «Избранное»; in the app the star is in the
// company page's bar, not far down the page in the site's watch rail.
test('the company page has an app bar with back and a working star', async ({ page }) => {
  const toggles = [];
  page.on('request', (request) => { if (request.url().endsWith('/api/favorites/toggle')) toggles.push(request.postDataJSON()); });
  const { errors } = await openApp(page, { path: '/company/KVTS', favorites: [{ ticker: 'HMKB' }] });
  const bar = page.locator('.company-app-bar');
  await expect(bar).toContainText('KVTS');
  const star = bar.getByRole('button', { name: 'Избранное' });
  await expect(star).toHaveAttribute('aria-pressed', 'false');
  await star.click();
  await expect.poll(() => toggles.length).toBe(1);
  expect(toggles[0]).toMatchObject({ ticker: 'KVTS' });
  await expect(page.locator('.company-page-back')).toHaveCount(0);
  await expect(page.locator('.company-hero-watch')).toBeHidden();
  await bar.getByRole('button', { name: 'Назад' }).click();
  await expect(page).toHaveURL(/\/market/);
  expect(errors).toEqual([]);
});

test('the app profile leaves the watchlist and CSV export to the watchlist tab', async ({ page }) => {
  await openApp(page, { path: '/profile', favorites: [{ ticker: 'KVTS' }] });
  await expect(page.locator('.iw-tabs')).toBeVisible();
  await expect(page.locator('.iw-tabs').getByRole('button', { name: 'Избранное' })).toHaveCount(0);
  await expect(page.locator('#profile-favorites')).toHaveCount(0);
});

test('an empty watchlist says how to fill it and leads to the board', async ({ page }) => {
  await openApp(page, { path: '/watchlist' });
  await expect(page.getByText('Добавляйте компании в избранное на рынке или в карточке компании.')).toBeVisible();
  await page.getByRole('button', { name: 'Открыть рынок' }).click();
  await expect(page).toHaveURL(/\/market/);
});

test('on the website /watchlist is the profile, where the site keeps the watchlist', async ({ page }) => {
  await openApp(page, { native: false, path: '/watchlist' });
  await expect(page.locator('.app-watchlist')).toHaveCount(0);
  await expect(page.locator('.profile-command-center')).toBeVisible();
});

test('the app says when the phone is offline and recovers by itself', async ({ page, context }) => {
  await openApp(page);
  await expect(page.locator('.market-table tbody tr').first()).toBeVisible();
  await context.setOffline(true);
  const notice = page.getByRole('alert').filter({ hasText: 'Нет подключения к интернету' });
  await expect(notice).toBeVisible();
  await context.setOffline(false);
  await expect(notice).toBeHidden();
});
