import test from "node:test";
import assert from "node:assert/strict";
import { moveTo, slotAt, sortByIds } from "../frontend/src/lib/rowOrder.js";

const boxes = [0, 40, 80, 120].map(top => ({ top, height: 40 }));

test("a row takes a neighbour's place after passing its middle, in both directions", () => {
  for (const [index, shift, slot] of [[2, 0, 2], [2, -19, 2], [2, -21, 1], [2, -61, 0], [2, -900, 0], [0, 21, 1], [0, 19, 0], [0, 900, 3], [3, 50, 3]]) {
    assert.equal(slotAt(boxes, index, shift), slot, `${index} by ${shift}`);
  }
});

test("a move keeps every item once", () => {
  assert.deepEqual(moveTo(["a", "b", "c", "d"], 2, 0), ["c", "a", "b", "d"]);
  assert.deepEqual(moveTo(["a", "b", "c", "d"], 0, 3), ["b", "c", "d", "a"]);
});

test("an item the saved order does not know follows after, none is lost", () => {
  assert.deepEqual(sortByIds(["a", "b", "new", "c"], ["c", "gone", "a", "b"]), ["c", "a", "b", "new"]);
});
