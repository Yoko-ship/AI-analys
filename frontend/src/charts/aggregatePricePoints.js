export function aggregateCompanyPricePoints(points, interval) {
  if (interval === "D") return points;
  const buckets = [];
  let current = null;
  for (const point of points) {
    const day = String(point.date || "").slice(0, 10);
    const date = new Date(`${day}T00:00:00Z`);
    if (!day || Number.isNaN(date.getTime())) continue;
    let key;
    if (interval === "W") {
      const monday = new Date(date.getTime() - ((date.getUTCDay() + 6) % 7) * 864e5);
      key = `W:${monday.toISOString().slice(0, 10)}`;
    } else {
      key = `M:${day.slice(0, 7)}`;
    }
    if (!current || current.key !== key) {
      current = {
        key,
        date: point.date,                 // the last day traded in it
        start: point.date,
        open: point.open > 0 ? point.open : point.close,
        high: point.high > 0 ? point.high : point.close,
        low: point.low > 0 ? point.low : point.close,
        close: point.close,
        volume: point.volume || 0,
        turnover: point.turnover || 0,
        change: point.change,
        trades: point.trades ?? null,
      };
      buckets.push(current);
    } else {
      current.date = point.date;
      current.high = Math.max(current.high, point.high > 0 ? point.high : point.close);
      current.low = Math.min(current.low, point.low > 0 ? point.low : point.close);
      current.close = point.close;
      current.volume += point.volume || 0;
      current.turnover += point.turnover || 0;
      current.change = point.change;
      // Known for the whole bucket or not at all.
      current.trades = current.trades != null && point.trades != null ? current.trades + point.trades : null;
    }
  }
  return buckets.map(({ key, ...point }) => point);
}
