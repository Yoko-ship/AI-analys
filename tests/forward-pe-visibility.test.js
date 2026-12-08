import test from 'node:test';
import assert from 'node:assert/strict';
import { visibleReportRatios, withoutForecast } from '../frontend/src/lib/reportRatioDisplay.js';

test('forward P/E rows are hidden only when no forecast exists', () => {
  const none = {metric_code:'forward_pe_fy1', value:null, reason_code:'NO_VERIFIABLE_FORECAST'};
  const ntm = {...none, metric_code:'forward_pe_ntm'};
  const priced = {metric_code:'forward_pe_fy1', value:8, reason_code:null};
  const noQuote = {metric_code:'forward_pe_ntm', value:null, reason_code:'BOOK_OR_QUOTE_INPUTS_MISSING'};
  const loss = {metric_code:'forward_pe_fy1', value:null, reason_code:'NON_POSITIVE_EARNINGS'};
  const preferred = {metric_code:'forward_pe_fy1', value:null, reason_code:'ORDINARY_SHARES_ONLY'};
  const pace = {metric_code:'pe_annualized', value:null, reason_code:'NO_VERIFIABLE_FORECAST'};
  const pacePreferred = {metric_code:'pe_annualized', value:null, reason_code:'ORDINARY_SHARES_ONLY'};
  assert.deepEqual(visibleReportRatios([none, ntm, priced, noQuote, loss, preferred, pace, pacePreferred]),
    [priced, noQuote, loss, pace, pacePreferred]);
  assert.equal(withoutForecast(none), true);
  assert.equal(withoutForecast(noQuote), false);
});
