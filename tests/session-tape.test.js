import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { sessionTape } from "../frontend/src/lib/sessionTape.js";

const share = (ticker, last, close, volume, day = "2026-12-11", more = {}) => ({
  ticker, isin: `UZ${ticker}`, type: "stock", last_price: last, close_price: close, close_date: "2026-12-10",
  last_trade_date: day, volume, trade_count: volume ? 3 : 0, ...more,
});
const BOARD = [share("AAA", 101, 100, 10), share("BBB", 98, 100, 50), share("CCC", 100, 100, 30), share("DDD", 103, 100, 20), share("EEE", 110, 100, 40)];

// The tape is shown to a reader who has just joined: every move on it has to be
// one the board itself states for the latest session.
describe("session tape", () => {
  it("lists the session's shares by turnover with the board's own change", () => {
    const tape = sessionTape({ marketRows: BOARD, marketTradeStats: {} });
    assert.deepEqual(tape.map((r) => r.ticker), ["BBB", "EEE", "CCC", "DDD", "AAA"]);
    assert.equal(Math.round(tape[0].change), -2);
    assert.deepEqual(tape.map((r) => r.tone), ["danger", "good", "neutral", "good", "good"]);
  });

  it("leaves out bonds, untraded shares and moves of an older session", () => {
    const rows = [...BOARD,
      share("BOND", 120, 100, 900, "2026-12-11", { type: "bond" }),
      share("IDLE", 100, 100, 0),
      share("OLD", 150, 100, 900, "2026-12-04", { close_date: "2026-12-03" }),
      share("NOCLOSE", 150, null, 900)];
    const tape = sessionTape({ marketRows: rows, marketTradeStats: {} });
    assert.deepEqual(tape.map((r) => r.ticker).sort(), ["AAA", "BBB", "CCC", "DDD", "EEE"]);
  });

  it("takes the official day statistics when they are newer than the quote", () => {
    const stats = { UZAAA: { trade_date: "20261214", close_price: 202, total_value: 5, total_qty: 1, trade_count: 1 } };
    // Four of the five are now a session behind, too few for a tape.
    assert.deepEqual(sessionTape({ marketRows: BOARD, marketTradeStats: stats }), []);
  });

  it("is empty until there is a board to show, and keeps to the limit", () => {
    assert.deepEqual(sessionTape({ marketRows: [], marketTradeStats: {} }), []);
    assert.deepEqual(sessionTape({ marketRows: BOARD.slice(0, 4), marketTradeStats: {} }), []);
    const many = Array.from({ length: 30 }, (_, i) => share(`T${i}`, 101, 100, 100 - i));
    assert.equal(sessionTape({ marketRows: many, marketTradeStats: {} }).length, 12);
  });
});
