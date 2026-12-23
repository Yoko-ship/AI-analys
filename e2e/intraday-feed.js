// The answer of /api/intraday/{ticker}?interval=…, rolled up from one list of
// minutes the way the server does it: buckets on the clock, none for a quiet one.
export function minuteTrades(day, minutes, price = 13200) {
  return minutes.map((minute, i) => ({ day, minute, price: price + (i % 7) * 10, quantity: 1 + (i % 3) }));
}

export function rolled(trades, size, days = null) {
  const kept = days ? trades.filter(t => days.includes(t.day)) : trades;
  const bars = new Map();
  for (const t of kept) {
    const start = Math.floor(t.minute / size) * size;
    const pad = n => String(n).padStart(2, '0');
    const date = `${t.day}T${pad(Math.floor(start / 60))}:${pad(start % 60)}`;
    const bar = bars.get(date);
    if (!bar) bars.set(date, { date, open: t.price, high: t.price, low: t.price, close: t.price,
      volume: t.quantity, value: t.quantity * t.price });
    else {
      bar.high = Math.max(bar.high, t.price); bar.low = Math.min(bar.low, t.price); bar.close = t.price;
      bar.volume += t.quantity; bar.value += t.quantity * t.price;
    }
  }
  return [...bars.values()];
}

/** The answer where only some days have minutes: the rest come as marked hours. */
export function withHours(minutes, hours, size) {
  const own = new Set(minutes.map(t => t.day));
  return [...rolled(hours.filter(t => !own.has(t.day)), 60).map(bar => (size < 60 ? { ...bar, hourly: true } : bar)),
    ...rolled(minutes, size)].sort((a, b) => a.date.localeCompare(b.date));
}

export const every = (step, from = 600, to = 962) => Array.from({ length: Math.ceil((to - from) / step) }, (_, i) => from + i * step);

/** Weekdays up to `last`, oldest first. */
export function weekdays(last, count) {
  const out = [];
  for (let t = Date.parse(`${last}T00:00:00Z`); out.length < count; t -= 864e5) {
    if (![0, 6].includes(new Date(t).getUTCDay())) out.unshift(new Date(t).toISOString().slice(0, 10));
  }
  return out;
}
