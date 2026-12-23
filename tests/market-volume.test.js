import test from "node:test";
import assert from "node:assert/strict";
import { compareSessionActivity, dealsTime, fromEarlierSession, largestTrade, marketVolumeMetrics, marketVolumeShare } from "../frontend/src/lib/marketVolume.js";

test("map and table volume metrics use the prepared period and current market total", () => {
  const row = { stockVolume: 1000000, stockQuantity: 1000, stockTradeCount: 4,
    avgPrice: 1001, last_trade_date: "2026-09-25", ts: { largest_value: 700000 } };
  assert.deepEqual(marketVolumeMetrics(row, { boardDay: "20260925", totalVolume: 4000000 }), {
    volume: 1000000, volQty: 1000, avgShare: 1001, avgTrade: 250000, bigTrade: 700000, volShare: 25,
  });
  assert.equal(marketVolumeShare(row, { boardDay: "20260926", totalVolume: 4000000 }), 0);
  assert.equal(marketVolumeShare(row, { boardDay: null, totalVolume: 10000000 }), 10);
});

test("missing activity is not converted to zero or divided by missing counts", () => {
  assert.deepEqual(marketVolumeMetrics({}, {}), {
    volume: null, volQty: null, avgShare: null, avgTrade: null, bigTrade: null, volShare: null,
  });
  const metrics = marketVolumeMetrics({ stockVolume: 0, stockQuantity: 0, stockTradeCount: 0 }, { totalVolume: 100 });
  assert.equal(metrics.volume, 0);
  assert.equal(metrics.volShare, 0);
  assert.equal(metrics.avgShare, null);
  assert.equal(metrics.avgTrade, null);
});

test("average price and trade value work for bond and equity quantities without rounding inputs", () => {
  const metrics = marketVolumeMetrics({ stockVolume: 1000.05, stockQuantity: 3, stockTradeCount: 2 }, {});
  assert.equal(metrics.avgShare, 1000.05 / 3);
  assert.equal(metrics.avgTrade, 500.025);
});

test("a period's average deal is the server's, measured over the sessions that counted deals", async () => {
  // BNGPP over a month on 12.10.2026: 135 578 469 сум in 20 sessions, but deals were
  // counted in only 19 of them (276). The whole month's сумы over 19 sessions' deals
  // printed 491 226; the average over the sessions that counted is 453 719. 291
  // cells across 1М–YTD were overstated this way.
  const { avgTradeValue } = await import("../frontend/src/lib/marketVolume.js");
  const row = { stockVolume: 135578469, stockTradeCount: 276, avgTrade: 453719 };
  assert.equal(avgTradeValue(row), 453719);
  assert.equal(marketVolumeMetrics(row, {}).avgTrade, 453719);
  // A session, where every deal is counted, still divides.
  assert.equal(avgTradeValue({ stockVolume: 1000000, stockTradeCount: 4 }), 250000);
});

test("a turnover from an earlier session is told apart from the board's session", () => {
  // 06.11.2026: INFB last traded on 28.08 for 146 bn and led «Объём» above HMKB,
  // the security that actually led the session on the page.
  assert.equal(fromEarlierSession({ last_trade_date: "28.08.2026" }, "20261106"), true);
  assert.equal(fromEarlierSession({ last_trade_date: "2026-11-06" }, "20261106"), false);
  assert.equal(fromEarlierSession({ last_trade_date: "28.08.2026" }, null), false);
  assert.equal(fromEarlierSession({}, "20261106"), false);
});

test("activity sorts by the board's session first, then earlier sessions, then empty", () => {
  const rows = [["INFB", 146e9, "28.08.2026"], ["NONE", null, "06.11.2026"], ["HMKB", 2e9, "06.11.2026"],
    ["ORFI", 53e9, "27.07.2021"], ["URTS", 1e9, "2026-11-06"], ["NEVER", null, null]]
    .map(([ticker, stockVolume, last_trade_date]) => ({ ticker, stockVolume, last_trade_date }));
  const order = (boardDay, sign) => rows.slice().sort((a, b) =>
    compareSessionActivity(a, b, a.stockVolume, b.stockVolume, boardDay)
    || (a.stockVolume === null) - (b.stockVolume === null) || sign * (a.stockVolume - b.stockVolume)).map((r) => r.ticker);
  assert.deepEqual(order("20261106", -1), ["HMKB", "URTS", "INFB", "ORFI", "NONE", "NEVER"]);
  assert.deepEqual(order("20261106", 1), ["URTS", "HMKB", "ORFI", "INFB", "NONE", "NEVER"]);
  // Over a period there is no single session to prefer.
  assert.deepEqual(order(null, -1), ["INFB", "ORFI", "HMKB", "URTS", "NONE", "NEVER"]);
});

test("during the session the average and largest deal come from one hourly read of the deals", () => {
  // URTS, 23.12.2026: 96 deals for 80 105 765.03 сум by 12:02, the largest 1 349 shares.
  const session_deals = { as_of: "2026-12-23T12:05:00.000000+05:00", trade_count: 96, turnover: 80105765.03,
    largest_value: 17899881, largest_qty: 1349 };
  // The board's turnover has moved on since; it is never divided by the hourly count.
  const row = { last_trade_only: true, last_trade_date: "2026-12-23", stockVolume: 95000000, stockQuantity: 7100,
    stockTradeCount: null, session_deals };
  const metrics = marketVolumeMetrics(row, {});
  assert.equal(metrics.avgTrade, 80105765.03 / 96);
  assert.equal(metrics.bigTrade, 17899881);
  assert.equal(metrics.volume, 95000000);
  assert.deepEqual(largestTrade(row), { value: 17899881, qty: 1349, percent: 17899881 / 80105765.03 * 100 });
  assert.equal(dealsTime(row), "12:05");

  // The evening statistics of the same day take over, and carry no hour.
  const closed = { ...row, stockVolume: 100e6, stockTradeCount: 200, ts: { largest_value: 2e7, largest_qty: 1500, largest_pct_value: 20 } };
  assert.equal(marketVolumeMetrics(closed, {}).avgTrade, 500000);
  assert.deepEqual(largestTrade(closed), { value: 2e7, qty: 1500, percent: 20 });
  assert.equal(dealsTime(closed), null);

  // Before the first read, and on a row that is no longer a live print, nothing is known.
  for (const other of [{ ...row, session_deals: null }, { ...row, last_trade_only: undefined }]) {
    assert.equal(marketVolumeMetrics(other, {}).avgTrade, null);
    assert.equal(marketVolumeMetrics(other, {}).bigTrade, null);
    assert.equal(largestTrade(other), null);
    assert.equal(dealsTime(other), null);
  }
});
