export function periodEnd(period) {
  const match = /^(\d{4})(?:Q([1-4]))?$/.exec(String(period));
  if (!match) return null;
  return `${match[1]}-${({1:'03-31',2:'06-30',3:'09-30',4:'12-31'})[match[2] || 4]}`;
}
export function convertSeries(series, rates, currency) {
  if (currency !== 'USD') return series;
  return Object.fromEntries(Object.entries(series || {}).map(([key,row])=>[key,!row.money ? row : {
    ...row,
    unit: row.unit === 'UZS_per_share' ? 'USD_per_share' : 'USD',
    values:Object.fromEntries(Object.entries(row.values || {}).map(([period,value])=>{
      const rate=rates[period]?.per_unit;
      return [period,value != null && Number.isFinite(value) && Number.isFinite(rate) && rate > 0 ? value/rate : null];
    }))
  }]));
}

// A move in the sum this large makes a change in dollars mostly the rate's.
const DEVALUATION_SHARE = 20;

function previousPeriod(period) {
  const match = /^(\d{4})(?:Q([1-4]))?$/.exec(String(period));
  if (!match) return null;
  const year = Number(match[1]), quarter = Number(match[2]);
  if (!quarter) return String(year - 1);
  return quarter === 1 ? `${year - 1}Q4` : `${year}Q${quarter - 1}`;
}

/** Periods whose USD rate moved more than a fifth on the period before:
 *  there a change in dollars is mostly the exchange rate (HMKB 2017). */
export function devaluations(periods, rates) {
  const out = [];
  for (const period of [...(periods || [])].sort()) {
    const previous = previousPeriod(period);
    const from = rates?.[previous]?.per_unit, to = rates?.[period]?.per_unit;
    if (!(from > 0) || !(to > 0)) continue;
    const change = ((to - from) / from) * 100;
    if (Math.abs(change) > DEVALUATION_SHARE) out.push({ period, previous, from, to, change });
  }
  return out;
}
