import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { countedFrom } from "../frontend/src/lib/periods.js";
import { RETURN_PERIODS, periodReturns } from "../frontend/src/lib/periodReturns.js";
import { inPeriod, periodCutoff, spanChange } from "../frontend/src/lib/periods.js";

// Weekday sessions from `start` through `end`, the close rising by one a session.
function sessions(start, end, from = 100) {
  const out = [];
  let price = from;
  for (let t = new Date(`${start}T00:00:00Z`); t <= new Date(`${end}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + 1)) {
    if (t.getUTCDay() === 0 || t.getUTCDay() === 6) continue;
    price += 1;
    out.push({ date: t.toISOString().slice(0, 10), close: price });
  }
  return out;
}
const close = (series, day) => [...series].reverse().find((p) => p.date <= day).close;
const pct = (a, b) => (a / b - 1) * 100;

describe("period returns strip", () => {
  const daily = sessions("2019-01-01", "2026-10-15"); // Thu 15.10.2026
  const r = periodReturns(daily, "2026-10-15");

  it("lists the ten periods in order", () => {
    assert.deepEqual(RETURN_PERIODS.map((p) => p.key), ["1d", "1w", "1m", "3m", "6m", "ytd", "1y", "3y", "5y", "max"]);
  });

  it("measures each period from the last close at or before its cutoff", () => {
    const last = close(daily, "2026-10-15");
    assert.equal(r["1d"], pct(last, close(daily, "2026-10-14")));
    assert.equal(r["1w"], pct(last, close(daily, "2026-10-08")));
    assert.equal(r["1m"], pct(last, close(daily, "2026-09-15")));
    assert.equal(r["1y"], pct(last, close(daily, "2025-10-15")));
    assert.equal(r.ytd, pct(last, close(daily, "2025-12-31")));
    assert.equal(r.max, pct(last, daily[0].close));
    assert.equal(r["5y"], pct(last, close(daily, "2021-10-15")));
  });

  it("is the chart's «за период» for every preset", () => {
    for (const { key } of RETURN_PERIODS.filter((p) => p.key !== "max")) {
      const window = inPeriod(daily, periodCutoff(key, "2026-10-15"), "2026-10-15");
      const chart = spanChange(daily, window[0].date, window.at(-1).date).pct;
      assert.ok(Math.abs(chart - r[key]) < 1e-9, key);
    }
  });

  it("measures 1 день on a Monday from Friday's close", () => {
    const monday = periodReturns(daily, "2026-10-12");
    assert.equal(monday["1d"], pct(close(daily, "2026-10-12"), close(daily, "2026-10-09")));
  });

  it("gives a period with no trades 0 %, not a gap", () => {
    const quiet = sessions("2026-01-01", "2026-09-30");
    const q = periodReturns(quiet, "2026-10-15");
    assert.equal(q["1d"], pct(close(quiet, "2026-09-30"), close(quiet, "2026-09-29")));   // the last day anybody traded
    assert.equal(q["1w"], 0);
    assert.ok(q["1m"] > 0);
  });

  it("gives no figure where the series begins inside the period", () => {
    const young = sessions("2024-06-03", "2026-10-15");
    const y = periodReturns(young, "2026-10-15");
    assert.ok(Number.isFinite(y["1y"]));
    assert.equal(y["3y"], null);
    assert.equal(y["5y"], null);
    assert.ok(Number.isFinite(y.max));
    assert.deepEqual(Object.values(periodReturns(young.slice(0, 1))), Array(10).fill(null));   // one day is no change
  });

  it("falls back to the series' last day without an anchor, and copes with nothing", () => {
    assert.deepEqual(periodReturns(daily, null), r);
    const empty = periodReturns([], null);
    assert.ok(Object.values(empty).every((v) => v === null));
  });

  it("ignores unsorted input and non-positive closes", () => {
    const shuffled = [...daily].reverse().concat([{ date: "2026-10-16", close: 0 }]);
    assert.deepEqual(periodReturns(shuffled, "2026-10-15"), r);
  });
});

it("periods are counted from the later of the market's session and the last price", () => {
  const points = [{ date: "2026-12-28", close: 100 }, { date: "2026-12-29", close: 110 }, { date: "2026-12-30T00:00:00", close: 121 }];
  assert.equal(countedFrom("2026-12-29", points), "2026-12-30");      // the market's date is a session behind
  assert.equal(countedFrom("2026-12-31", points), "2026-12-31");      // the share has not traded since
  assert.equal(countedFrom(null, points), null);                      // not known: each view ends on its own last day
  assert.equal(countedFrom("2026-12-29", []), "2026-12-29");
  assert.equal(countedFrom(null, []), null);
  assert.ok(Math.abs(periodReturns(points, countedFrom("2026-12-29", points))["1d"] - 10) < 1e-9);
});
