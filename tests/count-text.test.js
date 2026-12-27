import test from "node:test";
import assert from "node:assert/strict";
import { countShare, figureAt, figureParts } from "../frontend/src/lib/countText.js";

const half = (text, language) => figureAt(figureParts(text, language), .5);

test("a figure counts up in the format it is printed in", () => {
  assert.equal(half("1\u00a0234,5%", "ru"), "617,3%");
  assert.equal(half("−24\u00a0690", "ru"), "−12\u00a0345");
  assert.equal(half("3,454.20", "en"), "1,727.10");
  assert.equal(half("1,234", "en"), "617");
  assert.equal(half("0,125", "ru"), "0,063");
  assert.equal(half("+214 из 246", "ru"), "+107 из 246");
  assert.equal(half("12,51×", "uz"), "6,25×");
});

test("the count begins at zero, ends at the printed text and slows towards it", () => {
  for (const [text, language] of [["1\u00a0234,5%", "ru"], ["3,454.20", "en"], ["$1,000,000", "en"], ["18\u202f400\u202f000", "ru"]]) {
    assert.equal(figureAt(figureParts(text, language), 1), text);
  }
  assert.equal(half("5 200", "ru"), "2 600");
  assert.equal(figureAt(figureParts("9,5%", "ru"), 0), "0,0%");
  assert.equal(countShare(0), 0);
  assert.equal(countShare(900), 1);
  assert.equal(countShare(5000), 1);
  assert.ok(countShare(450) > .8);
});

test("what has no number to count stays as it is", () => {
  for (const text of ["—", "", null, "0", "0,0%"]) assert.equal(figureParts(text, "ru"), null);
});
