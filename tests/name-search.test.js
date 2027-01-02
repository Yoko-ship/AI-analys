import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { matchesSecurity } from "../frontend/src/lib/nameSearch.js";

// Every share on the exchange's board with its name exactly as the feed spells it
// (06.11.2026): straight and curly apostrophes, stray brackets, mixed alphabets.
const BOARD = JSON.parse(fs.readFileSync(new URL("./fixtures/board-names.json", import.meta.url), "utf8"));
const found = (query) => Object.keys(BOARD).filter((ticker) => matchesSecurity(query, [ticker, `UZ70${ticker}`], [BOARD[ticker]]));

test("a company is found however its name is spelled", () => {
  for (const [ticker, queries] of Object.entries({
    UZTL: ["O'zbektelekom", "O‘zbektelekom", "Oʻzbektelekom", "ozbektelekom", "Uzbektelecom", "узбектелеком", "Ўзбектелеком", " UZBEKTELEKOM ", "АО Узбектелеком", "uzbek telecom"],
    HMKB: ["Хамкорбанк", "Ҳамкорбанк", "hamkor bank", "хамкор"],
    UZNG: ["Узбекнефтегаз", "uzbekneftegaz"],
    UZMK: ["Узметкомбинат"],
    UZMT: ["узавто моторс", "uzavto", "моторс узавто"],
    KVTS: ["кварц", "kvarts"],
    QZSM: ["Кызылкумцемент", "Qizilqumcement"],
    BECM: ["Бекабадцемент"],
    TKDM: ["Ташкент"],
    AGMK: ["Алмалык"],
    KFSK: ["Кафолат", "Кафолат сугурта"],
    KASU: ["капитал сугурта", "kapital sug'urta"],
    OCBK: ["октобанк"],
    ALKB: ["алокабанк", "aksiyadorlik tijorat"],
    IPKY: ["Ипак Йули", "ipak yoli", "Ipak Yo'li Bank", "Ипак Йули Банк"],
    INFB: ["Инвест финанс банк", "invest finans"],
    ORFI: ["Orient Finance", "ориент финанс"],
    AGBA: ["Агробанк", "АКБ Агробанк"],
    BIOK: ["биокимё"],
    FRAZ: ["Ферганаазот", "Фаргонаазот", "фергана"],
    UTYK: ["Узтемирйулконтейнер"],
    TRSB: ["Trustbank", "Trust bank", "Трастбанк"],
  })) for (const query of queries) assert.ok(found(query).includes(ticker), `${query} must find ${ticker}, found ${found(query)}`);
  assert.ok(matchesSecurity("ТБС Банк", ["TBCB1"], ["TBC Bank"]));
});

// Letter for letter, the way a reader writes an Uzbek name in Cyrillic.
const PAIRS = { ce: "це", "o'": "ў", "g'": "ғ", sh: "ш", ch: "ч", yo: "ё", yu: "ю", ya: "я", ye: "е", a: "а", b: "б", c: "к", d: "д", e: "е", f: "ф",
  g: "г", h: "ҳ", i: "и", j: "ж", k: "к", l: "л", m: "м", n: "н", o: "о", p: "п", q: "қ", r: "р", s: "с", t: "т", u: "у", v: "в", x: "х", y: "й", z: "з" };
const cyrillic = (word) => word.toLowerCase().replace(/[‘’ʻ]/g, "'").replace(/ce|o'|g'|sh|ch|yo(?!')|yu|ya|ye|[a-z]/g, (part) => PAIRS[part]).replace(/'/g, "");
const russian = (word) => cyrillic(word).replace(/ў/g, "у").replace(/ғ/g, "г").replace(/қ/g, "к").replace(/ҳ/g, "х");

test("every Latin name on the board is found by its own words in Cyrillic", () => {
  let checked = 0;
  for (const [ticker, name] of Object.entries(BOARD)) {
    // Names already in Cyrillic, and words mixing both alphabets, are not transliterated again.
    const words = name.split(/[^\p{L}'‘’ʻ]+/u).filter((word) => word.length > 3 && /^[a-z'‘’ʻ]+$/i.test(word));
    for (const spell of [cyrillic, russian]) for (const query of [...words, words.join(" ")]) {
      if (!query) continue;
      checked += 1;
      assert.ok(found(spell(query)).includes(ticker), `${spell(query)} must find ${ticker} ${name}`);
    }
  }
  assert.ok(checked > 400, `${checked}`);
});

test("a looser spelling does not bring in other companies", () => {
  const exact = {
    Хамкорбанк: ["HMKB", "HMKBP"], узбектелеком: ["UZTL", "UZTLP"], Агробанк: ["AGBA", "AGBAP"],
    Узтрансгаз: ["UTGA", "UTGAP"], трансгаз: ["TGMQ", "UTGA", "UTGAP"], турон: ["TNBN", "TNBNP"],
    Кафолат: ["KFSK", "KFSKP"], "Orient Finance": ["ORFI", "ORFIP"], кварц: ["KVTS"], тенге: ["TGBK"],
    "Ипак Йули Банк": ["IPKY", "IPKYP"], Ташкент: ["TKDM", "TKDMP"], Бухара: ["BNGP", "BNGPP"],
    фергана: ["FRAZ", "FRAZP"], "Узбектелеком банк": [], несуществующая: [], "АО": [],
  };
  for (const [query, tickers] of Object.entries(exact)) assert.deepEqual(found(query).sort(), tickers, query);
});

// 02.01.2027: «АЛКБ» found nothing on the board while «ALKB» found both share classes.
test("a ticker is found typed in Cyrillic, from its second letter on", () => {
  const exact = {
    АЛКБ: ["ALKB", "ALKBP"], алкб: ["ALKB", "ALKBP"], " Алкб ": ["ALKB", "ALKBP"], АЛКБП: ["ALKBP"], ХМКБ: ["HMKB", "HMKBP"], ҲМКБ: ["HMKB", "HMKBP"],
    УЗМК: ["UZMK", "UZMKP"], КВТС: ["KVTS"], ИПТБ: ["IPTB", "IPTBP"], ЦБСК: ["CBSK"], СБСК: ["CBSK"],
    // Both alphabets in one word: the letters that look alike are typed in either.
    "АLКB": ["ALKB", "ALKBP"],
  };
  for (const [query, tickers] of Object.entries(exact)) assert.deepEqual(found(query).sort(), tickers, query);
  assert.ok(found("ал").includes("ALKB"));
});

test("every ticker on the board is found in Cyrillic and brings in no other company", () => {
  const letters = { ...PAIRS, c: "с", h: "х", q: "к", w: "в" };
  const issuer = (ticker) => (ticker.length > 4 ? ticker.replace(/P$/, "") : ticker);
  for (const ticker of Object.keys(BOARD)) {
    const query = [...ticker.toLowerCase()].map((letter) => letters[letter] ?? letter).join("");
    assert.ok(found(query).includes(ticker), `${query} must find ${ticker}`);
    // Names are left out: «метк» is METQ by ticker and O'zMETKombinat by name, rightly both.
    const byTicker = Object.keys(BOARD).filter((other) => matchesSecurity(query, [other], []));
    assert.deepEqual(byTicker.filter((other) => issuer(other) !== issuer(ticker)), [], `${query} is ${ticker} alone`);
  }
});

test("an ISIN is not read as a ticker: every one of them begins with UZ", () => {
  assert.equal(matchesSecurity("уз", ["HMKB", "UZ7011340005"], ["Hamkorbank"]), false);
  assert.equal(matchesSecurity("уз", ["UZTL", "UZ7011340005"], ["Hamkorbank"]), true);
});

test("a ticker in Cyrillic is read from its beginning, and short or empty queries are not loosened", () => {
  assert.deepEqual(found("uztl"), ["UZTL", "UZTLP"]);
  assert.deepEqual(found("UZ70HMKBP"), ["HMKBP"]);
  assert.deepEqual(found("озтл"), []);
  assert.deepEqual(found("ку"), []);
  assert.deepEqual(found("лкб"), []);
  assert.deepEqual(found("банк алкб"), []);
  assert.equal(matchesSecurity("а", ["ALKB"], ["Boshqa"]), false);
  assert.equal(found("").length, Object.keys(BOARD).length);
  assert.deepEqual(found("—"), []);
  // Loose vowels must not be heard in the middle of a word: vARIANt is not Orion.
  assert.equal(matchesSecurity("Orion", [], [`"VARIANT RETAIL FINANCE" mikromoliya tashkiloti`]), false);
  assert.equal(matchesSecurity("x", [null], [undefined]), false);
});
