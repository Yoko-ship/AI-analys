// The website reads without an account: the market, companies and news open to anyone,
// and what belongs to a person still asks to sign in.
import {test, expect} from '@playwright/test';
import {openAccountMenu} from './language-control.js';
import {openGuestSite, signIn, needsAccount, needsReader} from './helpers/guest-site.js';

const password = page => page.locator('input[type="password"]');
const rows = page => page.locator('.market-table tbody tr');
const PAGES = [
  ['/market', '.view-market .market-table tbody tr'], ['/heatmap', '.view-heatmap'], ['/issuers', '.view-issuers'],
  ['/company/UZTL', '.view-company h1'], ['/chart/UZTL', '.view-chart'], ['/bond/UZTL', '.view-bond'],
  ['/compare', '[data-testid="company-comparison"]'], ['/currency', '.view-bankfx'],
  ['/news', '.newsdesk'], ['/news?tab=corporate', '.newsdesk'], ['/news?tab=calendar', '.newsdesk'],
  ['/news/9001', '.view-newsArticle'], ['/news/announcement/77', '.view-announcementArticle'], ['/feedback', '.feedback-page'],
];

test('the routes the specs lean on are guarded as they expect', () => {
  for (const path of ['/api/market/stocks', '/api/company/UZTL/financials', '/api/news/feed']) expect([needsReader(path), needsAccount(path)], path).toEqual([true, false]);
  for (const path of ['/api/portfolio', '/api/profile', '/api/favorites', '/api/company/UZTL/forecast', '/api/market/otc', '/api/saved-comparisons']) expect(needsAccount(path), path).toBe(true);
});

for (const [language, prefix, width] of [['ru', '', 1440], ['ru', '', 390], ['uz', '/uz', 390], ['uz', '/uz', 1440], ['en', '', 1440], ['en', '', 390]]) {
  test(`every public page opens without an account in ${language} at ${width}px`, async ({page}) => {
    test.setTimeout(90_000);
    const site = await openGuestSite(page, `${prefix}/market`, {language, width});
    // A page left while it still waits for its pass would read without one.
    await page.waitForLoadState('networkidle');
    for (const [path, content] of PAGES) {
      await page.goto(prefix + path);
      await expect(page.locator(content).first(), path).toBeVisible();
      await page.waitForLoadState('networkidle');
      await expect(password(page), path).toHaveCount(0);
      await expect(page.locator('dialog[open], .toast'), path).toHaveCount(0);
      await expect(page.locator('body'), path).not.toContainText(/Authorization header|HTTP 40\d/);
      await expect(page.locator('main .empty-state[role="alert"]'), path).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), path).toBe(true);
    }
    // Nothing a guest would be refused is asked for, and one pass serves the whole visit.
    expect(site.refused).toEqual([]);
    expect(site.passes()).toBe(1);
    expect(site.console.filter(text => /status of 40[13]/.test(text))).toEqual([]);
    expect(site.errors).toEqual([]);
  });
}

test('the board opens for a visitor from the home page, with no window over it', async ({page}) => {
  const site = await openGuestSite(page, '/');
  await expect(page.locator('#landing-market')).toContainText('Все акции');
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(800);
  // The home page stays on its public summary: a visitor who reads no further asks for nothing else.
  expect(site.asked.filter(({path}) => needsReader(path) || path === '/api/app/guest')).toEqual([]);
  await page.locator('#header-trigger-market').click();
  await expect(page).toHaveURL(/\/market$/);
  await expect(rows(page)).toHaveCount(3);
  await expect(page.locator('dialog[open]')).toHaveCount(0);
});

test('pages that belong to a person still ask to sign in', async ({page}) => {
  const site = await openGuestSite(page, '/profile');
  for (const path of ['/profile', '/watchlist', '/catalog', '/admin']) {
    await page.goto(path);
    await expect(password(page).first(), path).toBeVisible();
  }
  expect(site.asked.filter(({path}) => needsReader(path)).map(({path}) => path)).toEqual([]);
});

// Market data needs no account, so the form says what one is for.
const PURPOSE = {
  ru: [/избранное, портфель и уведомления по цене/, /данные рынка|отчёты компаний/i],
  uz: [/Tanlanganlar, portfel va narx haqida xabarlar/, /bozor ma'lumotlari|hisobotlari/i],
  en: [/favorites, a portfolio and price alerts/, /market data|company reports/i],
};
for (const [language, [purpose, untrue]] of Object.entries(PURPOSE)) for (const width of [1440, 390]) {
  test(`the sign-in form does not ask for an account to see the market, ${language} at ${width}px`, async ({page}) => {
    const prefix = language === 'uz' ? '/uz' : '';
    await openGuestSite(page, `${prefix}/market`, {language, width});
    const form = page.locator('.auth-hub-page');
    const honest = async from => {
      await expect(password(page).first(), from).toBeVisible();
      await expect(form.locator('.auth-hub-heading p'), from).toHaveText(purpose);
      if (width > 1000) await expect(form.locator('.auth-lead'), from).toBeVisible();
      await expect(form, from).not.toContainText(untrue);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), from).toBe(true);
    };
    await page.locator('.market-fav-btn[data-track-ticker="UZTL"]').click();
    await honest('a star');
    for (const path of ['/login', '/profile', '/watchlist']) {
      await page.goto(prefix + path);
      await honest(path);
    }
  });
}

test('the open catalog is offered to an account, not to a guest', async ({page}) => {
  await openGuestSite(page, '/market');
  await expect(rows(page)).toHaveCount(3);
  await page.waitForLoadState('networkidle');
  await expect(page.locator('.nav-catalog-wrap')).toHaveCount(0);
  await page.locator('.account-signin').click();
  await signIn(page);
  await expect(page.locator('.nav-catalog-wrap')).toBeVisible();
});

for (const width of [1440, 390]) {
  test(`a star asks to sign in, comes back and is kept at ${width}px`, async ({page}) => {
    const site = await openGuestSite(page, '/market', {width});
    await page.locator('.market-fav-btn[data-track-ticker="UZTL"]').click();
    await expect(password(page).first()).toBeVisible();
    await signIn(page);
    await expect(page).toHaveURL(/\/market$/);
    await expect(rows(page)).toHaveCount(3);
    await expect.poll(() => site.favorites).toEqual([{ticker: 'UZTL'}]);
    // The form was a step aside: Back does not land on it again.
    await page.goBack().catch(() => {});
    await expect(password(page)).toHaveCount(0);
  });
}

test('signing in from the header comes back to the page the visitor was reading', async ({page}) => {
  await openGuestSite(page, '/news');
  await expect(page.locator('.newsdesk')).toBeVisible();
  await page.locator('.account-signin').click();
  await expect(page).toHaveURL(/\/login$/);
  await signIn(page);
  await expect(page).toHaveURL(/\/news$/);
  await expect(page.locator('.newsdesk')).toBeVisible();
});

test('a sign-in opened by its own address still leads to the profile', async ({page}) => {
  await openGuestSite(page, '/login');
  await signIn(page);
  await expect(page).toHaveURL(/\/profile$/);
});

for (const [from, shown] of [['/news', /\/news$/], ['/login', /\/profile$/]]) {
  test(`a sign-in through Google asked for on ${from} opens the right page`, async ({page}) => {
    const site = await openGuestSite(page, from);
    await page.route('**/api/auth/oauth/google/start', route => route.fulfill({status: 302, headers: {location: '/#oauth_code=one-time&provider=google'}}));
    await page.route('**/api/auth/oauth/exchange', route => { site.live = true; return route.fulfill({json: {ok: true, token: 'member-test', provider: 'google'}}); });
    if (from !== '/login') await page.locator('.account-signin').click();
    await page.getByRole('button', {name: /Google/}).click();
    await expect(page).toHaveURL(shown);
    await expect(password(page)).toHaveCount(0);
    expect(await page.evaluate(() => sessionStorage.getItem('uz_sign_in_from'))).toBeNull();
    expect(site.errors).toEqual([]);
  });
}

test('an ended session goes on as guest reading and leaves nothing private', async ({page}) => {
  const site = await openGuestSite(page, '/news', {token: 'ended', expired: true});
  await expect(page.locator('.newsdesk')).toBeVisible();
  await expect(password(page)).toHaveCount(0);
  await expect(page.locator('.account-signin')).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('uz_stock_analyzer_token'))).toBeNull();
  expect(site.errors).toEqual([]);
  // A session is never sent together with a pass.
  expect(site.asked.filter(item => item.pass && item.session)).toEqual([]);
});

test('an ended session on a private page asks to sign in', async ({page}) => {
  await openGuestSite(page, '/profile', {token: 'ended', expired: true});
  await expect(password(page).first()).toBeVisible();
});

test('signing out keeps the public page open', async ({page}) => {
  const site = await openGuestSite(page, '/market', {token: 'member-test'});
  await expect(rows(page)).toHaveCount(3);
  await openAccountMenu(page);
  await page.getByRole('button', {name: 'Выйти', exact: true}).click();
  await expect(page.locator('.account-signin')).toBeVisible();
  await expect(page).toHaveURL(/\/market$/);
  await expect(rows(page)).toHaveCount(3);
  await expect(password(page)).toHaveCount(0);
  expect(site.errors).toEqual([]);
});

test('with guest access turned off the site asks to sign in as before', async ({page}) => {
  const site = await openGuestSite(page, '/market', {pass: 'closed'});
  await expect(password(page).first()).toBeVisible();
  await expect(page.locator('.auth-hub-heading p')).toHaveText('Войдите, чтобы видеть данные рынка.');
  await expect(rows(page)).toHaveCount(0);
  await expect(page.locator('.toast')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.locator('.topbar-brand').click();
  await expect(page.locator('#landing-market')).toContainText('Войти и увидеть весь рынок');
  await page.goto('/');
  await page.locator('#header-trigger-market').click();
  await expect(page.getByRole('dialog', {name: /UZStock в тестовом режиме/})).toBeVisible();
  expect(site.errors).toEqual([]);
});

test('a busy server shows the page and its retry, not a sign-in form', async ({page}) => {
  const site = await openGuestSite(page, '/market', {pass: 'busy'});
  await expect(page.locator('.view-market')).toBeVisible();
  await page.waitForLoadState('networkidle');
  await expect(password(page)).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText('Authorization header');
  site.pass = 'open';
  await page.getByRole('button', {name: /Повторить|Попробовать/}).first().click();
  await expect(rows(page)).toHaveCount(3);
});
