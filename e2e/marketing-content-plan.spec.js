import { execFileSync } from 'node:child_process';
import { test, expect } from '@playwright/test';
import { workspace } from './helpers/marketing-workspace.js';

const BASE = '/api/admin/ai-marketing/content-plan';
const day = back => new Date(Date.now() + 5 * 3600e3 - back * 86400e3).toISOString().slice(0, 10);

// Eight reels, five days apart, ending ten days ago; one is promoted.
function workbook(path) {
  const rows = Array.from({ length: 8 }, (_, n) => [day(45 - 5 * n), 'Пн', 'Instagram, Facebook', 'Reels', `Тема ${n + 1}`, 'Мысль', 'Sarlavha', n === 2 ? 'с рекламой' : 'без рекламы', 'Рынок']);
  execFileSync('.venv/bin/python', ['-c', `
import json, sys
from openpyxl import Workbook
wb = Workbook(); ws = wb.active; ws.title = "Январь"
for row in [["План"], [], ["Дата", "День", "Площадка", "Формат", "Тема", "Главная мысль", "Заголовок", "Реклама", "Откуда данные"], *json.loads(sys.argv[2])]: ws.append(row)
ws.append(["скоро", "Вт", "Instagram", "Reels", "Без даты"])
wb.create_sheet("Даты").append(["Дата", "Событие"])
wb.save(sys.argv[1])`, path, JSON.stringify(rows)]);
  return path;
}

// The owner's earlier entries, written in one run instead of one process per post.
function record(database, ids) {
  execFileSync('.venv/bin/python', ['-c', `
import json, sys
from marketing import content_plan, store
for code in json.loads(sys.argv[1]):
    with store.connection() as c: post = store.get(c, "content_post", code)
    content_plan.save({"id": 1, "role": "administrator"}, code, {**content_plan.editable(post), "status": "published", "goal": "useful", "figures": {"7": {"reach": 1000, "saves": 10}}}, 1)`, JSON.stringify(ids)],
  { env: { ...process.env, PYTHONPATH: process.cwd(), MARKETING_DB: database, MARKETING_ENVIRONMENT: 'browser-test', DATABASE_BACKEND: 'sqlite', DATABASE_URL: '' } });
}

for (const [width, theme] of [[1440, 'dark'], [390, 'light']]) test(`the plan is loaded, measured and judged at ${width}px in the ${theme} theme`, async ({ page }, info) => {
  test.setTimeout(50000);
  await page.setViewportSize({ width, height: 900 });
  await page.addInitScript(value => {
    localStorage.setItem('uz_stock_analyzer_theme', value);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async text => { if (window.denyCopy) throw new Error('denied'); window.copied = text; } } });
  }, theme);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  let planReads = 0;
  page.on('request', r => { if (new URL(r.url()).pathname === BASE) planReads += 1; });
  const callApi = await workspace(page, info);
  await expect(page.getByRole('navigation', { name: 'Разделы маркетинга' })).toBeVisible();
  expect(planReads).toBe(0);
  await page.getByRole('button', { name: 'Контент-план', exact: true }).click();

  const week = page.getByRole('region', { name: 'Три главные цифры', exact: true });
  await expect(week.getByRole('row', { name: /Посещения сайта/ })).toContainText('план не задан');
  await expect(week.getByRole('row', { name: /Посещения сайта/ })).toContainText('нет данных');

  await page.getByRole('button', { name: 'Загрузить план', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Файл плана, .xlsx').setInputFiles(workbook(info.outputPath('plan.xlsx')));
  await expect(dialog).toContainText('Новых публикаций: 16');
  await expect(dialog).toContainText('Instagram: 8');
  await expect(dialog).toContainText('Даты');
  await expect(dialog).toContainText('строка 12: «Без даты», не распознана дата');
  await dialog.getByRole('button', { name: 'Сохранить план', exact: true }).click();
  await expect(dialog).toBeHidden();

  // Six earlier reels already carry their day-7 figures.
  const saved = callApi({ method: 'GET', path: BASE }).body.posts;
  const own = saved.filter(p => p.platform === 'instagram');
  record(info.outputPath('marketing.sqlite3'), own.slice(0, 7).map(post => post.id));
  await page.reload();
  const panel = page.getByRole('region', { name: 'План публикаций', exact: true });
  await panel.getByLabel('Месяц').selectOption('');
  await panel.getByLabel('Площадка').selectOption('instagram');
  const rows = panel.getByRole('row').filter({ has: page.getByRole('button', { name: /^Открыть/ }) });
  await expect(rows).toHaveCount(8);
  await expect(rows.nth(2)).toContainText('Не сравниваем');
  await expect(rows.nth(0)).toContainText('Рано');

  const last = rows.nth(7);
  await last.getByRole('button', { name: /^Скопировать ссылку/ }).click();
  expect(await page.evaluate(() => window.copied)).toBe(own[7].link);
  expect(own[7].link).toContain('utm_source=instagram&utm_medium=organic&utm_campaign=smm-');
  await page.evaluate(() => { window.denyCopy = true; });
  await last.getByRole('button', { name: /^Скопировать ссылку/ }).click();
  await expect(dialog.getByLabel('Ссылка для поста')).toHaveValue(own[7].link);
  await dialog.getByRole('button', { name: 'Закрыть', exact: true }).click();

  await last.getByRole('button', { name: /^Открыть/ }).click();
  await expect(dialog.getByRole('group', { name: 'Цифры за день 28' }).getByLabel('Охват')).toBeDisabled();
  await dialog.getByLabel('Цель').selectOption('useful');
  await dialog.getByLabel('Состояние').selectOption('published');
  const seventh = dialog.getByRole('group', { name: 'Цифры за день 7' });
  await seventh.getByLabel('Охват').fill('1000');
  await seventh.getByLabel('Сохранения').fill('20');
  await page.screenshot({ path: info.outputPath(`plan-form-${width}.png`) });
  await dialog.getByRole('button', { name: 'Сохранить пост', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(last).toContainText('Удача');
  await expect(last).toContainText('норма 10');
  expect(callApi({ method: 'GET', path: BASE }).body.posts.find(p => p.id === own[7].id).figures['7'].shares).toBeNull();

  // A refused save says why inside the form and keeps what was typed.
  await last.getByRole('button', { name: /^Открыть/ }).click();
  await dialog.getByLabel('Состояние').selectOption('planned');
  await seventh.getByLabel('Сохранения').fill('5');
  await dialog.getByRole('button', { name: 'Сохранить пост', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('когда пост опубликован');
  await expect(seventh.getByLabel('Сохранения')).toHaveValue('5');
  await dialog.getByRole('button', { name: 'Закрыть', exact: true }).click();

  await week.getByRole('button', { name: 'Внести подписчиков', exact: true }).click();
  await dialog.getByLabel('Instagram').fill('134');
  await dialog.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect(week.getByRole('row', { name: /Подписчики Instagram/ })).toContainText('134');
  await expect(week.getByRole('row', { name: /Подписчики Facebook/ })).toContainText('нет данных');
  await week.getByRole('button', { name: 'План на месяц', exact: true }).click();
  await dialog.getByLabel('Посещения сайта за неделю').fill('300');
  await dialog.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect(week.getByRole('row', { name: /Посещения сайта/ })).toContainText('300');

  // Words stay whole on a phone: «нет данных» takes two lines at most.
  const cell = week.getByRole('row', { name: /Подписчики Facebook/ }).getByRole('cell').first();
  expect(await cell.locator('strong').evaluate(el => el.getClientRects().length)).toBeLessThanOrEqual(2);
  await page.screenshot({ path: info.outputPath(`plan-${width}.png`), fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(errors).toEqual([]);
});

test('a Telegram post offers only the goals Telegram has figures for', async ({ page }, info) => {
  const callApi = await workspace(page, info);
  await page.getByRole('button', { name: 'Контент-план', exact: true }).click();
  await page.getByRole('button', { name: 'Добавить пост', exact: true }).click();
  const dialog = page.getByRole('dialog');
  const goal = dialog.getByLabel('Цель');
  await dialog.getByLabel('Дата').fill(day(13));
  await dialog.getByLabel('Тема').fill('Три банка');
  await dialog.getByLabel('Состояние').selectOption('published');
  await expect(goal.locator('option')).toHaveCount(7);

  // A goal Telegram cannot measure is cleared with the change of platform; one it can stays.
  await goal.selectOption('useful');
  await dialog.getByLabel('Площадка').selectOption('telegram');
  await expect(goal).toHaveValue('');
  await expect(goal.locator('option')).toHaveText(['Не выбрана', 'Разойтись', 'Привести на сайт', 'Получить подписчика']);
  await expect(dialog).toContainText('Telegram не показывает сохранения и досмотр');
  await goal.selectOption('share');
  await dialog.getByLabel('Площадка').selectOption('instagram');
  await expect(goal).toHaveValue('share');
  await dialog.getByLabel('Площадка').selectOption('telegram');
  await expect(goal).toHaveValue('share');

  const seventh = dialog.getByRole('group', { name: 'Цифры за день 7' });
  for (const [name, value] of [['Просмотры', '900'], ['Пересылки', '20'], ['Комментарии', '3'], ['Новые подписки', '2']]) await seventh.getByLabel(name).fill(value);
  await page.screenshot({ path: info.outputPath('plan-telegram.png') });
  await dialog.getByRole('button', { name: 'Сохранить пост', exact: true }).click();
  await expect(dialog).toBeHidden();
  const panel = page.getByRole('region', { name: 'План публикаций', exact: true });
  await panel.getByLabel('Месяц').selectOption('');
  const row = panel.getByRole('row', { name: /Три банка/ });
  await expect(row).toContainText('Рано');
  await expect(row).not.toContainText('не хватает цифр');
  expect(callApi({ method: 'GET', path: BASE }).body.posts[0].goal).toBe('share');
});
