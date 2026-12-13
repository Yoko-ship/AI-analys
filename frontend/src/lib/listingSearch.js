import { industryOf } from "./companyIndustries.js";
import { matchesSecurity } from "./nameSearch.js";

/** Search over a list of securities. The feed may name an issuer's share classes
 * differently («O'zbekneftgaz» and «O'zbekiston neftgaz»), and only one of them may be
 * on the list, so each is found by every name of its issuer: its own, the other
 * class's, and the one in the industry register. Codes stay with their security. */
export function listingMatcher(query, listings) {
  if (!String(query ?? "").trim()) return () => true;
  const issuerOf = (ticker) => industryOf(ticker)?.issuer_id || ticker;
  const names = new Map();
  for (const { ticker, names: own = [] } of listings) {
    const issuer = issuerOf(ticker);
    if (!names.has(issuer)) names.set(issuer, new Set([industryOf(ticker)?.name]));
    own.forEach((name) => names.get(issuer).add(name));
  }
  const found = new Set();
  for (const { ticker, isin } of listings) {
    if (matchesSecurity(query, [ticker, isin], [...names.get(issuerOf(ticker))].filter(Boolean))) found.add(ticker);
  }
  return (ticker) => found.has(ticker);
}
