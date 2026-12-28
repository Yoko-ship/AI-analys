import { test, expect } from '@playwright/test';
import { slowFrames, slowMotion, stepsOf } from './helpers/motion.js';
import { setupGuestLanding } from './landing-summary.js';

// Acceptance of 25.12.2026: А.2 a day and night switch in the header, А.3 the silk
// under which the theme changes where the browser cannot draw the nightfall of
// theme-dusk.spec.js, В.4 the header that shrinks after 40px.

const html = page => page.locator('html');
const themeSwitch = page => page.locator('header.topbar .theme-switch');

/** A browser without View Transitions, where the silk covers the change. */
const withoutPictures = page => page.addInitScript(() => { delete Document.prototype.startViewTransition; });

/** What the screen showed on every frame while `act` changed the theme, for `ms` after it
 * and until the cloth has gone: on a busy computer both the press and the cloth take longer. */
async function watch(page, act, ms = 1700) {
  await page.evaluate(() => {
    const seen = window.seen_ = [], from = performance.now();
    window.until_ = Infinity;
    const tick = () => {
      const cloth = document.querySelector('.silk'), item = document.querySelector('header.topbar .topbar-nav-btn:not(.active)');
      seen.push({ at: performance.now() - from, theme: document.documentElement.dataset.theme,
        cloths: document.querySelectorAll('.silk').length, cover: cloth ? Number(getComputedStyle(cloth).opacity) : 0,
        colour: getComputedStyle(item).color });
      if (cloth || performance.now() < window.until_) requestAnimationFrame(tick);
      else window.until_ = null;
    };
    requestAnimationFrame(tick);
  });
  await act();
  await page.evaluate(ms => { window.until_ = performance.now() + ms; }, ms);
  await page.waitForFunction(() => window.until_ === null);
  return page.evaluate(() => window.seen_);
}

for (const [path, frame] of [['/', 0], ['/feedback', 0], ['/feedback', 250]]) {
  test(`the switch changes the theme under the silk at ${path}${frame ? `, with ${frame} ms to a frame` : ''}`, async ({ page }) => {
    await setupGuestLanding(page, { theme: 'light' });
    await withoutPictures(page);
    if (frame) await slowFrames(page, frame);
    await page.goto(path);
    const button = themeSwitch(page);
    await expect(button).toHaveAccessibleName('Тёмная тема');
    await expect(button).toHaveAttribute('aria-checked', 'false');
    const frames = await watch(page, () => button.click());
    await expect(html(page)).toHaveAttribute('data-theme', 'dark');
    await expect(button).toHaveAttribute('aria-checked', 'true');
    const changed = frames.findIndex(frame => frame.theme === 'dark');
    expect(frames[changed].cover).toBe(1);
    expect(frames[changed - 1].cover).toBe(1);
    expect(frames.some(frame => frame.cover > .1 && frame.cover < .9)).toBe(true);
    // The colours change with the theme, before the cloth lifts.
    const last = frames.at(-1).colour;
    expect(frames.slice(changed + 2).every(frame => frame.colour === last)).toBe(true);
    expect(frames.every(frame => frame.cloths < 2)).toBe(true);
    await expect(page.locator('.silk')).toHaveCount(0);
    await page.reload();
    await expect(html(page)).toHaveAttribute('data-theme', 'dark');
    await expect(themeSwitch(page)).toHaveAttribute('aria-checked', 'true');
  });
}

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
  await light.click();
  await expect(light).toHaveAttribute('aria-pressed', 'true');
  await expect(html(page)).toHaveAttribute('data-theme', 'light');
  await expect(themeSwitch(page)).toHaveAttribute('aria-checked', 'false');
});

test('a second press while the silk falls leaves the last choice, under one cloth', async ({ page }) => {
  await setupGuestLanding(page, { theme: 'light' });
  await withoutPictures(page);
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
  await withoutPictures(page);
  await page.goto('/feedback');
  await expect(html(page)).toHaveAttribute('data-theme', 'dark');
  await page.evaluate(() => document.querySelector('.theme-switch').click());
  await page.goto('/privacy');
  await expect(html(page)).toHaveAttribute('data-theme', 'light');
});

test('with less motion the theme changes at once, without a cloth', async ({ page }) => {
  await setupGuestLanding(page, { theme: 'light', motion: 'reduce' });
  await withoutPictures(page);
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
