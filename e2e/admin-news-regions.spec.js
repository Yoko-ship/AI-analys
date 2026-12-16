// «Система» → «Регионы новостей»: check and correct where a story happened. All data is mocked.
import { test, expect } from '@playwright/test';

const story = (id, over) => ({ id, title: `Открыли завод стекла ${id}`, title_ru: null, title_en: null, title_uz: null, lang: 'ru', url: `https://example.test/${id}`,
  source: 'Spot.uz', published_at: '2026-12-14T09:30:00', regions: ['sa'], decided_by: 'ai', edited_at: null, review: true, ...over });

async function openAdmin(page, { language = 'ru', items = [story(1), story(2, { regions: [] })] } = {}) {
  const saved = [], searched = [];
  await page.addInitScript(lang => {
    localStorage.setItem('uz_stock_analyzer_token', 'admin-token');
    localStorage.setItem('uz_stock_analyzer_language', lang);
  }, language);
  await page.route('**/api/**', route => {
    const request = route.request(), url = new URL(request.url());
    if (url.pathname === '/api/auth/me') return route.fulfill({ json: { user: { id: 1, email: 'admin@example.com', full_name: 'Admin', is_admin: true } } });
    if (url.pathname === '/api/admin/news/regions') {
      const q = url.searchParams.get('q') || '';
      searched.push(q);
      return route.fulfill({ json: { ok: true, items: q ? [story(9, { title: 'В Бухаре начали ремонт', regions: ['bu'], decided_by: 'rules', review: false })] : items } });
    }
    const id = Number(url.pathname.match(/^\/api\/admin\/news\/(\d+)\/regions$/)?.[1]);
    if (id) {
      const { regions } = request.postDataJSON();
      saved.push([id, request.method(), regions]);
      return route.fulfill({ json: { ok: true, item: story(id, { regions: regions ?? ['sa'], decided_by: regions ? 'editor' : 'ai', review: false }) } });
    }
    return route.fulfill({ json: { ok: true, items: [] } });
  });
  await page.goto('/admin/news-regions');
  return { saved, searched };
}
const row = (page, text) => page.locator('.news-region-item').filter({ hasText: text });

test('an editor corrects a region, sends a story to the whole country and takes it back', async ({ page }) => {
  const { saved } = await openAdmin(page);
  await expect(page.locator('.admin-subtabs').getByRole('button', { name: 'Регионы новостей' })).toHaveAttribute('aria-selected', 'true');
  const one = row(page, 'стекла 1');
  await expect(one).toContainText('Самаркандская область');
  await expect(one).toContainText('Решил ИИ');
  await expect(one).toContainText('Spot.uz');
  await expect(one.getByRole('link')).toHaveAttribute('href', 'https://example.test/1');

  await one.getByRole('button', { name: 'Изменить' }).click();
  await expect(one.getByRole('button', { name: 'Сохранить' })).toBeDisabled();
  await one.getByRole('button', { name: 'Самаркандская область' }).click();
  await one.getByRole('button', { name: 'Бухарская область' }).click();
  await one.getByRole('button', { name: 'Навоийская область' }).click();
  await one.getByRole('button', { name: 'Сохранить' }).click();
  await expect(one).toContainText('Исправил редактор');
  expect(saved.at(-1)).toEqual([1, 'PUT', ['bu', 'na']]);

  await one.getByRole('button', { name: 'Изменить' }).click();
  await one.getByRole('button', { name: 'Вся страна' }).click();
  await one.getByRole('button', { name: 'Сохранить' }).click();
  await expect(one.locator('.news-region-now')).toContainText('Вся страна');
  expect(saved.at(-1)).toEqual([1, 'PUT', []]);

  await one.getByRole('button', { name: 'Вернуть автоматическое' }).click();
  await expect(one).toContainText('Решил ИИ');
  expect(saved.at(-1)).toEqual([1, 'PUT', null]);
});

test('a right answer is confirmed in one press', async ({ page }) => {
  const { saved } = await openAdmin(page);
  await row(page, 'стекла 1').getByRole('button', { name: 'Всё верно' }).click();
  await expect(row(page, 'стекла 1')).toContainText('Исправил редактор');
  expect(saved).toEqual([[1, 'PUT', ['sa']]]);
});

test('search finds a story that was not marked, and clearing it returns the marked ones', async ({ page }) => {
  const { searched } = await openAdmin(page);
  await page.getByRole('searchbox').fill('бухар');
  await page.getByRole('searchbox').press('Enter');
  await expect(row(page, 'В Бухаре')).toContainText('По названию места');
  expect(searched.at(-1)).toBe('бухар');
  await page.getByRole('searchbox').fill('');
  await page.getByRole('searchbox').press('Enter');
  await expect(row(page, 'стекла 1')).toBeVisible();
});

test('an empty list and a failed save both say so', async ({ page }) => {
  await openAdmin(page, { items: [] });
  await expect(page.getByText('Проверять нечего')).toBeVisible();
  await page.unrouteAll();
  await openAdmin(page);
  await page.route('**/api/admin/news/1/regions', route => route.fulfill({ status: 500, json: { detail: 'Storage is busy' } }));
  await row(page, 'стекла 1').getByRole('button', { name: 'Всё верно' }).click();
  await expect(page.getByRole('alert')).toContainText('Storage is busy');
  await expect(row(page, 'стекла 1')).toContainText('Решил ИИ');
});

for (const [language, title] of [['ru', 'Регионы новостей'], ['uz', 'Yangiliklar hududi'], ['en', 'News regions']])
  for (const width of [390, 1440]) test(`the screen fits ${width}px in «${language}»`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 });
    await openAdmin(page, { language });
    await expect(page.getByRole('heading', { name: title })).toBeVisible();
    await page.locator('.news-region-item').first().getByRole('button').first().click();
    await expect(page.locator('.news-region-choice button')).toHaveCount(15);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: info.outputPath('regions.png'), fullPage: true });
  });
