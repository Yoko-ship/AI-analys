import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { isDark, periodOf, release, rest, step, throwSpeed, toggle } from "../frontend/src/lib/duskMotion.js";

const settle = (motion, dt = 1 / 60) => {
  let dark = motion.at > 0.5, flips = 0, seconds = 0;
  while (motion.at !== motion.to || motion.v !== 0) {
    step(motion, dt);
    assert.ok(motion.at >= 0 && motion.at <= 1);
    if (isDark(motion.at, dark) !== dark) { dark = !dark; flips += 1; }
    seconds += dt;
    assert.ok(seconds < 6, "the ball must come to rest");
  }
  return { dark, flips, seconds };
};

describe("the glass ball of the theme switch", () => {
  it("always comes to rest at an end, whatever it was let go at", () => {
    for (let at = 0; at <= 1; at += 0.05) for (const v of [-40, -3, -0.6, 0, 0.6, 3, 40]) {
      const motion = release({ at, v: 0, to: 0 }, v);
      const { dark } = settle(motion);
      assert.ok(motion.at === 0 || motion.at === 1);
      assert.equal(dark, motion.at === 1);
    }
  });
  it("goes to the nearer end, unless it is thrown to the other one", () => {
    assert.equal(release({ at: 0.45, v: 0, to: 0 }, 0).to, 0);
    assert.equal(release({ at: 0.55, v: 0, to: 0 }, 0).to, 1);
    assert.equal(release({ at: 0.1, v: 0, to: 0 }, 2).to, 1);
    assert.equal(release({ at: 0.9, v: 0, to: 1 }, -2).to, 0);
  });
  it("measures a throw by its last moments, also when a slow phone reports a single point", () => {
    assert.equal(throwSpeed([[0, 0], [500, 0.1], [560, 0.2], [600, 0.3]], 600).toFixed(2), "2.50");
    assert.equal(throwSpeed([[0, 0], [100, 0.3]], 110).toFixed(2), "2.73");
    assert.equal(throwSpeed([[0, 0], [100, 0.3]], 400), 0);
    assert.equal(throwSpeed([[0, 0.2]], 10), 0);
  });
  it("a bounce off the end never switches the theme back", () => {
    for (const dt of [1 / 120, 1 / 60, 1 / 20]) {
      assert.equal(settle(release({ at: 0, v: 0, to: 0 }, 40), dt).flips, 1);
      assert.equal(settle(release({ at: 1, v: 0, to: 1 }, -40), dt).flips, 1);
    }
  });
  it("a press rolls it across, and a second one on the way turns it back", () => {
    const motion = toggle(rest(false));
    assert.equal(motion.to, 1);
    for (let i = 0; i < 12; i += 1) step(motion, 1 / 60);
    assert.equal(toggle(motion).to, 0);
    settle(motion);
    assert.equal(motion.at, 0);
  });
  it("does not flicker between themes when held at the horizon", () => {
    assert.equal(isDark(0.51, false), false);
    assert.equal(isDark(0.49, true), true);
    assert.equal(isDark(0.6, false), true);
    assert.equal(isDark(0.4, true), false);
  });
  it("names the time of day from noon to midnight", () => {
    assert.equal(periodOf(0), 0);
    assert.equal(periodOf(0.5), 3);
    assert.equal(periodOf(1), 7);
  });
});
