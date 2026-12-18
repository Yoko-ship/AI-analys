import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';
import { openSite, openTab, feed, FEED_SIZE, readAll } from './helpers/site-tabs.js';

// The home page's first screen and the front page of the news.

for (const [width, height] of [[320, 568], [390, 844], [820, 1180], [1280, 620], [1366, 657], [1440, 900], [1920, 1080], [2560, 1440]]) {
  test(`the home hero fills the first screen at ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await openSite(page, '/');
    const hero = page.locator('.landing-hero');
    await expect(hero).toBeVisible();
    const box = await hero.boundingBox();
    expect(box.x).toBeLessThan(1);
    expect(Math.abs(box.width - await page.evaluate(() => document.documentElement.clientWidth))).toBeLessThan(1.5);
    // The smallest phone needs a little more than its screen for the whole text.
    expect(box.y + box.height).toBeGreaterThan(height - 2);
    expect(box.y + box.height).toBeLessThan(height + (height < 600 ? 40 : 2));
    // The photo is behind everything, so it only has to reach the edges it shows at.
    for (const image of await page.locator('.landing-photo img').all()) {
      const photo = await image.boundingBox();
      expect(photo.x).toBeLessThanOrEqual(0);
      expect(photo.x + photo.width).toBeGreaterThanOrEqual(width);
    }
    const header = await page.locator('header.topbar').boundingBox();
    expect((await hero.locator('h1').boundingBox()).y).toBeGreaterThanOrEqual(header.y + header.height);
    for (const link of await hero.locator('.landing-hero-copy a').all()) {
      const { y, height: h } = await link.boundingBox();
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
    await expect(page.locator('.newsdesk-card')).toHaveCount(5);
    await expect(page.locator('.newsdesk-day').first().getByRole('heading')).toHaveText(/\S/);
    const rows = page.locator('.stream-story');
    await readAll(page);
    await expect(rows).toHaveCount(FEED_SIZE - 6);
    const links = await page.locator('.newsdesk-lead, .newsdesk-card, .stream-story').evaluateAll(all => all.map(x => x.querySelector('a').getAttribute('href')));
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
  await expect(page.locator('.stream-story').first()).toContainText(title);
});

for (const width of [390, 820, 1180, 1440, 1920, 2560]) {
  test(`the top stories carry their headlines on their photos at ${width}px`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width, height: 1100 });
    await openSite(page, '/news');
    const top = page.locator('.newsdesk-lead, .newsdesk-card');
    await expect(top).toHaveCount(6);
    await expect(page.locator('.front-number')).toHaveText(['01 · главное', '02', '03', '04', '05', '06']);
    await expect(page.getByRole('heading', { name: 'Главное', exact: true })).toBeVisible();
    const faults = await top.evaluateAll(all => all.flatMap((story, i) => {
      const box = story.getBoundingClientRect(), art = story.querySelector('.story-art').getBoundingClientRect(), found = [];
      if (Math.abs(art.width - box.width) > 1 || Math.abs(art.height - box.height) > 1) found.push(`${i}: the photo does not fill the card`);
      // Nothing runs out of the card or under the number and the small map.
      const marks = [...story.querySelectorAll('.front-number, .front-place')].map(x => x.getBoundingClientRect());
      for (const node of story.querySelectorAll('strong, small, time, .newsdesk-row-kicker')) {
        const t = node.getBoundingClientRect();
        if (t.top < box.top || t.bottom > box.bottom || t.right > box.right + 1) found.push(`${i}: ${node.className || node.tagName} is cut`);
        if (marks.some(m => t.left < m.right && m.left < t.right && t.top < m.bottom && m.top < t.bottom)) found.push(`${i}: ${node.className || node.tagName} under a mark`);
      }
      return found;
    }));
    expect(faults).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
}

for (const width of [1800, 1920, 2560]) {
  test(`no day of news leaves half a row empty at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1080 });
    // One, two, three and five stories a day, after the six on the front page;
    // the unpaired ones come with and without a picture or a summary.
    const perDay = [6, 3, 1, 2, 1, 5, 2], source = feed();
    let at = 0;
    const items = perDay.flatMap((count, day) => Array.from({ length: count }, (_, i) => ({ ...source[at++],
      ...(day === 2 ? { image_url: null } : day === 4 ? { image_url: 'https://images.example.test/odd.svg' } : {}),
      published_at: `2026-12-${15 - day}T${18 - i}:00:00` })));
    await openSite(page, '/news', { items });
    const rows = page.locator('.stream-story');
    await expect(rows).toHaveCount(items.length - 6);
    const days = await page.locator('.stream-row').evaluateAll(all => all.map(day => {
      const right = node => Math.round(node.getBoundingClientRect().right), shown = [...day.children];
      return { count: shown.length, height: shown.at(-1).getBoundingClientRect().height, gap: right(day) - right(shown.at(-1)),
        pictures: new Set([...day.querySelectorAll('.newsdesk-row-picture')].map(right).filter(x => x > right(day) - 100)).size,
        overlap: shown.some(row => { const boxes = [...row.querySelectorAll('strong, small, .newsdesk-row-picture')].map(x => x.getBoundingClientRect());
          return boxes.some((a, i) => boxes.slice(i + 1).some(b => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1)); }) };
    }));
    expect(days.some(day => day.count % 2)).toBe(true);
    for (const day of days) expect(day).toMatchObject({ gap: 0, overlap: false });
    for (const day of days) expect(day.pictures).toBeLessThan(2);
    // No taller than a paired row: a headline of three lines, its summary and the padding.
    for (const day of days) expect(day.height).toBeLessThan(200);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
}

test('top stories without photos show a drawing of the place, never an empty frame', async ({ page }) => {
  await openSite(page, '/news', { items: feed().map((item, i) => ({ ...item, image_url: null, regions: i === 0 ? ['bu'] : [] })) });
  const top = page.locator('.newsdesk-lead, .newsdesk-card');
  await expect(top).toHaveCount(6);
  await expect(top.locator('.story-art img')).toHaveCount(0);
  await expect(top.locator('.story-art svg')).toHaveCount(6);
  await expect(top.locator('.front-place .is-here')).toHaveCount(1);
});

test('a photo that fails to load leaves the drawing in its place', async ({ page }) => {
  await openSite(page, '/market');
  await page.route(/\/api\/news\/feed/, route => route.fulfill({ json: { ok: true, items: feed().map(item => ({ ...item, image_url: '/gone.jpg' })) } }));
  await page.route('**/gone.jpg', route => route.fulfill({ status: 404 }));
  await page.goto('/news');
  await expect(page.locator('.newsdesk-lead .story-art svg')).toHaveCount(1);
  await expect(page.locator('.newsdesk-lead strong')).toHaveText(/\S/);
});
