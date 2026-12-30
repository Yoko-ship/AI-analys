// §8.1–2: the engine against backtesting.py and TA-Lib on real prices of three shares.
// tests/reference/backtest_reference.py made the fixture and says how.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { barsFor, isoOf } from "../frontend/src/lib/backtest/bars.js";
import { simulate } from "../frontend/src/lib/backtest/engine.js";
import { of, series } from "../frontend/src/lib/backtest/indicators.js";
import { templateById } from "../frontend/src/lib/backtest/templates.js";
import { PLAIN, SETTINGS } from "./backtest-history.js";

const reference = JSON.parse(fs.readFileSync(new URL("./fixtures/backtest_reference.json", import.meta.url), "utf8"));
const LINES = {
  close: of("close"), vol: of("vol"), rsi: of("rsi"), ema: of("ema"), macd: of("macd"), macds: of("macds"), stk: of("stk"), vsma: of("vsma"),
  bbu: of("bbu"), bbm: of("bbm"), bbl: of("bbl"), sma20: of("sma", { n: 20 }), sma50: of("sma", { n: 50 }), sma200: of("sma", { n: 200 }),
  hh40: of("hh", { n: 40 }), hh20: of("hh", { n: 20 }), ll20: of("ll", { n: 20 }), rdays: of("rdays"), rnp: of("rnp"),
};
const historyFrom = ({ candles, reports }) => {
  const days = candles.map(([date]) => date);
  return { candles: candles.map((row) => [...row, 0, 0]), reports, dividends: [], market_days: days, as_of: days.at(-1), halted: false };
};

for (const [ticker, expected] of Object.entries(reference.series)) {
  const history = historyFrom(expected);
  const whole = barsFor(history, null, "D", "max");

  test(`§8.2: ${ticker}: every indicator is within 0.01 of TA-Lib`, () => {
    assert.deepEqual(Object.keys(LINES).sort(), Object.keys(expected.indicators).sort());
    let compared = 0;
    for (const [name, operand] of Object.entries(LINES)) {
      const line = series(whole, operand, { history });
      expected.sampled.forEach((at, i) => {
        const value = expected.indicators[name][i];
        if (value === null) { assert.equal(line[at], null, `${name} at ${at}`); return; }
        assert.ok(Math.abs(line[at] - value) <= 0.01, `${name} at ${at}: ${line[at]} against ${value}`);
        compared += 1;
      });
    }
    assert.ok(compared > 200);
  });

  test(`§8.1: ${ticker}: ten templates trade on the same days and end within 0.1% of backtesting.py`, () => {
    const offset = whole.full.length - reference.period;
    const set = { ...whole, offset, bars: whole.full.slice(offset) };
    const account = { ...PLAIN, capital: reference.cash, feePct: reference.fee_pct, slippagePct: reference.slippage_pct };
    assert.equal(Object.keys(expected.results).length, 20);
    for (const [name, { final, trades }] of Object.entries(expected.results)) {
      const [id, risk] = name.split("+");
      const strategy = { ...templateById(id).strategy, ...(risk ? { stop: 8, take: 20 } : null) };
      const result = simulate({ set, strategy, account, history, settings: SETTINGS });
      assert.deepEqual(result.trades.map((trade) => [isoOf(trade.entryTime), isoOf(trade.exitTime)]), trades.map(([from, to]) => [from, to]), name);
      const difference = Math.abs(result.equity.at(-1) / final - 1) * 100;
      assert.ok(difference <= 0.1, `${name}: ${result.equity.at(-1)} against ${final}`);
      if (process.env.SHOW_REFERENCE) console.log(ticker, name, trades.length, difference.toExponential(1));
    }
  });
}
