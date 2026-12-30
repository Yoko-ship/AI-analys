// The search for a security: by the ticker's beginning, the ticker, the name, the industry.
const APOSTROPHES = /['’‘`ʻʼ]/;
const folded = (char) => (APOSTROPHES.test(char) ? "" : char.toLowerCase().replace("ё", "е"));
const fold = (text) => [...String(text || "")].map(folded).join("");

function rank(item, query) {
  const ticker = fold(item.ticker);
  if (ticker.startsWith(query)) return 0;
  if (ticker.includes(query)) return 1;
  if (fold(item.name).includes(query)) return 2;
  return fold(item.sector_label).includes(query) ? 3 : null;
}

/** { items, recent }: `recent` of the first are the ones opened lately, listed when nothing is asked for. */
export function findSecurities(items, text, recentTickers = []) {
  const query = fold(text.trim());
  if (!query) {
    const recent = recentTickers.map((ticker) => items.find((item) => item.ticker === ticker)).filter(Boolean).slice(0, 3);
    return { items: [...recent, ...items.filter((item) => !recent.includes(item))], recent: recent.length };
  }
  const ranked = items.map((item, index) => ({ item, index, at: rank(item, query) })).filter(({ at }) => at !== null);
  return { items: ranked.sort((a, b) => a.at - b.at || a.index - b.index).map(({ item }) => item), recent: 0 };
}

/** [before, matched, after], for marking what matched. */
export function matchParts(text, query) {
  const wanted = fold(query.trim()), chars = [...String(text || "")];
  if (!wanted) return [chars.join(""), "", ""];
  const places = chars.flatMap((char, index) => [...folded(char)].map(() => index));
  const at = fold(text).indexOf(wanted);
  if (at < 0) return [chars.join(""), "", ""];
  const from = places[at], to = places[at + wanted.length - 1] + 1;
  return [chars.slice(0, from).join(""), chars.slice(from, to).join(""), chars.slice(to).join("")];
}
