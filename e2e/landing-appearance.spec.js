import { test, expect } from '@playwright/test';
import { selectLanguage, toggleTheme } from './language-control.js';
import { landingStocks, setupLanding, setupLandingMember } from './landing-fixtures.js';
import { landingSummary, setupGuestLanding } from './landing-summary.js';

const NIGHT = 'rgb(12, 10, 19)';
const TITLES = { ru: 'Большая картина. За каждой компанией.', uz: 'Katta manzara. Har bir kompaniya ortida.', en: 'The bigger picture. Behind every company.' };
const rows = page => page.locator('.landing-market .landing-row-company');
const panels = page => page.locator('.landing-panel').evaluateAll(all => all.map(el => Number(getComputedStyle(el).opacity)));
const fits = page => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

async function scrollStory(page, progress) {
  await page.evaluate(p => {
    const story = document.querySelector('.landing-story'), stage = document.querySelector('.landing-stage');
    window.scrollTo(0, (story.offsetHeight - stage.offsetHeight) * p);
  }, progress);
}

for (const sample of [
  { width: 1440, height: 900, theme: 'dark', language: 'ru' },
  { width: 1440, height: 900, theme: 'light', language: 'en' },
  { width: 768, height: 1024, theme: 'light', language: 'uz' },
  { width: 390, height: 844, theme: 'light', language: 'ru' },
  { width: 390, height: 844, theme: 'dark', language: 'uz' },
  { width: 320, height: 568, theme: 'dark', language: 'en' },
  { width: 320, height: 568, theme: 'light', language: 'ru' },
]) {
  test(`the page is one night scene at ${sample.width}px, ${sample.theme}, ${sample.language}`, async ({ page }, testInfo) => {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await setupGuestLanding(page, { ...sample, motion: 'reduce' });
    await page.goto(sample.language === 'uz' ? '/uz' : '/');
    const heading = page.getByRole('heading', { level: 1 });
    await expect(heading).toHaveText(TITLES[sample.language]);
    expect(await heading.evaluate(el => getComputedStyle(el).fontFamily)).toMatch(/^Unbounded/);
    // Both themes, because the photo is a night photo.
    await expect(page.locator('body')).toHaveCSS('background-color', NIGHT);
    await expect(heading).toHaveCSS('color', 'rgb(236, 232, 243)');
    await expect(page.locator('.topbar .brand-title')).toHaveCSS('color', 'rgb(236, 232, 243)');
    await expect(rows(page)).toHaveCount(6);
    await expect(page.locator('.landing-steps > li')).toHaveCount(4);
    await expect(page.locator('.landing-news-row')).toHaveCount(3);
    await expect(page.locator('.landing-company-example')).toHaveCount(2);
    expect(await fits(page)).toBe(true);
    // Nothing is cut inside its own box: a word too long for a small phone.
    expect(await page.locator('.landing-view :is(h1, h2, h3, dd, .landing-button, .landing-chips button)').evaluateAll(all =>
      all.filter(el => el.getBoundingClientRect().right > innerWidth + 1 || el.scrollWidth > el.clientWidth + 2).map(el => el.textContent))).toEqual([]);
    // The title's lines rise out of a clip, which must not cut the tails of letters.
    expect(await heading.locator('.landing-line').evaluateAll(all => all.filter(line => {
      const text = line.firstElementChild, size = parseFloat(getComputedStyle(text).fontSize);
      return line.getBoundingClientRect().bottom - text.getBoundingClientRect().bottom < size * .2;
    }).length)).toBe(0);
    if (sample.width < 700) {
      const small = await page.locator('.landing-view :is(.landing-button, .landing-chips button, .landing-leaders a)').evaluateAll(all =>
        all.filter(el => el.getBoundingClientRect().height < 44).map(el => el.textContent));
      expect(small).toEqual([]);
    }
    await page.screenshot({ path: testInfo.outputPath('home.png') });
    expect(errors).toEqual([]);
  });
}

for (const width of [1440, 390]) {
  test(`one text is always on screen while the opening scrolls at ${width}px`, async ({ page }) => {
    await setupGuestLanding(page, { width, height: width === 390 ? 844 : 900 });
    await page.goto('/');
    await expect(rows(page)).toHaveCount(6);
    for (let p = 0; p <= 1.001; p += 0.05) {
      await scrollStory(page, p);
      await expect.poll(() => panels(page), { message: `at ${p.toFixed(2)}`, timeout: 3000 }).toEqual(
        p < 0.135 ? [1, 0, 0] : p < 0.535 ? [0, 1, 0] : [0, 0, 1]);
    }
  });
}

test('the photo comes closer as the reader scrolls', async ({ page }) => {
  await setupGuestLanding(page);
  await page.goto('/');
  const photo = page.locator('.landing-photo img');
  const scale = () => photo.evaluate(el => new DOMMatrix(getComputedStyle(el).transform).a);
  await expect.poll(scale, { timeout: 8000 }).toBe(1);
  await scrollStory(page, 1);
  await expect.poll(scale).toBeGreaterThan(1.09);
  const edges = await photo.evaluate(el => { const r = el.getBoundingClientRect(); return r.top <= 0 && r.left <= 0 && r.bottom >= innerHeight && r.right >= innerWidth; });
  expect(edges).toBe(true);
});

test('a reader who asked for less motion gets no opening, parallax or drifting stamp', async ({ page }) => {
  await setupGuestLanding(page, { motion: 'reduce' });
  await page.goto('/');
  const transform = selector => page.locator(selector).evaluate(el => getComputedStyle(el).transform);
  await expect(page.locator('.landing-photo img')).toHaveCSS('transform', /matrix\(1, 0, 0, 1,/);
  const photo = await transform('.landing-photo img');
  await page.mouse.move(40, 40);
  await page.mouse.move(1300, 800, { steps: 4 });
  expect(await transform('.landing-photo img')).toBe(photo);
  const stamp = await transform('.landing-khwarizmi figure');
  await page.locator('.landing-khwarizmi').scrollIntoViewIfNeeded();
  expect(await transform('.landing-khwarizmi figure')).toBe(stamp);
});

test('the keyboard brings up the text its focus goes to', async ({ page }) => {
  await setupGuestLanding(page);
  await page.goto('/');
  await expect(rows(page)).toHaveCount(6);
  const focusable = page.locator('.landing-story a');
  await focusable.first().focus();
  for (let i = 0; i < await focusable.count(); i++) {
    await expect(focusable.nth(i)).toBeFocused();
    await expect(focusable.nth(i)).toBeInViewport();
    await expect.poll(() => focusable.nth(i).evaluate(el => getComputedStyle(el.closest('.landing-panel')).opacity)).toBe('1');
    await page.keyboard.press('Tab');
  }
});

test('a window too low for the scene shows its texts one after another', async ({ page }) => {
  await setupGuestLanding(page, { width: 844, height: 390 });
  await page.goto('/');
  await expect(rows(page)).toHaveCount(6);
  expect(await panels(page)).toEqual([1, 1, 1]);
  const tops = await page.locator('.landing-panel').evaluateAll(all => all.map(el => el.getBoundingClientRect().top));
  expect(tops[1]).toBeGreaterThan(tops[0]);
  expect(tops[2]).toBeGreaterThan(tops[1]);
});

test('a sector button leaves only its own companies', async ({ page }) => {
  await setupGuestLanding(page);
  await page.goto('/');
  const chips = page.locator('.landing-chips button');
  await expect(chips).toHaveText(['Весь рынок', 'Финансы', 'Производство', 'Телеком']);
  for (const [name, tickers] of [['Финансы', ['UZNF', 'URTS', 'HMKB', 'UZINP']], ['Телеком', ['UZTL']], ['Производство', ['UZMK']],
    ['Весь рынок', landingSummary.market.stocks.map(s => s.ticker)]]) {
    await chips.filter({ hasText: name }).click();
    await expect(chips.filter({ hasText: name })).toHaveAttribute('aria-pressed', 'true');
    await expect(rows(page).locator('b')).toHaveText(tickers);
    for (const row of await rows(page).all()) await expect(row).toBeVisible();
  }
});

test('the figures are the session’s own', async ({ page }) => {
  await setupGuestLanding(page);
  await page.goto('/');
  await expect(page.locator('.landing-live')).toHaveText('Торги 15 декабря 2026 года. На платформе 84 эмитента.');
  await expect(page.locator('.landing-leader')).toContainText('На торгах 15 декабря самый большой оборот был у акций UZNF.');
  const card = page.locator('.landing-leader .landing-card');
  await expect(card.locator('dd')).toHaveText(['6,44 сум', '−0,16%', '359,59 млн сум']);
  await expect(page.locator('.landing-leaders a')).toHaveText(['UZNF финансы', 'UZMK производство', 'UZTL телеком']);
  const hamkor = page.locator('.landing-row').filter({ hasText: 'HMKB' });
  await expect(hamkor).toContainText('0,00%');
  await expect(hamkor.locator('.is-down')).toHaveCount(0);
  await expect(page.locator('.landing-start .landing-card')).toContainText('UZMK');
  await expect(page.locator('.landing-source')).toContainText('по торгам 15.12.2026');
});

test('every link leads where it says', async ({ page }) => {
  await setupLanding(page);
  await setupLandingMember(page);
  await page.goto('/');
  for (const [open, url] of [
    [page.locator('.landing-hero-primary'), /\/issuers$/],
    [page.locator('.landing-market').getByRole('link', { name: /GRBK/ }), /\/company\/GRBK$/],
    [page.locator('.landing-market .landing-more'), /\/market$/],
    [page.locator('.landing-news .landing-more'), /\/news$/],
    [page.locator('.landing-start .landing-card a'), /\/company\/GRBK$/],
    [page.locator('.landing-start header a'), /\/issuers$/],
  ]) {
    await open.click();
    await expect(page).toHaveURL(url);
    await page.goBack();
    await expect(page.locator('.lv-h1')).toBeAttached();
  }
  await page.locator('.landing-hero-secondary').click();
  const title = page.locator('#landing-market-title');
  await expect(title).toBeInViewport();
  const header = await page.locator('.topbar').boundingBox();
  expect((await title.boundingBox()).y).toBeGreaterThan(header.y + header.height);
});

test('the header turns solid over the page, and is itself again elsewhere', async ({ page }) => {
  await setupLanding(page, { theme: 'light' });
  await setupLandingMember(page);
  await page.goto('/');
  const shade = () => page.locator('.topbar').evaluate(el => getComputedStyle(el, '::before').opacity);
  await expect.poll(shade).toBe('0');
  await page.evaluate(() => window.scrollTo(0, 600));
  await expect.poll(shade).toBe('1');
  await page.locator('.topbar-nav').getByRole('button', { name: 'Рынок', exact: true }).click();
  await expect(page.locator('.view-market')).toBeVisible();
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(page.locator('.topbar')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  expect(await page.locator('html').getAttribute('data-landing-scrolled')).toBe(null);
  await page.goBack();
  await toggleTheme(page);
  await expect(page.locator('body')).toHaveCSS('background-color', NIGHT);
});

test('the phone menu opens over the page, also after scrolling', async ({ page }) => {
  await setupGuestLanding(page, { width: 390, height: 844 });
  await page.goto('/');
  await page.evaluate(() => window.scrollTo(0, 2600));
  await page.locator('.topbar-burger').click();
  const nav = page.locator('.topbar-nav');
  await expect(nav).toBeInViewport();
  expect((await nav.boundingBox()).height).toBeGreaterThan(400);
  await page.keyboard.press('Escape');
  await expect(page.locator('.topbar-burger')).toHaveAttribute('aria-expanded', 'false');
});

test('the language control translates the whole page', async ({ page }) => {
  await setupLanding(page);
  await setupLandingMember(page);
  await page.goto('/');
  for (const [language, sector] of [['en', 'Finance'], ['uz', 'Moliya']]) {
    await selectLanguage(page, language);
    await expect(page.locator('.lv-h1')).toHaveText(TITLES[language]);
    await expect(page.locator('.landing-chips button').nth(1)).toHaveText(sector);
  }
  await expect(page).toHaveURL(/\/uz\/?$/);
});

test('without trading data the page says so, invents nothing and can retry', async ({ page }) => {
  let broken = true;
  await setupGuestLanding(page, { summary: route => broken ? route.fulfill({ status: 503, json: { ok: false } }) : route.fulfill({ json: landingSummary }) });
  await page.goto('/');
  const market = page.locator('.landing-market');
  await expect(market.getByRole('alert')).toContainText('Данные торгов сейчас недоступны. Откройте каталог компаний.');
  await expect(page.locator('.landing-news').getByRole('alert')).toContainText('Не удалось загрузить новости');
  await expect(page.locator('.landing-live')).toHaveText('');
  await expect(page.locator('.landing-company-example, .landing-leaders, .landing-row')).toHaveCount(0);
  broken = false;
  await market.getByRole('button', { name: 'Повторить' }).click();
  await expect(rows(page)).toHaveCount(6);
  await expect(page.locator('.landing-news-row')).toHaveCount(3);
});

test('half a summary shows the half there is', async ({ page }) => {
  await setupGuestLanding(page, { summary: { ...landingSummary, market: null } });
  await page.goto('/');
  await expect(page.locator('.landing-news-row')).toHaveCount(3);
  await expect(page.locator('.landing-market').getByRole('alert')).toBeVisible();
});

test('a member sees the whole market’s leaders in each sector, with company logos', async ({ page }) => {
  await setupLanding(page);
  await setupLandingMember(page);
  const extra = Array.from({ length: 7 }, (_, i) => ({ ...landingStocks[0], ticker: `FIN${i}`, name: `Банк ${i}`, volume: 10000 - i }));
  await page.route('**/api/market/stocks?*', route => route.fulfill({ json: { ok: true, stocks: [...landingStocks, ...extra] } }));
  await page.route('**/api/companies', route => route.fulfill({ json: { companies: [...landingStocks, ...extra].map(s => ({ ...s, company_name: s.name })) } }));
  await page.goto('/');
  await expect(page.locator('.landing-market .landing-more')).toHaveText('Все акции');
  await page.locator('.landing-chips button').filter({ hasText: 'Финансы' }).click();
  await expect(rows(page).locator('b')).toHaveText(['HMKB', 'GRBK', 'FIN0', 'FIN1', 'FIN2', 'FIN3']);
  const logo = page.locator('.landing-leader .chip-logo');
  await expect(logo).toHaveAttribute('src', '/logos/HMKB_MARK.png');
  await expect(logo).toHaveCSS('object-fit', 'contain');
});

test('a logo that does not load leaves its letters', async ({ page }) => {
  await setupLanding(page);
  await setupLandingMember(page);
  await page.route('**/logos/**', route => route.fulfill({ status: 404, body: '' }));
  await page.goto('/');
  await expect(page.locator('.landing-leader .chip-logo-fallback')).toHaveText('HM');
});

test('the page remains usable if the photo fails', async ({ page }) => {
  await setupGuestLanding(page);
  await page.route('**/*registan*.webp', route => route.abort());
  await page.goto('/');
  await expect(page.locator('.lv-h1')).toBeVisible();
  await expect(rows(page)).toHaveCount(6);
});

test('the photo names its author and licence', async ({ page }) => {
  await setupGuestLanding(page);
  await page.goto('/');
  const credit = page.locator('.landing-footer small');
  await expect(credit).toContainText('Benjamin Goetzinger');
  await expect(credit.getByRole('link', { name: 'CC BY-SA 4.0' })).toHaveAttribute('href', 'https://creativecommons.org/licenses/by-sa/4.0/');
  await expect(credit).toContainText('кадрировано и затемнено');
});
