import {EXPENSE_LINES, incomeAmounts, incomeFlow} from './incomeFlow.js';

// The reference table omits some filed lines; they belong before these rows.
const DETAIL_BEFORE = {
  finance_cost: 'interest_expense', lease_expense: 'profit_before_tax', fx_expense: 'profit_before_tax',
  other_finance_cost: 'profit_before_tax', extraordinary_profit: 'profit_before_tax', other_profit_payments: 'net_income',
};

// Lines already included in a total above them.
const PARTS = {
  F2: ['selling_expense', 'admin_expense', 'other_operating_expense', 'interest_income', 'interest_expense',
    'lease_expense', 'fx_expense', 'other_finance_cost'],
  BANK_PL: ['interest_central_bank', 'interest_banks', 'interest_loans_leases', 'fee_income', 'fx_income', 'fee_expense'],
};

export function incomeRows(payload) {
  const rows = (payload?.rows || []).filter(row => row.kind === 'flow');
  for (const detail of payload?.income_flow_rows || []) {
    if (rows.some(row => row.metric_id === detail.metric_id && row.source_form === detail.source_form)) continue;
    const at = rows.findIndex(row => row.metric_id === DETAIL_BEFORE[detail.metric_id]);
    rows.splice(at < 0 ? rows.length : at, 0, detail);
  }
  return rows;
}

const reportingColumns = payload => (payload?.columns || []).filter(column => !['as_of', 'ttm'].includes(column.basis));

/** The interim feed labels its columns by date; name every interval the same way. */
export function periodLabel(column) {
  return column.basis === 'ytd' ? `${column.end.slice(0, 4)} · ${Number(column.end.slice(5, 7))}M` : column.label;
}

/** Round axis values that always include zero. */
export function axisTicks(low, high) {
  const rough = (high - low || 1) / 3, power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].find(factor => factor * power >= rough) * power;
  const first = Math.floor(low / step), count = Math.ceil(high / step) - first;
  return Array.from({length: count + 1}, (_, i) => (first + i) * step);
}

export function incomePeriods(payload) {
  const rows = incomeRows(payload);
  return reportingColumns(payload).filter(column => incomeFlow(rows, column.key));
}

/**
 * A filing whose unexplained gap exceeds every amount in it (placeholder rows,
 * mixed units) supports neither a bridge nor margins. Checked on 274 filed
 * periods: three exceed 100%, the next largest is 78%.
 */
export function contradictsItself({totals, bridges}) {
  const lines = bridges.flat(), largest = items => Math.max(0, ...items.map(item => Math.abs(item.value)));
  return largest(lines.filter(line => line.id === 'difference')) >
    largest([...totals, ...lines.filter(line => line.id !== 'difference')]);
}

/** The interim feed from the year before `column`: the whole history is megabytes. */
export function comparisonUrl(interimUrl, column) {
  const [path, query] = interimUrl.split('?'), params = new URLSearchParams(query);
  params.set('from_year', String(Number(column.end.slice(0, 4)) - 1));
  return `${path}?${params}`;
}

/** The same reporting interval one year earlier, never a merely adjacent column. */
export function comparisonColumn(column, columns) {
  if (!column) return undefined;
  const end = `${Number(column.end.slice(0, 4)) - 1}${column.end.slice(4)}`;
  return (columns || []).find(other => other.basis === column.basis && other.end === end);
}

/** Floating bars: totals stand on zero, adjustments hang between them. */
export function bridgeSteps({totals, bridges}) {
  const steps = [{...totals[0], total: true, start: 0, end: totals[0].value}];
  bridges.forEach((lines, i) => {
    let running = totals[i].value;
    for (const line of lines) {
      steps.push({...line, start: running, end: running + line.value});
      running += line.value;
    }
    const total = totals[i + 1];
    steps.push({...total, total: true, start: 0, end: total.value});
  });
  return steps;
}

export function comparisonRows(payload, period, previousPayload, previousPeriod) {
  const rows = incomeRows(payload), filed = incomeAmounts(rows, period);
  if (!filed) return [];
  const earlier = previousPeriod ? incomeAmounts(incomeRows(previousPayload), previousPeriod) : null;
  const before = earlier?.form === filed.form ? earlier.amounts : new Map();
  const totals = new Set(filed.definition.map(([id]) => id));
  const seen = new Set(), result = [];
  for (const row of rows) {
    const id = row.metric_id;
    if (row.source_form !== filed.form || seen.has(id)) continue;
    seen.add(id);
    const now = filed.amounts.get(id), then = before.get(id);
    const shown = line => line ? (EXPENSE_LINES.has(id) ? -line.value : line.value) || 0 : null;
    const current = shown(now), previous = shown(then);
    if (!current && !previous) continue;
    result.push({id, label: row.label, current, previous, total: totals.has(id), expense: EXPENSE_LINES.has(id), part: Boolean(PARTS[filed.form]?.includes(id)),
      // A percentage from a zero or negative base would mislead.
      change: current != null && previous > 0 ? (current / previous - 1) * 100 : null,
      flagged: [now, then].some(line => line && line.quality !== 'valid')});
  }
  return result;
}

// A bank's net margin is struck on its total income, which the server reads
// by the one definition (financial_columns/bank_income.py) into a DERIVED row.
const MARGINS = {
  BANK_PL: {
    net_interest_before_ecl: value => [value('net_interest_before_ecl'), value('interest_income')],
    net_income: (value, sales, struck) => [value('net_income'), struck('total_income')],
  },
  default: {
    // Without a separate cost of sales a gross margin would read as 100%.
    gross_profit: (value, sales) => [value('cost_of_sales') || value('insurance_cost') ? value('gross_profit') : null, sales],
    operating_income: (value, sales) => [value('operating_income'), sales],
    net_income: (value, sales) => [value('net_income'), sales],
  },
};
const usable = cell => cell && ['valid', 'warn'].includes(cell.quality) && cell.value != null && cell.value !== '';

/** A server-struck total (source_form DERIVED) of one period. */
const struckValue = (rows, metric, period) => {
  const cell = rows.find(row => row.source_form === 'DERIVED' && row.metric_id === metric)?.cells?.[period];
  return usable(cell) && Number.isFinite(Number(cell.value)) ? Number(cell.value) : null;
};

export function marginSeries(payload) {
  const rows = incomeRows(payload), slots = [];
  for (const column of reportingColumns(payload)) {
    const year = Number(column.end.slice(0, 4)), last = slots.at(-1);
    if (column.basis === 'annual' && last?.basis === 'annual') {
      for (let gap = last.year + 1; gap < year; gap++) slots.push({key: `gap-${gap}`, label: String(gap), basis: 'annual', year: gap});
    }
    slots.push({key: column.key, label: periodLabel(column), basis: column.basis, year});
  }
  const filed = slots.map(slot => {
    const flow = incomeFlow(rows, slot.key);
    return flow && !contradictsItself(flow) ? incomeAmounts(rows, slot.key) : null;
  });
  const form = filed.findLast(Boolean)?.form;
  const formulas = MARGINS[form] || MARGINS.default;
  const lines = Object.entries(formulas).map(([id, formula]) => ({id, values: filed.map((item, index) => {
    if (!item || item.form !== form) return null;
    const value = key => {
      const line = item.amounts.get(key);
      return line && ['valid', 'warn'].includes(line.quality) ? line.value : null;
    };
    const struck = key => struckValue(rows, key, slots[index].key);
    const [part, whole] = formula(value, value(item.definition[0][0]), struck);
    return part != null && whole > 0 ? part / whole * 100 : null;
  })})).filter(line => line.values.some(value => value != null));
  return {form, slots, lines};
}
