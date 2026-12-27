// ТЗ «единый расчёт» §5–§6: a cell of «Коэффициенты» never shows a bare dash.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { BMX, MX, company, fmtRatio } from '../frontend/src/features/catalog/issuer/model.js';
import { cellPeriod, cellYear, columnHead, isTwelve, metricAxis, metricCell, peerCell, spoiledShort, spoiledStory, whyMissing, whyNoLine } from '../frontend/src/features/catalog/issuer/reasons.js';
import { setLang } from '../frontend/src/features/catalog/issuer/i18n.js';

// ISSUER_VIEWS: payloads of every issuer, for a check on live data; else the browser fixture's six.
const file = process.env.ISSUER_VIEWS && existsSync(process.env.ISSUER_VIEWS) ? process.env.ISSUER_VIEWS : 'tests/fixtures/catalog_issuer_payloads.json';
const raw = JSON.parse(readFileSync(file, 'utf8'));
const views = Object.entries(raw.view?.UZS || raw).map(([t, v]) => [t, v.view || v]).filter(([, v]) => v?.grid);
const codes = kind => (kind === 'bank' ? BMX : MX).flatMap(g => g[1]).filter(([k]) => !['pe', 'pb', 'dy'].includes(k));

test('every empty or marked cell says why, in words, in every language', () => {
  assert.ok(views.length >= 6);
  let empty = 0;
  for (const lang of ['ru', 'uz', 'en']) {
    setLang(lang);
    for (const [ticker, view] of views) {
      const co = company(ticker, view);
      for (const [k, , unit] of codes(co.kind)) for (const i of co.grid.all) {
        const c = metricCell(co, k, i, unit), at = `${ticker} ${k} ${co.grid.keys[i]} ${lang}`;
        if (c.value == null) { empty++; assert.ok(c.why?.length > 10, `${at}: a bare dash`); }
        if (c.notes.length || co.spoiled[i]) assert.ok(c.why, `${at}: a mark without a reason`);
        if (c.why) assert.doesNotMatch(c.why, /[{}]|undefined|null|NaN|\b(FIN|MUL|CALC)-\d|_|F\d{4}/, `${at}: ${c.why}`);
        if (c.why && lang !== 'ru') assert.doesNotMatch(c.why, /[а-яё]/i, `${at}: ${c.why}`);
      }
      for (const i of Object.keys(co.spoiled)) for (const line of spoiledStory(co, +i, 'bn', 'UZS')) assert.doesNotMatch(line, /[{}]|undefined|NaN/, `${ticker} ${line}`);
    }
  }
  setLang('ru');
  assert.ok(empty > 0);
});

const GRID = { keys: ['2020', '2021', '2022', 'asof:2026-09-30'], ytd: 3, months: 9, ytdDate: '2026-09-30' };
const base = { kind: 'ttm', year: 2026, end: '2026-09-30' };
const cbsk = extra => company('CBSK', { kind: 'industry', grid: GRID, badBal: [false, false, false, false],
  lines: { F1480: [88817, 9978225, 114448, 120000], F1400: [96096, 13860612, 151000, 160000], F2010: [10, 20, 30, 40], F2030: [null, null, null, null], F2270: [1, 2, 3, 4] },
  hist: [{ cr: 1.2 }, { cr: 0.72 }, { cr: 1.1 }, { nm: 10, roe: null }],
  dq: [{ lvl: 'block', row: 'next', y: 1, code: 'close_shifted', args: { line: '400', name: 'Всего по активу баланса (стр.130+стр.390)', filed: 13860612, agreed: 138606, reports: 4, count: 24, factor: 100 } }],
  bad: { 1: { code: 'assets_jump', args: { times: 144.2 } } },
  twelve: { end: '2026-09-30', base, metrics: { nm: { value: 10, status: 'old_report', marks: ['old_report'] }, roe: { value: null, status: 'negative_equity', marks: ['negative_equity'] } } }, ...extra });

test('the column of twelve months is named by them, the years by themselves', () => {
  const co = cbsk();
  assert.deepEqual([metricAxis(co, 2), metricAxis(co, 3)], ['2022', '12 мес. до 09.2026']);
  assert.equal(isTwelve(co, 3), true);
  assert.equal(metricAxis(cbsk({ twelve: { base: { kind: 'last_year', year: 2025 }, metrics: {} } }), 3), 'за 2025 год');
  assert.equal(metricAxis(cbsk({ twelve: undefined }), 3), '9м 2026', 'the old calculation keeps its own head');
});

test('a period whose own report is wrong tells it with its neighbours (CBSK 2021)', () => {
  const co = cbsk();
  assert.equal(spoiledShort(co, 1), 'В отчёте за 2021 ошибка: суммы записаны не в тех единицах');
  const story = spoiledStory(co, 1, 'bn', 'UZS').join(' ');
  assert.match(story, /Собственный капитал указан как 9\s978 млрд сум, хотя за 2020 было 88,8 млрд сум, а за 2022 — 114 млрд сум/);
  assert.match(story, /В других её отчётах \(4\) те же суммы в 100 раз меньше/);
  assert.equal(metricCell(co, 'cr', 1, '×').text, '0,72', 'the figure stays, under its mark');
});

test('the words of ТЗ §5 stand instead of a figure or under it', () => {
  const co = cbsk();
  assert.deepEqual([metricCell(co, 'roe', 3, '%').words, metricCell(co, 'nm', 3, '%').notes], ['Отрицательный капитал', ['Старый отчёт']]);
  assert.match(whyMissing(co, 'gm', 2), /не выделяет себестоимость/);
});

test('a peer under a mark keeps its figure and says why it is not compared', () => {
  const f = v => v == null ? '—' : String(v);
  assert.deepEqual(peerCell({ cor: null, marks: { cor: { value: 16.3, status: 'one_off' } } }, 'cor', f).note, 'Искажено разовой операцией');
  assert.equal(peerCell({ marks: { pe: { value: null, status: 'loss' } } }, 'pe', f).words, 'Убыток');
  assert.equal(peerCell({ marks: { pe: { value: 412, status: 'over_100' } } }, 'pe', f).text, '>100×');
  assert.equal(peerCell({ roe: null }, 'roe', f, 'нет строк').title, 'нет строк');
});

test('a column whose profit is an older year is headed by its balance date, and each figure names its own period', () => {
  // UTGA: equity to assets of 30.09.2026 stood under «за 2023 год» beside a real 2023 column.
  setLang('ru');
  const old = cbsk({ twelve: { end: '2026-09-30', base: { kind: 'last_year', year: 2022, end: '2022-12-31' }, metrics: {} } });
  assert.equal(columnHead(old, 3), 'на 30.09.2026');
  assert.equal(cellPeriod(old, 'er', 3), 'на 30.09.2026');
  assert.equal(cellPeriod(old, 'nm', 3), 'за 2022 год');
  assert.equal(cellYear(old, 'nm', 3), 'за 2022 год');
  assert.equal(cellYear(old, 'er', 3), null);
  const now = cbsk();
  assert.equal(columnHead(now, 3), '12 мес. до 09.2026');
  assert.equal(cellPeriod(now, 'nm', 3), '12 мес. до сентября 2026');
  assert.equal(cellPeriod(now, 'er', 3), 'на 30.09.2026');
  assert.equal(cellYear(now, 'nm', 3), null);
  assert.equal(columnHead(now, 2), metricAxis(now, 2));
});

test('a line that was filed and refused is never called missing (UZMK, UZML 2025)', () => {
  const lines = { ...cbsk().d, F2270: [1, 2, null, 4], F2010: [10, 20, null, 40], F1480: [88817, 90000, 114448, 120000] };
  const refused = cbsk({ lines: { ...lines, F2010: [10, 20, 30, 40] }, held: { F2270: [2] }, dq: [], bad: {} });
  for (const k of ['nm', 'roe', 'roa']) assert.match(whyMissing(refused, k, 2), /противоречат друг другу/, k);
  assert.match(whyNoLine(refused, 'F2270', 2), /не сходится с другими/);
  const unread = cbsk({ lines, plFiled: [true, true, false, true], dq: [], bad: {} });
  for (const k of ['nm', 'roe']) assert.match(whyMissing(unread, k, 2), /^Цифры отчёта о финансовых результатах за 2022 у нас ещё не загружены/, k);
  assert.match(whyNoLine(unread, 'F2270', 2), /ещё не загружены/);
  const absent = cbsk({ lines: { ...lines, F2010: [10, 20, 30, 40] }, plFiled: [true, true, true, true], dq: [], bad: {} });
  assert.match(whyMissing(absent, 'nm', 2), /нет строки «Чистая прибыль»/, 'a line the company left out is still named');
});

test('the year an old record stands on carries its mark where the page opens on it (QZSM 2023)', () => {
  const twelve = { end: '2026-09-30', old: true, base: { kind: 'last_year', year: 2022, end: '2022-12-31' },
    metrics: { roe: { value: 16.8, status: 'old_report', marks: ['old_report'] }, er: { value: 40, status: 'old_report', marks: ['old_report'] } } };
  const co = cbsk({ twelve, hist: [{ roe: 1 }, { roe: 2 }, { roe: 16.8, er: 30 }, { roe: 16.8 }], dq: [], bad: {} });
  assert.deepEqual(metricCell(co, 'roe', 2, '%').notes, ['Старый отчёт']);
  assert.deepEqual([metricCell(co, 'roe', 1, '%').notes, metricCell(co, 'er', 2, '%').notes], [[], []], 'other years and the balance of another day keep none');
  assert.deepEqual(metricCell(cbsk({ twelve: { ...twelve, old: false }, hist: [{}, {}, { roe: 16.8 }, {}], dq: [], bad: {} }), 'roe', 2, '%').notes, []);
});

test('an empty figure of the last full year blames that year, not the newer balance beside it (UZML, UZMK)', () => {
  const twelve = { end: '2026-09-30', base: { kind: 'last_year', year: 2022, end: '2022-12-31' }, metrics: { nm: { value: null, status: 'no_data', marks: ['no_data'] } } };
  const co = cbsk({ twelve, dq: [], bad: {}, held: { F2270: [2, 3] }, lines: { ...cbsk().d, F2270: [1, 2, null, null] }, hist: [{}, {}, {}, {}] });
  assert.match(whyMissing(co, 'nm', 3), /^Строки отчёта за 2022 /);
  assert.match(whyMissing(co, 'cr', 3), /9 мес\. 2026/, 'a figure of the balance still names the balance');
  assert.match(whyMissing(co, 'rg', 3), /за полный год/, 'growth keeps its own words');
});

test('growth from a zero says zero, not that the figures are absent (UZNF 2025)', () => {
  const co = cbsk({ lines: { ...cbsk().d, F2010: [10, 0, 30, 40] }, dq: [], bad: {} });
  assert.match(whyMissing(co, 'rg', 2), /за предыдущий год в отчёте стоит ноль/);
  assert.match(whyMissing(co, 'rg', 0), /цифр нет/);
});

test('a bank with a sound balance never hears that it is missing (AGBA, IPTB)', () => {
  const bank = company('AGBA', { kind: 'bank', grid: GRID, badBal: [false, false, false, false], plFiled: [true, true, true, true],
    lines: { A: [10, 20, 30, 40], E: [1, 2, 3, 4], L: [9, 18, 27, 36], DEP: [5, 6, 7, 8], TD: [2, 2, 0, null] },
    checked: [null, 5, 6, 7].map(NL => ({ bal: true, NL })), hist: [{}, {}, {}, {}], twelve: { end: '2026-09-30', base, metrics: {} } });
  assert.match(whyMissing(bank, 'dg', 0), /за предыдущий год цифр нет/);
  assert.match(whyMissing(bank, 'lg', 1), /за предыдущий год цифр нет/, 'loans are a checked line, not a filed one');
  assert.match(whyMissing(bank, 'tdsh', 2), /«Срочные депозиты[^»]*» стоит ноль/);
  assert.match(whyMissing(bank, 'tdsh', 3), /нет строки «Срочные депозиты/);
});

test('twelve months without last year\'s line blame last year\'s report (UZHM), and a refused line is named as such (BRBN 2024)', () => {
  const co = company('UZHM', { kind: 'industry', grid: GRID, badBal: [false, false, false, false],
    lines: { F1480: [1, 1, 1, 1], F1400: [2, 2, 2, 2], F2010: [10, 20, null, 40], F2100: [1, 1, null, 4], F2180: [-1, -1, null, -4], F2270: [1, 2, null, 4] },
    hist: [{}, {}, {}, {}], twelve: { end: '2026-09-30', base: { ...base, year: 2023 }, metrics: { ic: { value: null, status: 'no_data', marks: ['no_data'] } } } });
  const why = whyMissing(co, 'ic', 3);
  assert.match(why, /2022/); assert.doesNotMatch(why, /не хватает данных/);
  const bank = company('BRBN', { kind: 'bank', grid: GRID, badBal: [false, false, false, false], hist: [{}, {}, {}, {}], held: { NE: [1] },
    lines: { II: [1, 2, 3, 4], IE: [1, 2, 3, 4], NI: [1, 2, 3, 4], NE: [1, null, 3, 4], OPX: [1, 2, 3, 4], E: [1, 1, 1, 1], A: [2, 2, 2, 2] } });
  for (const k of ['cir', 'nis']) assert.match(whyMissing(bank, k, 1), /противоречат/);
});

test('only P/E is cut at 100: P/B reads the same as on every other page (UZMT)', () => {
  assert.equal(fmtRatio(412, '×', 'pe'), '>100');
  assert.match(fmtRatio(4622.5, '×', 'pb'), /4.?623/);
});

test('a percentage past 300 is not comparable in a year column either (UTHK 2024)', () => {
  const co = cbsk({ hist: [{ roe: 12 }, { roe: 373.5, cr: 400 }, { roe: -301 }, { nm: 10 }] });
  const c = metricCell(co, 'roe', 1, '%');
  assert.equal(c.value, null); assert.equal(c.words, 'Несопоставимо'); assert.match(c.why, /37[34]/);
  assert.equal(metricCell(co, 'roe', 0, '%').value, 12); assert.equal(metricCell(co, 'cr', 1, '×').value, 400);
});

test('growth beside a balance a check took off names that balance, not absent figures (MCBA 2025)', () => {
  const co = cbsk({ kind: 'bank', bad: [false, true, false, false], spoiled: {} });
  co.g = (code, i) => code === 'DEP' ? [1, 7831, 9726, 12895][i] : 5;
  co.checked = [1, 7831, 9726, 12895].map(DEP => ({ bal: true, DEP, NL: 5 }));
  assert.match(whyMissing(co, 'dg', 2), /^Не с чем сравнить: баланс за .+ не сходится$/);
});

test('a deposit split broken by a zero demand line names that line (GRBK 2024)', () => {
  const co = cbsk({ kind: 'bank', bad: {}, spoiled: {}, held: {}, twelve: undefined, lines: { E: [5, 5, 5, 5], TD: [3, 3, 3, 3], DEP: [9, 9, 9, 9], DD: [4, 4, 0, 4] } });
  assert.equal(whyMissing(co, 'tdsh', 2), 'В отчёте за 2022 в строке «Депозиты до востребования» стоит ноль');
});

test('a balance or line the filings disagree on is said to differ, not to be missing (UTYK 2024)', () => {
  const co = cbsk({ bad: {}, spoiled: {}, badBal: [false, false, true, false], differ: { F1400: [2], F2010: [1] }, held: { F1400: [2], F2010: [1] },
    lines: { F1480: [1, 1, null, 1], F1400: [2, 2, null, 2], F2010: [10, null, 30, 40], F2270: [1, 2, 3, 4] }, hist: [{}, {}, {}, {}], dq: [{ lvl: 'warn', row: 'bal', y: 2, code: 'balance_filings_differ', args: {} }] });
  assert.equal(whyMissing(co, 'roa', 2), 'В отчётах компании разные суммы баланса за 2022, поэтому он не показан');
  assert.equal(whyNoLine(co, 'F1400', 2), 'В отчётах компании разные суммы строки «Всего активов» за 2022, поэтому она не показана');
  assert.match(whyMissing(co, 'nm', 1), /^В отчётах компании разные суммы строки «.*выручка.*» за 2021, поэтому показатель не считается$/i);
});
