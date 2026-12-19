// HMKB's assets «fell» 45% in USD in 2017 while they grew in sums: the sum
// lost half its value that year. A period whose rate moved more than 20% says
// so under the table (ТЗ v2, error 48). Run with `npm run test:unit`.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { devaluations } from "../frontend/src/lib/terminalCurrency.js";

const rate = (per_unit) => ({ per_unit });

describe("devaluations", () => {
  it("names the year the sum lost more than a fifth against the dollar", () => {
    const fx = { 2016: rate(3231.48), 2017: rate(8120.07), 2018: rate(8339.55), 2019: rate(9507.56) };
    const found = devaluations(["2019", "2018", "2017", "2016"], fx);
    assert.deepEqual(found.map(({ period, previous, from, to }) => ({ period, previous, from, to })),
      [{ period: "2017", previous: "2016", from: 3231.48, to: 8120.07 }]);
    assert.ok(Math.abs(found[0].change - 151.28) < 0.01);
  });

  it("compares a quarter with the quarter before and skips a missing rate", () => {
    const fx = { "2017Q2": rate(3850), "2017Q3": rate(8060), "2017Q4": rate(8120) };
    assert.deepEqual(devaluations(["2017Q4", "2017Q3", "2017Q2", "2017Q1"], fx).map(d => d.period), ["2017Q3"]);
  });
});
