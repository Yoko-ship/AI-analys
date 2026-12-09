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
