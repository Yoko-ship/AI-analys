import { readFileSync } from 'node:fs';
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
    const links = await page.locator('.newsdesk-lead, .newsdesk-card, .newsdesk-row').evaluateAll(all => all.map(x => x.querySelector('a').getAttribute('href')));
    expect(new Set(links).size).toBe(FEED_SIZE);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
}

for (const width of [390, 1440]) {
  test(`every source in the picker carries its logo or its initial at ${width}px`, async ({ page }) => {
    const names = JSON.parse(readFileSync('news_sources.json', 'utf8')).sources.filter(s => s.enabled && !s.hidden).map(s => s.name);
    const all = [...names, 'Новое издание'];
    await page.setViewportSize({ width, height: 1100 });
    await openSite(page, '/news');
    // Registered last, this answer wins over the shared mock.
    await page.route(/\/api\/news\/feed/, route => route.fulfill({ json: { ok: true, items: feed(), publishers: all } }));
    await page.reload();
    await page.locator('.publisher-trigger').click();
    const rows = page.locator('.publisher-options label');
    await expect(rows).toHaveCount(all.length);
    await expect(rows.locator('.publisher-logo')).toHaveCount(all.length);
    await expect.poll(() => rows.locator('img').evaluateAll(imgs => imgs.filter(i => !i.complete || !i.naturalWidth).length)).toBe(0);
    for (const name of ['S&P Global Ratings', 'Новое издание'])
      await expect(rows.filter({ hasText: name }).locator('.publisher-logo')).toHaveText(name[0]);
    // The logo is decoration: the checkbox is still named by the publisher alone.
    await page.getByRole('checkbox', { name: 'EBRD', exact: true }).uncheck();
    await expect(page.locator('.publisher-trigger span')).toHaveText(String(all.length - 1));
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    if (process.env.SHOT) await page.locator('.publisher-panel').screenshot({ path: `${process.env.SHOT}-${width}.png` });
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

for (const width of [390, 820, 1180, 1440, 1920, 2560]) {
  test(`front page pictures are whole and clear of the text at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1100 });
    await openSite(page, '/news');
    const picture = page.locator('.newsdesk-lead-picture');
    await expect(picture).toBeVisible();
    const box = await picture.boundingBox();
    expect(Math.abs(box.width / box.height - 16 / 9)).toBeLessThan(0.03);
    const crossed = await page.locator('.newsdesk-lead, .newsdesk-card').evaluateAll(all => all.filter(story => {
      const p = story.querySelector('img:not(.chip-logo)').parentElement.getBoundingClientRect();
      return [...story.querySelectorAll('strong, small, time, .newsdesk-row-kicker, .newsdesk-original')].some(node => {
        const t = node.getBoundingClientRect();
        return t.left < p.right - 1 && p.left < t.right - 1 && t.top < p.bottom - 1 && p.top < t.bottom - 1;
      });
    }).length);
    expect(crossed).toBe(0);
    await expect(page.locator('.newsdesk-card:not(.has-art)')).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
}

for (const width of [1800, 1920, 2560]) {
  test(`no day of news leaves half a row empty at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1080 });
    // One, two, three and five stories a day, after the five on the front page;
    // the unpaired ones come with and without a picture or a summary.
    const perDay = [5, 3, 1, 2, 1, 5, 1], source = feed();
    let at = 0;
    const items = perDay.flatMap((count, day) => Array.from({ length: count }, (_, i) => ({ ...source[at++],
      ...(day === 2 ? { image_url: null } : day === 4 ? { image_url: 'https://images.example.test/odd.svg' } : {}),
      published_at: `2026-12-${15 - day}T${18 - i}:00:00` })));
    await openSite(page, '/news', { items });
    const rows = page.locator('.newsdesk-row');
    await expect.poll(async () => { await page.mouse.wheel(0, 4000); return rows.count(); }).toBe(items.length - 5);
    const days = await page.locator('.newsdesk-day > div').evaluateAll(all => all.map(day => {
      const right = node => Math.round(node.getBoundingClientRect().right), shown = [...day.children];
      return { count: shown.length, height: shown.at(-1).getBoundingClientRect().height, gap: right(day) - right(shown.at(-1)),
        pictures: new Set([...day.querySelectorAll('.newsdesk-row-picture')].map(right).filter(x => x > right(day) - 100)).size,
        overlap: shown.some(row => { const boxes = [...row.querySelectorAll('strong, small, .newsdesk-row-picture')].map(x => x.getBoundingClientRect());
          return boxes.some((a, i) => boxes.slice(i + 1).some(b => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1)); }) };
    }));
    expect(days.some(day => day.count % 2)).toBe(true);
    for (const day of days) expect(day).toMatchObject({ gap: 0, overlap: false });
    for (const day of days) expect(day.pictures).toBeLessThan(2);
    // No taller than a paired row: a 122px picture, its padding and the rule.
    for (const day of days) expect(day.height).toBeLessThan(165);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
}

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
