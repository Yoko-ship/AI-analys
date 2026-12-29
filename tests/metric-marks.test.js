import assert from 'node:assert/strict';
import test from 'node:test';
import { balanceStands, exportedMultiple, filedDisplay, filedNote, isCounted, isWarned, markedDisplay, markLabel, markReason, markReasons, periodLabel, periodQuarter, periodShort, rankedMultiple, rowMetric, rowWarned, showWarnings, statusOf } from '../frontend/src/lib/metricMarks.js';

const TTM = { kind: 'ttm', year: 2026, end: '2026-09-30' };

test('the words of ТЗ §5', () => {
  const words = { loss: 'Убыток', negative_equity: 'Отрицательный капитал', incomparable: 'Несопоставимо',
    one_off: 'Искажено разовой операцией', no_price: 'Нет свежей цены', old_report: 'Старый отчёт', old_year: 'За более ранний год' };
  for (const [status, text] of Object.entries(words)) assert.equal(markLabel(status, 'ru'), text);
  assert.equal(markLabel('ok', 'ru'), null);
});

test('every status has a reason in every language and none shows a code or a template', () => {
  const all = ['loss', 'negative_equity', 'over_100', 'incomparable', 'one_off', 'no_price', 'old_report', 'old_year', 'other_period', 'no_data', 'report_error'];
  for (const lang of ['ru', 'uz', 'en']) for (const s of all) {
    const text = markReason({}, s, lang);
    assert.ok(text.length > 20, `${s} ${lang}`);
    assert.doesNotMatch(text, /[{}_]|FIN-|MUL-|CALC-/);
  }
  assert.match(markReason({ computed: -1423.6 }, 'incomparable', 'ru'), /-1\s?424%/);
  assert.match(markReason({ refuted: 'balance' }, 'report_error', 'ru'), /Баланс/);
});

test('a reason names the year of a profit that is not of the last twelve months', () => {
  // BECM: the latest profit is of 2024, and the reason spoke of «последние 12 месяцев».
  const of = (status, lang, period) => markReasons({ value: null, mark: status, marks: [status], period }, lang);
  for (const kind of ['last_year', 'year']) {
    const year = { kind, year: 2024, end: '2024-12-31' };
    assert.equal(of('loss', 'ru', year), 'За 2024 год у компании убыток, поэтому P/E не считается.');
    assert.equal(of('loss', 'uz', year), '2024-yilda kompaniya zarar ko‘rgan, shuning uchun P/E hisoblanmaydi.');
    assert.equal(of('loss', 'en', year), 'The company made a loss in 2024, so there is no P/E.');
    assert.match(of('over_100', 'ru', year), /^Прибыль за 2024 год очень мала/);
    assert.match(of('over_100', 'uz', year), /^2024-yil foydasi narxga nisbatan juda kichik/);
    assert.match(of('over_100', 'en', year), /^Profit for 2024 is very small/);
  }
  for (const period of [TTM, null]) {
    assert.match(of('loss', 'ru', period), /^За последние 12 месяцев у компании убыток/);
    assert.match(of('over_100', 'ru', period), /^Прибыль за 12 месяцев очень мала/);
  }
});

test('a figure with two marks gives both reasons once', () => {
  const text = markReasons({ value: 250, status: 'over_100', marks: ['over_100', 'old_report'] }, 'ru');
  assert.equal(text.split('Прибыль за 12 месяцев').length, 2);
  assert.match(text, /давно не публиковала/);
  assert.equal(markReasons({ value: 5, status: 'ok', marks: [] }, 'ru'), '');
});

test('only an unmarked figure is counted; the market calls the status mark', () => {
  assert.equal(isCounted({ value: 5, mark: 'ok', marks: [] }), true);
  assert.equal(isCounted({ value: 5, mark: 'old_report', marks: ['old_report'] }), false);
  assert.equal(isCounted({ value: null, marks: [] }), false);
  assert.equal(statusOf({ status: 'ok', mark: 'loss' }), 'loss');
  assert.equal(statusOf({ status: 'one_off' }), 'one_off');
});

test('period labels of ТЗ §3', () => {
  assert.equal(periodLabel(TTM, 'ru'), '12 мес. до сентября 2026');
  assert.equal(periodLabel({ kind: 'year', year: 2025 }, 'ru'), '2025');
  assert.equal(periodLabel({ kind: 'last_year', year: 2025, end: '2025-12-31' }, 'ru'), 'за 2025 год');
  assert.equal(periodLabel({ kind: 'date', end: '2026-09-30' }, 'ru'), 'на 30.09.2026');
  assert.equal(periodShort(TTM, 'ru'), '12 мес. до 09.2026');
  assert.equal(periodLabel(null, 'ru'), '');
});

// Under a figure stand only the year and the quarter, as in the liquidity columns beside it (request of 29.12.2026).
test('the caption under a multiple is the year and the quarter', () => {
  for (const lang of ['ru', 'uz', 'en']) {
    assert.equal(periodQuarter(TTM, lang), '2026Q3');
    for (const [end, quarter] of [['2026-03-31', '2026Q1'], ['2026-06-30', '2026Q2'], ['2026-09-30', '2026Q3'], ['2025-12-31', '2025Q4']])
      for (const kind of ['ttm', 'date']) assert.equal(periodQuarter({ kind, end }, lang), quarter);
    assert.equal(periodQuarter({ kind: 'year', year: 2025, end: '2025-12-31' }, lang), '2025');
    // An older year in place of these months, and a day that closes no quarter, keep their words.
    for (const period of [{ kind: 'last_year', year: 2025, end: '2025-12-31' }, { kind: 'ttm', end: '2026-08-31' }, { kind: 'date', end: '2026-09-15' }, { kind: 'date' }])
      assert.equal(periodQuarter(period, lang), periodShort(period, lang));
    assert.equal(periodQuarter(null, lang), '');
  }
});

const cell = (m, gap) => markedDisplay({ period: TTM, marks: m.mark === 'ok' ? [] : [m.mark], ...m }, 2, '×', 'ru', { gap });

test('what a cell of «Рынок» shows', () => {
  assert.deepEqual([cell({ mark: 'ok', value: 14.27 }).text, cell({ mark: 'ok', value: 14.27 }).period], ['14,27×', '2026Q3']);
  assert.match(cell({ mark: 'ok', value: 14.27 }).title, /12 мес\. до сентября 2026/);
  assert.equal(cell({ mark: 'over_100', value: 412 }).text, '>100×');
  assert.equal(cell({ mark: 'loss', value: null }).text, 'Убыток');
  const refused = cell({ mark: 'report_error', value: null, refuted: 'balance' });
  assert.deepEqual([refused.text, refused.note], ['—', 'Нет данных']);
  assert.match(refused.title, /Баланс компании не сходится/);
  const old = cell({ mark: 'old_report', value: 31.18 });
  assert.deepEqual([old.text, old.note], ['31,18×', 'Старый отчёт']);
  const both = cell({ mark: 'over_100', value: 412, marks: ['over_100', 'old_report'] });
  assert.deepEqual([both.text, both.note], ['>100×', 'Старый отчёт']);
});

test('a missing price names the class; a missing share count keeps its own words', () => {
  const price = cell({ mark: 'no_price', value: null }, { label: 'нет цены AGMK', title: 'Нужна свежая цена AGMK.', sharesOnly: false });
  assert.equal(price.text, 'Нет свежей цены');
  assert.match(price.title, /Нужна свежая цена AGMK/);
  assert.equal(cell({ mark: 'no_price', value: null }, { label: 'нет числа акций', sharesOnly: true }).text, 'нет числа акций');
});

test('the old calculation has no marks and keeps its own cells and order', () => {
  assert.equal(markedDisplay({ value: 5, status: 'ok' }, 2, '×', 'ru'), null);
  assert.equal(rankedMultiple({ value: 412, status: 'out_of_range' }), null);
  assert.equal(rankedMultiple({ value: 412, mark: 'over_100', marks: ['over_100'], status: 'ok' }), null);
  assert.equal(rankedMultiple({ value: 9.4, mark: 'ok', marks: [], status: 'out_of_range' }), 9.4);
});

test('a row of the screener gives its figure with the mark and the months', () => {
  const base = { kind: 'ttm', year: 2026, end: '2026-09-30' };
  const row = { roe: 13.6, cost_of_risk: null, pe: null, marks: { cost_of_risk: { value: 16.31, status: 'one_off' }, pe: { value: null, status: 'loss' } }, unified: { base } };
  assert.deepEqual(rowMetric(row, 'roe'), { value: 13.6, mark: 'ok', marks: [], period: base });
  const risk = markedDisplay(rowMetric(row, 'cost_of_risk'), 2, '%', 'ru');
  assert.deepEqual([risk.text, risk.note], ['16,31%', 'Искажено разовой операцией']);
  assert.equal(markedDisplay(rowMetric(row, 'pe'), 2, '', 'ru').text, 'Убыток');
  assert.equal(rowMetric(row, 'nim'), null);
  assert.equal(rowMetric({ roe: 5 }, 'roe'), null, 'the old calculation has no months');
});

test('a chosen year’s row says only what is withheld from it', () => {
  const row = { roe: null, pe: 7, marks: { roe: { value: null, status: 'report_error', refuted: 'balance', end: '2025-12-31' } } };
  assert.match(markedDisplay(rowMetric(row, 'roe'), 2, '%', 'ru').title, /Баланс компании не сходится.*на 31\.12\.2025/);
  assert.equal(rowMetric(row, 'pe'), null);
});

test('a balance the site refuses is told from a sound or an unknown one', () => {
  const metrics = { BAD: { equity_assets: { value: null, mark: 'report_error', refuted: 'balance' } }, OK: { equity_assets: { value: 40, mark: 'ok' } } };
  const stands = balanceStands((row, field) => metrics[row.ticker]?.[field]);
  assert.deepEqual(['BAD', 'OK', 'NONE'].map(ticker => stands({ ticker })), [false, true, true]);
});

test('a figure of its own months says all that is wrong with it (UZMT in the screener)', () => {
  const period = { kind: 'last_year', year: 2019, end: '2019-12-31' };
  const row = { pe: null, unified: { base: null, end: '2025-09-30' }, marks: { pe: { value: 25823, status: 'over_100', marks: ['over_100', 'old_report'], period } } };
  const said = rowMetric(row, 'pe');
  assert.deepEqual([said.marks, said.period], [['over_100', 'old_report'], period]);
  const shown = markedDisplay(said, 2, '', 'ru');
  assert.match([shown.text, shown.note].join(' '), />100.*Старый отчёт/);
});

test('a missing share count and an unread year say what is missing', () => {
  assert.equal(markLabel('no_shares', 'ru'), 'Нет числа акций');
  for (const lang of ['ru', 'uz', 'en']) for (const s of ['no_shares', 'no_period', 'no_data']) assert.ok(markReason({}, s, lang).length > 20, `${s} ${lang}`);
  assert.match(markReason({}, 'no_period', 'ru'), /у нас нет/);
});

const SOUND = { value: 30, mark: 'sound_year', marks: ['sound_year'], refuted: 'balance', about: 'equity', instead: '2026-09-30', period: { kind: 'last_year', year: 2025, end: '2025-12-31' } };
test('a figure of the last sound year says which year it is and why (auditor ТЗ §5.3)', () => {
  const shown = markedDisplay(SOUND, 1, '%', 'ru');
  assert.equal(shown.text, '30%');
  assert.equal(shown.note, '⚠ за 2025 год');
  assert.equal(shown.period, null, 'the year is said once');
  assert.match(shown.title, /^Это цифра за 2025 год\. За 9 месяцев 2026 в отчёте не сходится капитал, поэтому свежую посчитать нельзя\./);
  assert.match(markReason({ ...SOUND, about: undefined, instead: '2025-12-31', period: { kind: 'last_year', year: 2024 } }, 'sound_year', 'ru'), /^Это цифра за 2024 год\. За 2025 год в отчёте не сходится баланс/);
  assert.match(markReason({ ...SOUND, refuted: 'line', about: undefined }, 'sound_year', 'ru'), /За 9 месяцев 2026 строки отчёта не сходятся/);
  for (const lang of ['uz', 'en']) {
    const text = markReason(SOUND, 'sound_year', lang);
    assert.match(text, /2025/); assert.match(text, /2026/); assert.doesNotMatch(text, /[а-яё{}]/i);
  }
  assert.equal(isCounted(SOUND), false);
  assert.equal(rankedMultiple(SOUND), null, 'no place among this year’s figures');
});

test('a screener row passes on the year and the report it stands for', () => {
  const { mark, value, ...rest } = SOUND;
  const row = { unified: { base: TTM, end: '2026-09-30' }, marks: { pb: { value, status: mark, ...rest } } };
  assert.equal(markedDisplay(rowMetric(row, 'pb'), 1, '', 'ru').note, '⚠ за 2025 год');
  assert.match(markedDisplay(rowMetric(row, 'pb'), 1, '', 'ru').title, /За 9 месяцев 2026/);
});

test('the one-off and the old report carry ⚠ only while the owner has the warnings on', () => {
  const unusual = { value: 15.1, mark: 'one_off', marks: ['one_off'], period: TTM }, old = { value: 5, mark: 'old_report', marks: ['old_report'], period: TTM };
  assert.equal(markedDisplay(unusual, 1, '%', 'ru').note, 'Искажено разовой операцией');
  assert.equal(isWarned(unusual), false);
  assert.equal(rankedMultiple(old), 5);
  showWarnings(true);
  try {
    assert.equal(markedDisplay(unusual, 1, '%', 'ru').note, '⚠ Разовая операция');
    assert.match(markedDisplay(unusual, 1, '%', 'ru').title, /^На показатель повлияла разовая операция\. С другими банками не сравнивайте\./);
    assert.equal(markedDisplay(old, 1, '', 'ru').note, '⚠ Старый отчёт');
    assert.equal(isWarned(unusual), true);
    assert.equal(rankedMultiple(old), null);
    assert.equal(isWarned({ value: null, mark: 'loss', marks: ['loss'] }), false, 'a loss is no doubt about a figure');
    assert.equal(rowWarned({ marks: { roe: { value: 5, status: 'old_report' } } }, ['roe']), true);
    assert.equal(rowWarned({ marks: { roe: { value: 5, status: 'old_report' } } }, ['pe']), false, 'only what the table shows');
    assert.equal(rowWarned({ roe: 5 }, ['roe']), false);
  } finally { showWarnings(false); }
});

// UZMK, December 2026: the profit of 2025 does not follow from its own lines, so P/E had been a dash alone.
const WHY = { line: 'F2270', period: '2025-12-31', reason: 'SOURCE_NET_PROFIT_MISMATCH' };
const FILED = { value: null, mark: 'report_error', marks: ['report_error'], refuted: 'line', period: TTM, as_filed: { value: 7.6499, marks: [], why: [WHY], period: TTM } };
const filedAs = (over) => ({ ...FILED, as_filed: { ...FILED.as_filed, ...over } });

test('a figure struck on a refused amount is printed with ≠, its months and its reason', () => {
  const shown = filedDisplay(FILED, 2, '×', 'ru');
  assert.deepEqual([shown.text, shown.note, shown.period], ['7,65×', null, '2026Q3']);
  assert.match(shown.title, /12 мес\. до сентября 2026/);
  assert.match(shown.title, /прибыль до налога минус налог не равна чистой прибыли/);
  const lost = filedDisplay(filedAs({ value: null, marks: ['loss'] }), 2, '×', 'ru');
  assert.deepEqual([lost.text, lost.missing, shown.missing], ['Убыток', true, false]);
  assert.equal(filedDisplay(filedAs({ value: 412, marks: ['over_100'] }), 2, '×', 'ru').text, '>100×');
  assert.equal(filedDisplay(filedAs({ marks: ['old_report'] }), 2, '×', 'ru').note, 'Старый отчёт');
  assert.equal(filedDisplay({ value: 5, mark: 'ok', marks: [], period: TTM }, 2, '×', 'ru'), null);
  assert.equal(filedDisplay(null, 2, '×', 'ru'), null);
});

test('the note under a block names each report once and shows no code', () => {
  assert.equal(filedNote([FILED, FILED, null, { value: 5, mark: 'ok' }], 'ru'),
    '≠ В отчёте за 2025 год прибыль до налога минус налог не равна чистой прибыли. Посчитано по сумме из отчёта, в сравнении компаний не участвует.');
  assert.equal(filedNote([{ value: 5, mark: 'ok' }], 'ru'), null);
  const two = filedAs({ why: [{ line: 'F2010', period: '2026-09-30', reason: 'SOURCE_GROSS_PROFIT_MISMATCH' }, WHY, { ...WHY, period: '2024-12-31', reason: 'A_REASON_ADDED_LATER' }] });
  assert.match(filedNote([two, FILED], 'ru'), /за 9 месяцев 2026 выручка минус себестоимость.*за 2025 год прибыль.*за 2024 год строки/);
  for (const lang of ['uz', 'en']) {
    const text = filedNote([two], lang);
    assert.match(text, /^≠ .*2026.*2025/);
    assert.doesNotMatch(text, /[а-яё{}_]|F2/i);
  }
});

test('a figure as filed is counted, ranked and warned of nowhere', () => {
  assert.equal(isCounted(FILED), false);
  assert.equal(rankedMultiple(FILED), null);
  assert.equal(isWarned(FILED), false);
  assert.equal(rankedMultiple({ ...FILED, value: 5.5, mark: 'sound_year', marks: ['sound_year'] }), null, 'an earlier year behind it is not on screen');
});

test('the file of the table carries the figure its cell shows', () => {
  // UZIR, December 2026: ROE was blank in the file of «Рынок» while the company page had 0,02 ≠.
  assert.equal(exportedMultiple(filedAs({ value: 0.02 })), 0.02);
  assert.equal(exportedMultiple({ ...filedAs({ value: 0.02 }), value: 5.5, mark: 'sound_year' }), 0.02);
  assert.equal(exportedMultiple(filedAs({ value: 412, marks: ['over_100'] })), 412, 'the note beside it says >100×');
  assert.equal(exportedMultiple({ value: 612.4, mark: 'over_100', marks: ['over_100'] }), 612.4);
  assert.equal(exportedMultiple(filedAs({ value: null, marks: ['loss'] })), null);
  assert.equal(exportedMultiple({ value: 23.41, mark: 'old_report', marks: ['old_report'], period: TTM }), 23.41);
  assert.equal(exportedMultiple({ value: null, mark: 'report_error', marks: ['report_error'] }), null);
  assert.equal(exportedMultiple(null), null);
});
