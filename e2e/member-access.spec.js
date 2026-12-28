import { test, expect } from '@playwright/test';
import { setupGuestLanding } from './landing-summary.js';
import { refuseGuests } from './helpers/guest-site.js';

// What a visitor meets without an account is in guest-reading.spec.js. Here the server
// refuses guests, and the site asks everyone to sign in.

for (const [language, notice, signIn] of [
  ['ru', 'Восемь акций с наибольшим оборотом.', 'Все акции'],
  ['uz', 'Aylanmasi eng katta sakkizta aksiya.', 'Barcha aksiyalar'],
]) {
  test(`a guest sees the public summary and where the rest is in ${language}`, async ({ page }) => {
    const asked = await setupGuestLanding(page, { language });
    await page.goto(language === 'uz' ? '/uz' : '/');
    const market = page.locator('#landing-market');
    await expect(market.locator('.landing-tile[data-ticker]')).toHaveCount(8);
    await expect(market).toContainText(notice);
    expect(asked.filter(path => /market|companies|securities|news|ifrs|financ|guest/.test(path))).toEqual([]);
    await market.getByRole('link', { name: signIn }).click();
    await expect(page.locator('input[type="password"]').first()).toBeVisible();
    expect(asked).toContain('/api/app/guest');
  });
}

for (const sample of [
  { path: '/', width: 1360, title: 'UZStock в тестовом режиме: нам важно ваше мнение', greeting: 'Здравствуйте!', signature: 'Команда UZStock', register: 'Зарегистрироваться', signIn: 'войдите в него', feedback: 'Расскажите нам', theme: 'light' },
  { path: '/uz', width: 390, title: 'UZStock sinov rejimida: fikringiz biz uçun muhim', greeting: 'Assalomu alaykum!', signature: 'UZStock jamoasi', register: 'Röyxatdan ötiş', signIn: 'odatdagidek kiring', feedback: 'Fikringizni bizga yozing', theme: 'dark' },
]) {
  test(`market welcome opens on ${sample.path} at ${sample.width}px`, async ({ page }, info) => {
    await page.setViewportSize({ width: sample.width, height: 900 });
    await page.addInitScript(theme => localStorage.setItem('uz_stock_analyzer_theme', theme), sample.theme);
    await page.route('**/api/**', route => route.fulfill({ json: { ok: true } }));
    await refuseGuests(page);
    await page.goto(sample.path);
    await expect(page.locator('.landing-hero')).toBeVisible();
    await expect(page.getByText(sample.title)).toHaveCount(0);
    if (sample.width < 760) await page.locator('.topbar-burger').click();
    await page.locator('#header-trigger-market').click();
    const marketPath = sample.path === '/uz' ? '/uz/market' : '/market';
    await expect(page).toHaveURL(new RegExp(marketPath + '$'));
    const welcome = page.getByRole('dialog', { name: sample.title });
    await expect(welcome).toBeVisible();
    expect(await welcome.evaluate(el => el.matches(':modal'))).toBe(true);
    await expect(welcome.getByRole('heading', { name: sample.title })).toBeInViewport();
    await expect(welcome.getByText(sample.greeting, { exact: true })).toBeVisible();
    await expect(welcome.getByText(sample.signature, { exact: true })).toBeVisible();
    await expect(welcome.locator('figure')).toHaveCount(1);
    const chart = welcome.locator('.welcome-chart');
    const panel = await welcome.locator('.welcome-letter').boundingBox();
    expect(panel.x + panel.width).toBeLessThanOrEqual(sample.width);
    if (sample.width > 760) {
      const preview = await chart.boundingBox();
      expect(preview.x + preview.width).toBeLessThan(panel.x);
      expect(Math.abs(preview.y - panel.y)).toBeLessThan(1);
    } else {
      await expect(chart).toBeHidden();
    }
    await page.screenshot({ path: info.outputPath('welcome.png') });
    const prefix = sample.path === '/uz' ? '/uz' : '';
    await welcome.getByRole('link', { name: new RegExp(sample.feedback) }).click();
    await expect(page).toHaveURL(new RegExp(prefix + '/feedback$'));
    await expect(page.locator('input[type=password]').first()).toBeVisible();
    await page.goto(marketPath);
    await welcome.getByRole('button', { name: sample.register, exact: true }).click();
    await expect(welcome).toBeHidden();
    await expect(page).toHaveURL(new RegExp(marketPath + '$'));
    await expect(page.locator('.auth-body[data-screen="contact"] input[type="email"]')).toBeVisible();
    await page.goto(marketPath);
    await welcome.getByRole('button', { name: sample.signIn, exact: true }).click();
    await expect(page.locator('input[autocomplete="current-password"]')).toBeVisible();
  });
}

test('leaving welcome registration restores the regular header sign-in action', async ({ page }) => {
  await page.route('**/api/**', route => route.fulfill({ json: { ok: true } }));
  await refuseGuests(page);
  await page.goto('/market');
  await page.getByRole('dialog').getByRole('button', { name: 'Зарегистрироваться' }).click();
  await expect(page.locator('.auth-body[data-screen="contact"] input[type="email"]')).toBeVisible();
  await page.locator('.topbar-brand').click();
  await page.locator('.account-signin').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('input[autocomplete="current-password"]')).toBeVisible();
});

test('Market welcome dismisses by keyboard or close button and sign-in opens the requested market', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('uz_stock_analyzer_language', 'en'));
  const user = { id: 7, email: 'reader@example.test' };
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname;
    const payload = path === '/api/auth/login' ? { token: 'member-test', user }
      : { user, items: [], companies: [], stocks: [], favorites: [] };
    return route.fulfill({ json: { ok: true, ...payload } });
  });
  await refuseGuests(page);
  await page.goto('/');
  await page.locator('#header-trigger-market').click();
  const welcome = page.getByRole('dialog', { name: /UZStock is in test mode/ });
  await expect(welcome).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(welcome).toBeHidden();
  await page.locator('#header-trigger-market').click();
  await welcome.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(welcome).toBeHidden();
  await page.goto('/market');
  await welcome.getByRole('button', { name: 'sign in', exact: true }).click();
  const form = page.locator('form').filter({ has: page.locator('input[autocomplete="current-password"]') });
  await form.locator('input[type=email]').fill(user.email);
  await form.locator('input[type=password]').fill('example-password');
  await form.locator('button[type=submit]').click();
  await expect(page.locator('.view-market')).toBeVisible();
  await expect(page).toHaveURL(/\/market$/);
  await page.reload();
  await expect(page.locator('.view-market')).toBeVisible();
  await expect(welcome).toHaveCount(0);
});

test('without guest access visitors must sign in for menu pages and direct links', async ({ page }, info) => {
  await page.addInitScript(() => localStorage.setItem('uz_stock_analyzer_language', 'en'));
  await page.route('**/api/**', route => route.fulfill({ json: { ok: true, items: [], stocks: [], companies: [] } }));
  await refuseGuests(page);
  for (const path of ['/market', '/catalog', '/news', '/feedback', '/uz/company/UZTL']) {
    await page.goto(path);
    await expect(page.locator('input[type="password"]').first()).toBeVisible();
    await expect(page.locator('.market-table, .news-feed')).toHaveCount(0);
  }
  await page.goto('/');
  await expect(page.locator('.lv-h1')).toBeVisible();
  await expect(page.locator('#landing-market')).toContainText('Trading data is unavailable right now.');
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
  test(`without guest access sign-in returns to the requested news page and expiry locks it at ${width}px`, async ({ page }, info) => {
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
    await refuseGuests(page);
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
