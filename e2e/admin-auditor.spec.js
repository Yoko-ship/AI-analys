// «Система» → «Аудитор отчётности»: what was found, what the figure should be, and the person's decision. All data is mocked.
import { readFile } from 'node:fs/promises';
import { test, expect } from '@playwright/test';

const line = (n, label = `Строка баланса ${n}`) => ({ line: `F1:${n}`, label, filed: 1386061230 * n, says: 13860612 * n, value: 13860612.3 * n });
const cbsk = { id: 7, ticker: 'CBSK', rule_code: 'FIN-21', message: '14 строк баланса за 2021 год больше в 100 раз, чем называют отчёты следующего года', source_url: 'https://openinfo.uz/ru/reports/3871',
  input: { period: '2021A', label: '2021', factor: 100, reports: ['2022-03-31', '2022-06-30', '2022-09-30', '2022-12-31'], proposal: Array.from({ length: 14 }, (_, i) => line(i + 1, i ? undefined : 'Всего активов')),
    kept: [{ line: 'F1:770', label: 'Всего обязательств', filed: 38823840.7, says: 38823840 }] } };
const row = over => ({ ticker: 'BRBN', rule: 'FIN-14', title: 'ноль вместо пропуска', severity: 'warning', periods: ['2022A', '2023A', '2024A', '2025A', '2026Q3'], count: 5, lines: 5, culprit: 'ours', factor: null, hidden: false, action: 'mark_gap',
  message: 'строка «Срочные депозиты» равна нулю за 2023, а в соседних отчётах заполнена', first_seen: '2026-12-26T10:00:00+00:00', ...over });
const ITEMS = [row({ ticker: 'CBSK', rule: 'FIN-21', periods: ['2021A'], count: 1, lines: 14, culprit: 'issuer', factor: 100, action: 'apply', message: cbsk.message }), row(),
  row({ rule: 'FIN-15', periods: ['2023A'], count: 1, lines: 1, culprit: 'unclear', action: 'person', severity: 'blocking', hidden: true, message: 'прибыль до налога за 2023 (0 млн сум) меньше чистой (236 045 млн сум)' })];

async function open(page, { language = 'ru', fail = false } = {}) {
  const sent = [], state = { items: ITEMS, corrections: [], findings: [cbsk], rejected: [], deduction: null, table: null };
  await page.addInitScript(lang => { localStorage.setItem('uz_stock_analyzer_token', 'admin-token'); localStorage.setItem('uz_stock_analyzer_language', lang); }, language);
  await page.route('**/api/**', route => {
    const request = route.request(), { pathname, searchParams } = new URL(request.url()), method = request.method(), json = (body, status = 200) => route.fulfill({ status, json: body });
    if (pathname === '/api/auth/me') return json({ user: { id: 1, email: 'admin@example.com', full_name: 'Admin', is_admin: true } });
    if (!pathname.startsWith('/api/admin/audit/')) return json({ ok: true, items: [] });
    if (method !== 'GET') sent.push([method, pathname.replace('/api/admin/audit/', ''), pathname.endsWith('bank-table') ? Object.fromEntries(searchParams) : request.postDataJSON()]);
    if (pathname.endsWith('/registry')) return json({ ok: true, run: { started_at: '2026-12-14T03:00:00+05:00' }, summary: { issuers: 71, periods: 12, cells: 23361, since: '2026-12-13T03:00:00+05:00', fixed: 41, new: 3, reloaded: 7 }, items: state.items, corrections: state.corrections, rejected: state.rejected });
    if (pathname.includes('/registry/')) return json({ ok: true, items: pathname.includes('CBSK') ? state.findings : [{ ...cbsk, id: 8, hides: ['pb'], ticker: 'BRBN', message: 'строка «Срочные депозиты» равна нулю за 2023', source_url: null, input: { period: '2023A' } }] });
    if (pathname.endsWith('/reject')) {
      state.rejected = method === 'DELETE' ? [] : [{ id: 8, ticker: 'BRBN', rule: 'FIN-14', message: 'строка «Срочные депозиты» равна нулю за 2023', note: 'admin@example.com: так сдано', hides: ['pb'] }];
      return json({ ok: true });
    }
    if (pathname.endsWith('/apply')) {
      if (fail) return json({ detail: 'Находка уже закрыта' }, 422);
      state.items = ITEMS.slice(1); state.findings = []; state.corrections = [{ ticker: 'CBSK', year: '2021', lines: 14, by: 'admin@example.com', at: '2026-12-26T10:00:00+00:00' }];
      return json({ ok: true, applied: [], left: [] });
    }
    if (pathname.includes('/corrections/')) { state.corrections = []; state.items = ITEMS; return json({ ok: true }); }
    if (pathname.endsWith('/deductions')) return json({ ok: true, items: [{ ticker: 'SQBN', end: '2026-09-30', reserves: 10132845, other_income: 9756890, loans: 62127448, metrics: { cor: 16.31, cir: 15.05, nis: 79.23 }, deduction: state.deduction }] });
    if (pathname.includes('/deductions/')) { state.deduction = method === 'PUT' ? { amount: 9553000, source: request.postDataJSON().source } : null; return json({ ok: true }); }
    if (pathname.endsWith('/bank-table')) {
      if (method === 'PUT') state.table = { file: searchParams.get('name'), source: searchParams.get('source'), by: 'admin@example.com', at: '2026-12-26T10:00:00+00:00', rows: 34 };
      return json({ ok: true, rows: 34, table: state.table, matched: state.table ? 60 : 0, off: state.table ? [{ ticker: 'AGBA', period: '2025A', field: 'equity', site: 21000000, table: 22000000 }] : [], unverified: state.table ? [] : ['AGBA', 'SQBN'] });
    }
    return json({ ok: true });
  });
  await page.goto('/admin/auditor');
  return sent;
}
const registry = page => page.locator('.auditor-registry > tbody > tr:not(.auditor-row-detail)');

test('the run, the registry by issuer and rule, and its filters', async ({ page }) => {
  await open(page);
  const run = page.locator('.panel').filter({ hasText: 'Итог прогона' });
  await expect(run).toContainText(/71\s*эмитентов|эмитентов\s*71/);
  await expect(run).toContainText('С прошлого прогона: −41 исправлено · +3 новых · 7 отчётов перезагружено');
  await expect(registry(page)).toHaveCount(3);
  await expect(registry(page).nth(0)).toContainText('исправить ÷100');
  await expect(registry(page).nth(0)).toContainText('эмитент');
  await expect(registry(page).nth(1)).toContainText('2022, 2023 +3');
  await expect(registry(page).nth(1)).toContainText('пометить пропуск');
  await expect(registry(page).nth(2)).toContainText('скрыто до разбора');
  await page.getByRole('button', { name: /^нужен человек/ }).click();
  await expect(registry(page)).toHaveCount(1);
  await page.getByRole('button', { name: /^Все/ }).click();
  await page.getByRole('searchbox', { name: 'Найти эмитента' }).fill('cbs');
  await expect(registry(page)).toHaveCount(1);
  await page.getByRole('searchbox', { name: 'Найти эмитента' }).fill('zzz');
  await expect(page.getByText('Под этот отбор ничего не попало.')).toBeVisible();
});

test('the finding says what is held, what the reports say, and is corrected at once or taken back', async ({ page }) => {
  const sent = await open(page);
  await page.getByRole('button', { name: /14 строк баланса/ }).click();
  const detail = page.locator('.auditor-detail');
  await expect(detail.locator('thead')).toContainText('Говорит отчёт 2022');
  await expect(detail.locator('tbody tr').first()).toContainText(/Всего активов.*1.386.061.230.*13.860.612.*13.860.612,3/);
  await expect(detail).toContainText('верно, не трогаем');
  await expect(detail).toContainText('Подтверждают 4 отчёта 2022 года: квартальный, полугодовой, девятимесячный, годовой.');
  await expect(detail.getByRole('link', { name: 'Открыть источник' })).toHaveAttribute('href', 'https://openinfo.uz/ru/reports/3871');
  await detail.getByRole('button', { name: '…и ещё 10 строк' }).click();
  await expect(detail.locator('tbody tr')).toHaveCount(15);
  await detail.getByRole('button', { name: 'Применить ко всем 14 строкам' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Исправлено' })).toBeVisible();
  expect(sent.at(-1)).toEqual(['POST', 'findings/7/apply', {}]);
  await page.getByRole('button', { name: 'Вернуть как в отчёте' }).click();
  await expect(registry(page)).toHaveCount(3);
  expect(sent.at(-1).slice(0, 2)).toEqual(['DELETE', 'corrections/CBSK/2021']);
});

test('lines are chosen one by one, and a finding can be rejected with a reason', async ({ page }) => {
  const sent = await open(page);
  await page.getByRole('button', { name: /14 строк баланса/ }).click();
  await page.getByRole('button', { name: 'Построчно' }).click();
  await expect(page.getByRole('button', { name: /Применить к выбранным/ })).toBeDisabled();
  await page.getByRole('checkbox', { name: 'Всего активов' }).check();
  await page.getByRole('button', { name: 'Применить к выбранным (1)' }).click();
  await expect.poll(() => sent.at(-1)).toEqual(['POST', 'findings/7/apply', { lines: ['F1:1'] }]);
  await page.getByRole('button', { name: /Срочные депозиты/ }).click();
  await page.getByRole('button', { name: 'Отклонить', exact: true }).click();
  await page.getByLabel(/Почему отклоняете/).fill('так сдано');
  await page.getByRole('button', { name: 'Отклонить находку' }).click();
  await expect.poll(() => sent.at(-1)).toEqual(['POST', 'findings/8/reject', { note: 'так сдано' }]);
});

test('a rejection that shows hidden figures says so first, and can be taken back', async ({ page }) => {
  const sent = await open(page);
  await registry(page).nth(1).getByRole('button').click();
  const finding = page.locator('.auditor-finding');
  await finding.getByRole('button', { name: 'Отклонить' }).click();
  await expect(finding).toContainText('Если её отклонить, они снова появятся на сайте.');
  await page.keyboard.press('Escape');
  await expect(finding.getByRole('button', { name: 'Отклонить' })).toBeFocused();
  await page.keyboard.press('Enter');
  await finding.getByRole('button', { name: 'Отклонить находку' }).click();
  await expect(page.getByRole('status').first()).toContainText('скрытые показатели снова на сайте');
  const rejected = page.getByRole('region', { name: 'Отклонённые находки' });
  await expect(rejected).toContainText('BRBN');
  await rejected.getByRole('button', { name: 'Вернуть в реестр' }).click();
  await expect.poll(() => sent.at(-1).slice(0, 2)).toEqual(['DELETE', 'findings/8/reject']);
  await expect(rejected).toHaveCount(0);
});

test('a refused decision says why and changes nothing', async ({ page }) => {
  await open(page, { fail: true });
  await page.getByRole('button', { name: /14 строк баланса/ }).click();
  await page.getByRole('button', { name: 'Применить ко всем 14 строкам' }).click();
  await expect(page.getByRole('alert')).toHaveText('Находка уже закрыта');
  await expect(registry(page)).toHaveCount(3);
});

test('a one-off amount is taken off a bank and put back', async ({ page }) => {
  const sent = await open(page);
  const bank = page.locator('.auditor-bank');
  await expect(bank).toContainText('Резервы 10 132,85 млрд'.replace(/ (?=\d{3},)/, ' '));
  await expect(bank.getByRole('button', { name: 'Вычесть' })).toBeDisabled();
  await bank.getByLabel('Разовая сумма, млрд сум').fill('9 553,5');
  await bank.getByLabel('Источник').fill('пояснение к отчёту');
  await bank.getByRole('button', { name: 'Вычесть' }).click();
  await expect(bank).toContainText('Вычтено');
  expect(sent.at(-1)).toEqual(['PUT', 'deductions/SQBN', { period: '2026-09-30', amount_bn: 9553.5, source: 'пояснение к отчёту' }]);
  await bank.getByRole('button', { name: 'Убрать вычет' }).click();
  await expect(bank.getByLabel('Разовая сумма, млрд сум')).toBeVisible();
});

test('a table of banks is uploaded and what differs is shown', async ({ page }) => {
  const sent = await open(page);
  const card = page.locator('.panel').filter({ hasText: 'Сверка банков с внешней таблицей' });
  await expect(card).toContainText('Не сверены: AGBA, SQBN');
  await card.getByLabel(/Файл .xlsx/).setInputFiles({ name: 'banks.csv', mimeType: 'text/csv', buffer: Buffer.from('тикер;период;капитал\nAGBA;2025;22000') });
  await card.getByLabel('Источник').fill('сайт ЦБ');
  await card.getByRole('button', { name: 'Загрузить' }).click();
  await expect(card).toContainText('banks.csv');
  await expect(card.locator('tbody tr')).toContainText(/AGBA.*2025.*Капитал.*21.000.*22.000/);
  expect(sent.at(-1)).toEqual(['PUT', 'bank-table', { name: 'banks.csv', source: 'сайт ЦБ', unit: 'bn' }]);
});

for (const language of ['uz', 'en']) test(`nothing of the interface is left in Russian in ${language}`, async ({ page }) => {
  await open(page, { language });
  await page.locator('.auditor-open').first().click();
  await expect(page.locator('.auditor-lines')).toBeVisible();
  const text = await page.locator('.auditor').evaluate(root => { const c = root.cloneNode(true); c.querySelectorAll('.auditor-open, .auditor-finding > p:first-child, .auditor-lines tbody th').forEach(x => x.remove()); return c.innerText || c.textContent; });
  expect(text.match(/[а-яё]+/gi)).toBeNull();
});

test('the screen fits a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  await page.locator('.auditor-open').first().click();
  await expect(page.locator('.auditor-lines')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
});

test('on a phone the proposed amount of every line is on the screen, named', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  await page.getByRole('button', { name: /14 строк баланса/ }).click();
  const lines = page.locator('.auditor-lines > tbody > tr'), right = lines.first().locator('.auditor-right');
  await expect(right).toHaveAttribute('data-label', 'Должно быть');
  await expect(right).toContainText(/13.860.612,3/);
  const box = await right.boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  expect(await page.locator('.auditor-scroll').first().evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await page.getByRole('button', { name: 'Построчно' }).click();
  await expect(lines).toHaveCount(15);
});

const GAPS = '**/api/admin/audit/report-gaps.xlsx';
const file = { status: 200, body: 'PK-workbook', contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', headers: { 'Content-Disposition': 'attachment; filename="uzstock-otchety-nedostatki-2026-12-28.xlsx"' } };

test('the faults of all reports are downloaded once the file is ready, on a phone too', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  let asked = 0;
  await page.route(GAPS, route => ++asked === 1 ? route.fulfill({ status: 202, json: { status: 'preparing' } }) : route.fulfill(file));
  const panel = page.getByRole('region', { name: 'Недостатки отчётности' }), saved = page.waitForEvent('download');
  await panel.getByRole('button', { name: 'Скачать Excel' }).click();
  await expect(panel.getByRole('status')).toHaveText('Готовим файл…');
  await expect(panel.getByRole('button')).toBeDisabled();
  const download = await saved;
  expect(download.suggestedFilename()).toBe('uzstock-otchety-nedostatki-2026-12-28.xlsx');
  const copy = testInfo.outputPath('gaps.xlsx');
  await download.saveAs(copy);
  expect(await readFile(copy, 'utf8')).toBe('PK-workbook');   // not the words that it is being prepared
  await expect(panel.getByRole('status')).toHaveText('Файл скачан.');
  await expect(panel.getByRole('button', { name: 'Скачать Excel' })).toBeEnabled();
  expect(asked).toBe(2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
});

test('a file that could not be prepared says so and can be asked for again', async ({ page }) => {
  await open(page);
  let asked = 0;
  await page.route(GAPS, route => ++asked === 1 ? route.fulfill({ status: 503, json: { detail: 'Не удалось подготовить файл' } }) : route.fulfill(file));
  const panel = page.getByRole('region', { name: 'Недостатки отчётности' });
  await panel.getByRole('button', { name: 'Скачать Excel' }).click();
  await expect(panel.getByRole('alert')).toHaveText('Не удалось подготовить файл.');
  const saved = page.waitForEvent('download');
  await panel.getByRole('button', { name: 'Повторить' }).click();
  await saved;
  await expect(panel.getByRole('alert')).toHaveCount(0);
});

test('a file that is not ready for long is not waited for without end', async ({ page }) => {
  await page.clock.install();
  await open(page);
  await page.route(GAPS, route => route.fulfill({ status: 202, json: { status: 'preparing' } }));
  const panel = page.getByRole('region', { name: 'Недостатки отчётности' });
  await panel.getByRole('button', { name: 'Скачать Excel' }).click();
  await expect(panel.getByRole('status')).toHaveText('Готовим файл…');
  await page.clock.fastForward(6 * 60_000);
  await expect(panel.getByRole('alert')).toContainText('ещё готовится');
  await expect(panel.getByRole('button', { name: 'Повторить' })).toBeEnabled();
});
