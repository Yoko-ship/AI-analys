// One rule for finding a company by name, shared by every list that has a search box.
// The exchange writes names in Uzbek Latin («O'zbektelekom»); readers type them in
// Russian, in Uzbek Cyrillic, without the apostrophe, or the way the company brands
// itself («Uzbektelecom»). All of those are brought to one spelling before comparing.

const CYRILLIC = {
  а: "a", б: "b", в: "v", г: "g", ғ: "g", д: "d", е: "e", ё: "yo", ж: "j", з: "z", и: "i", й: "y",
  к: "k", қ: "k", л: "l", м: "m", н: "n", о: "o", ў: "o'", п: "p", р: "r", с: "s", т: "t", у: "u",
  ф: "f", х: "h", ҳ: "h", ц: "ts", ч: "ch", ш: "sh", щ: "sh", ъ: "", ы: "i", ь: "", э: "e", ю: "yu", я: "ya",
};
// The feed mixes alphabets inside one word: «Аksiyadorlik» opens with a Cyrillic А.
// In a mostly Latin word such a letter is the Latin one it looks like.
const LOOKALIKE = { а: "a", в: "b", е: "e", к: "k", м: "m", н: "h", о: "o", р: "p", с: "c", т: "t", у: "y", х: "x" };
// Words whose Russian or English form is not a letter-for-letter reading of the Uzbek one.
const OTHER_FORMS = [["fergana", "fargona"], ["horezm", "horazm"], ["kokand", "kukon"], ["urgench", "urganch"],
  ["djizak", "jizah"], ["termez", "termiz"], ["andijan", "andijon"], ["trust", "trast"]];
// The legal form says nothing about which company is meant, and each alphabet has its own.
const LEGAL_FORMS = new Set(["ао", "оао", "зао", "пао", "ооо", "акб", "чакб", "аж", "атб", "хатб", "ак", "мчж",
  "aj", "oaj", "atb", "xatb", "ak", "mchj", "ao", "oao", "akb", "jsc", "jscb", "llc"]);
const SHORTEST = 3;   // two letters by sound would match half the board
const LOOSE_FROM = 5; // vowels are folded together only in words long enough to stay distinctive

function oneAlphabet(word) {
  const cyrillic = (word.match(/[а-яёўқғҳ]/g) || []).length;
  if (!cyrillic) return word;
  const latin = (word.match(/[a-z]/g) || []).length;
  const map = latin > cyrillic ? LOOKALIKE : CYRILLIC;
  return [...word].map((letter) => map[letter] ?? CYRILLIC[letter] ?? letter).join("");
}

function splitWords(text) {
  return String(text ?? "").toLowerCase().replace(/[‘’ʻʼ`´′]/g, "'")
    .split(/[^a-zа-яёўқғҳ0-9']+/).filter((word) => /[^']/.test(word));
}

// The ways one word may be read. Comparing like with like keeps each loosening
// separate, so that they do not add up to matching everything.
function readings(word) {
  let base = oneAlphabet(word);
  for (const [other, uzbek] of OTHER_FORMS) base = base.replace(other, uzbek);
  base = base
    .replace(/g'/g, "g").replace(/kh|x/g, "h").replace(/ts|c(?=[eiy])/g, "s")
    .replace(/q/g, "k").replace(/zh|dj/g, "j").replace(/w/g, "v").replace(/au/g, "av")
    .replace(/y/g, "i").replace(/nefte/g, "neft").replace(/(finan)se$/, "$1s");
  const tidy = (value) => value.replace(/'/g, "").replace(/(.)\1+/g, "$1");
  const hard = base.replace(/c(?!h)/g, "k");
  // Uzbek oʻ is У in Russian («Узбектелеком») and a bare o when the apostrophe is dropped.
  const u = tidy(hard.replace(/o'/g, "u"));
  return {
    strict: [u, tidy(hard), tidy(base.replace(/c(?!h)/g, "s"))],
    // Uzbek o is often А in Russian (Toshkent — Ташкент), and the feed itself
    // writes «O'ZTEMIRYOL» with one oʻ marked and the other not.
    loose: [u.replace(/o/g, "a"), u.replace(/u/g, "o")],
  };
}

const known = new Map();
function nameReadings(name) {
  if (!known.has(name)) {
    if (known.size > 5000) known.clear();
    const words = splitWords(name).map(readings);
    // Per reading: the words, and the name run together from each word on, so that
    // «Универсалбанк» finds "Universal bank".
    const index = (kind, i) => {
      const own = words.map((word) => word[kind][i]);
      return own.map((word, at) => ({ word, rest: own.slice(at).join("") }));
    };
    known.set(name, { strict: [0, 1, 2].map((i) => index("strict", i)), loose: [0, 1].map((i) => index("loose", i)) });
  }
  return known.get(name);
}

const heard = (wanted, words) => words.some(({ word, rest }) =>
  (wanted.length >= SHORTEST && word.includes(wanted)) || rest.startsWith(wanted));
// With vowels folded, only the start of a word is distinctive: «vARIANt» is not Orion.
const heardLoosely = (wanted, words) => wanted.length >= LOOSE_FROM && words.some(({ rest }) => rest.startsWith(wanted));

function queryWords(text) {
  const words = splitWords(text);
  const telling = words.filter((word) => !LEGAL_FORMS.has(word));
  return (telling.length ? telling : words).map(readings);
}

// The Latin letters of a ticker that a reader may mean by a Cyrillic one: К in «КВТС»
// is K, in «ЦБСК» too, and in «КЗСМ» it is the Q of QZSM.
const TICKER_LETTERS = {
  а: "a", б: "b", в: "vw", г: "g", ғ: "g", д: "d", е: "e", э: "e", ж: "j", з: "z", и: "i", й: "yi", ы: "yi",
  к: "kcq", қ: "kcq", л: "l", м: "m", н: "n", о: "o", ў: "uo", п: "p", р: "r", с: "sc", т: "t", у: "u",
  ф: "f", х: "hx", ҳ: "h", ц: "c",
};
// An ISIN stands among the codes too, and every one here begins with UZ.
const ISIN = /^[a-z]{2}[a-z0-9]{9}\d$/;

/** Whether the text is the ticker's beginning typed in Cyrillic: «АЛКБ» is ALKB, and ALKBP begins so. */
export function tickerInCyrillic(query, ticker) {
  const typed = [...String(query ?? "").trim().toLowerCase()], code = String(ticker ?? "").toLowerCase();
  if (typed.length < 2 || typed.length > code.length || ISIN.test(code)) return false;
  return typed.some((letter) => TICKER_LETTERS[letter])
    && typed.every((letter, i) => (TICKER_LETTERS[letter] ?? letter).includes(code[i]));
}

/** Codes (ticker, ISIN) match as written, and a ticker also typed in Cyrillic, from its
 * beginning; names match by sound too, word by word. */
export function matchesSecurity(query, codes, names) {
  const typed = String(query ?? "").trim().toLowerCase();
  if (!typed) return true;
  if ([...codes, ...names].some((value) => String(value ?? "").toLowerCase().includes(typed))) return true;
  if (codes.some((code) => tickerInCyrillic(typed, code))) return true;
  const wanted = queryWords(typed);
  if (!wanted.some((word) => word.strict[0].length >= SHORTEST)) return false;
  return names.some((name) => {
    if (!name) return false;
    const own = nameReadings(name);
    return wanted.every((word) => word.strict.some((w, i) => heard(w, own.strict[i]))
      || word.loose.some((w, i) => heardLoosely(w, own.loose[i])));
  });
}
