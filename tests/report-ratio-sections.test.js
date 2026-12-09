import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { reportRatioSections } from '../frontend/src/lib/reportRatioSections.js';
import { ratioGroups } from '../frontend/src/lib/ratioGroups.js';

const sectors = JSON.parse(readFileSync('tests/fixtures/calculation_contracts.json', 'utf8')).sectors;
const ids = sections => sections.map(s => s.id);
const codes = (sections, id) => sections.find(s => s.id === id)?.rows.map(r => r.metric_code);
const flat = sections => sections.flatMap(s => s.rows);

test('bank filing ratios fall into plain-language sections in a fixed order', () => {
  const rows = [{metric_code:'issuer_pe_ttm'}, {metric_code:'price_to_book'}, ...sectors['bank-valid-ru'].ratios];
  const sections = reportRatioSections(rows, 'bank');
  assert.deepEqual(ids(sections), ['valuation', 'profitability', 'credit', 'resilience']);
  assert.deepEqual(codes(sections, 'valuation'), ['issuer_pe_ttm', 'price_to_book']);
  assert.deepEqual(codes(sections, 'profitability'), ['roa', 'roe', 'cost_to_income', 'nim']);
  assert.deepEqual(codes(sections, 'credit'), ['loan_reserve_coverage', 'provisions_to_net_interest_income', 'cost_of_risk']);
  assert.deepEqual(codes(sections, 'resilience'), ['equity_to_assets', 'loans_to_deposits', 'liquid_to_deposits']);
  assert.deepEqual(sections[0].label, ['Оценка', 'Baholash', 'Valuation']);
  assert.match(sections.find(s => s.id === 'credit').hint[0], /банку/);
});

test('company, insurance and forecast ratios keep every row exactly once', () => {
  const company = [...sectors['non_financial-valid-ru'].ratios, {metric_code:'ebit'}, {metric_code:'fx_and_other_finance_cost'},
    {metric_code:'interest_debt_to_equity'}, {metric_code:'forward_pe_fy1', value:8}, {metric_code:'eps_basic'}, {metric_code:'something_new'}];
  const sections = reportRatioSections(company, 'non_financial');
  assert.deepEqual(ids(sections), ['valuation', 'profitability', 'resilience', 'forward', 'other']);
  assert.deepEqual(codes(sections, 'resilience'), ['current_ratio', 'quick_ratio', 'absolute_liquidity', 'interest_debt_to_equity']);
  assert.ok(codes(sections, 'profitability').includes('P5'));
  assert.ok(codes(sections, 'profitability').includes('ebit'));
  assert.deepEqual(codes(sections, 'other'), ['something_new']);
  assert.equal(flat(sections).length, company.length);
  assert.equal(new Set(flat(sections)).size, company.length);
  assert.doesNotMatch(sections.find(s => s.id === 'profitability').hint[0], /банк/);

  const insurance = sectors['insurance-valid-ru'].ratios;
  const ins = reportRatioSections(insurance, 'insurance');
  assert.deepEqual(ids(ins), ['profitability', 'insurance', 'resilience']);
  assert.deepEqual(codes(ins, 'insurance').slice(0, 2), ['reinsurer_share_of_reserves', 'insurance_reserves_to_liabilities']);
  assert.equal(flat(ins).length, insurance.length);
  assert.deepEqual(reportRatioSections([], 'bank'), []);
});

test('the company Key Ratios grouping stays general/bank', () => {
  const rows = sectors['bank-valid-ru'].ratios;
  assert.deepEqual(ratioGroups(rows, true).map(g => g.id), ['general', 'bank']);
});
