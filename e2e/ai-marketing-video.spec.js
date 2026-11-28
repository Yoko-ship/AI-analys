import { test, expect } from '@playwright/test';
import { workspace } from './helpers/marketing-workspace.js';

for (const [width, theme] of [[1440, 'light'], [390, 'dark']]) test(`Completed videos can be deleted and expire after 48 hours at ${width}px`, async ({ page }, info) => {
  test.setTimeout(90000);
  await page.setViewportSize({ width, height: 950 });
  await page.addInitScript(theme => localStorage.setItem('uz_stock_analyzer_theme', theme), theme);
  const api = await workspace(page, info);
  api({ method: 'POST', path: '/api/admin/ai-marketing/videos', body: { brief: 'Проморолик UZStock для проверки удаления' } });
  const item = api({ method: 'VIDEO_COMPLETE' }).body.item;
  await page.goto('/admin/ai-marketing?marketing=videos');
  const card = page.getByRole('article').filter({ hasText: 'Проморолик UZStock для проверки удаления' });
  await expect(card.getByRole('button', { name: 'Удалить видео', exact: true })).toBeVisible();
  await expect(page.getByText(/Готовые видео автоматически удаляются с сервера через 48 часов/)).toBeVisible();
  await expect(card.locator('time')).toHaveAttribute('datetime', item.expires_at);
  await expect(card).toContainText('Автоудаление');
  await card.screenshot({ path: info.outputPath(`video-retention-${width}.png`) });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await card.getByRole('button', { name: 'Удалить видео', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Удалить видео?' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('MP4');
  await page.screenshot({ path: info.outputPath(`video-delete-${width}.png`), fullPage: true });
  await page.keyboard.press('Escape');
  await expect(dialog).not.toBeVisible();
  await expect(card.getByRole('button', { name: 'Удалить видео', exact: true })).toBeFocused();
  expect(api({ method: 'GET', path: `/api/admin/ai-marketing/videos/${item.id}/file` }).status).toBe(200);
  let failDelete;
  const deleteUrl = `**/api/admin/ai-marketing/videos/${item.id}`;
  await page.route(deleteUrl, route => new Promise(resolve => {
    failDelete = async () => { await route.fulfill({ status: 503, json: { ok: false, error: { message: 'Временная ошибка удаления' } } }); resolve(); };
  }));
  await card.getByRole('button', { name: 'Удалить видео', exact: true }).click();
  await dialog.getByRole('button', { name: 'Удалить MP4', exact: true }).click();
  await expect(dialog.getByRole('button', { name: 'Удалить MP4', exact: true })).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(dialog).not.toBeVisible();
  await failDelete();
  await page.unroute(deleteUrl);
  await expect(card.getByRole('button', { name: 'Удалить видео', exact: true })).toBeEnabled();
  await card.getByRole('button', { name: 'Удалить видео', exact: true }).click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Удалить MP4', exact: true }).click();
  await expect(card).toHaveCount(0);
  await page.reload();
  await expect(card).toHaveCount(0);
  expect(api({ method: 'GET', path: `/api/admin/ai-marketing/videos/${item.id}/file` }).status).toBe(404);

  api({ method: 'POST', path: '/api/admin/ai-marketing/videos', body: { brief: 'Проморолик для автоматического удаления' } });
  const next = api({ method: 'VIDEO_COMPLETE' }).body.item;
  expect(api({ method: 'VIDEO_EXPIRE', at: next.expires_at }).body.removed).toBe(1);
  await page.reload();
  await expect(page.getByRole('article').filter({ hasText: 'Проморолик для автоматического удаления' })).toHaveCount(0);
  expect(api({ method: 'GET', path: `/api/admin/ai-marketing/videos/${next.id}/file` }).status).toBe(404);
});

for (const width of [1440, 390]) test(`Standalone video needs only a brief at ${width}px`, async ({ page }, info) => {
  test.setTimeout(90000);
  await page.setViewportSize({ width, height: 950 });
  const api = await workspace(page, info);
  await page.getByRole('button', { name: 'Видеостудия', exact: true }).click();
  await expect(page.getByText('Монитор, зелёный свет, кадры сайта и голос по референсу.')).toBeVisible();
  await expect(page.getByLabel('Видеоворкер')).toContainText('Рендеринг выполняется на вашем ПК');
  await page.getByLabel('О чём ролик?', { exact: true }).fill('PR-ролик о сайте UZStock: как найти новости');
  await page.getByRole('button', { name: 'Создать видео', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Видеопроект создан' })).toBeVisible();
  await page.reload();
  const card = page.getByRole('article').filter({ hasText: 'PR-ролик о сайте UZStock: как найти новости' });
  await expect(card).toContainText('Сценарий в очереди');
  const progress = card.getByRole('progressbar', { name: 'Прогресс создания видео' });
  await expect(progress).toHaveAttribute('value', '0');
  await expect(progress).toHaveAttribute('max', '5');
  await expect(progress).toHaveAttribute('aria-valuetext', /Сценарий в очереди/);
  const saved = api({ method: 'GET', path: '/api/admin/ai-marketing/workspace' }).body;
  expect(saved.video_projects).toHaveLength(1);
  expect(saved.accounts).toEqual([]);
  expect(saved.candidates).toEqual([]);
  expect(saved.deliveries).toEqual([]);
  api({ method: 'VIDEO_DIRECTOR' });
  await page.reload();
  await expect(card).toContainText('Ожидает видеоворкер на ПК');
  await expect(progress).toHaveAttribute('value', '1');
  await card.locator('summary').click();
  await expect(card).toContainText('Откройте новости на сайте');
  await page.screenshot({ path: info.outputPath(`video-studio-${width}.png`), fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await card.getByRole('button', { name: 'Отменить', exact: true }).click();
  await expect(card).toContainText('Отменён');
  await expect(progress).toHaveAttribute('value', '1');
  await expect(card.locator('[aria-current="step"]')).toHaveCount(0);
  await card.getByRole('button', { name: 'Повторить', exact: true }).click();
  await expect(card).toContainText('Ожидает видеоворкер на ПК');
  await expect(progress).toHaveAttribute('value', '1');
});

for (const [width, theme] of [[1440, 'light'], [390, 'dark']]) test(`Video progress follows reported stages at ${width}px`, async ({ page }, info) => {
  test.setTimeout(90000);
  await page.setViewportSize({ width, height: 950 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(theme => localStorage.setItem('uz_stock_analyzer_theme', theme), theme);
  const api = await workspace(page, info);
  const created = api({ method: 'POST', path: '/api/admin/ai-marketing/videos', body: { brief: 'Пиар нашего сайта для инстаграм сториса' } });
  expect(created.status).toBe(200);
  const saved = api({ method: 'GET', path: '/api/admin/ai-marketing/workspace' }).body;
  let item = saved.video_projects[0];
  await page.route('**/api/admin/ai-marketing/workspace', route => route.fulfill({ json: { ...saved, video_projects: [item] } }));
  await page.goto('/admin/ai-marketing?marketing=videos');
  const card = page.getByRole('article').filter({ hasText: item.brief });
  const progress = card.getByRole('progressbar', { name: 'Прогресс создания видео' });
  const phases = [
    ['writing_script', null, 0, 'Агент пишет сценарий'],
    ['rendering', 'narration', 1, 'Озвучка'],
    ['rendering', 'capturing', 2, 'Запись сайта'],
    ['rendering', 'encoding', 3, 'Монтаж'],
    ['error', 'encoding', 3, 'Нужна повторная попытка'],
    ['queued_render', 'encoding', 1, 'Ожидает видеоворкер'],
    ['rendering', 'uploading', 4, 'Загрузка MP4'],
    ['complete', 'complete', 5, 'Готово к скачиванию'],
  ];
  for (const [status, stage, completed, label] of phases) {
    item = { ...item, status, stage };
    await page.reload();
    await expect(progress).toBeVisible();
    await expect(progress).toHaveAttribute('value', String(completed));
    await expect(progress).toHaveAttribute('aria-valuetext', new RegExp(label));
    const active = ['writing_script', 'queued_render', 'rendering'].includes(status);
    await expect(card.locator('[aria-current="step"]')).toHaveCount(active ? 1 : 0);
    if (stage === 'encoding' && status === 'rendering' || status === 'complete') {
      await card.screenshot({ path: info.outputPath(`video-progress-${width}-${status}.png`) });
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
});
