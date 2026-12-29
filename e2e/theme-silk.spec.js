import { test, expect } from '@playwright/test';
import { slowFrames, slowMotion, stepsOf } from './helpers/motion.js';
import { openSite } from './helpers/site-tabs.js';
import { page as feedPage, weekdays } from './intraday-feed.js';
import { setupGuestLanding } from './landing-summary.js';
import { MEMBER, signIn } from './member.js';

// Acceptance of 25.12.2026: А.2 a day and night switch in the header, А.3 the silk
// under which every change of theme happens, В.4 the header that shrinks after 40px.

const html = page => page.locator('html');
const themeSwitch = page => page.locator('header.topbar .theme-switch');
const saved = page => page.evaluate(() => localStorage.getItem('uz_stock_analyzer_theme'));
const GROUND = { dark: 'rgb(12, 10, 19)', light: 'rgb(255, 255, 255)' };

/** A browser without View Transitions: the silk does not need them. */
const withoutPictures = page => page.addInitScript(() => { delete Document.prototype.startViewTransition; });

/** What the screen showed on every frame while `act` changed the theme, for `ms` after it
 * and until the cloth has gone: on a busy computer both the press and the cloth take longer. */
async function watch(page, act, ms = 1700) {
  await page.evaluate(() => {
    const seen = window.seen_ = [], from = performance.now(), root = document.documentElement;
    window.until_ = Infinity;
    window.pictures_ = 0;
    const start = document.startViewTransition;
    if (start) document.startViewTransition = function (...args) { window.pictures_ += 1; return start.apply(this, args); };
    const tick = () => {
      const cloth = document.querySelector('.silk'), item = document.querySelector('header.topbar .topbar-nav-btn:not(.active)');
      seen.push({ at: performance.now() - from, theme: root.dataset.theme,
        cloths: document.querySelectorAll('.silk').length, cover: cloth ? Number(getComputedStyle(cloth).opacity) : 0,
        ground: cloth && getComputedStyle(cloth).backgroundColor, waves: cloth ? cloth.querySelectorAll('svg path').length : 0,
        sideways: root.scrollWidth - root.clientWidth, colour: getComputedStyle(item).color });
      if (cloth || performance.now() < window.until_) requestAnimationFrame(tick);
      else { window.until_ = null; if (start) document.startViewTransition = start; }
    };
    requestAnimationFrame(tick);
  });
  await act();
  await page.evaluate(ms => { window.until_ = performance.now() + ms; }, ms);
  await page.waitForFunction(() => window.until_ === null);
  expect(await page.evaluate(() => window.pictures_), 'pictures of the browser').toBe(0);
  return page.evaluate(() => window.seen_);
}

/** The theme turned to `theme` once, out of sight, under one cloth of that theme's colours. */
function expectSilk(frames, theme) {
  const changed = frames.findIndex(frame => frame.theme === theme);
  expect(frames[changed].cover).toBe(1);
  expect(frames[changed - 1].cover).toBe(1);
  expect(frames.some(frame => frame.cover > .1 && frame.cover < .9)).toBe(true);
  // The colours change with the theme, before the cloth lifts.
  const last = frames.at(-1).colour;
  expect(frames.slice(changed + 2).every(frame => frame.colour === last)).toBe(true);
  expect(Math.max(...frames.map(frame => frame.cloths))).toBe(1);
  const drawn = frames.filter(frame => frame.cloths);
  expect([...new Set(drawn.map(frame => frame.ground))]).toEqual([GROUND[theme]]);
  expect([...new Set(drawn.map(frame => frame.waves))]).toEqual([4]);
  expect(Math.max(...frames.map(frame => frame.sideways))).toBe(0);
}

/** Holds the next cloth as it is laid, before it covers anything, however slow the computer is. */
const catchSilk = page => page.evaluate(() => {
  window.silk_ = null;
  const watcher = new MutationObserver(() => {
    const cloth = document.querySelector('.silk');
    if (!cloth) return;
    watcher.disconnect();
    window.silk_ = cloth.getAnimations({ subtree: true });
    window.silk_.forEach(move => move.pause());
  });
  watcher.observe(document.body, { childList: true });
});
/** Moves the held cloth to `share` of its fall. */
async function holdAt(page, share) {
  await page.waitForFunction(() => window.silk_, null, { timeout: 10_000 });
  await page.evaluate(share => window.silk_.forEach(move => { move.currentTime = 368 * share; }), share);
}
const letGo = page => page.evaluate(() => window.silk_.forEach(move => move.play()));
const settled = async page => {
  await expect(page.locator('.silk')).toHaveCount(0);
  await expect(html(page)).not.toHaveClass(/theme-turning/);
};

/** Brightness of a picture on a grid of points: its mean, and how far its points are apart. */
const lightOf = (page, shot) => page.evaluate(async shot => {
  const image = new Image();
  image.src = `data:image/png;base64,${shot}`;
  await image.decode();
  const canvas = Object.assign(document.createElement('canvas'), { width: 40, height: 40 }), context = canvas.getContext('2d');
  context.drawImage(image, 0, 0, 40, 40);
  const { data } = context.getImageData(0, 0, 40, 40), points = [];
  for (let i = 0; i < data.length; i += 4) points.push((data[i] + data[i + 1] + data[i + 2]) / 3);
  return { mean: points.reduce((sum, light) => sum + light) / points.length, spread: Math.max(...points) - Math.min(...points) };
}, shot.toString('base64'));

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
  test(`the switch changes the theme under the silk at ${path}, to night and back`, async ({ page }) => {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await open[path](page, 'light');
    const button = themeSwitch(page);
    await expect(button).toHaveAccessibleName('Тёмная тема');
    for (const theme of ['dark', 'light']) {
      const frames = await watch(page, () => button.click());
      expectSilk(frames, theme);
      await expect(button).toHaveAttribute('aria-checked', String(theme === 'dark'));
      expect(await saved(page)).toBe(theme);
      await settled(page);
      if (path.startsWith('/company')) {
        const { mean } = await lightOf(page, await page.locator('.company-price-chart').screenshot());
        if (theme === 'dark') expect(mean).toBeLessThan(90); else expect(mean).toBeGreaterThan(200);
      }
    }
    await button.click();
    await page.reload();
    await expect(html(page)).toHaveAttribute('data-theme', 'dark');
    await expect(themeSwitch(page)).toHaveAttribute('aria-checked', 'true');
    expect(errors).toEqual([]);
  });
}

for (const [what, prepare] of [
  ['250 ms to a frame', page => slowFrames(page, 250)],
  ['a browser without View Transitions', withoutPictures],
]) test(`the silk covers the change with ${what}`, async ({ page }) => {
  await prepare(page);
  await open['/feedback'](page, 'light');
  expectSilk(await watch(page, () => themeSwitch(page).click()), 'dark');
});

for (const width of [390, 768, 1280, 1920]) {
  test(`the silk fills a window ${width}px wide with visible folds, both ways`, async ({ page }, info) => {
    await setupGuestLanding(page, { width, theme: 'light' });
    await page.goto('/');
    for (const theme of ['dark', 'light']) {
      // On a phone the header has no switch: the account menu keeps the choice.
      await page.locator('header.topbar .account-button').click();
      await catchSilk(page);
      await page.getByRole('group', { name: 'Тема' }).getByRole('button', { name: { dark: 'Тёмная', light: 'Светлая' }[theme] }).click();
      await holdAt(page, .9999);
      const { mean, spread } = await lightOf(page, await page.screenshot({ path: info.outputPath(`${theme}.png`) }));
      if (theme === 'dark') expect(mean).toBeLessThan(90); else expect(mean).toBeGreaterThan(215);
      expect(spread, 'folds, not a blank flash').toBeGreaterThan(20);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      await letGo(page);
      await settled(page);
      await expect(html(page)).toHaveAttribute('data-theme', theme);
      await page.keyboard.press('Escape');
    }
  });
}

test('a press while the silk falls reaches the page, once', async ({ page }) => {
  await open['/feedback'](page, 'light');
  await catchSilk(page);
  await themeSwitch(page).click();
  await holdAt(page, .5);
  await page.evaluate(() => {
    window.presses_ = [];
    for (const name of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) document.addEventListener(name, event => {
      window.presses_.push([name, event.target.closest?.('button')?.className.split(' ')[0] || event.target.tagName]);
    }, true);
  });
  const account = await page.locator('header.topbar .account-button').boundingBox();
  await page.mouse.click(account.x + account.width / 2, account.y + account.height / 2);
  await expect(page.locator('.account-preferences')).toBeVisible();
  expect(await page.evaluate(() => window.presses_)).toEqual(['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'].map(name => [name, 'account-button']));
  await letGo(page);
  await settled(page);
  await expect(html(page)).toHaveAttribute('data-theme', 'dark');
});

test('a press on a field while the silk falls puts the cursor there', async ({ page }) => {
  await open['/market'](page, 'light');
  const field = page.locator('.market-hero-search input');
  await catchSilk(page);
  await themeSwitch(page).click();
  await holdAt(page, .5);
  const box = await field.boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(field).toBeFocused();
  await letGo(page);
  await settled(page);
  await page.keyboard.type('T298');
  await expect(page.locator('.market-table-wrap tbody tr')).toHaveCount(1);
});

test('a page opened while the silk falls still opens as a circle, in the chosen theme', async ({ page }) => {
  await open['/'](page, 'light');
  await catchSilk(page);
  await themeSwitch(page).click();
  await holdAt(page, .5);
  await page.evaluate(() => {
    window.circle_ = false;
    const look = () => {
      if (document.getAnimations().some(({ animationName }) => animationName === 'vt-reveal-window')) window.circle_ = true;
      else requestAnimationFrame(look);
    };
    look();
  });
  const link = await page.locator('.topbar-nav').getByRole('button', { name: 'Обратная связь', exact: true }).boundingBox();
  await page.mouse.click(link.x + link.width / 2, link.y + link.height / 2);
  await expect(page).toHaveURL(/\/feedback$/);
  await page.waitForFunction(() => window.circle_);
  await letGo(page);
  await settled(page);
  await expect(html(page)).not.toHaveClass(/page-changing|page-arriving/);
  await expect(html(page)).toHaveAttribute('data-theme', 'dark');
});

test('the switch stands before the bell at the drawn size, and the knob crosses it', async ({ page }) => {
  await setupGuestLanding(page, { theme: 'light' });
  await page.goto('/feedback');
  const button = themeSwitch(page), knob = button.locator('.theme-switch-knob');
  const [track, day] = [await button.boundingBox(), await knob.boundingBox()];
  expect([track.width, track.height, day.width, day.height]).toEqual([68, 36, 28, 28]);
  expect([day.x - track.x, day.y - track.y]).toEqual([3, 3]);
  const next = await page.locator('header.topbar .account-signin').boundingBox();
  expect(track.x + track.width).toBeLessThan(next.x);
  await button.click();
  await expect.poll(async () => (await knob.boundingBox()).x - track.x).toBe(35);
});

test('the account menu keeps the same choice', async ({ page }) => {
  await setupGuestLanding(page, { theme: 'dark' });
  await page.goto('/feedback');
  await page.locator('header.topbar .account-button').click();
  const light = page.getByRole('group', { name: 'Тема' }).getByRole('button', { name: 'Светлая' });
  expectSilk(await watch(page, () => light.click()), 'light');
  await expect(light).toHaveAttribute('aria-pressed', 'true');
  await expect(html(page)).toHaveAttribute('data-theme', 'light');
  await expect(themeSwitch(page)).toHaveAttribute('aria-checked', 'false');
});

test('a second press while the silk falls leaves the last choice, under one cloth', async ({ page }) => {
  await setupGuestLanding(page, { theme: 'light' });
  await page.goto('/feedback');
  const frames = await watch(page, () => page.evaluate(() => {
    const button = document.querySelector('.theme-switch');
    button.click(); setTimeout(() => button.click(), 120);
  }));
  expect(Math.max(...frames.map(frame => frame.cloths))).toBe(1);
  await expect(html(page)).toHaveAttribute('data-theme', 'light');
  await expect(themeSwitch(page)).toHaveAttribute('aria-checked', 'false');
});

test('a reader who leaves before the silk has fallen finds the theme they chose', async ({ page }) => {
  await setupGuestLanding(page);
  await page.goto('/feedback');
  await expect(html(page)).toHaveAttribute('data-theme', 'dark');
  await page.evaluate(() => document.querySelector('.theme-switch').click());
  await page.goto('/privacy');
  await expect(html(page)).toHaveAttribute('data-theme', 'light');
});

test('with less motion the theme changes at once, without a cloth', async ({ page }) => {
  await setupGuestLanding(page, { theme: 'light', motion: 'reduce' });
  await page.goto('/feedback');
  const frames = await watch(page, () => themeSwitch(page).click(), 400);
  expect(frames.every(frame => frame.cloths === 0)).toBe(true);
  await expect(html(page)).toHaveAttribute('data-theme', 'dark');
});

for (const [path, frame] of [['/', 0], ['/feedback', 0], ['/feedback', 150]]) {
  test(`after 40px of scrolling the header shrinks from 64 to 54px at ${path}, and the page does not move${frame ? `, with ${frame} ms to a frame` : ''}`, async ({ page }) => {
    if (frame) test.setTimeout(90_000);
    await setupGuestLanding(page, { height: 420 });
    if (frame) await slowFrames(page, frame);
    await page.goto(path);
    const header = page.locator('header.topbar'), height = () => header.evaluate(bar => bar.getBoundingClientRect().height);
    await expect.poll(height).toBe(64);
    const place = () => page.locator('main.content').evaluate(el => el.getBoundingClientRect().top + scrollY);
    const before = await place();
    await page.evaluate(() => scrollTo(0, 40));
    await page.waitForTimeout(500);
    expect(await height()).toBe(64);
    await slowMotion(page);
    await page.evaluate(() => scrollTo(0, 60));
    await expect(html(page)).toHaveAttribute('data-header-small', /.*/);
    const seen = await stepsOf(page, 'header.topbar', 'height');
    expect(new Set(seen).size, `shrinks through ${seen}`).toBeGreaterThan(4);
    expect(await height()).toBe(54);
    expect(await place()).toBe(before);
    await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--topbar-h').trim())).toBe('54px');
    await page.evaluate(() => scrollTo(0, 0));
    await expect(html(page)).not.toHaveAttribute('data-header-small', /.*/);
    await stepsOf(page, 'header.topbar', 'height');
    await expect.poll(height).toBe(64);
    await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--topbar-h').trim())).toBe('64px');
  });
}

for (const [width, language] of [[1181, 'uz'], [1280, 'ru'], [1024, 'ru'], [768, 'uz']]) {
  test(`the switch fits the header at ${width}px in ${language}`, async ({ page }) => {
    await setupGuestLanding(page, { width, language });
    await page.goto(language === 'ru' ? '/feedback' : `/${language}/feedback`);
    await expect(themeSwitch(page)).toBeVisible();
    const boxes = await page.locator('header.topbar').evaluate(bar => [...bar.querySelectorAll('.topbar-brand, .topbar-nav, .topbar-actions > *')]
      .filter(el => el.offsetWidth && getComputedStyle(el).position !== 'fixed' && !el.closest('[inert]')).map(el => el.getBoundingClientRect()).map(({ left, right }) => [left, right]));
    boxes.slice(1).forEach(([left], i) => expect(left).toBeGreaterThanOrEqual(boxes[i][1]));
    expect(boxes.at(-1)[1]).toBeLessThanOrEqual(width);
  });
}
