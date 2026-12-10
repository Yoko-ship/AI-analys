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
