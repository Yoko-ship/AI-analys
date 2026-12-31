// ТЗ «единый расчёт» §5–§6: a cell of «Коэффициенты» never shows a bare dash.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { BMX, MX, company, fmtRatio, whyCorrected, whyFiled, withheldText } from '../frontend/src/features/catalog/issuer/model.js';
import { cellPeriod, cellYear, columnHead, growthSpan, isTwelve, metricAxis, metricCell, peerCell, spoiledShort, spoiledStory, wholeYear, whyMissing, whyNoLine } from '../frontend/src/features/catalog/issuer/reasons.js';
import { setLang } from '../frontend/src/features/catalog/issuer/i18n.js';

// ISSUER_VIEWS: payloads of every issuer, for a check on live data; else the browser fixture's six.
const file = process.env.ISSUER_VIEWS && existsSync(process.env.ISSUER_VIEWS) ? process.env.ISSUER_VIEWS : 'tests/fixtures/catalog_issuer_payloads.json';
const raw = JSON.parse(readFileSync(file, 'utf8'));
const madeUp = file.endsWith('catalog_issuer_payloads.json') ? JSON.parse(readFileSync('tests/fixtures/catalog_made_up_payloads.json', 'utf8')).view.UZS : {};
const views = Object.entries({ ...(raw.view?.UZS || raw), ...madeUp }).map(([t, v]) => [t, v.view || v]).filter(([, v]) => v?.grid);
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
  assert.equal(spoiledShort(co, 1), 'В отчёте за 2021 суммы, похоже, записаны не в тех единицах');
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

test('EBITDA of the last full year beside twelve months names its year; only growth is of whole years (UZTL)', () => {
  const co = cbsk(), f = v => v == null ? '—' : String(v);
  assert.deepEqual(['rg', 'ebitda', 'em', 'rev'].map(k => wholeYear(co, k, 3)), ['2022', null, null, null]);
  const row = { ebitda: null, marks: { ebitda: { value: 20, status: 'other_period', year: 2025 } } };
  const said = { ru: 'за 2025 год', uz: '2025-yil uchun', en: 'for 2025' };
  for (const [l, note] of Object.entries(said)) {
    setLang(l);
    const c = peerCell(row, 'ebitda', f);
    assert.deepEqual([c.text, c.note, c.words], ['20', note, null]);
    assert.match(c.title, /2025/);
    if (l !== 'ru') assert.doesNotMatch(c.title, /[а-яё]/i);
  }
  setLang('ru');
  assert.equal(peerCell({ marks: { roe: { value: 8, status: 'other_period' } } }, 'roe', f).note, 'Другой период', 'other marks keep their words');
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
  assert.match(whyMissing(co, 'er', 3), /9 мес\. 2026/, 'a figure of the balance still names the balance');
  assert.equal(whyMissing(co, 'rg', 3), 'Не с чем сравнить: выручки за 9 мес. 2025 у нас нет', 'growth keeps its own words');
});

// December 2026: «Рост выручки» was blank in the latest column of every enterprise («считается за полный год»).
const grown = (growth, extra) => cbsk({ dq: [], bad: {}, hist: [{}, {}, {}, { rg: growth.value ?? null }], twelve: { ...cbsk().twelve, growth: { value: null, end: '2026-09-30', base_end: '2025-09-30', reason: null, ...growth } }, ...extra });
test('revenue growth of nine months names them and the same months of last year, never the full year', () => {
  for (const [lang, now, both] of [['ru', '9 мес. 2026', '9 мес. 2026 к 9 мес. 2025'], ['uz', null, null], ['en', null, null]]) {
    setLang(lang);
    const co = grown({ value: 3.64 }), own = co.grid.short[3];
    if (now) assert.equal(own, now);
    assert.equal(metricCell(co, 'rg', 3, '%').value, 3.64); assert.equal(metricCell(co, 'rg', 3, '%').why, null);
    assert.equal(cellPeriod(co, 'rg', 3), own); assert.equal(cellYear(co, 'rg', 3), own);
    const said = growthSpan(co, 'rg', 3);
    if (both) assert.equal(said, both);
    assert.ok(said.includes('2026') && said.includes('2025') && !/[{}]/.test(said), said);
    if (lang !== 'ru') assert.doesNotMatch(said, /[а-яё]/i);
    assert.deepEqual([growthSpan(co, 'rg', 2), growthSpan(co, 'nm', 3)], [null, null], 'a whole year and other figures have no such pair');
    assert.equal(wholeYear(co, 'rg', 3), '2022', 'the comparison with other companies stays on the whole year');
  }
  setLang('ru');
  const year = grown({ value: 3.64 }, {}); year.twelve.base = { kind: 'last_year', year: 2022, end: '2022-12-31' };
  assert.equal(cellYear(year, 'rg', 3), '9 мес. 2026');
});

test('a growth of nine months that cannot be struck says why, in every language', () => {
  const words = { no_prior: /выручки за 9 мес\. 2025 у нас нет/, zero: /за 9 мес\. 2025 в строке «Выручка» стоит ноль/, negative: /за 9 мес\. 2025 отрицательная/,
    tiny: /за 9 мес\. 2025 слишком мала/, prior_refused: /за 9 мес\. 2025 противоречит цифрам за год/ };
  for (const lang of ['ru', 'uz', 'en']) {
    setLang(lang);
    const said = Object.entries(words).map(([reason, ru]) => { const why = whyMissing(grown({ reason }), 'rg', 3); if (lang === 'ru') assert.match(why, ru); return why; });
    for (const why of said) { assert.match(why, /2025/); assert.doesNotMatch(why, /[{}]|undefined|_/); if (lang !== 'ru') assert.doesNotMatch(why, /[а-яё]/i, why); }
    assert.equal(new Set(said).size, said.length);
  }
  setLang('ru');
  // This year's own revenue is refused: that is the reason, not last year's.
  const held = grown({ reason: 'line' }, { lines: { ...cbsk().d, F2010: [10, 20, 30, null] }, asFiled: { F2010: [null, null, null, { v: 5, reason: 'SOURCE_GROSS_PROFIT_MISMATCH' }] } });
  assert.match(whyMissing(held, 'rg', 3), /^Строки отчёта за 9 мес\. 2026 противоречат друг другу/);
  assert.match(whyMissing(cbsk({ twelve: undefined, dq: [], bad: {} }), 'rg', 3), /за полный год/, 'the old calculation has whole years only');
});

test('the first year says what is wrong with the revenue before it', () => {
  const first = opening => whyMissing(cbsk({ dq: [], bad: {}, opening }), 'rg', 0);
  assert.equal(first(undefined), 'Не с чем сравнить: за предыдущий год цифр нет');
  assert.equal(first({ year: 2019, reason: null, zero: true }), 'Не с чем сравнить: за предыдущий год в отчёте стоит ноль');
  assert.match(first({ year: 2019, reason: 'SOURCE_GROSS_PROFIT_MISMATCH', zero: false }), /^Не с чем сравнить: .*за 2019 не сходится с другими/);
  assert.match(first({ year: 2019, reason: 'CONFLICTING_SOURCE_VALUES', zero: false }), /^Не с чем сравнить: отчёты за 2019 называют разные суммы/);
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
  const co = cbsk({ bad: {}, spoiled: {}, badBal: [false, false, true, false], asFiled: { F1400: [null, null, { v: null, reason: 'CONFLICTING_SOURCE_VALUES' }, null], F2010: [null, { v: null, reason: 'CONFLICTING_SOURCE_VALUES' }, null, null] }, held: { F1400: [2], F2010: [1] },
    lines: { F1480: [1, 1, null, 1], F1400: [2, 2, null, 2], F2010: [10, null, 30, 40], F2270: [1, 2, 3, 4] }, hist: [{}, {}, {}, {}], dq: [{ lvl: 'warn', row: 'bal', y: 2, code: 'balance_filings_differ', args: {} }] });
  assert.equal(whyMissing(co, 'roa', 2), 'В отчётах компании разные суммы баланса за 2022, поэтому он не показан');
  assert.equal(whyNoLine(co, 'F1400', 2), 'Отчёты за 2022 называют разные суммы, и какая верна, не видно');
  assert.match(whyMissing(co, 'nm', 1), /^Отчёты за 2021 называют разные суммы/);
});

test('a year known only from later reports says which of them leaves its ratios out (UZAL, YRFS 2025)', () => {
  const at = reason => [null, null, { v: null, reason }, null], year = { bad: {}, badBal: [false, false, true, false], hist: [{}, {}, {}, {}], twelve: undefined };
  const uzal = cbsk({ ...year, spoiled: {}, asFiled: { F1400: at('FILING_UNSOUND') }, held: { F1400: [2] }, lines: { F1480: [1, 1, 5, 1], F1770: [1, 1, 6, 1], F1400: [2, 2, null, 2] }, dq: [{ lvl: 'info', row: 'have', y: 2, code: 'no_annual_report', args: {} }] });
  for (const k of ['roe', 'roa', 'de']) assert.equal(whyMissing(uzal, k, 2), 'Баланс за 2022 в одном из отчётов неполный или не сходится, поэтому он не показан');
  assert.equal(whyMissing(uzal, 'nm', 2), 'Цифр отчёта за 2022 у нас нет', 'the income statement is not there at all');
  const check = { lvl: 'block', row: 'bal', y: 2, code: 'balance_filings_differ', args: {} };
  const yrfs = cbsk({ ...year, spoiled: { 2: check }, asFiled: { F1480: at('CONFLICTING_SOURCE_VALUES') }, held: { F1480: [2] }, lines: { F1400: [2, 2, 9, 2] }, dq: [check] });
  assert.equal(whyMissing(yrfs, 'de', 2), 'В отчётах компании разные суммы баланса за 2022, поэтому он не показан');
});

test('a bank year that one of the filings leaves empty says so (MCBA 2024, DRBK 2023)', () => {
  const co = cbsk({ kind: 'bank', bad: {}, spoiled: {}, twelve: undefined, badBal: [false, false, true, false], hist: [{}, {}, {}, {}], held: { A: [2] }, lines: { A: [5, 5, null, 5], E: [1, 1, null, 1], NP: [1, 1, 1, 1] },
    asFiled: { A: [null, null, { v: null, reason: 'FILING_UNSOUND' }, null] }, dq: [] });
  for (const k of ['roe', 'roa', 'er']) assert.equal(whyMissing(co, k, 2), 'Баланс за 2022 в одном из отчётов неполный или не сходится, поэтому он не показан');
  assert.equal(whyNoLine(co, 'A', 2), 'В одном из отчётов за 2022 эта строка пустая или не сходится с другими, поэтому сумма не показана');
});

// December 2026: UZMK's revenue, QZSM's profit and a bank's line 4е were blank, and every blank said «этой строки нет».
const at3 = x => [null, null, null, x];
const SHOWN = ['SOURCE_BALANCE_MISMATCH', 'SOURCE_ASSET_SUBTOTAL_MISMATCH', 'SOURCE_PASSIVE_TOTAL_MISMATCH', 'SOURCE_RESERVE_MISMATCH', 'SOURCE_INSURANCE_BALANCE_MISMATCH',
  'SOURCE_GROSS_PROFIT_MISMATCH', 'SOURCE_OPERATING_PROFIT_MISMATCH', 'SOURCE_NET_PROFIT_MISMATCH', 'LINE_CHECK_FAILED', 'LINES_COPIED', 'BALANCE_NOT_SOUND'];
const HIDDEN = ['ZERO_GROSS_LINE', 'UNFILLED_BANK_LINE', 'STATEMENT_CHECKS_FAILED', 'LINE_UNCONFIRMED', 'EMPTY_BANK_BALANCE_COLUMN', 'BANK_BALANCE_DATE_UNRESOLVED', 'BANK_BALANCE_TOTALS_UNRESOLVED',
  'UNIT_UNRESOLVED', 'AMOUNT_UNRESOLVED', 'CONFLICTING_SOURCE_VALUES', 'FILING_UNSOUND', 'UNDER_REVIEW', 'ASSETS_REPLACED', 'PART_REFUSED', 'RUNNING_TOTAL_FELL', 'A_REASON_ADDED_LATER'];

test('an amount shown as filed and a dash each say their own reason, in every language', () => {
  for (const lang of ['ru', 'uz', 'en']) {
    setLang(lang);
    const said = [];
    for (const reason of SHOWN) for (const calc of [false, true]) said.push(whyFiled({ v: 5, reason, calc }, '9 2026'));
    for (const reason of HIDDEN) said.push(whyNoLine(cbsk({ asFiled: { F2010: at3({ v: null, reason }) }, lines: {} }), 'F2010', 3));
    for (const text of said) {
      assert.ok(text.length > 15, text);
      assert.doesNotMatch(text, /[{}]|undefined|null|[A-Z]+_[A-Z]+/, text);
      if (lang !== 'ru') assert.doesNotMatch(text, /[а-яё]/i, text);
    }
    assert.equal(new Set(SHOWN.map(reason => whyFiled({ v: 5, reason }, 'x'))).size, SHOWN.length, 'no two reasons read alike');
  }
  setLang('ru');
});

test('a refused line is never said to be missing from the report', () => {
  setLang('ru');
  const co = cbsk({ lines: { F2010: [10, 20, 30, null], F2270: [1, 2, 3, null], F1480: [1, 1, 1, 1], F1400: [2, 2, 2, 2] }, plFiled: [true, true, true, true], twelve: undefined,
    asFiled: { F2010: at3({ v: 5430335.106, reason: 'SOURCE_GROSS_PROFIT_MISMATCH' }), F2270: at3({ v: 4690, reason: 'SOURCE_NET_PROFIT_MISMATCH' }) },
    pl: [{}, {}, {}, { withheld: [{ code: 'F2010', form: 'F2', line: '010', filed: 5430335.106, reason: 'SOURCE_GROSS_PROFIT_MISMATCH' }] }] });
  assert.equal(co.shown('F2270', 3), 4690);
  assert.equal(co.g('F2270', 3), null, 'the figure the indicators read stays empty');
  assert.match(co.filedMark('F2270', 3), /как в отчёте.*прибыль до налога минус налог не равна чистой прибыли/i);
  assert.match(whyNoLine(co, 'F2270', 3), /не сходится с другими, поэтому показатель по ней не считается/);
  assert.match(whyMissing(co, 'nm', 3), /противоречат друг другу/);
  // The amount is on the page now, so the sentence no longer calls it hidden.
  assert.match(withheldText(co, 3, 'bn', 'млрд сум')[0].replace(/\u00a0/g, ' '), /^Выручка \(стр\. 010\) показана как в отчёте: 5 430 млрд сум — /);
});

test('a dash tells a missing report, a missing statement and a missing line apart', () => {
  setLang('ru');
  const co = cbsk({ lines: { F2010: [10, 20, null, 30], F1400: [2, 2, 2, null], F2030: [null, 1, null, null] }, plFiled: [true, true, false, true],
    dq: [{ lvl: 'block', row: 'have', y: 0, code: 'no_annual_report', args: {} }] });
  assert.equal(whyNoLine(co, 'F2030', 0), 'Цифр отчёта за 2020 у нас нет');
  assert.equal(whyNoLine(co, 'F2030', 2), 'Цифры отчёта о финансовых результатах за 2022 у нас ещё не загружены');
  assert.equal(whyNoLine(co, 'F1480', 3), 'Баланса за 9 мес. 2026 у нас нет');
  assert.equal(whyNoLine(co, 'F2030', 3), 'В отчёте за 9 мес. 2026 нет строки «Валовая прибыль»');
});

test('a bank line the site strikes itself names the line that stopped it', () => {
  setLang('ru');
  const bank = extra => company('MCBA', { kind: 'bank', grid: GRID, lines: { II: [1, 1, 1, 1], IE: [1, 1, 1, null], A: [9, 9, 9, 9] }, plFiled: [true, true, true, true],
    checked: [{ bal: true }, { bal: true }, { bal: true }, { bal: false }], asFiled: { IE: at3({ v: 5, reason: 'LINE_CHECK_FAILED' }) }, ...extra });
  assert.match(whyNoLine(bank(), 'NII', 3), /считается по другим строкам, а они в отчёте за 9 мес\. 2026 не сходятся/);
  assert.match(whyNoLine(bank(), 'GL', 3), /Баланса за 9 мес\. 2026 в отчёте нет или он не сходится/);
  assert.match(whyNoLine(bank(), 'GL', 2), /не хватает строк/);
});

test('a bank total shown as filed is named so above the missing bridge, against the sum of its own lines', () => {
  // MCBA 9 мес. 2026: 4е filed 226 bn over 843 bn of lines; its amount reaches the page in asFiled only.
  setLang('ru');
  const co = company('MCBA', { kind: 'bank', grid: GRID, asFiled: { NI: at3({ v: 226232.737, reason: 'LINE_CHECK_FAILED' }) }, pl: [{}, {}, {}, { withheld: [{ code: 'NI', form: 'BANK_PL', line: '4е', filed: null, reason: 'LINE_CHECK_FAILED' }] }],
    dq: [{ lvl: 'warn', row: 'filing', y: 3, code: 'filing_sum', args: { form: 'BANK_PL', col: 'current', line: '4е', filed: 226232.737, computed: 843196.704 } }] });
  const say = c => withheldText(c, 3, 'bn', 'млрд сум')[0].replace(/\u00a0/g, ' ');
  assert.equal(say(co), 'Непроцентные доходы (стр. 4е) показаны как в отчёте: 226 млрд сум — по его строкам 843 млрд сум');
  assert.equal(say({ ...co, dq: [] }), 'Непроцентные доходы (стр. 4е) показаны как в отчёте: 226 млрд сум — строка не равна сумме своих строк');
});

test('a period under review is not said to have no report', () => {
  setLang('ru');
  const co = cbsk({ lines: {}, asFiled: { F2010: at3({ v: null, reason: 'UNDER_REVIEW' }) }, dq: [{ lvl: 'block', row: 'have', y: 3, code: 'no_report', args: {} }] });
  assert.equal(whyNoLine(co, 'F2010', 3), 'Отчёт за 9 мес. 2026 на проверке, цифры пока не показаны');
  assert.equal(whyNoLine(co, 'F2270', 3), 'Цифр отчёта за 9 мес. 2026 у нас нет');
});

test('a corrected amount says what the report states, in every language, with or without a known cause', () => {
  for (const lang of ['ru', 'uz', 'en']) {
    setLang(lang);
    for (const x of [{ reason: 'PRIOR_YEAR_COST' }, { reason: 'PRIOR_YEAR_COST', calc: true }, { reason: null }, { calc: true }]) {
      const words = whyCorrected(x, '3847');
      assert.match(words, /3847/);
      assert.doesNotMatch(words, /[{}]|undefined|null|PRIOR/, words);
      if (lang !== 'ru') assert.doesNotMatch(words, /[а-яё]/i, words);
    }
  }
  setLang('ru');
  assert.match(whyCorrected({ reason: 'PRIOR_YEAR_COST' }, '−3 847 млрд сум'), /в отчёте указано −3 847 млрд сум, это сумма за прошлый год/);
  assert.doesNotMatch(whyCorrected({ reason: null }, '1'), /прошлый год/, 'no cause is made up');
});

// Acceptance of the coefficients, December 2026: a doubted figure is a figure with ⚠ and a reason, never a dash.
const WHY = [{ period: '2025-12-31', reason: 'SOURCE_NET_PROFIT_MISMATCH' }];
const LANGS = { ru: ['⚠ Отчёт не сходится', '⚠ Число акций не сходится', /отчёте за 2025 год прибыль до налога/, /уставн/], uz: ['⚠ Hisobot mos kelmaydi', '⚠ Aksiyalar soni mos kelmaydi', /2025/, /ustav/], en: ['⚠ Report does not add up', '⚠ Share count does not add up', /2025/, /charter/] };
for (const [language, [filed, shares, whyFiledRe, whyShares]] of Object.entries(LANGS)) test(`a doubted figure keeps its number, its sign and its reason (${language})`, () => {
  setLang(language);
  const f = v => v == null ? '—' : String(v);
  const roe = { value: -37.63, status: 'as_filed', marks: ['as_filed'], why: WHY };
  const peer = peerCell({ marks: { roe } }, 'roe', f), own = metricCell(cbsk({ twelve: { end: '2026-09-30', base, metrics: { roe } } }), 'roe', 3, '%');
  for (const c of [peer, { ...own, title: own.why, note: own.notes[0] }]) {
    assert.match(c.text, /37[.,]63|37[.,]6/); assert.equal(c.note, filed); assert.match(c.title, whyFiledRe);
    assert.doesNotMatch(c.title, /≠|undefined|_/);
    if (language !== 'ru') assert.doesNotMatch(c.title + c.note, /[а-яё]/i);
  }
  const pb = peerCell({ marks: { pb: { value: 77.68, status: 'shares_differ', marks: ['shares_differ'] } } }, 'pb', f);
  assert.deepEqual([pb.text, pb.note], ['77.68', shares]); assert.match(pb.title, whyShares);
  assert.equal(peerCell({ marks: { pe: { value: 180, status: 'shares_differ', marks: ['shares_differ', 'over_100'] } } }, 'pe', f).text, '>100×');
  const eps = peerCell({ marks: { eps: { value: 60, status: 'shares_differ', marks: ['shares_differ'] } } }, 'eps', f);
  assert.deepEqual([eps.text, eps.note, eps.words], ['60', shares, null]); assert.match(eps.title, whyShares);
  const pfx = peerCell({ marks: { pfx: { value: 100, status: 'as_filed', marks: ['as_filed'], why: WHY } } }, 'pfx', f);
  assert.equal(pfx.note, filed); assert.match(pfx.title, whyFiledRe);
  const lost = peerCell({ marks: { pe: { value: null, status: 'loss', marks: ['loss', 'as_filed'], why: WHY } } }, 'pe', f);
  assert.ok(lost.words && whyFiledRe.test(lost.title), 'a loss of the filed amount says both');
  setLang('ru');
});

test('the filed figure of a full year stands in that year\'s column too (UZML 2025)', () => {
  const roe = { value: -37.63, status: 'as_filed', marks: ['as_filed'], why: WHY };
  const co = cbsk({ dq: [], bad: {}, twelve: { end: '2026-09-30', base: { kind: 'last_year', year: 2022, end: '2022-12-31' }, metrics: { roe } }, hist: [{ roe: 1 }, { roe: 2 }, {}, {}] });
  assert.equal(metricCell(co, 'roe', 2, '%').value, -37.63);
  assert.deepEqual(metricCell(co, 'roe', 1, '%').notes, []);
});

test('why there is no usual level: nobody of the type, or too few figures', async () => {
  const { groupOf, noUsual } = await import('../frontend/src/features/catalog/issuer/coefficients.js');
  const ctx = (family, same, all, own = true) => ({ peers: { coef: { family }, same, all }, own });
  const of = (family, same, all, own = true) => groupOf(ctx(family, same, all).peers, own);
  assert.deepEqual([of('enterprise', ['B', 'C'], ['B', 'C', 'D']).name, of('enterprise', ['B'], ['B', 'C', 'D']).name, of('enterprise', ['B', 'C'], ['B', 'C', 'D'], false).name], ['same', 'all', 'all']);
  assert.deepEqual([of('insurance', ['B', 'C'], ['B', 'C'], false).name, of('insurance', ['B', 'C'], ['B', 'C']).wide], ['same', false], 'an insurer has its own type alone');
  for (const [language, few, nobody] of [['ru', 'Мало данных', 'Не с кем сравнить'], ['uz', "Ma'lumot kam", "Solishtirish uchun hech kim yo'q"], ['en', 'Too little data', 'Nothing to compare with']]) {
    setLang(language);
    assert.equal(noUsual(of('leasing', ['B'], ['B'])), nobody);
    assert.equal(noUsual(of('insurance', ['B', 'C'], ['B', 'C'])), few);
  }
  setLang('ru');
});
