export function sectorChangeClass(change) {
  if (change > 0) return 'sector-gain';
  if (change < 0) return 'sector-loss';
  return 'sector-neutral';
}

// The heatmap and sector rankings use the same return for the same eligible rows.
export function sectorReturn(rows) {
  if (!rows.length) return null;
  let turnover = 0;
  let weighted = 0;
  let sum = 0;
  for (const row of rows) {
    const weight = Number.isFinite(row.stockVolume) ? row.stockVolume : 0;
    turnover += weight;
    weighted += row.changePercent * weight;
    sum += row.changePercent;
  }
  return turnover > 0 ? weighted / turnover : sum / rows.length;
}
