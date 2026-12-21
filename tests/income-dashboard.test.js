import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {incomeFlow} from '../frontend/src/features/company/incomeFlow.js';
import {axisTicks, bridgeSteps, comparisonColumn, comparisonRows, comparisonUrl, contradictsItself, incomeRows, incomePeriods, marginSeries, periodLabel} from '../frontend/src/features/company/incomeDashboard.js';

const load = name => JSON.parse(readFileSync(new URL(`../e2e/fixtures/${name}-income-dashboard.json`, import.meta.url), 'utf8'));
const qzsm = load('qzsm'), agba = load('agba');
const column = (payload, key) => payload.columns.find(c => c.key === key);

test('QZSM bridge runs from filed revenue to filed net profit and keeps the filing’s discrepancy visible', () => {
  const steps = bridgeSteps(incomeFlow(incomeRows(qzsm.annual), '2026-09-30'));
  assert.equal(steps[0].id, 'revenue');
  assert.equal(steps[0].value, 682158199);
  assert.equal(steps.at(-1).id, 'net_income');
  assert.equal(steps.at(-1).value, 4691715);
  assert.equal(steps.find(s => s.id === 'cost_of_sales').start, 682158199);
  assert.equal(steps.find(s => s.id === 'cost_of_sales').end, 200920431);
  assert.equal(steps.find(s => s.id === 'difference').value, -1711847);
  // Every deduction ends exactly where the next bar starts.
  let running = 0;
  for (const step of steps) {
    if (step.total) { assert.equal(step.start, 0); assert.ok(running === 0 || Math.abs(running - step.end) < 1); }
    else assert.ok(Math.abs(step.start - running) < 1);
    running = step.end;
  }
});

test('AGBA provisions filed with a minus sign stay a deduction when the filed subtotal proves it', () => {
  const flow = incomeFlow(incomeRows(agba.annual), '2026-09-30');
  const lines = flow.bridges.flat();
  assert.equal(lines.find(l => l.id === 'credit_loss_expense').value, -6347926764);
  assert.equal(lines.some(l => l.id === 'difference' && Math.abs(l.value) > 1e6), false);
});

test('a sign is never guessed when the filed subtotal does not prove it', () => {
  const rows = [['interest_income', 100], ['interest_expense', 40], ['net_interest_before_ecl', 60],
    ['credit_loss_expense', -10], ['net_interest_after_ecl', 70], ['net_income', 70]]
    .map(([metric_id, value]) => ({metric_id, kind: 'flow', unit: 'UZS_thousand', source_form: 'BANK_PL', label: metric_id, cells: {p: {value, quality: 'valid'}}}));
  // 60 + 10 = 70: a genuine recovery.
  assert.equal(incomeFlow(rows, 'p').bridges.flat().find(l => l.id === 'credit_loss_expense').value, 10);
  rows[4].cells.p.value = 55; // neither sign reconciles
  const lines = incomeFlow(rows, 'p').bridges.flat();
  assert.equal(lines.find(l => l.id === 'credit_loss_expense').value, 10);
  assert.ok(lines.some(l => l.id === 'difference'));
});

test('periods compare only with the same reporting interval one year earlier', () => {
  const ytd = column(qzsm.annual, '2026-09-30');
  assert.equal(comparisonColumn(ytd, qzsm.annual.columns), undefined);
  assert.equal(comparisonColumn(ytd, qzsm.interim.columns).key, '2025-09-30');
  // 2024 was never filed, so 2025 must not borrow 2023 or a year-to-date column.
  assert.equal(comparisonColumn(column(qzsm.annual, '2025'), [...qzsm.annual.columns, ...qzsm.interim.columns]), undefined);
  assert.equal(comparisonColumn(column(qzsm.annual, '2023'), qzsm.annual.columns).key, '2022');
  assert.deepEqual(incomePeriods(qzsm.annual).map(c => c.key), ['2021', '2022', '2023', '2026-09-30']); // the 2025 income statement is not loaded
});

test('QZSM comparison shows expenses as positive amounts, filed order and changes only from a positive base', () => {
  const rows = comparisonRows(qzsm.annual, '2026-09-30', qzsm.interim, '2025-09-30');
  const row = id => rows.find(r => r.id === id);
  assert.equal(row('revenue').current, 682158199);
  assert.equal(row('revenue').previous, 1114957419);
  assert.ok(Math.abs(row('revenue').change - -38.8175) < .001);
  assert.equal(row('cost_of_sales').current, 481237768);
  assert.ok(row('cost_of_sales').change < -39 && row('cost_of_sales').change > -40);
  assert.equal(row('net_income').previous, -16045148);
  assert.equal(row('net_income').change, null);
  assert.equal(row('net_income').flagged, true);
  const order = rows.map(r => r.id);
  assert.ok(order.indexOf('finance_income') < order.indexOf('finance_cost'));
  assert.ok(order.indexOf('finance_cost') < order.indexOf('interest_expense'));
  assert.ok(order.indexOf('fx_expense') < order.indexOf('profit_before_tax'));
  assert.equal(order.at(-1), 'net_income');
  // Lines that are zero in both periods add nothing.
  assert.equal(order.includes('lease_expense'), false);
});

test('a bank interim form without a prior-year column leaves the comparison empty', () => {
  const rows = comparisonRows(agba.annual, '2026-09-30', agba.interim, '2025-09-30');
  assert.ok(rows.length > 5);
  assert.ok(rows.every(r => r.previous === null && r.change === null));
  assert.equal(rows.find(r => r.id === 'credit_loss_expense').current, 6347926764);
});

test('margins leave gaps for missing years and withhold figures that failed verification', () => {
  const {slots, lines} = marginSeries(qzsm.annual);
  assert.deepEqual(slots.map(s => s.label), ['2021', '2022', '2023', '2024', '2025', '2026 · 9M']);
  const line = id => lines.find(l => l.id === id).values;
  assert.equal(line('gross_profit')[3], null);
  assert.ok(Math.abs(line('gross_profit')[5] - 200920431 / 682158199 * 100) < 1e-9);
  assert.equal(line('net_income')[5], null); // blocked by SOURCE_NET_PROFIT_MISMATCH
  const bank = marginSeries(agba.annual).lines.map(l => l.id);
  assert.deepEqual(bank, ['net_interest_before_ecl', 'net_income']);
});

test('gross margin is withheld when the filing has no separate cost of sales', () => {
  const payload = structuredClone(qzsm.annual);
  const gross = () => { const {lines, slots} = marginSeries(payload); return lines.find(l => l.id === 'gross_profit').values[slots.findIndex(s => s.label === '2023')]; };
  assert.ok(gross() > 0);
  payload.rows.find(r => r.metric_id === 'cost_of_sales').cells['2023'] = {value: '0', quality: 'valid'};
  assert.equal(gross(), null);
});

test('interim periods are named by year and months, and axis values are round', () => {
  assert.equal(periodLabel(column(qzsm.interim, '2025-09-30')), '2025 · 9M');
  assert.equal(periodLabel(column(qzsm.annual, '2023')), '2023');
  assert.deepEqual(axisTicks(0, 45), [0, 20, 40, 60]);
  assert.deepEqual(axisTicks(-30, 12), [-40, -20, 0, 20]);
  assert.ok(axisTicks(0, 0).includes(0));
});

test('SQBN 2024 placeholder rows give no margins while an ordinary discrepancy still does', () => {
  // Openinfo annual bank report 362 holds row numbers instead of amounts.
  const filed = {interest_income: 1, interest_expense: 13, net_interest_before_ecl: 14, credit_loss_expense: 15, net_interest_after_ecl: 16, noninterest_income: 0, net_income: 13};
  const good = {interest_income: 10798148130, interest_expense: 7409545507, net_interest_before_ecl: 3388602623, noninterest_income: 7030153839, net_income: 1880069362};
  const rows = Object.keys(filed).map(id => ({metric_id: id, kind: 'flow', unit: 'UZS_thousand', source_form: 'BANK_PL', label: id, cells: {
    2024: {value: filed[id], quality: 'valid'}, 2025: {value: good[id] ?? null, quality: 'valid'}}}));
  const payload = {rows, columns: ['2024', '2025'].map(key => ({key, label: key, basis: 'annual', end: `${key}-12-31`}))};
  assert.equal(contradictsItself(incomeFlow(incomeRows(payload), '2024')), true);
  assert.equal(contradictsItself(incomeFlow(incomeRows(payload), '2025')), false);
  assert.equal(contradictsItself(incomeFlow(incomeRows(qzsm.annual), '2026-09-30')), false);
  for (const line of marginSeries(payload).lines) {
    assert.equal(line.values[0], null);
    assert.ok(line.values[1] > 0 && line.values[1] < 100);
  }
});

test('the year-ago comparison asks for the years it compares, not the whole history', () => {
  const url = comparisonUrl('/api/company/QZSM/financials/columns?form=NSBU&freq=interim&from_year=2015', {end: '2026-09-30'});
  const [path, query] = url.split('?'), params = new URLSearchParams(query);
  assert.equal(path, '/api/company/QZSM/financials/columns');
  assert.equal(params.get('from_year'), '2025');
  assert.equal(params.get('freq'), 'interim');
  assert.equal(params.get('form'), 'NSBU');
});

test('a bank net margin divides by the total income the server strikes, never by gross 1л + 4е', () => {
  // HMKB 2024: 4е of 7 587 bn held 6 155 bn of gross currency gains, so
  // 1л + 4е overstated its income by 5 497 bn. The server strikes total income
  // by the one definition (financial_columns/bank_income.py) into a DERIVED
  // row; the chart divides by it and has no formula of its own.
  const payload = structuredClone(agba.annual), key = '2025';
  const filed = id => Number(payload.rows.find(r => r.source_form === 'BANK_PL' && r.metric_id === id).cells[key].value);
  const struck = filed('interest_income') + filed('noninterest_income') - 1234567890;
  payload.income_flow_rows = [{id: 'DERIVED:total_income', metric_id: 'total_income', kind: 'flow', unit: 'UZS_thousand',
    source_form: 'DERIVED', label: 'Total income', cells: {[key]: {value: String(struck), quality: 'valid'}}}];
  const margin = data => {
    const {slots, lines} = marginSeries(data);
    return lines.find(l => l.id === 'net_income')?.values[slots.findIndex(s => s.key === key)] ?? null;
  };
  assert.ok(Math.abs(margin(payload) - filed('net_income') / struck * 100) < 1e-9);
  // Without the server's total there is no margin, not a gross one.
  assert.equal(margin({...payload, income_flow_rows: []}), null);
});
