import {test, expect} from '@playwright/test';
import {openBoard, row} from './helpers/market-board.js';
import {openGuestSite} from './helpers/guest-site.js';

// Specification of 28.12.2026: one footer for every page a reader opens, in place of the yellow box.
const DISCLAIMER = 'Аналитические материалы, прогнозы и оценки, представленные на платформе, носят исключительно информационный характер и подготовлены на основе публично доступных данных. Они не являются инвестиционными рекомендациями, офертой или призывом к совершению каких-либо операций с ценными бумагами. Платформа не несёт ответственности за инвестиционные решения, принятые пользователями на основе представленной информации.';
const QUOTES = '2026-12-28T11:04:00Z'; // 16:04 in Tashkent
const STAMP = '28.12.2026, 16:04';
const LINKS = [
  ['Акции', '/market', '.market-table'], ['Облигации', '/market?type=bond', '.bondsec'],
  ['Каталог', '/catalog', '.view-catalog'], ['Сравнение компаний', '/compare', '[data-testid="company-comparison"]'],
  ['Бэктест', '/backtest', '[data-testid="bt-page"]'],
  ['Новости', '/news', '.newsdesk'], ['Календарь событий', '/news?tab=calendar', '.newsdesk'],
  ['Курсы валют в банках', '/currency', '.view-bankfx'], ['Обратная связь', '/feedback', '.feedback-page'],
];
const PAGES = ['/', '/market', '/catalog', '/news', '/feedback', '/profile'];
const BONDS = {ok: true, count: 2, items: ['DMMT2B', 'IFMT4'].map(ticker => ({ticker, issuer: `${ticker} issuer`, name: ticker,
  isin: `UZ${ticker}`, price: 1000, nominal: 1000, last_trade_date: '2026-12-28', state: 'active'}))};

const footer = page => page.locator('.site-footer');
const link = (page, name) => footer(page).getByRole('link', {name, exact: true});
const address = page => page.evaluate(() => location.pathname + location.search);
const share = row('KVTS', 3275, 3230, 3e6);

async function open(page, path = '/market', {refreshed = QUOTES, admin = false, theme, language} = {}) {
  await page.addInitScript(({theme, language}) => {
    if (theme) localStorage.setItem('uz_stock_analyzer_theme', theme);
    if (language) localStorage.setItem('uz_stock_analyzer_language', language);
  }, {theme, language});
  const errors = await openBoard(page, ['change', 'date'], null, refreshed, [share], {admin});
  await page.route(url => url.pathname === '/api/bonds', route => route.fulfill({json: BONDS}));
  await page.route(url => url.pathname === '/api/market/quotes-time', route => route.fulfill({json: {ok: true, quotes_refreshed_at: refreshed}}));
  await page.route(url => url.pathname === '/api/profile', route => route.fulfill({json: {ok: true, user: {id: 1, email: 'market@example.test', full_name: 'Reader'},
    stats: {}, preferences: {language: language || 'ru', saved_screeners: []}, favorites: [], recent_analyses: [], notes: [], security: {}}}));
  await page.route(url => url.pathname === '/api/currency/rates', route => route.fulfill({json: {ok: true, rates: [], banks: []}}));
  if (path !== '/market') await page.goto(path);
  return errors;
}

test('every page a reader opens ends with the same footer and no yellow box', async ({page}) => {
  test.setTimeout(60_000);
  await open(page);
  const seen = [];
  for (const path of PAGES) {
    await page.goto(path);
    await expect(footer(page), path).toHaveCount(1);
    await expect(footer(page), path).toContainText(STAMP);
    await expect(page.locator('.disclaimer-note'), path).toHaveCount(0);
    seen.push(await footer(page).innerText());
  }
  expect(new Set(seen).size).toBe(1);
  await expect(footer(page).locator('.site-footer-law p')).toHaveText(DISCLAIMER);
  await expect(footer(page)).toContainText('Котировки, отчёты и показатели компаний фондового рынка Узбекистана.');
  await expect(footer(page)).toContainText('РФБ «Тошкент», ' + STAMP);
  await expect(footer(page)).toContainText('openinfo.uz');
  await expect(footer(page)).toContainText(`© ${new Date().getFullYear()} UZStock`);
  await expect(footer(page)).not.toContainText(/⚠|Дисклеймер|Подробнее/i);
  await expect(footer(page).getByRole('link')).toHaveText(LINKS.map(([name]) => name));
  expect(await footer(page).locator('img').getAttribute('src')).toBe(await page.locator('.topbar-brand img').getAttribute('src'));
});

test('the home page of a visitor carries the footer, its quote time and the photo credits', async ({page}) => {
  const site = await openGuestSite(page, '/');
  await expect(footer(page)).toContainText('РФБ «Тошкент»');
  await expect(footer(page)).toHaveCount(1);
  await expect(page.locator('.landing-footer small')).toContainText('Benjamin Goetzinger');
  await page.waitForLoadState('networkidle');
  // The stamp is public: no guest pass is asked for because of it.
  const asked = site.asked.filter(({path}) => path === '/api/market/quotes-time');
  expect(asked.length).toBeGreaterThan(0);
  expect(site.asked.filter(({path}) => path === '/api/app/guest')).toEqual([]);
  expect(site.refused).toEqual([]);
});

test('the admin panel keeps its page as it was', async ({page}) => {
  await open(page, '/market', {admin: true});
  await page.route('**/api/admin/overview', route => route.fulfill({json: {ok: true, catalog: {}, audit: {open: {}, history: [], queue: [], latest: null}, news: {}, streams: []}}));
  await page.goto('/admin/streams');
  await expect(page.locator('.admin-tabs')).toBeVisible();
  await expect(footer(page)).toHaveCount(0);
  await expect(page.locator('.app-footer .disclaimer-note')).toHaveCount(1);
});

test('every link opens its section and is an ordinary link', async ({page, context}) => {
  test.setTimeout(60_000);
  const errors = await open(page, '/feedback');
  for (const [name, href, content] of [...LINKS.slice(1), LINKS[0]]) {
    await expect(link(page, name)).toHaveAttribute('href', href);
    await link(page, name).click();
    // The comparison and the backtest add their own settings to their address once they have opened.
    await expect.poll(async () => (await address(page)).replace(/^(\/compare|\/backtest)\?.*/, '$1'), name).toBe(href);
    await expect(page.locator(content).first(), name).toBeVisible();
    await expect.poll(() => page.evaluate(() => scrollY), name).toBe(0);
  }
  await expect(page.locator('.bondsec')).toHaveCount(0);
  await context.route('**/api/**', route => route.fulfill({json: {ok: true}}));
  const [opened] = await Promise.all([context.waitForEvent('page'), link(page, 'Новости').click({modifiers: ['ControlOrMeta']})]);
  await expect.poll(() => new URL(opened.url()).pathname).toBe('/news');
  expect(await address(page)).toBe('/market');
  expect(errors).toEqual([]);
});

test('bonds have an address of their own that survives a reload, Back and the shares link', async ({page}) => {
  await open(page);
  const bonds = page.locator('.bonds-table tbody tr'), shares = page.locator('.market-table-wrap tbody tr');
  await link(page, 'Облигации').click();
  await expect(bonds).toHaveCount(2);
  await page.reload();
  await expect(bonds).toHaveCount(2);
  expect(await address(page)).toBe('/market?type=bond');
  await link(page, 'Акции').click();
  await expect(shares).toHaveCount(1);
  expect(await address(page)).toBe('/market');
  await page.goBack();
  await expect(bonds).toHaveCount(2);
  await page.goForward();
  await expect(shares).toHaveCount(1);
  // The segment above the table keeps the address in step.
  await page.getByRole('button', {name: 'Облигации', exact: true}).click();
  await expect.poll(() => address(page)).toBe('/market?type=bond');
  await page.getByRole('button', {name: 'Акции', exact: true}).click();
  await expect.poll(() => address(page)).toBe('/market');
});

test('the old bonds link, a bond page and the Uzbek address lead to the bonds', async ({page}) => {
  await open(page, '/bonds');
  const bonds = page.locator('.bonds-table tbody tr');
  await expect(bonds).toHaveCount(2);
  expect(await address(page)).toBe('/market?type=bond');
  await bonds.first().click();
  await expect(page).toHaveURL(/\/bond\//);
  await page.goBack();
  await expect(bonds).toHaveCount(2);
  expect(await address(page)).toBe('/market?type=bond');
  await page.evaluate(() => localStorage.setItem('uz_stock_analyzer_language', 'uz'));
  await page.goto('/uz/market?type=bond');
  await expect(bonds).toHaveCount(2);
  expect(await address(page)).toBe('/uz/market?type=bond');
  await expect(link(page, 'Obligatsiyalar')).toHaveAttribute('href', '/uz/market?type=bond');
  await expect(link(page, 'Bektest')).toHaveAttribute('href', '/uz/backtest');
  await expect(footer(page)).toContainText('Toshkent');
  expect(await footer(page).innerText()).not.toMatch(/[а-яё]/i);
});

test('other parts of the board address stay when the segment changes', async ({page}) => {
  await open(page, '/market?screener=mine');
  await page.getByRole('button', {name: 'Облигации', exact: true}).click();
  await expect.poll(() => address(page)).toBe('/market?screener=mine&type=bond');
  await page.getByRole('button', {name: 'Акции', exact: true}).click();
  await expect.poll(() => address(page)).toBe('/market?screener=mine');
  await page.goto('/market?view=performance');
  await expect(page.getByRole('heading', {level: 1})).toBeVisible();
  expect(await address(page)).toBe('/market?view=performance');
  await link(page, 'Акции').click();
  await expect(page.locator('.market-table-wrap tbody tr')).toHaveCount(1);
});

test('the quote time is the one in the board header, and an unknown one leaves no dash', async ({page}) => {
  await open(page);
  await expect(page.getByTestId('market-last-update').locator('time')).toHaveAttribute('datetime', QUOTES);
  await expect(footer(page).locator('time')).toHaveAttribute('datetime', QUOTES);
  await expect(footer(page).locator('time')).toHaveText(STAMP);
  await link(page, 'Новости').click();
  await expect(footer(page).locator('time')).toHaveText(STAMP);
});

for (const path of ['/market', '/news']) test(`no quote time leaves only the exchange on ${path}`, async ({page}) => {
  await open(page, path, {refreshed: null});
  await expect(footer(page).locator('dd').first()).toHaveText('РФБ «Тошкент»');
  await expect(footer(page).locator('time')).toHaveCount(0);
});

for (const theme of ['light', 'dark']) for (const width of [390, 820, 1280]) test(`the footer fits ${width}px in the ${theme} theme and reads well`, async ({page}, info) => {
  await page.setViewportSize({width, height: 844});
  await open(page, '/market', {theme});
  for (const path of ['/market', '/catalog', '/']) {
    if (path !== '/market') await page.goto(path);
    await expect(footer(page)).toContainText(STAMP);
    expect(await page.evaluate(() => document.documentElement.scrollWidth), path).toBeLessThanOrEqual(width);
    const look = await footer(page).evaluate(el => {
      const rgb = color => color.match(/[\d.]+/g).map(Number);
      const lum = ([r, g, b]) => [r, g, b].map(v => v / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)
        .reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i], 0);
      const ground = rgb(getComputedStyle(el).backgroundColor), page = lum(ground);
      const box = node => { const {x, y, width, height} = node.getBoundingClientRect(); return {x, y, width, height}; };
      return {
        opaque: ground.length < 4 || ground[3] === 1,
        weak: [...el.querySelectorAll('p, h2, a, dt, dd, span, strong')].map(node => {
          const ink = lum(rgb(getComputedStyle(node).color));
          return {text: node.textContent.slice(0, 20), ratio: (Math.max(ink, page) + .05) / (Math.min(ink, page) + .05)};
        }).filter(item => item.ratio < 4.5),
        columns: [...el.querySelectorAll('.site-footer-grid > *')].map(box),
        law: box(el.querySelector('.site-footer-law p')), owner: box(el.querySelector('.site-footer-law span')),
        links: [...el.querySelectorAll('nav a')].map(node => node.getBoundingClientRect().height), padding: el.getBoundingClientRect().width,
      };
    });
    expect(look.opaque, path).toBe(true);
    expect(look.weak, path).toEqual([]);
    const [brand, market, more, sources] = look.columns;
    if (width > 820) {
      expect(new Set(look.columns.map(({y}) => Math.round(y))).size).toBe(1);
      expect(look.owner.x).toBeGreaterThan(look.law.x + look.law.width);
    } else {
      expect(market.y).toBeGreaterThanOrEqual(brand.y + brand.height);
      expect(Math.round(more.y)).toBe(Math.round(market.y));
      expect(more.x).toBeGreaterThan(market.x);
      expect(sources.y).toBeGreaterThanOrEqual(market.y + market.height);
      expect(Math.round(sources.width)).toBe(Math.round(brand.width));
      expect(look.owner.y).toBeGreaterThanOrEqual(look.law.y + look.law.height);
      expect(Math.min(...look.links)).toBeGreaterThanOrEqual(44);
    }
    await footer(page).screenshot({path: info.outputPath(`footer-${path.slice(1) || 'home'}.png`)});
  }
});

test('the links are reached with Tab and show where the reader is', async ({page}) => {
  await open(page);
  await link(page, 'Акции').focus();
  for (const [name] of LINKS.slice(1)) {
    await page.keyboard.press('Tab');
    await expect(link(page, name)).toBeFocused();
    expect(await link(page, name).evaluate(el => { const s = getComputedStyle(el); return s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) >= 2; }), name).toBe(true);
  }
});

for (const width of [390, 1440]) test(`a short page holds the footer at the bottom of the window at ${width}px`, async ({page}) => {
  await page.setViewportSize({width, height: 2400});
  await open(page);
  for (const path of ['/feedback', '/market']) {
    await page.goto(path);
    await expect(footer(page)).toContainText(STAMP);
    await expect.poll(() => footer(page).evaluate(el => Math.round(innerHeight - el.getBoundingClientRect().bottom)), path).toBeLessThanOrEqual(1);
    expect(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight), path).toBeLessThanOrEqual(1);
  }
});
