import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { prepareMarketRows } from "../frontend/src/lib/marketData.js";
import { marketSession, sessionStamp, suggestSecurities, threadColor, threadInk } from "../frontend/src/lib/marketSession.js";

const quote = (ticker, last, close, value, extra = {}) => ({
  ticker, isin: `UZ${ticker}`, name: `${ticker} nomi`, last_price: last, close_price: close, volume: value, quantity: 10,
  trade_count: 3, last_trade_date: "2026-12-16", close_date: "2026-12-15", ...extra,
});
const old = { last_trade_date: "2026-12-10", close_date: "2026-12-09" };
const tickers = (list) => list.map((row) => row.ticker);

describe("the session above the market board", () => {
  it("adds up only the securities that traded in the latest session", () => {
    const session = marketSession(prepareMarketRows([
      quote("FELL", 90, 100, 4e8), quote("ROSE", 110, 100, 1e9), quote("SAME", 100, 100, 1e8), quote("OLDER", 150, 100, 9e9, old)]));
    assert.equal(session.day, "20261216");
    assert.deepEqual(tickers(session.securities), ["FELL", "SAME", "ROSE"]);
    assert.deepEqual([session.turnover, session.trades, session.advancers, session.decliners], [1.5e9, 9, 1, 1]);
  });

  it("counts a move the table prints as flat as neither up nor down", () => {
    // AGMKP, 16.12.2026: 0.0033 % is drawn in the neutral colour.
    const session = marketSession(prepareMarketRows([quote("AGMKP", 30001, 30000, 1e6)]));
    assert.deepEqual([session.advancers, session.decliners, session.securities.length], [0, 0, 1]);
  });

  it("keeps a security whose move is unknown, between the falls and the rises", () => {
    const session = marketSession(prepareMarketRows([
      quote("ROSE", 110, 100, 1e9), quote("NEW", 50, null, 1e6), quote("FELL", 90, 100, 1e6)]));
    assert.deepEqual(tickers(session.securities), ["FELL", "NEW", "ROSE"]);
    assert.equal(session.securities[1].change, null);
    assert.deepEqual([session.advancers, session.decliners], [1, 1]);
  });

  it("does not count «0 / 0» when no security's move is known", () => {
    // 23.12.2026, evening: 69 shares traded and the block read «0 / 0 из 69».
    const session = marketSession(prepareMarketRows([quote("URTS", 110, null, 1e9), quote("UZNF", 6.3, null, 1e6)]));
    assert.deepEqual([session.advancers, session.decliners, session.securities.length], [null, null, 2]);
    // One known move is a count again, and a session of real flat moves is a real zero.
    const partly = marketSession(prepareMarketRows([quote("URTS", 110, 100, 1e9), quote("UZNF", 6.3, null, 1e6)]));
    assert.deepEqual([partly.advancers, partly.decliners], [1, 0]);
    const flat = marketSession(prepareMarketRows([quote("URTS", 100, 100, 1e9), quote("UZNF", 6.3, 6.3, 1e6)]));
    assert.deepEqual([flat.advancers, flat.decliners], [0, 0]);
  });

  it("does not take a negotiated deal for a session of the security", () => {
    // INFB: a deal of 12.12.2026 beside a last auction session of 28.08.2026.
    const rows = prepareMarketRows([quote("UZTL", 110, 100, 1e6), quote("INFB", 1, 1, 146063100000, { last_trade_date: "2026-08-28", close_date: null })],
      { UZINFB: { trade_date: "20261216", block_value: 5e9, trade_count: 0, total_qty: 0 } });
    assert.deepEqual(tickers(marketSession(rows).securities), ["UZTL"]);
  });

  it("does not add up totals it was not told during the session", () => {
    // 21.12.2026, 15:35: uzse.uz's ticker strip gives each share's last price and
    // nothing else, so a session of last prints has no turnover or trade count —
    // which is not the same as none.
    const print = (ticker, last, close) => quote(ticker, last, close, null,
      { quantity: null, trade_count: null, last_trade_only: true, last_trade_date: "2026-12-21", close_date: "2026-12-18" });
    const live = marketSession(prepareMarketRows([print("ALKB", 2.41, 2.49), print("AGMKP", 29995.73, 29899)]));
    assert.equal(live.day, "20261221");
    assert.deepEqual([live.turnover, live.trades, live.advancers, live.decliners, live.securities.length], [null, null, 1, 1, 2]);
    // Each thread too: its tooltip must not say «Оборот 0 сум».
    assert.deepEqual(live.securities.map((s) => [s.turnover, s.trades]), [[null, null], [null, null]]);
    const mixed = marketSession(prepareMarketRows([print("ALKB", 2.41, 2.49),
      quote("UZMK", 8250, 8300, 1e9, { last_trade_date: "2026-12-21", close_date: "2026-12-18" })]));
    assert.deepEqual([mixed.turnover, mixed.trades], [null, null]);
  });

  it("adds up the turnover the session has told so far, and not the trades it has not", () => {
    // 22.12.2026, 15:42: openinfo's screener gave every last print the day's
    // running turnover; a count of trades comes only with the evening statistics.
    const print = (ticker, last, close, volume) => quote(ticker, last, close, volume,
      { quantity: 10, trade_count: null, last_trade_only: true, last_trade_date: "2026-12-22", close_date: "2026-12-21" });
    const live = marketSession(prepareMarketRows([print("BRBN", 82.02, 86.22, 1613063.6), print("SQBN", 13200, 13000, 121546262.38)]));
    assert.deepEqual([live.turnover, live.trades], [1613063.6 + 121546262.38, null]);
    assert.deepEqual(live.securities.map((s) => [s.ticker, s.turnover, s.trades]),
      [["BRBN", 1613063.6, null], ["SQBN", 121546262.38, null]]);
    // The deals of the last hourly read are not the count behind this turnover.
    const counted = marketSession(prepareMarketRows([{ ...print("BRBN", 82.02, 86.22, 1613063.6), session_deals: {
      as_of: "2026-12-22T15:05:00+05:00", trade_count: 7, turnover: 1500000, largest_value: 900000, largest_qty: 11000 } }]));
    assert.deepEqual([counted.turnover, counted.trades], [1613063.6, null]);
    // One print without its turnover still leaves the total unknown, not smaller.
    const short = marketSession(prepareMarketRows([print("BRBN", 82.02, 86.22, 1613063.6), print("SQBN", 13200, 13000, null)]));
    assert.deepEqual([short.turnover, short.securities[1].turnover], [null, null]);
  });

  it("has nothing to state before quotes arrive", () => {
    assert.deepEqual(marketSession([]), { day: null, securities: [], turnover: 0, trades: 0, advancers: 0, decliners: 0 });
  });
});

describe("thread colours", () => {
  it("run from red through violet to teal and are full at ten percent", () => {
    assert.deepEqual(threadColor(-10), [224, 128, 111]);
    assert.deepEqual(threadColor(0), [74, 64, 98]);
    assert.deepEqual(threadColor(10), [60, 194, 178]);
    assert.deepEqual(threadColor(20), threadColor(10));
    assert.notDeepEqual(threadColor(1), threadColor(0));
  });
  it("do not pass an unknown move off as a rise or a fall", () => {
    const [r, g, b] = threadColor(null);
    assert.ok(Math.max(r, g, b) - Math.min(r, g, b) < 20);
  });
  it("carry a ticker that can be read on every one of them", () => {
    const light = (rgb) => rgb.map((v) => v / 255).map((v) => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
      .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
    for (let percent = -12; percent <= 12; percent += 0.25) {
      // The label stands at the foot of the thread, where the weave shades it.
      const [a, b] = [light(threadColor(percent).map((v) => v * 0.8)), light(threadInk(threadColor(percent)))].sort((x, y) => y - x);
      assert.ok((a + 0.05) / (b + 0.05) >= 4.3, `${percent}%`);
    }
  });
});

describe("search suggestions", () => {
  const rows = prepareMarketRows([
    quote("UZTL", 1, 1, 5e6, { name: "O'zbektelekom", isin: "UZ7011340005" }),
    quote("UZTLP", 1, 1, 9e6, { name: "O'zbektelekom", isin: "UZ7011340013" }),
    quote("HMKB", 1, 1, 9e9, { name: "Hamkorbank" }),
    quote("AUZT", 1, 1, 8e9, { name: "Boshqa" }),
    ...Array.from({ length: 9 }, (_, i) => quote(`BANK${i}`, 1, 1, i * 1e6, { name: "Bank" }))]);
  it("put tickers that begin with the text first, then larger turnover", () => {
    assert.deepEqual(tickers(suggestSecurities("uzt", rows)), ["UZTLP", "UZTL", "AUZT"]);
  });
  it("put the very ticker that was typed above a busier one that begins with it", () => {
    assert.deepEqual(tickers(suggestSecurities("uztl", rows)), ["UZTL", "UZTLP"]);
  });
  it("rank a ticker typed in Cyrillic as the same ticker in Latin", () => {
    const aloqa = prepareMarketRows([
      quote("BUSY", 1, 1, 9e9, { name: "Alkbus" }), quote("ALKBP", 1, 1, 9e6, { name: "Aloqabank" }), quote("ALKB", 1, 1, 5e6, { name: "Aloqabank" })]);
    for (const query of ["ALKB", "АЛКБ", "алкб"]) assert.deepEqual(tickers(suggestSecurities(query, aloqa)), ["ALKB", "ALKBP", "BUSY"], query);
    assert.deepEqual(tickers(suggestSecurities("алк", aloqa)), ["ALKBP", "ALKB", "BUSY"]);
  });
  it("find by ISIN and by the spellings the table itself accepts", () => {
    assert.deepEqual(tickers(suggestSecurities("UZ7011340005", rows)), ["UZTL"]);
    assert.deepEqual(tickers(suggestSecurities("Хамкорбанк", rows)), ["HMKB"]);
    assert.equal(suggestSecurities("узбектелеком", rows).length, 2);
  });
  it("are at most six, and none for an empty field", () => {
    assert.equal(suggestSecurities("bank", rows).length, 6);
    assert.deepEqual(suggestSecurities("  ", rows), []);
  });
});

describe("the session's date and quote time", () => {
  it("is told in Tashkent time, in the reader's language", () => {
    assert.deepEqual(sessionStamp("20261216", "2026-12-16T11:12:00Z", "ru"), { date: "16 декабря 2026", time: "16:12" });
    assert.equal(sessionStamp("20261216", "2026-12-16T11:12:00Z", "en").date, "December 16, 2026");
  });
  it("names the day when the quotes were read on another one", () => {
    const { time } = sessionStamp("20261216", "2026-12-17T04:05:00Z", "ru");
    assert.match(time, /17 дек.*09:05/);
  });
  it("writes Uzbek months out, which Chrome prints as «M12»", () => {
    assert.deepEqual(sessionStamp("20261216", "2026-12-16T11:12:00Z", "uz"), { date: "2026-yil 16-dekabr", time: "16:12" });
    assert.equal(sessionStamp("20261216", "2026-12-17T04:05:00Z", "uz").time, "17-dek, 09:05");
  });
  it("says nothing it does not know", () => {
    assert.deepEqual(sessionStamp(null, null, "ru"), { date: "", time: "" });
  });
});
