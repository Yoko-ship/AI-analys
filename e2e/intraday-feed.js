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
      volume: t.quantity, value: t.quantity * t.price, trades: 1 });
    else {
      bar.high = Math.max(bar.high, t.price); bar.low = Math.min(bar.low, t.price); bar.close = t.price;
      bar.trades += 1; bar.volume += t.quantity; bar.value += t.quantity * t.price;
    }
  }
  return [...bars.values()];
}

/** How many candles a chart draws for `days`: the ones traded in and the quiet ones
 * between them, from 10:00 to 16:00. `openDay` is still trading and ends at its
 * latest trade; `firstDay` has no price before it and starts at its first one. */
export function drawn(trades, size, days, { openDay = null, firstDay = null } = {}) {
  const slots = new Set();
  for (const day of days) {
    const traded = trades.filter(t => t.day === day).map(t => Math.floor(t.minute / size) * size);
    const to = day === openDay ? Math.max(...traded) : 959;
    for (let at = day === firstDay ? Math.min(...traded) : 600; at <= to; at += size) slots.add(`${day}|${at}`);
    for (const at of traded) slots.add(`${day}|${at}`);
  }
  return slots.size;
}

/** The answer where only some days have minutes: the rest come as marked hours. */
export function withHours(minutes, hours, size) {
  const own = new Set(minutes.map(t => t.day));
  return [...rolled(hours.filter(t => !own.has(t.day)), 60).map(bar => (size < 60 ? { ...bar, hourly: true } : bar)),
    ...rolled(minutes, size)].sort((a, b) => a.date.localeCompare(b.date));
}

/** One page of the endpoint: `days` calendar days up to today, or up to the last
 * day traded before `before`; `older` says whether anything is stored earlier. */
export function page(url, today, minutes, hours = []) {
  const ask = new URL(url).searchParams;
  const size = Number(ask.get('interval')), days = Number(ask.get('days')), before = ask.get('before');
  const stored = [...new Set([...minutes, ...hours].map(t => t.day))].sort();
  const end = before ? stored.filter(day => day < before).at(-1) : today;
  if (!end) return { ok: true, interval: size, points: [], from: before, older: false };
  const from = new Date(Date.parse(end) - (days - 1) * 864e5).toISOString().slice(0, 10);
  const kept = list => list.filter(t => t.day >= from && t.day <= end);
  return { ok: true, interval: size, from, older: stored.some(day => day < from), points: withHours(kept(minutes), kept(hours), size) };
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

/** QZSM on 24.12.2026 (Openinfo.uz), from 12:22: a fall, trades that left the price where
 * it was, pauses, a rise. On the days before it the price moves from the first minutes on. */
export function qzsmTrades(day, before = []) {
  const at = (date, list) => list.map(([time, price]) => {
    const [hour, minute] = time.split(':').map(Number);
    return { day: date, minute: hour * 60 + minute, price, quantity: 5 };
  });
  return [...before.flatMap(date => at(date, [['10:00', 1280], ['10:01', 1287], ['15:59', 1288.5]])),
    ...at(day, [['12:22', 1287], ['12:29', 1223.76], ['12:45', 1223.76], ['12:48', 1223.76], ['12:49', 1223.76],
      ['12:54', 1223.76], ['12:57', 1223.76], ['13:00', 1223.76], ['13:01', 1223.76], ['13:05', 1223.76], ['13:45', 1223.02],
      ['14:11', 1284.24], ['14:23', 1223], ['14:30', 1284.24], ['15:17', 1283.44]])];
}

/** How many pixels of the plot (not of its axes) are grey, red and green. */
export const plotColours = chart => chart.evaluate((root) => {
  const near = (r, g, b, to) => Math.abs(r - to[0]) <= 4 && Math.abs(g - to[1]) <= 4 && Math.abs(b - to[2]) <= 4;
  const count = { grey: 0, red: 0, green: 0 };
  for (const canvas of root.querySelectorAll('canvas')) {
    const box = canvas.getBoundingClientRect();
    if (box.width < root.getBoundingClientRect().width / 2 || box.height < 40) continue;
    const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 60) continue;
      const rgb = [data[i], data[i + 1], data[i + 2]];
      if (near(...rgb, [138, 148, 166])) count.grey += 1;
      else if (near(...rgb, [238, 106, 96])) count.red += 1;
      else if (near(...rgb, [47, 197, 132])) count.green += 1;
    }
  }
  return count;
});

/** The volume columns and the price above them, read off the drawn plot in shares of its
 * height: `column` is the median height of a column, `band` the top of the highest one and
 * `price` the lowest pixel of a candle or of its level (both measured from the top). */
export const volumeBand = chart => chart.evaluate((root) => {
  const near = (data, i, to) => data[i + 3] >= 60 && to.every((v, k) => Math.abs(data[i + k] - v) <= 14);
  let read = { column: 0, band: 1, price: 0 };
  for (const canvas of root.querySelectorAll('canvas')) {
    const box = canvas.getBoundingClientRect(), { width, height } = canvas;
    if (box.width < root.getBoundingClientRect().width / 2 || box.height < 40) continue;
    const { data } = canvas.getContext('2d').getImageData(0, 0, width, height);
    const coloured = (x, y) => { const i = (y * width + x) * 4; return near(data, i, [238, 106, 96]) || near(data, i, [47, 197, 132]); };
    const heights = [];
    let price = 0;
    for (let x = 0; x < width; x += 1) {
      let y = height - 1;
      while (y > height - 5 && !coloured(x, y)) y -= 1;     // the edge of a column a pixel high is blended
      if (!coloured(x, y)) y = height - 1;
      while (y >= 0 && (coloured(x, y) || (y > 1 && y < height - 1 && coloured(x, y - 1)))) y -= 1;  // over a blended pixel too
      if (y < height - 1) heights.push(height - 1 - y);
      while (y >= 0 && !coloured(x, y)) y -= 1;
      price = Math.max(price, y + 1);
    }
    if (!price || (read.column && !heights.length)) continue;  // over the plot lies the canvas of the crosshair and the last price
    heights.sort((a, b) => a - b);
    read = { column: (heights[heights.length >> 1] || 0) / height, band: 1 - (heights.at(-1) || 0) / height, price: price / height };
  }
  return read;
});
