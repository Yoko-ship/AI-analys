import test from 'node:test';
import assert from 'node:assert/strict';
import {finPeriodLabel, periodsWithData} from '../frontend/src/features/company/financialPeriods.js';

test('a quarter is named as the table names it, in every language', () => {
  // Review 21.12.2026: the value passport's subtitle read the raw key «2026Q3».
  assert.equal(finPeriodLabel('2026Q3'), 'Q3\u00a02026');
  assert.equal(finPeriodLabel('2026Q3', true), "Q3'26");
  assert.equal(finPeriodLabel('2025'), '2025');
});

test('the line chart counts the periods its lines have figures in, not the axis', () => {
  // KVTS: two quarters on the axis, income only in Q3 (no Q1 to difference Q2
  // from), so the income tab has one period to draw.
  const series = {
    net_revenue: {values: {'2026Q3': 211.76e9}},
    operating_income: {values: {'2026Q3': 33.66e9, '2026Q2': null}},
    total_assets: {values: {'2026Q2': 1e12, '2026Q3': 1.1e12}},
  };
  const axis = ['2026Q2', '2026Q3'];
  assert.deepEqual(periodsWithData(['net_revenue', 'operating_income'], series, axis), ['2026Q3']);
  assert.deepEqual(periodsWithData(['total_assets'], series, axis), axis);
  assert.deepEqual(periodsWithData(['missing'], series, axis), []);
});
