import { sectorOf } from "./sectors.js";

// How far apart two issuers are in size: the ratio of their market caps, on a
// log scale, so 40 bn beside 60 bn is as close as 4 trn beside 6 trn.
function sizeGap(a, b) {
  const x = Number(a) || 0, y = Number(b) || 0;
  if (x <= 0 || y <= 0) return Infinity;
  return Math.abs(Math.log(x / y));
}

// Which securities the strip offers. Pure and module-level: the page fetches a
// stored series for exactly these tickers, and computing the list twice would
// let the fetch ask for one set while the strip drew another.
/** «Быстрое сравнение» peers: the issuer's other share class, then the same
 *  industry, then anyone — each group nearest in size first (ТЗ v2 §10).
 *  Topping up with the market's largest names put banks and O'ztransgaz
 *  beside a trading complex; a reader compares like with like. */
export function quickComparePeers({ ticker, rows, securitiesMap, limit = 8 }) {
  const up = String(ticker || "").toUpperCase();
  const all = Array.isArray(rows) ? rows : [];
  const own = all.find((r) => String(r.ticker || "").toUpperCase() === up);
  const priced = all.filter(
    (r) => Number.isFinite(r.lastPrice) && r.lastPrice > 0
      && String(r.ticker || "").toUpperCase() !== up,
  );
  const bySize = own?.marketCap > 0
    ? (a, b) => sizeGap(a.marketCap, own.marketCap) - sizeGap(b.marketCap, own.marketCap)
    : (a, b) => (b.marketCap || 0) - (a.marketCap || 0);
  // The issuer's OTHER class first. It is the one comparison whose two lines
  // are supposed to agree, so the days they part are worth seeing.
  const sibling = up.endsWith("P") ? up.slice(0, -1) : `${up}P`;
  // sectorOf answers "other" for a ticker the catalog does not classify — a
  // bucket, not a sector: its members are not each other's peers.
  const mine = sectorOf(up, securitiesMap, null);
  const sameSector = (!mine || mine === "other") ? [] : priced
    .filter((r) => sectorOf(r.ticker, securitiesMap, null) === mine).sort(bySize);
  const ordered = [
    ...priced.filter((r) => String(r.ticker || "").toUpperCase() === sibling),
    ...sameSector,
    ...[...priced].sort(bySize),
  ];
  const out = [];
  for (const row of ordered) {
    const tk = String(row.ticker || "").toUpperCase();
    if (out.some((x) => String(x.ticker || "").toUpperCase() === tk)) continue;
    out.push(row);
    if (out.length >= limit) break;
  }
  return out;
}
