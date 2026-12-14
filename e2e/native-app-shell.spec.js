import { test, expect } from '@playwright/test';

// The Android app (github.com/Yoko-ship/uzstock-mobile) runs this build inside
// Capacitor. Here Capacitor is stood in for by window.Capacitor, and every
// request that would reach uzstock.uz is answered locally: nothing leaves.

const stocks = [
  { ticker: 'KVTS', type: 'stock', isin: 'UZKVTS', name: 'Kvarts', last_price: 3099, close_price: 2900, volume: 5e8, last_trade_date: '2026-08-07' },
  { ticker: 'HMKB', type: 'stock', isin: 'UZHMKB', name: 'Hamkorbank', last_price: 95.49, close_price: 90, volume: 8e8, last_trade_date: '2026-08-07' },
];

async function openApp(page, { native = true, signedIn = true, path = '/' } = {}) {
  const errors = [];
  const serverCalls = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.setViewportSize({ width: 360, height: 800 });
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
    if (url.pathname === '/api/profile') return json({ user: { id: 7, email: 'app@example.test' }, favorites: [], notes: [], preferences: {} });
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
  // Google refuses its sign-in page inside a WebView, on either screen.
  await expect(page.getByRole('button', { name: /Google/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Создать', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Создайте аккаунт' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Google/ })).toHaveCount(0);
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

  await tabs.getByRole('button', { name: 'Избранное' }).click();
  await expect(page).toHaveURL(/\/profile/);
  await expect(page.getByRole('button', { name: 'Избранное', pressed: true })).toBeVisible();
  expect(errors).toEqual([]);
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
