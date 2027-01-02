// The search for a security: by the ticker's beginning, the ticker, the name in any alphabet, the industry.
import { listingMatcher } from "../../../lib/listingSearch.js";
import { tickerInCyrillic } from "../../../lib/nameSearch.js";

const APOSTROPHES = /['’‘`ʻʼ]/;
const folded = (char) => (APOSTROPHES.test(char) ? "" : char.toLowerCase().replace("ё", "е"));
const fold = (text) => [...String(text || "")].map(folded).join("");

function rank(item, query, sounds) {
  const ticker = fold(item.ticker);
  if (ticker.startsWith(query) || tickerInCyrillic(query, ticker)) return 0;
  if (ticker.includes(query)) return 1;
  if (fold(item.name).includes(query) || fold(item.fullName).includes(query) || sounds(item.ticker)) return 2;
  return fold(item.sector_label).includes(query) ? 3 : null;
}

// The keys of the two alphabets: «рьли» is HMKB typed without a look at the keyboard.
const LATIN = "qwertyuiop[]asdfghjkl;'zxcvbnm,.", CYRILLIC = "йцукенгшщзхъфывапролджэячсмитьбю";
export const otherKeys = (text) => [...text.toLowerCase()].map((char) => { const at = LATIN.indexOf(char), back = CYRILLIC.indexOf(char); return at >= 0 ? CYRILLIC[at] : back >= 0 ? LATIN[back] : char; }).join("");

/** { items, recent }: `recent` of the first are the ones opened lately, listed when nothing is asked for. */
export function findSecurities(items, text, recentTickers = []) {
  const query = fold(text.trim());
  if (!query) {
    const recent = recentTickers.map((ticker) => items.find((item) => item.ticker === ticker)).filter(Boolean).slice(0, 3);
    return { items: [...recent, ...items.filter((item) => !recent.includes(item))], recent: recent.length };
  }
  const found = search(items, text, query);
  if (found.length) return { items: found, recent: 0 };
  // Nothing by what was typed: by the same keys of the other alphabet, then.
  const other = otherKeys(text.trim());
  return { items: search(items, other, fold(other)), recent: 0 };
}

function search(items, text, query) {
  // «Хамкорбанк» is Hamkorbank, as in the site's other searches.
  const sounds = listingMatcher(text, items.map(({ ticker, name, fullName }) => ({ ticker, names: [name, fullName].filter(Boolean) })));
  const ranked = items.map((item, index) => ({ item, index, at: rank(item, query, sounds) })).filter(({ at }) => at !== null);
  return ranked.sort((a, b) => a.at - b.at || a.index - b.index).map(({ item }) => item);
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
