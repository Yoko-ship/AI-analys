import test from "node:test";
import assert from "node:assert/strict";
import { shareActionName } from "../frontend/src/lib/shareAction.js";

test("a free issue is an additional issue, a redenominated par is a split", () => {
  assert.deepEqual(["ru", "uz", "en"].map((lang) => shareActionName("bonus", lang)),
    ["Доп. эмиссия", "Qo'shimcha emissiya", "Additional issue"]);
  assert.deepEqual(["ru", "uz", "en"].map((lang) => shareActionName("split", lang)), ["Сплит", "Split", "Split"]);
});

test("Russian stands in for a language the site does not have", () => {
  assert.equal(shareActionName("bonus"), "Доп. эмиссия");
});
