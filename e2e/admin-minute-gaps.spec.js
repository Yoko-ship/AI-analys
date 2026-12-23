// «Система» → «Сборщики»: days and securities whose minute candles were not saved. All data is mocked.
import { test, expect } from '@playwright/test';

const DAYS = Array.from({ length: 34 }, (_, i) => new Date(Date.UTC(2026, 11, 22) - i * 864e5).toISOString().slice(0, 10));
const MANY = Array.from({ length: 20 }, (_, i) => `AA${String(i).padStart(2, '0')}`);
const gap = (date, i) => ({ date, tickers: i ? ['URTS'] : MANY, unconfirmed: i === 1 ? ['KVTS'] : [] });

async function openAdmin(page, { language = 'ru', days = DAYS, theme = 'dark' } = {}) {
  const state = { fail: false, asked: [] };
  await page.addInitScript(([lang, look]) => {
    localStorage.setItem('uz_stock_analyzer_token', 'admin-token');
    localStorage.setItem('uz_stock_analyzer_language', lang);
    localStorage.setItem('uz_stock_analyzer_theme', look);
  }, [language, theme]);
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/auth/me') return route.fulfill({ json: { user: { id: 1, email: 'admin@example.com', full_name: 'Admin', is_admin: true } } });
    if (url.pathname === '/api/admin/minutes/missing') {
      const offset = Number(url.searchParams.get('offset')), limit = Number(url.searchParams.get('limit'));
      state.asked.push(offset);
      if (state.fail) return route.fulfill({ status: 500, json: { detail: 'x' } });
      return route.fulfill({ json: { ok: true, days: days.length, offset, limit, items: days.map(gap).slice(offset, offset + limit) } });
    }
    return route.fulfill({ json: { ok: true, items: [] } });
  });
  await page.goto('/admin/streams');
  return state;
}
const gaps = page => page.locator('.minute-gaps');

test('the days without minutes are listed newest first, with their securities, page by page', async ({ page }) => {
  const { asked } = await openAdmin(page);
  const rows = gaps(page).locator('.minute-gap-list li');
  await expect(rows).toHaveCount(30);
  await expect(rows.first().locator('time')).toHaveText('22.12.2026');
  // A long list folds; every security is one press away.
  await expect(rows.first().getByText('AA19')).toBeHidden();
  await rows.first().getByText('ещё 8').click();
  await expect(rows.first()).toContainText('AA19');
  await expect(rows.nth(1)).toContainText('URTS');
  await expect(rows.nth(1)).toContainText('Возможно, только договорные сделки:KVTS');
  await expect(gaps(page)).toContainText('1–30 из 34');
  await expect(gaps(page).getByRole('button', { name: 'Новее' })).toBeDisabled();
  await gaps(page).getByRole('button', { name: 'Старее' }).click();
  await expect(rows).toHaveCount(4);
  await expect(gaps(page)).toContainText('31–34 из 34');
  await expect(gaps(page).getByRole('button', { name: 'Старее' })).toBeDisabled();
  await gaps(page).getByRole('button', { name: 'Новее' }).click();
  await expect(rows).toHaveCount(30);
  expect(new Set(asked)).toEqual(new Set([0, 30]));
});

test('nothing missing and a failed read are told apart', async ({ page }) => {
  const state = await openAdmin(page, { days: [] });
  await expect(gaps(page)).toContainText('Пропусков нет');
  state.fail = true;
  await page.reload();
  await expect(gaps(page).getByRole('alert')).toContainText('Не удалось загрузить список');
  await expect(gaps(page)).not.toContainText('Пропусков нет');
  state.fail = false;
  await gaps(page).getByRole('button', { name: 'Повторить' }).click();
  await expect(gaps(page)).toContainText('Пропусков нет');
});

for (const [language, title, theme] of [['ru', 'Минуты не сохранены', 'dark'], ['uz', 'Daqiqalar saqlanmagan', 'light'], ['en', 'Minutes not saved', 'dark']])
  for (const width of [390, 1440]) test(`the list fits ${width}px in «${language}»`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 });
    await openAdmin(page, { language, theme });
    await expect(page.getByRole('heading', { name: title })).toBeVisible();
    await expect(gaps(page).locator('li')).toHaveCount(30);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await gaps(page).scrollIntoViewIfNeeded();
    await page.screenshot({ path: info.outputPath('gaps.png') });
  });
