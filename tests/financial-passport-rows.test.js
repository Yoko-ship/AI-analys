import test from 'node:test';
import assert from 'node:assert/strict';
import {columnPassportRows, passportRows} from '../frontend/src/features/company/passportRows.js';

const rows = (source, lang = 'ru', passport = {}) =>
  Object.fromEntries(passportRows(source, passport, lang).map(({key, value}) => [key, value]));

// Review 21.12.2026: the panel showed «validated», «positive», «raw_value ×
// unit_scale» and «Период отчёта: 2026 Q3» beside a «Q3 2026» subtitle.
const stored = {
  title: 'НСБУ, 2026 Q3', report_form: 'NSBU', standard: 'NSBU', perimeter: 'separate', scope: 'separate',
  period_type: 'quarter', period_year: 2026, period_quarter: 3, stated_period: '2026Q3', state: 'validated',
  raw_label: 'Денежные средства', raw_value: 1234567, unit_scale: 1000, currency: 'UZS',
  normalized_value: 1234567000, normalization_formula: 'raw_value × unit_scale', sign: 'positive',
  sheet: 'Квартальный отчет АО рус', row: 78, source_published_at: '2026-11-14T12:12:45',
  received_at: '2026-12-20T06:03:23+00:00', extraction_version: 'nsbu-v7', file_hash: 'ab12',
};
// The bank history's passport, in its own words for the same things.
const bank = {
  title: 'BANK_BS', standard: 'NSBU', perimeter: 'separate', stated_period: '2025-12-31', role: 'PRIMARY',
  state: 'valid', raw_label: 'Итого активов', raw_value: '-5', unit_scale: '1000', currency: 'UZS',
  normalization_formula: 'raw × source scale (UZS)', sign: 'negative', sheet: 'Квартальный отчет Банк рус', row: 40,
};
// A cached annual names the issuer's id as its perimeter.
const cached = {
  title: 'НСБУ, годовой 2025', report_form: 'NSBU', standard: 'NSBU', perimeter: '396', period_type: 'annual',
  period_year: 2025, stated_period: '2025', state: 'validated', raw_label: 'Выручка', raw_value: 10,
  unit_scale: 1000, currency: 'UZS', page: '3',
};

test('no internal value reaches the passport, in any language and of any kind', () => {
  const internal = /validated|\bvalid\b|\bwarn\b|published|positive|negative|PRIMARY|BANK_[A-Z]+|raw_value|unit_scale|raw ×|separate|nsbu-v7|ab12|T\d\d:/;
  for (const lang of ['ru', 'uz', 'en']) {
    for (const source of [stored, bank, cached]) {
      for (const {key, value} of passportRows(source, {}, lang)) {
        if (key === 'raw_value' || key === 'row' || key === 'page') continue;
        assert.doesNotMatch(String(value), internal, `${lang} ${source.title} ${key}: ${value}`);
      }
    }
  }
});

test('the report period reads as the table names it', () => {
  assert.equal(rows(stored).report_period, 'Q3\u00a02026');
  assert.equal(rows(cached, 'en').report_period, '2025');
  // A period-end date is the period it ends.
  assert.equal(rows(bank).report_period, '2025');
  assert.equal(rows({...bank, stated_period: '2026-09-30'}, 'uz').report_period, 'Q3\u00a02026');
  // The report names its standard and kind, never a backend title.
  assert.equal(rows(stored).report, 'НСБУ, квартальный отчёт');
  assert.equal(rows(cached, 'en').report, 'NAS, annual report');
  assert.equal(rows(bank, 'uz').report, 'NSBU, yillik hisobot');
});

test('a review state, perimeter and column are said in words, and an unknown one is left out', () => {
  assert.equal(rows(stored).state, 'Проверен');
  assert.equal(rows(bank, 'en').state, 'Checked');
  assert.equal(rows({...stored, state: 'warn'}, 'uz').state, 'Izohlar bilan o‘qilgan');
  assert.equal(rows({...stored, state: 'published'}).state, 'Опубликован');
  assert.equal(rows({...stored, state: 'something-new'}).state, undefined);
  assert.equal(rows(stored).perimeter, 'Отчётность компании');
  assert.equal(rows(cached).perimeter, undefined);
  assert.equal(rows(bank, 'en').column, 'Current period');
  assert.equal(rows(stored).column, undefined);
});

test('the filed amount carries its unit, and only what a reader uses is listed', () => {
  assert.equal(rows(stored).raw_value, '1\u00a0234\u00a0567 тыс. UZS');
  assert.equal(rows(bank, 'en').raw_value, '−5 thousand UZS');
  assert.equal(rows(stored, 'en').published, 'November 14, 2026');
  assert.equal(rows(stored, 'en').received, 'December 20, 2026');
  const keys = passportRows(stored, {}, 'ru').map((row) => row.key);
  assert.deepEqual(keys, ['report', 'report_period', 'standard', 'perimeter', 'state', 'line', 'raw_value', 'sheet', 'published', 'received']);
  assert.ok(passportRows(cached, {}, 'ru').some((row) => row.key === 'page' && row.value === '3'));
});

test('the statement columns name a cell\'s source in the same words', () => {
  // The bank and IFRS tabs open their own passport (FinancialColumns): it
  // showed «separate», «1000» and the source's version hash.
  const cell = {standard: 'NSBU', scope: 'separate', period_start: '2026-01-01', period_end: '2026-09-30',
    source_form: 'F2', source_code: '010', raw_label: 'Процентные доходы', raw_value: '1234.5', currency: 'UZS',
    unit_scale: 1000, sheet: 'Квартальный отчет Банк рус', row: 12, published_at: '2026-10-28T10:00:00',
    source_version: 'f00d', quality: 'valid'};
  const item = {standard: 'NSBU', scope: 'separate', end: '2026-09-30', row: {label: 'Процентные доходы'}};
  for (const lang of ['ru', 'uz', 'en']) {
    for (const {value} of columnPassportRows(cell, item, lang)) {
      assert.doesNotMatch(String(value), /separate|f00d|T\d\d:|^1000$/, `${lang}: ${value}`);
    }
  }
  const ru = Object.fromEntries(columnPassportRows(cell, item, 'ru').map(({key, value}) => [key, value]));
  assert.equal(ru.standard, 'НСБУ · Отчётность компании');
  assert.equal(ru.period, 'Q3 2026');
  assert.equal(ru.raw_value, '1 234,5 тыс. UZS');
  // Where the table names its column, the passport names the period so.
  assert.equal(Object.fromEntries(columnPassportRows(cell, {...item, label: '2026 · 9M'}, 'ru')
    .map(({key, value}) => [key, value])).period, '2026 · 9M');
  assert.equal(ru.form, 'F2 · 010');
  assert.equal(ru.source, 'Квартальный отчет Банк рус · 12');
  assert.equal(ru.published, '28 октября 2026 г.');
  const fx = columnPassportRows({...cell, currency: 'USD', fx: {rate: 12920.48, as_of: '2025-12-31', effective_date: '2025-12-31'}},
    item, 'en').find((row) => row.key === 'fx');
  assert.equal(fx.value, '12920.48 UZS / USD · December 31, 2025');
});
