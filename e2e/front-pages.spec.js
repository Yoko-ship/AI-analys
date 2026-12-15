import { test, expect } from '@playwright/test';
import { openSite, openTab, feed, FEED_SIZE } from './helpers/site-tabs.js';

// The home page's first screen and the front page of the news.

for (const [width, height] of [[390, 844], [820, 1180], [1440, 900], [1920, 1080], [2560, 1440]]) {
  test(`the home hero fills the first screen at ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await openSite(page, '/');
    const hero = page.locator('.landing-hero');
    await expect(hero).toBeVisible();
    const box = await hero.boundingBox();
    expect(box.x).toBeLessThan(1);
    expect(Math.abs(box.width - await page.evaluate(() => document.documentElement.clientWidth))).toBeLessThan(1.5);
    expect(Math.abs(box.y + box.height - height)).toBeLessThan(2);
    const art = await hero.locator('.landing-hero-art').boundingBox();
    expect(Math.abs(art.y + art.height - height)).toBeLessThan(2);
    for (const button of await hero.locator('.landing-hero-copy a, .landing-hero-copy button').all()) {
      const { y, height: h } = await button.boundingBox();
      expect(y + h).toBeLessThan(height);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
}

test('a short window still shows the whole hero text', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 480 });
  await openSite(page, '/');
  const hero = await page.locator('.landing-hero').boundingBox();
  const copy = await page.locator('.landing-hero-copy').boundingBox();
  expect(copy.y).toBeGreaterThanOrEqual(hero.y - 1);
  expect(copy.y + copy.height).toBeLessThanOrEqual(hero.y + hero.height + 1);
});

for (const width of [390, 1000, 1440]) {
  test(`the news opens on a front page and lists each other story once, by day, at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 950 });
    await openSite(page, '/news');
    await expect(page.locator('.newsdesk-lead')).toHaveCount(1);
    await expect(page.locator('.newsdesk-card')).toHaveCount(4);
    await expect(page.locator('.newsdesk-day').first().getByRole('heading')).toHaveText(/\S/);
    const rows = page.locator('.newsdesk-row');
    await expect.poll(async () => {
      await page.mouse.wheel(0, 4000);
      return rows.count();
    }).toBe(FEED_SIZE - 5);
    const links = await page.locator('.newsdesk-lead, .newsdesk-card, .newsdesk-row').evaluateAll(all => all.map(a => a.getAttribute('href')));
    expect(new Set(links).size).toBe(FEED_SIZE);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
}

test('a search lists its matches without a front page', async ({ page }) => {
  await openSite(page, '/news');
  await expect(page.locator('.newsdesk-lead')).toBeVisible();
  const title = await page.locator('.newsdesk-lead strong').textContent();
  await page.locator('.newsdesk-search input').fill(title);
  await expect(page.locator('.newsdesk-front')).toHaveCount(0);
  await expect(page.locator('.newsdesk-row').first()).toContainText(title);
});

test('a feed without pictures still reads as a front page with no empty frames', async ({ page }) => {
  await openSite(page, '/news', { items: feed().map(item => ({ ...item, image_url: null })) });
  await expect(page.locator('.newsdesk-row').first()).toBeVisible();
  await expect(page.locator('.newsdesk-lead img, .newsdesk-card img, .newsdesk-row-picture, .newsdesk-card-picture')).toHaveCount(0);
});

for (const [from, rows, to] of [
  ['/news', '.newsdesk-row', 'Рынок'], ['/news', '.newsdesk-row', 'Обратная связь'],
  ['/market', '.market-layout tbody tr', 'Новости'], ['/market', '.market-layout tbody tr', 'Обратная связь'],
]) {
  test(`Back from ${to} returns to the same place in ${from}`, async ({ page }) => {
    await openSite(page, from);
    await expect(page.locator(rows).first()).toBeVisible();
    await page.mouse.move(600, 600);
    await expect.poll(async () => {
      await page.mouse.wheel(0, 1500);
      return page.evaluate(() => scrollY);
    }).toBeGreaterThan(3000);
    await page.waitForTimeout(400);
    const before = await page.evaluate(() => scrollY);
    await openTab(page, to);
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
    await page.waitForTimeout(400);
    await page.goBack();
    await expect(page.locator(rows).first()).toBeVisible();
    await expect.poll(async () => Math.abs(await page.evaluate(() => scrollY) - before)).toBeLessThan(150);
  });
}

test('Back from a company opened deep in the board returns to its row', async ({ page }) => {
  await openSite(page, '/market');
  await expect(page.locator('.market-layout tbody tr').first()).toBeVisible();
  await page.mouse.move(600, 600);
  await expect.poll(async () => {
    await page.mouse.wheel(0, 1500);
    return page.evaluate(() => scrollY);
  }).toBeGreaterThan(3000);
  await page.waitForTimeout(400);
  const before = await page.evaluate(() => scrollY);
  await page.evaluate(() => { history.pushState({}, '', '/company/T100'); dispatchEvent(new PopStateEvent('popstate')); });
  await expect(page.locator('.market-layout')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
  await page.goBack();
  await expect.poll(async () => Math.abs(await page.evaluate(() => scrollY) - before)).toBeLessThan(150);
});

test('a story on the home page opens without reloading the site', async ({ page }) => {
  await openSite(page, '/');
  await page.locator('.landing-news').scrollIntoViewIfNeeded();
  await expect(page.locator('.landing-news-row').first()).toBeVisible();
  await page.evaluate(() => { window.sameDocument = true; });
  await page.locator('.landing-news-row').first().click();
  await expect(page).toHaveURL(/\/news\/\d+$/);
  await expect(page.locator('.landing-view')).toHaveCount(0);
  expect(await page.evaluate(() => window.sameDocument)).toBe(true);
});
