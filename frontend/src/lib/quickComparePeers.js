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
  // An issuer is as large as all its share classes together: AGMK's
  // preferred class alone (304 bn) made a multi-trillion miner look the size
  // of a 40 bn trading complex.
  const tickers = new Set(all.map((r) => String(r.ticker || "").toUpperCase()));
  const issuerOf = (tk) => (tk.endsWith("P") && tickers.has(tk.slice(0, -1)) ? tk.slice(0, -1) : tk);
  // A class without a market cap leaves its issuer's size unknown (0), not
  // the size of its other class: such an issuer goes last.
  const issuerCap = new Map();
  for (const r of all) {
    const key = issuerOf(String(r.ticker || "").toUpperCase());
    const cap = Number(r.marketCap) > 0 ? Number(r.marketCap) : NaN;
    issuerCap.set(key, (issuerCap.has(key) ? issuerCap.get(key) : 0) + cap);
  }
  const capOf = (r) => issuerCap.get(issuerOf(String(r.ticker || "").toUpperCase())) || 0;   // NaN → 0
  const ownCap = own ? capOf(own) : 0;
  const bySize = ownCap > 0
    ? (a, b) => sizeGap(capOf(a), ownCap) - sizeGap(capOf(b), ownCap)
    : (a, b) => capOf(b) - capOf(a);
  // The issuer's OTHER class first. It is the one comparison whose two lines
  // are supposed to agree, so the days they part are worth seeing.
  const sibling = up.endsWith("P") ? up.slice(0, -1) : `${up}P`;
  // sectorOf answers "other" for a ticker the catalog does not classify — a
  // bucket, not a sector: its members are not each other's peers.
  const mine = sectorOf(up, securitiesMap, null);
  const sameSector = (!mine || mine === "other") ? [] : priced
    .filter((r) => sectorOf(r.ticker, securitiesMap, null) === mine).sort(bySize);
  // A bank or an insurer is no fill-in for a company's page: its balance
  // sheet and income are of another kind.
  const fillIn = [...priced]
    .filter((r) => mine === "finance" || sectorOf(r.ticker, securitiesMap, null) !== "finance")
    .sort(bySize);
  const ordered = [
    ...priced.filter((r) => String(r.ticker || "").toUpperCase() === sibling),
    ...sameSector,
    ...fillIn,
  ];
  const out = [];
  const issuers = new Set([issuerOf(up)]);
  for (const row of ordered) {
    const tk = String(row.ticker || "").toUpperCase();
    if (out.some((x) => String(x.ticker || "").toUpperCase() === tk)) continue;
    // One card per other issuer: its ordinary class when that is priced.
    const issuer = issuerOf(tk);
    if (tk !== sibling && issuers.has(issuer)) continue;
    if (tk !== sibling && tk !== issuer && priced.some((r) => String(r.ticker || "").toUpperCase() === issuer)) continue;
    issuers.add(issuer);
    out.push(row);
    if (out.length >= limit) break;
  }
  return out;
}
