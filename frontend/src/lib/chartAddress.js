// The address of the extended chart: what it carries, a link opens (app/routing).
export function chartAddress(ticker, { range, from, to, type, interval, indicators = [], compare = [] }) {
  const query = new URLSearchParams();
  if (from && to) { query.set("from", from); query.set("to", to); } else query.set("range", range || "auto");
  query.set("type", type);
  query.set("iv", interval);
  if (indicators.length) query.set("ind", indicators.join(","));
  if (compare.length) query.set("cmp", compare.join(","));
  return `/chart/${encodeURIComponent(String(ticker).toUpperCase())}?${query}`;
}
