// A story shown only because its agency is published whole (AK&M): the page claims nothing about our market.
import { test, expect } from '@playwright/test';
import { openSite } from './helpers/site-tabs.js';

const story = (over = {}) => {
  const day = new Date(Date.now()).toISOString().slice(0, 10);
  return { id: 77, title: 'Royal Jordanian открыл рейсы Акаба — Москва', url: 'https://www.akm.ru/news/x/', source: 'AK&M (Россия)', source_id: 'akm',
    lang: 'ru', summary_ru: 'Авиакомпания открыла регулярные рейсы.', published_at: day, collected_at: `${day}T00:01:00`, type: 'market', tone: 'neutral',
    tone_score: 0, impact: 'none', direction: 'unclear', relevance_score: 0, tickers: [], sectors: [], ...over };
};
async function open(page, item) {
  await openSite(page, '/market');
  await page.route('**/api/news/item/77', route => route.fulfill({ json: { ok: true, item, related: [] } }));
  await page.goto('/news/77');
  await expect(page.locator('.led-art-title')).toBeVisible();
}

test('an off-market story has no impact panel and no invented age', async ({ page }) => {
  await open(page, story());
  await expect(page.locator('.led-rail')).toContainText('О публикации');
  await expect(page.locator('.led-rail')).not.toContainText('Оценка влияния');
  // Only the day is known, so hours since midnight are not the story's age.
  await expect(page.locator('.led-art-rel')).toHaveCount(0);
  await expect(page.locator('.led-art-cta')).toHaveAttribute('href', 'https://www.akm.ru/news/x/');
});

test('a story about our market keeps the panel and its age', async ({ page }) => {
  await open(page, story({ relevance_score: 0.7, impact: 'low', published_at: new Date(Date.now() - 60_000).toISOString().slice(0, 19) }));
  await expect(page.locator('.led-rail')).toContainText('Оценка влияния');
  await expect(page.locator('.led-art-rel')).not.toBeEmpty();
});
