import test from 'node:test';
import assert from 'node:assert/strict';
import { reportRatioNote } from '../frontend/src/lib/reportRatioDisplay.js';

const note = {
  note_ru: 'устав, зарегистрированный 14.08.2026, указывает 41 744 320 841',
  note_uz: 'ustavda 41 744 320 841',
  note_en: 'the charter states 41 744 320 841',
};

test('a reviewed share-count note is shown in the reader language beside a value', () => {
  const row = { metric_code: 'book_value_per_share', value: 116.15, ...note };
  assert.equal(reportRatioNote(row, 'ru'), note.note_ru);
  assert.equal(reportRatioNote(row, 'uz'), note.note_uz);
  assert.equal(reportRatioNote(row, 'en'), note.note_en);
});

test('a note is not shown without a value, and the EBIT divergence note is unchanged', () => {
  assert.equal(reportRatioNote({ metric_code: 'book_value_per_share', value: null, ...note }, 'ru'), '');
  const ebit = { metric_code: 'ebit', value: 1, flags: ['EBIT_CONTROL_DIVERGENCE'], control_deviation: 0.92 };
  assert.match(reportRatioNote(ebit, 'ru'), /^Расходится с 240\+180 на 92/);
  assert.equal(reportRatioNote({ metric_code: 'roe', value: 6.4 }, 'ru'), '');
});

test('an estimate beside an empty confirmed value is marked and keeps its note', async () => {
  const { reportRatioEstimate, visibleReportRatios } = await import('../frontend/src/lib/reportRatioDisplay.js');
  const estimate = { value: 5.44, raw_result: '5.442', note_ru: 'Оценка: по числу акций на конец периода',
    note_uz: 'Taxminiy: davr oxiridagi', note_en: 'Estimate: period-end count' };
  const row = { metric_code: 'eps_basic', value: null, unit: 'UZS_per_share', estimate };
  assert.deepEqual(reportRatioEstimate(row, 'ru'), { value: 5.44, raw: '5.442', label: 'оценка', note: estimate.note_ru,
    exportValue: '≈5.44 (оценка)' });
  assert.equal(reportRatioEstimate(row, 'uz').label, 'taxminiy');
  assert.equal(reportRatioEstimate(row, 'en').note, estimate.note_en);
  // A confirmed value, or one confirmed for this same date, is never replaced by an estimate.
  assert.equal(reportRatioEstimate({ ...row, value: 6 }, 'ru'), null);
  assert.equal(reportRatioEstimate({ ...row, period_end: '2026-09-30',
    last_verified: { value: 4, period_end: '2026-09-30' } }, 'ru'), null);
  // A value confirmed for an earlier date describes another period: the
  // current estimate is shown and the older value stays beside it.
  const older = { ...row, period_end: '2026-09-30', last_verified: { value: 4.1, period_end: '2026-06-30',
    period_start: '2026-01-01' } };
  assert.equal(reportRatioEstimate(older, 'ru').value, 5.44);
  const { reportRatioPrior } = await import('../frontend/src/lib/reportRatioDisplay.js');
  assert.equal(reportRatioPrior(older, 'ru'), 'Последнее подтверждённое значение за период 2026-01-01 – 2026-06-30: 4,1');
  assert.equal(reportRatioPrior(row, 'ru'), '');
  assert.equal(reportRatioEstimate({ metric_code: 'eps_basic', value: null }, 'ru'), null);
  // An estimated EPS stays visible even when the issuer P/E row is verified.
  const pe = { metric_code: 'issuer_pe_ttm', verification_status: 'verified', value: 9 };
  assert.deepEqual(visibleReportRatios([row, pe]).map(r => r.metric_code), ['eps_basic', 'issuer_pe_ttm']);
  assert.deepEqual(visibleReportRatios([{ ...row, estimate: undefined }, pe]).map(r => r.metric_code), ['issuer_pe_ttm']);
});

test('the CSV states an estimate rounded like the screen, not at full precision', async () => {
  const { reportRatioEstimate } = await import('../frontend/src/lib/reportRatioDisplay.js');
  const exported = (raw, value = Number(raw)) =>
    reportRatioEstimate({ metric_code: 'book_value_per_share', value: null, estimate: { value, raw_result: raw } }, 'ru').exportValue;
  assert.equal(exported('65.168637833449807815109686269482378400'), '≈65.17 (оценка)');
  assert.equal(exported('7.0766113311794295177021656185376411112'), '≈7.08 (оценка)');
  assert.equal(exported('0.012341'), '≈0.01234 (оценка)');
  assert.equal(exported('-43934.66'), '≈-43934.66 (оценка)');
  assert.equal(exported('1500'), '≈1500 (оценка)');
});

test('the catalog ratio table keeps P/BV next to book value; other views keep it out', async () => {
  const { visibleReportRatios } = await import('../frontend/src/lib/reportRatioDisplay.js');
  const rows = [{ metric_code: 'book_value_per_share', value: 116.15 }, { metric_code: 'price_to_book', value: 0.72 }];
  assert.deepEqual(visibleReportRatios(rows).map(r => r.metric_code), ['book_value_per_share']);
  assert.deepEqual(visibleReportRatios(rows, { showPriceToBook: true }).map(r => r.metric_code),
    ['book_value_per_share', 'price_to_book']);
});

test('an empty P/BV or P/E says why no trade prices it', async () => {
  const { reportRatioReason } = await import('../frontend/src/lib/reportRatioDisplay.js');
  const flat = text => text.replace(/\s/g, ' ');
  const row = skipped => ({ metric_code: 'price_to_book', value: null, reason_code: 'BOOK_OR_QUOTE_INPUTS_MISSING',
    missing_inputs: ['usable_quote'], prior_trade_skipped: skipped });
  const never = row({ reason: 'NO_TRADES' });
  assert.equal(reportRatioReason(never, 'ru'), 'Сделок с акциями на бирже не было');
  assert.equal(reportRatioReason(never, 'uz'), 'Aksiyalar birjada savdo qilinmagan');
  assert.equal(reportRatioReason(never, 'en'), 'The shares have never traded on the exchange');
  // SANE 2026Q3: one share for 21 043 UZS on 23.09.2026.
  const small = row({ reason: 'NEGLIGIBLE_TRADE', market_as_of: '2026-09-23', quantity: '1.0', turnover: '21043.0' });
  assert.equal(flat(reportRatioReason(small, 'ru')), 'Последняя сделка 23.09.2026 слишком мала для оценки: 1 акц. на 21 043 сум');
  assert.equal(flat(reportRatioReason(small, 'uz')), 'Oxirgi bitim (23.09.2026) baholash uchun juda kichik: 1 ta aksiya, 21 043 so‘m');
  assert.equal(flat(reportRatioReason(small, 'en')), 'The last trade, on 23.09.2026, is too small to value the company: 1 share for 21,043 UZS');
  // DRBK 2026Q3: last trade 31.10.2019; capital 100 000 000 → 500 000 000 thousand UZS.
  const grew = row({ reason: 'CAPITAL_CHANGED_SINCE_TRADE', market_as_of: '2019-10-31', capital_then_as_of: '2019-09-30',
    capital_then_thousand: '100000000', capital_now_thousand: '500000000' });
  assert.equal(flat(reportRatioReason(grew, 'ru')),
    'Последняя сделка 31.10.2019: с тех пор уставный капитал изменился (100 000 000 → 500 000 000 тыс. сум), её цена не подходит');
  assert.match(reportRatioReason(grew, 'en'), /^The last trade, on 31\.10\.2019, predates a change in share capital/);
  const unknown = row({ reason: 'CAPITAL_AT_TRADE_UNVERIFIED', market_as_of: '2021-07-27' });
  assert.equal(reportRatioReason(unknown, 'ru'), 'Последняя сделка 27.07.2021: капитал на дату сделки не подтверждён, её цена не подходит');
  // A P/E row blank for want of earnings keeps that reason.
  const loss = { metric_code: 'pe_annualized', value: null, reason_code: 'NON_POSITIVE_EARNINGS', missing_inputs: [],
    prior_trade_skipped: { reason: 'NO_TRADES' } };
  assert.equal(reportRatioReason(loss, 'ru'), 'Неприменимо: прибыль на акцию не положительна');
  // Without a skip the generic reason is unchanged.
  assert.match(reportRatioReason(row(undefined), 'ru'), /^Отсутствуют или не подтверждены: подходящая котировка/);
});

test('a filed zero for loans is worded, a tiny ratio is not called zero, and a missing one stays a dash', async () => {
  const { reportRatioFigure } = await import('../frontend/src/lib/reportRatioDisplay.js');
  const figure = (metric_code, value, lang = 'ru', unit = 'ratio') => {
    const {text, unit: suffix} = reportRatioFigure({metric_code, value, unit}, lang);
    return text + suffix;
  };
  assert.equal(figure('interest_debt_to_equity', 0), 'Кредитов нет');
  assert.equal(figure('interest_debt_to_equity', 0, 'uz'), 'Kreditlar yo‘q');
  assert.equal(figure('interest_debt_to_equity', 0, 'en'), 'No loans');
  assert.equal(figure('interest_debt_to_equity', 0.0000246), '< 0,01 ×');
  assert.equal(figure('operating_margin', -0.001, 'ru', 'percent'), '> -0,01%');
  assert.equal(figure('interest_debt_to_equity', null), '—');
  assert.equal(figure('interest_debt_to_equity', 0.178), '0,18 ×');
  // Zero means "no loans" only for the loans ratio.
  assert.equal(figure('liabilities_to_equity', 0), '0 ×');
  assert.equal(figure('operating_margin', 0, 'ru', 'percent'), '0%');
});
