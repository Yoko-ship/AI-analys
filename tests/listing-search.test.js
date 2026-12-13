import test from "node:test";
import assert from "node:assert/strict";
import { listingMatcher } from "../frontend/src/lib/listingSearch.js";

const row = (ticker, name) => ({ ticker, isin: `UZ70${ticker}`, names: [name] });
const found = (query, listings) => listings.filter(({ ticker }) => listingMatcher(query, listings)(ticker)).map(({ ticker }) => ticker);

test("a share is found by its issuer's usual name when the feed calls that class something else", () => {
  // 06.11.2026: UZNG is dormant and off the board; the traded UZNGP is fed as
  // «O'zbekiston neftgaz», so the company's everyday name found nothing.
  const board = [row("UZNGP", `"O'zbekiston neftgaz" AJ (привилегированные)`), row("UZTL", `"O'zbektelekom" AJ`)];
  for (const query of ["Узбекнефтегаз", "Uzbekneftegaz", "O‘zbekneftgaz", "Ўзбекнефтгаз"]) assert.deepEqual(found(query, board), ["UZNGP"], query);
  assert.deepEqual(found("узбектелеком", board), ["UZTL"]);
});

test("either share class's name finds both", () => {
  const board = [row("SQBN", `"O'zbekiston sanoat - qurilish banki"`), row("SQBNP", "O'zsanoatqurilishbank ATB"), row("HMKB", "Hamkorbank")];
  assert.deepEqual(found("Узсаноаткурилишбанк", board), ["SQBN", "SQBNP"]);
  assert.deepEqual(found("саноат курилиш банки", board), ["SQBN", "SQBNP"]);
});

test("codes stay with their own security and unknown tickers still search by name", () => {
  const board = [row("SQBN", "A"), row("SQBNP", "B"), row("NEWCO", "Yangi kompaniya"), { ticker: "BARE" }];
  assert.deepEqual(found("UZ70SQBNP", board), ["SQBNP"]);
  assert.deepEqual(found("янги", board), ["NEWCO"]);
  assert.equal(found("", board).length, 4);
});
