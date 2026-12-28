import { test, expect } from '@playwright/test';
import { openSite } from './helpers/site-tabs.js';
import { page as feedPage, weekdays } from './intraday-feed.js';
import { setupGuestLanding } from './landing-summary.js';
import { MEMBER, signIn } from './member.js';

// «Сумерки»: the night comes down over the whole window from the top, and lifts
// again. Where the browser cannot draw it, the silk of theme-silk.spec.js stays.

const html = page => page.locator('html');
const themeSwitch = page => page.locator('header.topbar .theme-switch');
const saved = page => page.evaluate(() => localStorage.getItem('uz_stock_analyzer_theme'));

/** Holds the next nightfall at its first frame, however slow the computer is, and
 * counts the cloths drawn meanwhile. Awaiting `held` gives the picture that moves. */
async function catchDusk(page) {
  await page.evaluate(() => {
    window.cloths_ = 0;
    new MutationObserver(changes => changes.forEach(change => change.addedNodes.forEach(node => {
      if (node.classList?.contains('silk')) window.cloths_ += 1;
    }))).observe(document.body, { childList: true });
    window.dusk_ = null;
    const look = () => {
      const move = document.getAnimations().find(({ animationName }) => animationName?.startsWith('dusk-'));
      if (!move) { requestAnimationFrame(look); return; }
      move.pause();
      window.dusk_ = move;
    };
    look();
  });
  return async () => {
    await page.waitForFunction(() => window.dusk_, null, { timeout: 10_000 });
    return page.evaluate(() => window.dusk_.effect.pseudoElement);
  };
}

/** How much of the window the night covers at every tenth of the movement, in percent. */
const nightAt = page => page.evaluate(() => {
  const move = window.dusk_, places = [];
  for (let step = 0; step <= 10; step++) {
    move.currentTime = move.effect.getComputedTiming().endTime * Math.min(step / 10, .9999);
    const [, y] = getComputedStyle(document.documentElement, move.effect.pseudoElement).maskPosition.split(' ');
    places.push(Math.round(100 - parseFloat(y)));
  }
  return places;
});
const halfway = page => page.evaluate(() => { window.dusk_.currentTime = 600; });
const letGo = page => page.evaluate(() => window.dusk_.play());
const settled = page => expect(html(page)).not.toHaveClass(/theme-dusk|theme-turning/);

const open = {
  '/': (page, theme) => setupGuestLanding(page, { theme }).then(() => page.goto('/')),
  '/feedback': (page, theme) => setupGuestLanding(page, { theme }).then(() => page.goto('/feedback')),
  '/market': async (page, theme) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.addInitScript(theme => { if (!localStorage.getItem('uz_stock_analyzer_theme')) localStorage.setItem('uz_stock_analyzer_theme', theme); }, theme);
    await openSite(page, '/market');
    await expect(page.locator('.market-table-wrap tbody tr').first()).toBeVisible();
  },
  // A chart is painted on a canvas: it takes its colours up from the page's.
  '/company/URTS': async (page, theme) => {
    await setupGuestLanding(page, { theme });
    await signIn(page);
    await page.clock.setFixedTime(new Date('2026-12-28T06:00:00Z'));
    const security = { name: 'URTS', company_name: "O'zRTXB", security_type: 'stock', last_price: 4200, close_price: 4200, industry: 'Exchange' };
    const points = weekdays('2026-12-28', 260).map((date, i) => {
      const close = 4200 + Math.sin(i / 11) * 300;
      return { date, open: close - 20, high: close + 45, low: close - 50, close, volume: 5000, value: 21_000_000 };
    });
    await page.route('**/api/**', route => {
      const url = new URL(route.request().url()), path = url.pathname;
      const json = body => route.fulfill({ json: body });
      if (path === '/api/auth/me') return json({ user: MEMBER });
      if (path === '/api/securities') return json({ ok: true, securities: { URTS: security } });
      if (path === '/api/market/stocks') return json({ stocks: [{ ticker: 'URTS', name: 'URTS', last_price: 4200, close_price: 4190, sector: 'Exchange' }] });
      if (path.startsWith('/api/price-history/')) return json({ ok: true, as_of: '2026-12-28', points, adjustments: [] });
      if (path.startsWith('/api/intraday/')) return json(feedPage(url.href, '2026-12-28', []));
      if (path.endsWith('/metrics')) return json({ ok: true, quality: { candles_enabled: true } });
      if (path.endsWith('/info')) return json({ ok: true, security });
      return json({});
    });
    await page.goto('/company/URTS');
    await expect(page.locator('.company-price-chart canvas').first()).toBeVisible();
  },
};

for (const path of Object.keys(open)) {
  test(`the night comes down from the top and lifts again at ${path}`, async ({ page }, info) => {
    await open[path](page, 'light');
    const button = themeSwitch(page);
    for (const [theme, moving] of [['dark', '::view-transition-new(root)'], ['light', '::view-transition-old(root)']]) {
      const held = await catchDusk(page);
      await button.click();
      await expect(button).toHaveAttribute('aria-checked', String(theme === 'dark'));
      expect(await saved(page)).toBe(theme);
      expect(await held()).toBe(moving);
      await expect(html(page)).toHaveAttribute('data-theme', theme);
      const night = await nightAt(page), down = theme === 'dark' ? night : [...night].reverse();
      expect(down[0]).toBeLessThanOrEqual(1);
      expect(down.at(-1)).toBeGreaterThanOrEqual(99);
      expect(down.every((place, i) => !i || place >= down[i - 1]), `covers ${night}`).toBe(true);
      expect(new Set(night).size).toBeGreaterThan(7);
      await halfway(page);
      // The picture itself: night above, day below, whichever way it is going.
      const shot = await page.screenshot({ path: info.outputPath(`${theme}.png`) });
      const [top, bottom] = await page.evaluate(async shot => {
        const image = new Image();
        image.src = `data:image/png;base64,${shot}`;
        await image.decode();
        const canvas = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height }), context = canvas.getContext('2d');
        context.drawImage(image, 0, 0);
        return [8, image.height - 8].map(y => { const [r, g, b] = context.getImageData(4, y, 1, 1).data; return (r + g + b) / 3; });
      }, shot.toString('base64'));
      expect(top).toBeLessThan(90);
      expect(bottom).toBeGreaterThan(160);
      await letGo(page);
      await settled(page);
      expect(await page.evaluate(() => window.cloths_)).toBe(0);
    }
    await page.reload();
    await expect(html(page)).toHaveAttribute('data-theme', 'light');
  });
}

test('the account menu brings the same night', async ({ page }) => {
  await open['/feedback'](page, 'light');
  await page.locator('header.topbar .account-button').click();
  const held = await catchDusk(page);
  await page.getByRole('group', { name: 'Тема' }).getByRole('button', { name: 'Тёмная' }).click();
  expect(await held()).toBe('::view-transition-new(root)');
  await letGo(page);
  await settled(page);
  await expect(html(page)).toHaveAttribute('data-theme', 'dark');
});

test('a press while the night comes down reaches the page, and the picture gives way', async ({ page }) => {
  await open['/feedback'](page, 'light');
  await page.evaluate(() => {
    window.presses_ = [];
    for (const name of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) document.addEventListener(name, event => {
      window.presses_.push([name, event.target.closest?.('button')?.className.split(' ')[0] || event.target.tagName]);
    }, true);
  });
  const held = await catchDusk(page);
  await themeSwitch(page).click();
  await held();
  const account = await page.locator('header.topbar .account-button').boundingBox();
  await page.mouse.click(account.x + account.width / 2, account.y + account.height / 2);
  await expect(page.locator('.account-preferences')).toBeVisible();
  await settled(page);
  const presses = await page.evaluate(() => window.presses_);
  // Every event of the press once, on the button itself.
  expect(presses.slice(-5)).toEqual(['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'].map(name => [name, 'account-button']));
  expect(presses).toHaveLength(10);
  await expect(html(page)).toHaveAttribute('data-theme', 'dark');
});

test('a press on a field while the night comes down puts the cursor there', async ({ page }) => {
  await open['/market'](page, 'light');
  const field = page.locator('.market-hero-search input'), held = await catchDusk(page);
  await themeSwitch(page).click();
  await held();
  const box = await field.boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(field).toBeFocused();
  await page.keyboard.type('T298');
  await expect(page.locator('.market-table-wrap tbody tr')).toHaveCount(1);
});

for (const [what, act] of [
  ['a key', page => page.keyboard.press('Tab')],
  ['the wheel', page => page.mouse.wheel(0, 200)],
]) test(`${what} ends the nightfall at once`, async ({ page }) => {
  await open['/'](page, 'light');
  const held = await catchDusk(page);
  await themeSwitch(page).click();
  await held();
  await act(page);
  await settled(page);
  if (what === 'the wheel') await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(0);
  await expect(html(page)).toHaveAttribute('data-theme', 'dark');
});

test('a second press during the nightfall leaves the last choice', async ({ page }) => {
  await open['/feedback'](page, 'light');
  const held = await catchDusk(page);
  await themeSwitch(page).click();
  await held();
  const box = await themeSwitch(page).boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(themeSwitch(page)).toHaveAttribute('aria-checked', 'false');
  await expect(html(page)).toHaveAttribute('data-theme', 'light');
  await settled(page);
  // Two presses before the first has drawn anything.
  await page.evaluate(() => { const button = document.querySelector('.theme-switch'); button.click(); setTimeout(() => button.click()); });
  await settled(page);
  await expect(html(page)).toHaveAttribute('data-theme', 'light');
  expect(await saved(page)).toBe('light');
});

test('a reader who leaves during the nightfall finds the theme they chose', async ({ page }) => {
  await open['/feedback'](page, 'light');
  const held = await catchDusk(page);
  await themeSwitch(page).click();
  await held();
  await page.goto('/privacy');
  await expect(html(page)).toHaveAttribute('data-theme', 'dark');
});

test('with less motion the theme changes at once, without a picture', async ({ page }) => {
  await setupGuestLanding(page, { theme: 'light', motion: 'reduce' });
  await page.goto('/feedback');
  await page.evaluate(() => {
    window.pictures_ = 0;
    const start = document.startViewTransition;
    document.startViewTransition = function (...args) { window.pictures_ += 1; return start.apply(this, args); };
  });
  expect(await page.evaluate(() => { document.querySelector('.theme-switch').click(); return document.documentElement.dataset.theme; })).toBe('dark');
  expect(await page.evaluate(() => window.pictures_)).toBe(0);
  await expect(page.locator('.silk')).toHaveCount(0);
});

test('a page opened during the nightfall still opens as a circle', async ({ page }) => {
  await open['/'](page, 'light');
  const held = await catchDusk(page);
  await themeSwitch(page).click();
  await held();
  await page.evaluate(() => {
    window.circle_ = false;
    const look = () => {
      if (document.getAnimations().some(({ animationName }) => animationName === 'vt-reveal-window')) window.circle_ = !document.documentElement.classList.contains('theme-dusk');
      else requestAnimationFrame(look);
    };
    look();
  });
  const link = await page.locator('.topbar-nav').getByRole('button', { name: 'Обратная связь', exact: true }).boundingBox();
  await page.mouse.click(link.x + link.width / 2, link.y + link.height / 2);
  await expect(page).toHaveURL(/\/feedback$/);
  await page.waitForFunction(() => window.circle_);
  await expect(html(page)).not.toHaveClass(/theme-dusk|page-changing|page-arriving/);
  await expect(html(page)).toHaveAttribute('data-theme', 'dark');
});
