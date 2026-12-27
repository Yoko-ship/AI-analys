import assert from 'node:assert/strict';
import test from 'node:test';
import { unifiedReportRatios } from '../frontend/src/lib/unifiedReportRatios.js';
import { reportRatioEstimate, reportRatioFigure, reportRatioReason } from '../frontend/src/lib/reportRatioDisplay.js';
import { rowMetric } from '../frontend/src/lib/metricMarks.js';
import { peerComparison } from '../frontend/src/lib/reportRatioCards.js';
import { summaryKpis } from '../frontend/src/lib/terminalSummary.js';

const TTM = { kind: 'ttm', year: 2026, end: '2026-09-30' };
const scaled = 'net_income * 12 / period_months / ((opening_balance + closing_balance) / 2) * 100';
const rows = [{ metric_code: 'roe', value: 49.95, raw_result: '49.95', formula: scaled, period: '2026Q3', unit: 'percent' },
  { metric_code: 'issuer_pe_ttm', value: 10.48, period: '2026Q3', unit: 'ratio' },
  { metric_code: 'price_to_book', value: null, estimate: { value: 3.97, note_ru: 'Оценка: 326 акций' }, period: '2026Q3', unit: 'ratio' },
  { metric_code: 'eps_basic', value: null, estimate: { value: 1686, note_ru: 'Оценка: 326 акций' }, period: '2026Q3', unit: 'UZS_per_share' },
  { metric_code: 'liabilities_to_equity', value: 3.12, period: '2026Q3', unit: 'ratio' }];
const snapshot = { unified: { base: TTM }, roe: 48.67, pe: 10.57, pb: 4.02, marks: {} };
const run = (over = {}, list = rows) => Object.fromEntries(unifiedReportRatios(list, { on: true, own: f => rowMetric(snapshot, f), period: '2026Q3', lang: 'ru', ...over }).map(r => [r.metric_code, r]));
const said = r => reportRatioFigure(r, 'ru').text;

test('the latest report shows the figures and the period of every other page', () => {
  const got = run();
  assert.deepEqual([said(got.roe), said(got.issuer_pe_ttm), said(got.price_to_book)], ['48,67%', '10,57×', '4,02×']);
  assert.equal(got.roe.periodNote, '12 мес. до 09.2026');
  assert.ok(!/12 \/ period/.test(got.roe.formula));
  assert.equal(got.liabilities_to_equity.value, 3.12);
  assert.match(got.liabilities_to_equity.periodNote, /2026/);
});

test('words stand where the site gives words, and nothing of the filing comes back under them', () => {
  const marked = { unified: { base: TTM }, marks: { roe: { value: null, status: 'negative_average' }, pb: { value: null, status: 'report_error' }, pe: { value: null, status: 'loss' } } };
  const got = run({ own: f => rowMetric(marked, f) }, [...rows, { metric_code: 'book_value_per_share', value: 2755, period: '2026Q3' }]);
  assert.equal(said(got.roe), 'Капитал был отрицательным');
  assert.equal(said(got.issuer_pe_ttm), 'Убыток');
  for (const code of ['price_to_book', 'liabilities_to_equity', 'book_value_per_share']) {
    assert.equal(got[code].value, null, code);
    assert.equal(reportRatioEstimate(got[code], 'ru'), null, code);
    assert.ok(reportRatioReason(got[code], 'ru').length > 20, code);
  }
});

test('a part of a year is never scaled, in an earlier report too, while a full year stands', () => {
  const part = run({ own: undefined });
  assert.equal(part.roe.value, null);
  assert.match(reportRatioReason(part.roe, 'ru'), /только за 12 месяцев/);
  assert.equal(run({ own: undefined, period: '2025' }, [{ ...rows[0], period: '2025', value: 21.4 }]).roe.value, 21.4);
});

test('no figure is called an estimate, and the owner’s switch brings the report back as it was', () => {
  const eps = reportRatioEstimate(run().eps_basic, 'ru');
  assert.deepEqual([eps.label, eps.note], ['по текущему числу акций', '326 акций']);
  assert.equal(unifiedReportRatios(rows, { on: false, own: () => null, period: '2026Q3', lang: 'ru' }), rows);
});

test('the overview takes no scaled return when the company’s own row did not load', () => {
  const report = { status: 'available', verified_facts: [], period: '2026Q3', issuer: { organization_type: 'bank' }, ratios: unifiedReportRatios(rows, { on: true, own: undefined, period: '2026Q3', lang: 'ru' }) };
  assert.equal(summaryKpis(report, {}).cards.find(c => c.key === 'roe').value, null);
});

test('a median against peers names the period of its own figures', () => {
  const peer = (ticker, roe, de) => ({ ticker, kind: 'industry', period: '2025', unified: { base: TTM, end: TTM.end }, marks: {}, roe, de });
  const list = [peer('AAA', 20, 3), ...[5, 6, 7, 8, 9, 10].map((n, i) => peer('P' + i, n, 1))];
  assert.deepEqual(peerComparison('roe', list, 'AAA').counted, TTM);
  const de = peerComparison('liabilities_to_equity', list, 'AAA');
  assert.deepEqual([de.counted, de.period], [null, '2025']);
});

test('until the site’s figures arrive the filing’s own multiple does not stand in for them', () => {
  for (const [awaited, why] of [['loading', /Загрузка/], ['failed', /Не удалось/]]) {
    const got = run({ own: undefined, awaited });
    for (const code of ['roe', 'issuer_pe_ttm', 'price_to_book']) assert.match(reportRatioReason(got[code], 'ru'), why, code);
    // Debt is no multiple and stays if the site's figures never come; while they are on the way its balance may yet be refused.
    assert.equal(got.liabilities_to_equity.value, awaited === 'failed' ? 3.12 : null);
    const [cash] = unifiedReportRatios([{ metric_code: 'absolute_liquidity', formula: '(form1:c320) / (form1:c600)', value: 0.15, period: '2026Q3' }], { on: true, awaited, period: '2026Q3', lang: 'ru' });
    assert.match(reportRatioReason(cash, 'ru'), why);
    const [book] = unifiedReportRatios([{ metric_code: 'book_value_per_share', value: 2755.6, period: '2026Q3' }], { on: true, awaited, period: '2026Q3', lang: 'ru' });
    assert.match(reportRatioReason(book, 'ru'), why);   // the equity the site may be withholding
  }
});

test('a balance that does not add up takes its other ratios along, also when no price leaves P/B without words of it', () => {
  const row = { unified: { base: TTM, end: TTM.end }, marks: { roe: { value: null, status: 'report_error', refuted: 'balance' }, pb: { value: null, status: 'no_price' } } };
  assert.match(reportRatioReason(run({ own: f => rowMetric(row, f) }).liabilities_to_equity, 'ru'), /Баланс компании не сходится/);
  const facts = [['total_equity', 51], ['total_assets', 100]].map(([metric_code, value]) => ({ metric_code, value, unit: 'UZS' }));
  const card = (snap, key) => summaryKpis({ status: 'available', verified_facts: facts, period: '2026Q3', issuer: { organization_type: 'industry' }, ratios: [] }, snap).cards.find(c => c.key === key);
  assert.equal(card(row, 'equity_to_assets').value, null);
  assert.equal(card(row, 'equity_to_assets').metric.mark, 'report_error');
  assert.equal(card({ ...row, marks: {}, roe: 20 }, 'equity_to_assets').value, 51);
});

test('a refused balance takes every figure struck on it, by the lines the formula reads and not by its name', () => {
  const kvts = { unified: { base: TTM, end: TTM.end, balance_refused: true }, pe: 6.89, marks: { roe: { value: null, status: 'report_error', refuted: 'balance' }, pb: { value: null, status: 'no_price' } } };
  const list = [['P3', '(form2:c240) / (form1:c480 + form1:c570 + form1:c580) * 100'], ['absolute_liquidity', '(form1:c320 + form1:c370) / (form1:c600)'],
    ['loans_to_deposits', '(loan_portfolio) / (customer_funds)'], ['liquid_to_deposits', '(cash + central_bank_balances + due_from_banks) / (customer_funds) * 100'],
    ['loan_reserve_coverage', '(loan_reserves) / (loan_portfolio) * 100'], ['net_reserves_to_equity', '(net_insurance_reserves) / (total_equity)']];
  const flows = [['P5', '(form2:c030) / (form2:c010) * 100'], ['cost_to_income', '(operating_expenses) / (net_revenue_before_operating_expenses) * 100'],
    ['provisions_to_net_interest_income', '(credit_loss_provisions) / (net_interest_income_before_provisions) * 100'], ['loss_ratio', '(insurance_service_cost) / (revenue) * 100']];
  const made = [...list, ...flows].map(([metric_code, formula]) => ({ metric_code, formula, value: 13.9, period: '2026Q3', unit: 'percent' }));
  const own = row => f => f === 'cost_to_income' || f === 'gross_margin' ? undefined : rowMetric(row, f);
  const got = run({ own: own(kvts) }, made);
  for (const [code] of list) { assert.equal(got[code].value, null, code); assert.match(reportRatioReason(got[code], 'ru'), /Баланс компании не сходится/, code); }
  for (const [code] of flows) assert.equal(got[code].value, 13.9, code);
  const sound = run({ own: own({ ...kvts, unified: { base: TTM, end: TTM.end, balance_refused: false }, marks: {} }) }, made);
  for (const [code] of list) assert.equal(sound[code].value, 13.9, code);
});

test('a report without a P/E of its own still shows the one of every other page', () => {
  const list = rows.filter(row => row.metric_code !== 'issuer_pe_ttm');
  assert.equal(said(run({}, list).issuer_pe_ttm), '10,57×');
  assert.equal(said(run({ own: f => rowMetric({ unified: { base: TTM }, marks: { pe: { value: null, status: 'loss' } } }, f) }, list).issuer_pe_ttm), 'Убыток');
  assert.equal(run({ own: undefined }, list).issuer_pe_ttm, undefined);
});

test('a gross margin of a report that names no cost of sales keeps that reason and is never 100%', () => {
  const p5 = { metric_code: 'P5', formula: '(form2:c030) / (form2:c010) * 100', value: null, reason_code: 'GROSS_MARGIN_NO_COST_OF_SALES', period: '2026Q3', unit: 'percent' };
  const own = f => f === 'gross_margin' ? { value: 100, mark: 'ok', marks: [], period: TTM } : rowMetric(snapshot, f);
  const got = run({ own }, [p5]).P5;
  assert.equal(got.value, null);
  assert.match(reportRatioReason(got, 'ru'), /Себестоимость продаж не выделена/);
  assert.equal(run({ own }, [{ ...p5, value: 27.6, reason_code: null }]).P5.value, 100);
});

test('an earlier report with a refused balance loses every figure struck on it and keeps the rest', async () => {
  const { refusedBalance } = await import('../frontend/src/lib/metricMarks.js');
  const list = [{ metric_code: 'book_value_per_share', value: 10917.84, period: '2025Q3' }, { metric_code: 'liabilities_to_equity', value: 2.23, period: '2025Q3' },
    { metric_code: 'price_to_book', value: 0.64, period: '2025Q3' }, { metric_code: 'roa', value: 4, period: '2025' }, { metric_code: 'issuer_pe_ttm', value: 6.1, period: '2025Q3' }];
  const got = run({ own: undefined, period: '2025Q3', refused: refusedBalance('2025-09-30') }, list);
  for (const code of ['book_value_per_share', 'liabilities_to_equity', 'price_to_book', 'roa']) {
    assert.equal(got[code].value, null, code);
    assert.match(reportRatioReason(got[code], 'ru'), /Баланс компании не сходится/, code);
  }
  assert.equal(got.issuer_pe_ttm.value, 6.1);
  assert.equal(run({ own: undefined, period: '2025Q3', refused: null }, list).book_value_per_share.value, 10917.84);
});

test('a full year’s own ROE stays when the site’s figures do not load, and goes only with a refused balance', async () => {
  const { refusedBalance } = await import('../frontend/src/lib/metricMarks.js');
  const list = [{ metric_code: 'roe', value: 6.4, period: '2025', unit: 'percent' }];
  assert.equal(run({ own: undefined, awaited: 'failed', period: '2025' }, list).roe.value, 6.4);
  assert.equal(run({ own: undefined, refused: refusedBalance('2025-12-31'), period: '2025' }, list).roe.value, null);
});
