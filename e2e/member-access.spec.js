import { test, expect } from '@playwright/test';

for (const [language, notice] of [
  ['ru', 'Войдите, чтобы просматривать данные рынка'],
  ['uz', 'Bozor ma’lumotlarini ko‘rish uchun tizimga kiring'],
]) {
  test(`guest notice is readable in ${language}`, async ({page}) => {
    await page.addInitScript(lang => localStorage.setItem('uz_stock_analyzer_language', lang), language);
    await page.route('**/api/**', route => route.fulfill({json: {ok: true}}));
    await page.goto(language === 'uz' ? '/uz' : '/');
    await expect(page.locator('#landing-market')).toContainText(notice);
  });
}

test('visitors must sign in for menu pages and direct links', async ({ page }, info) => {
  await page.addInitScript(() => localStorage.setItem('uz_stock_analyzer_language', 'en'));
  await page.route('**/api/**', route => route.fulfill({ json: { ok: true, items: [], stocks: [], companies: [] } }));
  for (const path of ['/market', '/catalog', '/news', '/feedback', '/uz/company/UZTL']) {
    await page.goto(path);
    await expect(page.locator('input[type="password"]').first()).toBeVisible();
    await expect(page.locator('.market-table, .news-feed')).toHaveCount(0);
  }
  await page.goto('/');
  await expect(page.locator('.lv-h1')).toBeVisible();
  await expect(page.locator('#landing-market')).toContainText('Sign in to view market data');
  await page.locator('#landing-market').screenshot({ path: info.outputPath('guest-market.png') });
  await page.locator('.topbar-nav').getByRole('button', { name: 'Market', exact: true }).click();
  await expect(page.locator('input[type="password"]').first()).toBeVisible();
});

test('signed-in readers send their session on news requests', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('uz_stock_analyzer_token', 'member-test'));
  let newsAuthorization;
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/news/feed') newsAuthorization = route.request().headers().authorization;
    await route.fulfill({ json: { ok: true, user: { id: 7, email: 'reader@example.test' }, items: [], stocks: [], companies: [], favorites: [] } });
  });
  await page.goto('/news');
  await expect.poll(() => newsAuthorization).toBe('Bearer member-test');
  await expect(page.locator('input[type="password"]')).toHaveCount(0);
});

for (const width of [1440, 390]) {
  test(`sign-in returns to the requested news page and expiry locks it at ${width}px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 });
    await page.addInitScript(() => localStorage.setItem('uz_stock_analyzer_language', 'en'));
    const user = { id: 7, email: 'reader@example.test', full_name: 'Reader' };
    let expired = false;
    await page.route('**/api/**', async route => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/api/auth/local-session') return route.fulfill({ status: 404, json: {} });
      if (path === '/api/auth/login') return route.fulfill({ json: { ok: true, token: 'member-test', user } });
      if (path === '/api/news/feed' && expired) return route.fulfill({ status: 401, json: { detail: 'Invalid or expired token' } });
      return route.fulfill({ json: { ok: true, user, items: [], stocks: [], companies: [], favorites: [] } });
    });
    await page.goto('/news');
    await expect(page.locator('input[type="password"]').first()).toBeVisible();
    await page.screenshot({ path: info.outputPath(`sign-in-${width}.png`), fullPage: true });
    await page.locator('input[type="email"]').first().fill(user.email);
    await page.locator('input[type="password"]').first().fill('example-password');
    await page.locator('form').filter({ has: page.locator('input[type="password"]') }).locator('button[type="submit"]').click();
    await expect(page.locator('input[type="password"]')).toHaveCount(0);
    await expect(page).toHaveURL(/\/news$/);
    expired = true;
    await page.reload();
    await expect(page.locator('input[type="password"]').first()).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem('uz_stock_analyzer_token'))).toBeNull();
  });
}
