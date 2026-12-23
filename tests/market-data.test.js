import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { prepareMarketRows } from "../frontend/src/lib/marketData.js";

const quote = (overrides = {}) => ({
  isin: "UZ0001", ticker: "TEST", last_price: 120, close_price: 100,
  last_trade_date: "2026-08-14", close_date: "2026-08-13",
  volume: 240, quantity: 2, trade_count: 1, ...overrides,
});
const trades = (overrides = {}) => ({
  trade_date: "20260814", total_value: 1234, total_qty: 10,
  trade_count: 3, avg_price: 123.4, vwap: 123.4, ...overrides,
});

describe("market data shared by the board, company, chart and landing", () => {
  for (const missing of [null, undefined, "", "   "]) {
    it(`preserves missing prices and activity instead of inventing zeroes (${JSON.stringify(missing)})`, () => {
      const [row] = prepareMarketRows([quote({ last_price: missing, close_price: missing,
        volume: missing, quantity: missing, trade_count: missing })]);
      for (const field of ["lastPrice", "closePrice", "stockVolume", "stockQuantity", "stockTradeCount",
        "changeValue", "changePercent"]) assert.equal(row[field], null, field);
      assert.equal(row.tradedToday, false);
    });
  }

  it("preserves genuine zero activity and a flat session", () => {
    const [row] = prepareMarketRows([quote({ last_price: 100, close_price: 100,
      volume: 0, quantity: 0, trade_count: 0 })]);
    assert.equal(row.stockVolume, 0);
    assert.equal(row.stockQuantity, 0);
    assert.equal(row.stockTradeCount, 0);
    assert.equal(row.changePercent, 0);
    assert.equal(row.tradedToday, false);
  });

  it("recovers a missing quote from a valid close in the same trading session", () => {
    const [row] = prepareMarketRows([quote({ last_price: null })], {
      UZ0001: trades({ close_price: 120 }),
    });
    assert.equal(row.lastPrice, 120);
    assert.equal(row.closePrice, 100);
    assert.equal(row.changeValue, 20);
    assert.equal(row.changePercent, 20);
    assert.equal(row.last_trade_date, "2026-08-14");
  });

  it("preserves quote changes while using matching session totals", () => {
    // UQEQ closed at 30,720 on 31 July against 25,600 on 30 July.
    const [row] = prepareMarketRows([quote({ ticker: "UQEQ", isin: "UZ7042540003",
      last_price: 30720, close_price: 25600, last_trade_date: "2026-07-31", close_date: "2026-07-30",
      volume: null, quantity: null, trade_count: null })], {
      UZ7042540003: trades({ trade_date: "20260731", total_value: 30720, total_qty: 1,
        trade_count: 1, avg_price: 30720, vwap: 30720 }),
    });
    assert.equal(row.lastPrice, 30720);
    assert.equal(row.changePercent, 20);
    assert.equal(row.stockVolume, 30720);
    assert.equal(row.stockQuantity, 1);
    assert.equal(row.stockTradeCount, 1);
    assert.equal(row.vwap, 30720);
    assert.equal(row.tone, "good");
    assert.equal(row.tradedToday, true);
  });

  it("uses the newest previous close rather than publishing a two-session move", () => {
    const [row] = prepareMarketRows([quote({ ticker: "UQEQ", isin: "UZ7042540003",
      last_price: 37200, close_price: 31000, last_trade_date: "2026-08-06", close_date: "2026-08-05",
      volume: 0, quantity: 0, trade_count: 0 })], {
      UZ7042540003: trades({ trade_date: "20260807", close_price: 37200, open_price: 37200,
        high_price: 37200, low_price: 37200, total_value: 37200, total_qty: 1, trade_count: 1,
        avg_price: 37200, vwap: 37200 }),
    });
    assert.equal(row.changePercent, 0);
    assert.equal(row.closePrice, 37200);
    assert.equal(row.close_price, 37200);
    assert.equal(row.last_trade_date, "2026-08-07");
    assert.equal(row.tone, "neutral");
    assert.equal(row.tradedToday, true);
  });

  it("keeps an older negotiated deal visible without contaminating newer auction totals", () => {
    const [row] = prepareMarketRows([quote()], { UZ0001: trades({
      trade_date: "20260807", block_value: 50000, block_qty: 1000, block_count: 1,
    }) });
    assert.equal(row.stockVolume, 240);
    assert.equal(row.stockTradeCount, 1);
    assert.equal(row.ts, undefined);
    assert.deepEqual(row.nego, { value: 50000, qty: 1000, count: 1, date: "20260807" });
  });

  it("does not turn a negotiated-only day into a new auction session", () => {
    const [row] = prepareMarketRows([quote({ last_trade_date: "2026-08-13" })], {
      UZ0001: trades({ total_value: 0, total_qty: 0, trade_count: 0,
        close_price: 55, block_value: 55000, block_qty: 1000, block_count: 1 }),
    });
    assert.equal(row.lastPrice, 120);
    assert.equal(row.last_trade_date, "2026-08-13");
    assert.equal(row.stockVolume, 240);
    assert.equal(row.nego.value, 55000);
    assert.equal(row.tradedToday, false);
  });

  for (const day of ["2026-08-13", null]) {
    it(`does not use the quote change when current trades have no price and the quote date is ${day}`, () => {
      const [row] = prepareMarketRows([quote({ last_trade_date: day })], {
        UZ0001: trades({ avg_price: null, vwap: null, close_price: null }),
      });
      assert.equal(row.changeValue, null);
      assert.equal(row.changePercent, null);
      assert.equal(row.stockVolume, 1234);
      assert.equal(row.tone, "neutral");
      assert.equal(row.tradedToday, true);
    });
  }

  it("recognizes regular trades even when the comparison price is missing", () => {
    const [row] = prepareMarketRows([quote({ last_price: null, close_price: null,
      volume: null, quantity: null, trade_count: null })], {
      UZ0001: trades({ close_price: 120 }),
    });
    assert.equal(row.lastPrice, 120);
    assert.equal(row.changePercent, null);
    assert.equal(row.tradedToday, true);
  });

  it("uses the board-wide latest session and accepts lowercase ISINs", () => {
    const [row] = prepareMarketRows([quote({ isin: "uz0001", last_trade_date: "2026-08-12" })], {
      UZ0001: trades({ trade_date: "20260813", close_price: 160 }),
      UZ0002: trades(),
    });
    assert.equal(row.stockVolume, 1234);
    assert.equal(row.lastPrice, 160, "use the security's newest recorded close");
    assert.equal(row.last_trade_date, "2026-08-13");
    assert.equal(row.latestTradeChange.value, 40);
    assert.equal(row.changePercent, null, "the stock sat out the market session");
    assert.equal(row.tradedToday, false);
  });

  it("handles missing statistics and empty inputs", () => {
    assert.deepEqual(prepareMarketRows(undefined), []);
    assert.deepEqual(prepareMarketRows(null, null), []);
    const [row] = prepareMarketRows([quote({ last_price: null })]);
    assert.equal(row.changeValue, null);
    assert.equal(row.changePercent, null);
    assert.equal(row.stockVolume, 240);
  });

  it("leaves source snapshots unchanged so all callers can safely share them", () => {
    const source = Object.freeze(quote());
    const stats = Object.freeze(trades());
    const rows = Object.freeze([source]);
    const map = Object.freeze({ UZ0001: stats });
    const first = prepareMarketRows(rows, map);
    const second = prepareMarketRows(rows, map);
    assert.deepEqual(first, second);
    assert.notEqual(first[0], source);
    assert.equal(source.volume, 240);
    assert.equal(source.ts, undefined);
  });
});

describe("audit of 12.10.2026", () => {
  it("states the average share price as turnover ÷ volume, as its tooltip says", () => {
    // AGMKP: 51 425 616,02 сум over 1 667 shares is 30 849,20. The stored avg_price,
    // 31 360,78, is the plain mean of the trade prices — 50 rows showed it as VWAP.
    const [row] = prepareMarketRows([quote({ isin: "UZ7004340004", last_trade_date: "2026-10-12" })], {
      UZ7004340004: trades({ trade_date: "20261012", total_value: 51425616.02, total_qty: 1667,
        trade_count: 30, avg_price: 31360.78, vwap: 30849.2 }),
    });
    assert.equal(row.avgPrice, 30849.2);
  });

  it("derives the volume-weighted price when the statistic lacks one", () => {
    const [row] = prepareMarketRows([quote({ last_trade_date: "2026-10-12" })], {
      UZ0001: trades({ trade_date: "20261012", total_value: 9143595.03, total_qty: 1961,
        avg_price: 4710.79, vwap: null }),
    });
    assert.equal(Math.round(row.avgPrice * 100) / 100, 4662.72);
  });

  it("shows no session change for a security that sat out the market's latest session", () => {
    // BECMP last traded 09.10; on 12.10 its «−620 (−2,17 %)» was the 09.10 move
    // printed in the column for today's session. AGBA traded on 12.10 and keeps its own.
    const rows = prepareMarketRows([
      quote({ isin: "UZ7011030002", ticker: "AGBA", last_price: 599.99, close_price: 590,
        last_trade_date: "2026-10-12", close_date: "2026-10-09" }),
      quote({ isin: "UZ7027830042", ticker: "BECMP", last_price: 28000, close_price: 28620,
        last_trade_date: "2026-10-09", close_date: "2026-09-25" }),
    ]);
    const [agba, becmp] = rows;
    assert.ok(Math.abs(agba.changePercent - 1.6932) < 1e-3);
    assert.equal(becmp.changeValue, null);
    assert.equal(becmp.changePercent, null);
    assert.equal(becmp.tone, "neutral");
    assert.equal(becmp.tradedToday, false);
    assert.equal(becmp.lastPrice, 28000, "the price itself still stands");
  });

  it("measures the market's latest session from the statistics too", () => {
    const [row] = prepareMarketRows([quote({ last_trade_date: "2026-10-09" })], {
      UZ0002: trades({ trade_date: "20261012" }),
    });
    assert.equal(row.changePercent, null);
  });
});

describe("the day's range while a row is a last print", () => {
  // UZPN, 23.12.2026: «Мин.» read «—» beside 67 trades and a turnover of 8 176 459.
  const print = (overrides = {}) => quote({ isin: "UZ7005950009", ticker: "UZPN", last_price: 7360, close_price: 9200,
    last_trade_date: "2026-12-23", close_date: "2026-12-22", volume: 8176459, quantity: 1094, trade_count: null,
    open: null, high: null, low: null, last_trade_only: true, ...overrides });
  const day = (overrides = {}) => trades({ trade_date: "20261223", total_value: 8176459, total_qty: 1094, trade_count: 67,
    avg_price: 7600, vwap: 7473.91, open_price: 10000, high_price: 10000, low_price: 7360, close_price: 7360, ...overrides });
  const deals = (overrides = {}) => ({ as_of: "2026-12-23T11:05:00.000000+05:00", trade_count: 20, turnover: 2e6,
    largest_value: 5e5, largest_qty: 50, open: 10000, high: 10000, low: 8000, source: "uzse.uz", ...overrides });
  const one = (row, stats) => prepareMarketRows([row], stats ? { [row.isin]: stats } : {})[0];
  const range = (row) => [row.openPrice, row.highPrice, row.lowPrice];

  it("comes from the day's statistics although the official quote is late", () => {
    const row = one(print(), day());
    assert.deepEqual(range(row), [10000, 10000, 7360]);
    assert.deepEqual([row.lastPrice, row.closePrice, row.changeValue, row.changePercent], [7360, 9200, -1840, -20]);
  });

  it("is not taken from another day or from negotiated deals", () => {
    assert.deepEqual(range(one(print(), day({ trade_date: "20261222" }))), [null, null, null]);
    assert.deepEqual(range(one(print(), day({ total_value: 0, total_qty: 0, trade_count: 0, block_value: 5e6 }))), [null, null, null]);
    assert.deepEqual(range(one(print({ session_deals: deals({ as_of: "2026-12-22T15:05:00.000000+05:00" }) }))), [null, null, null]);
  });

  it("completes an official quote and never overwrites it", () => {
    const official = print({ last_trade_only: undefined, open: 9900, high: null, low: 7400 });
    assert.deepEqual(range(one(official, day())), [9900, 10000, 7400]);
  });

  it("comes from the deals counted so far, widened by a newer print", () => {
    assert.deepEqual(range(one(print({ last_price: 8500, session_deals: deals() }))), [10000, 10000, 8000]);
    assert.deepEqual(range(one(print({ session_deals: deals() }))), [10000, 10000, 7360]);
    assert.deepEqual(range(one(print({ last_price: 10500, session_deals: deals({ open: null }) }))), [null, 10500, 8000]);
    // The statistics of the whole day outrank them.
    assert.deepEqual(range(one(print({ session_deals: deals({ low: 7000 }) }), day())), [10000, 10000, 7360]);
  });

  it("stays empty when neither states it", () => {
    assert.deepEqual(range(one(print())), [null, null, null]);
    assert.deepEqual(range(one(print({ session_deals: deals({ open: null, high: null, low: null }) }))), [null, null, null]);
  });
});
