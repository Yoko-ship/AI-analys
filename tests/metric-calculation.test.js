import assert from 'node:assert/strict';
import test from 'node:test';
import { calculationLine, explainMetric, hasExplanation } from '../frontend/src/lib/metricCalculation.js';

// December 2026: «P/E 7,47×» stood without the amounts behind it, on the company page, in «Рынок» and in its file.
const TTM = { kind: 'ttm', year: 2026, end: '2026-09-30' }, DAY = { kind: 'date', end: '2026-09-30' };
const ok = (value, calc, more = {}) => ({ value, mark: 'ok', marks: [], period: TTM, calc, ...more });
const plain = text => text.replace(/[^\S\n]/g, ' ');
const line = (field, metric, lang = 'ru') => plain(calculationLine(field, metric, lang) ?? '∅');
const words = (field, metric, lang = 'ru') => plain(explainMetric(field, metric, lang));
const UZMK = { value: null, mark: 'report_error', marks: ['report_error'], refuted: 'line', period: TTM, average: 'two', as_filed: {
  value: 5131.8e9 / 687143.434e6, marks: [], period: TTM, calc: [5131800000000, 687143434000], parts: [284061318000, 591932505000, 188850389000],
  why: [{ period: '2025-12-31', reason: 'SOURCE_NET_PROFIT_MISMATCH' }] } };

test('every multiple is told with its own two amounts', () => {
  assert.equal(line('pe', ok(10, [5e12, 5e11])), 'P/E = капитализация эмитента 5 000 млрд / чистая прибыль за 12 мес. 500 млрд = 10× (12 мес. до сентября 2026)');
  assert.equal(line('pb', ok(0.5, [2e12, 4e12], { period: DAY })), 'P/B = капитализация эмитента 2 000 млрд / собственный капитал 4 000 млрд = 0,5× (на 30.09.2026)');
  assert.match(line('ps', ok(0.5, [2e12, 4e12])), /^P\/S = .* \/ выручка за 12 мес\. 4 000 млрд = 0,5×/);
  assert.match(line('roe', ok(25, [1e11, 4e11], { average: 'five' })), /^ROE = чистая прибыль за 12 мес\. 100 млрд \/ средний собственный капитал 400 млрд × 100% = 25%/);
  assert.match(line('roe', ok(25, [1e11, 4e11], { average: 'closing' })), /\/ собственный капитал 400 млрд/);
  assert.match(line('roa', ok(5, [1e11, 2e12], { average: 'two' })), /\/ средние активы 2 000 млрд × 100% = 5%/);
  assert.match(line('net_margin', ok(10, [1e11, 1e12])), /^Чистая маржа = .* \/ выручка за 12 мес\. 1 000 млрд × 100% = 10%/);
  assert.match(line('equity_assets', ok(40, [4e11, 1e12], { period: DAY })), /^Капитал\/Активы = собственный капитал 400 млрд \/ активы 1 000 млрд × 100% = 40%/);
  assert.match(line('bvps', ok(2000, [4e12, 2e9], { period: DAY })), /^BVPS = собственный капитал 4 000 млрд \/ число акций 2 млрд = 2 000 сум/);
  assert.match(line('pe', ok(10, [5e12, 5e11], { period: { kind: 'last_year', year: 2025, end: '2025-12-31' } })), /чистая прибыль за 2025 год 500 млрд = 10× \(за 2025 год\)/);
});

test('each language has its own words and no other’s letters', () => {
  for (const field of ['pe', 'pb', 'ps', 'roe', 'roa', 'net_margin', 'equity_assets', 'bvps']) for (const lang of ['uz', 'en']) {
    const percent = ['roe', 'roa', 'net_margin', 'equity_assets'].includes(field);
    const text = explainMetric(field, { ...ok(percent ? 50 : 0.5, [1e11, 2e11], { average: 'five' }), parts: [1e11, 5e10, 5e10] }, lang);
    assert.doesNotMatch(text, /[а-яё{}_]|undefined|null|NaN/i, `${field} ${lang}`);
    assert.match(text, /=/);
  }
});

test('the printed amounts divide to the printed figure', () => {
  const number = text => Number(text.replace(/\s/g, '').replace(',', '.'));
  for (const [over, under] of [[5131800000000, 687143434000], [18322300000000, 677300000], [170924980184, 45609286000], [1234567, 98765432100], [99949999999, 1000000001]]) {
    const value = over / under, text = line('pe', ok(value, [over, under]));
    const [, a, b, said] = text.match(/эмитента ([\d ,]+?)(?: [а-я.]+)? \/ чистая прибыль за 12 мес\. ([\d ,]+?)(?: [а-я.]+)? = ([\d ,]+)×/);
    assert.equal(Number((number(a) / number(b)).toFixed(2)), number(said), text);
    assert.equal(number(said), Number(value.toFixed(2)));
  }
});

test('UZMK: the figure as filed is told with ≠, the months behind the profit and the reason', () => {
  const [formula, months, period, reason] = words('pe', UZMK).split('\n');
  assert.equal(formula, 'P/E = капитализация эмитента 5 131,8 млрд / чистая прибыль за 12 мес. 687,1 млрд = 7,47× ≠');
  assert.equal(months, 'Чистая прибыль за 12 мес.: 284 061,3 (2025 год) + 591 932,5 (9 месяцев 2026) − 188 850,4 (9 месяцев 2025) = 687 143,4 млн сум');
  assert.equal(period, 'Период: 12 мес. до сентября 2026');
  assert.match(reason, /^≠ В отчёте за 2025 год прибыль до налога минус налог не равна чистой прибыли/);
  assert.match(line('pe', UZMK), /= 7,47× ≠ \(12 мес\./);
});

test('rounded months still add up to the rounded sum, and a loss among them is in brackets', () => {
  const told = words('pe', ok(5, [6e12, 1.2e12], { parts: [1000_049_000, 1000_049_000, -300_004_000] })).split('\n')[1];
  const [a, b, c, sum] = told.match(/^Чистая прибыль за 12 мес\.: ([\d ,]+) \(2025 год\) \+ ([\d ,]+) \(9 месяцев 2026\) − \((-[\d ,]+)\) \(9 месяцев 2025\) = ([\d ,]+) млн сум$/).slice(1).map(x => Number(x.replace(/\s/g, '').replace(',', '.')));
  assert.equal(Number((a + b - c).toFixed(3)), sum, told);
});

test('without a figure the reason is told, with the amount where there is one, and no sum is made up', () => {
  const none = (mark, more = {}) => ({ value: null, mark, marks: [mark], period: TTM, ...more });
  assert.match(words('pe', none('loss', { calc: [5e12, -2e10] })), /^Капитализация эмитента 5 000 млрд, чистая прибыль за 12 мес\. -20 млрд\n.*\n.*убыток, поэтому P\/E не считается/);
  assert.match(words('pb', none('negative_equity', { calc: [5e12, -3e10], period: DAY })), /собственный капитал -30 млрд\n[^]*ниже нуля/);
  assert.match(words('pe', none('no_price')), /Без свежей цены/);
  assert.doesNotMatch(words('pe', none('no_price')), /=/);
  assert.equal(line('pe', none('no_price')), '∅');
  assert.equal(line('pe', none('loss', { calc: [5e12, -2e10] })), '∅');
  const over = ok(140, [1.4e12, 1e10], { mark: 'over_100', marks: ['over_100'] });
  assert.match(words('pe', over), /= 140×\n[^]*Прибыль за 12 месяцев очень мала/);
  const odd = { value: null, computed: -1423.6, mark: 'incomparable', marks: ['incomparable'], period: TTM, calc: [-14236e6, 1000e6] };
  assert.match(words('net_margin', odd), /× 100% = -1 423,6%/);
});

test('a plain figure without amounts and a metric the form has not are left alone', () => {
  assert.equal(hasExplanation(ok(5, undefined)), false);
  assert.equal(hasExplanation({ value: 5, status: 'ok' }), false, 'the old calculation');
  assert.equal(hasExplanation({ value: null, status: 'not_applicable', mark: 'not_applicable', marks: ['not_applicable'] }), false, 'has words of its own');
  assert.equal(hasExplanation(null), false);
  assert.equal(hasExplanation(UZMK), true);
  assert.equal(hasExplanation({ value: null, mark: 'no_price', marks: ['no_price'] }), true);
  assert.equal(line('pe', ok(5, undefined)), '∅');
});
