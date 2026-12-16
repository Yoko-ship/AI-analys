import test from "node:test";
import assert from "node:assert/strict";
import { stripSight, stripTarget } from "../frontend/src/features/news/stripMotion.js";

const strip = { left: 100, width: 1000, scroll: 3000 }; // 2000 px are out of sight

test("the cursor's place along the strip is the place shown, with still edges", () => {
  assert.equal(stripTarget(600, strip), 1000);
  assert.equal(stripTarget(100, strip), 0);
  assert.equal(stripTarget(230, strip), 0);     // inside the left margin
  assert.equal(stripTarget(1100, strip), 2000);
  assert.equal(stripTarget(965, strip), 2000);  // inside the right margin
  assert.ok(stripTarget(400, strip) < stripTarget(500, strip));
});

test("a strip that fits does not move", () => {
  assert.equal(stripTarget(900, { left: 0, width: 1000, scroll: 1000 }), 0);
});

test("the strip knows which side has more and how much of it is in sight", () => {
  assert.deepEqual(stripSight(0, 1000, 3000), { earlier: false, later: true, start: 0, size: 1 / 3 });
  assert.deepEqual(stripSight(2000, 1000, 3000), { earlier: true, later: false, start: 2 / 3, size: 1 / 3 });
  const middle = stripSight(1000, 1000, 3000);
  assert.ok(middle.earlier && middle.later);
  // Half a pixel of rounding is not more content.
  assert.deepEqual(stripSight(0, 1000, 1001), { earlier: false, later: false, start: 0, size: 1 });
});
