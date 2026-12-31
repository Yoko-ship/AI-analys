import test from "node:test";
import assert from "node:assert/strict";
import { ADDRESS_DEFAULTS, readAddress, writeAddress } from "../frontend/src/lib/backtest/address.js";
import { num, of } from "../frontend/src/lib/backtest/indicators.js";
import { TEMPLATES, templateById } from "../frontend/src/lib/backtest/templates.js";

const round = (state) => readAddress(writeAddress(state));

test("§2: the specification's own link opens what it says", () => {
  const state = readAddress("?t=URTS&s=sma&f=20&sl=8&per=3y");
  assert.deepEqual([state.ticker, state.template, state.interval, state.period, state.strategy.stop], ["URTS", "sma", "D", "3y", 8]);
  assert.deepEqual(state.strategy.buy, templateById("sma").strategy.buy);
  const quick = readAddress("?t=URTS&s=sma&f=10");
  assert.deepEqual([quick.strategy.buy[0].left.params.n, quick.strategy.sell[0].left.params.n, quick.strategy.buy[0].right.params.n], [10, 10, 50]);
});

test("§4г: the chart's link brings the security, the interval and the period", () => {
  const state = readAddress("?t=uztl&iv=H&per=1w&from=chart");
  assert.deepEqual([state.ticker, state.interval, state.period, state.from], ["UZTL", "H", "1w", "chart"]);
  assert.equal(readAddress("?t=UZTL&iv=H&per=5y").period, "1m", "a period the interval does not take gives way to its own");
});

test("an empty address is the page's defaults", () => {
  assert.deepEqual(readAddress(""), ADDRESS_DEFAULTS());
  assert.equal(writeAddress(ADDRESS_DEFAULTS()), "?s=sma");
});

test("§8.4: every template and any rules come back from their link as they were", () => {
  for (const { id } of TEMPLATES) {
    const state = { ...ADDRESS_DEFAULTS(), ticker: "UZTL", template: id, strategy: { ...ADDRESS_DEFAULTS().strategy, ...templateById(id).strategy } };
    assert.deepEqual(round(state), state, id);
  }
  const own = {
    ticker: "HMKBP", mode: "backtest", from: null, interval: "W", period: "5y", range: null, template: null,
    strategy: { buy: [{ left: of("bbu", { n: 30, k: 2.5 }), op: "xa", right: num(-1.5) }, { left: of("macds", { f: 5, s: 35, g: 5 }), op: "lt", right: of("macd") }, { left: of("rnp"), op: "gt", right: num(20) }],
      sell: [{ left: of("close"), op: "xb", right: of("ema", { n: 9 }) }], buyMode: "any", sellMode: "all", hold: false, stop: 7.5, take: 40, maxHold: 30, partPct: 50, partGain: 12 },
    account: { capital: 25e6, sizePct: 80, feePct: 0.3, minFee: 5000, slippagePct: 0, dividends: false, dividendTaxPct: 5, liquidity: false, participationPct: 20 },
    indicators: ["vol", "rsi", "sma200"], misread: false,
  };
  assert.deepEqual(round(own), own);
  const changed = { ...own, template: "golden", strategy: { ...own.strategy, ...templateById("golden").strategy } };
  changed.strategy.buy[0].left.params.n = 30;
  changed.strategy.sell[0].left.params.n = 30;
  assert.match(writeAddress(changed), /s=golden&f=30/);
  assert.deepEqual(round(changed), changed);
});

test("a tax left empty on purpose is not the same as one the link does not name", () => {
  assert.equal(readAddress("?t=A").account.dividendTaxPct, undefined);
  assert.equal(readAddress("?t=A&tax=").account.dividendTaxPct, null);
  const state = { ...ADDRESS_DEFAULTS(), account: { ...ADDRESS_DEFAULTS().account, dividendTaxPct: null } };
  assert.equal(round(state).account.dividendTaxPct, null);
});

test("a link from a stranger cannot bring values the page could not have set", () => {
  const state = readAddress("?t=<script>&iv=zz&per=zz&s=constructor&sl=-5&tp=NaN&cap=1e99&fee=900&sz=0&b=rsi_9999-xb-num_30&b=evil_1-xa-num_1&b=rsi_14-zz-num_1&b=rsi_14-xb-num_x&ind=__proto__,rsi&part=1e9");
  assert.equal(state.ticker, null);
  assert.deepEqual([state.interval, state.period, state.template], ["D", "1y", null]);
  assert.deepEqual([state.strategy.stop, state.strategy.take], [0, 0]);
  assert.ok(state.account.capital <= 1e13 && state.account.feePct <= 100 && state.account.sizePct >= 1 && state.account.participationPct <= 100);
  assert.deepEqual(state.strategy.buy.map((rule) => rule.left.params.n), [50]);
  assert.deepEqual(state.indicators, ["rsi"]);
  assert.equal(readAddress(`?${Array(9).fill("b=rsi_14-xb-num_30").join("&")}`).strategy.buy.length, 4);
});

test("a strategy the address names wrongly gives way to the page's first one, and the address says so", () => {
  const first = ADDRESS_DEFAULTS();
  for (const search of ["?s=nosuch&t=UZTL&sl=8", "?s=", "?s=constructor&f=10", "?b=evil_1-xa-num_1", "?s=nosuch&b=rsi_14-zz-num_1"]) {
    const state = readAddress(search);
    assert.equal(state.misread, true, search);
    assert.equal(state.template, first.template, search);
    assert.deepEqual([state.strategy.buy, state.strategy.sell], [first.strategy.buy, first.strategy.sell], search);
  }
  assert.equal(readAddress("?s=nosuch&sl=8").strategy.stop, 8, "what was understood stays");
});

test("own rules of which only some can be read are kept and told of; an empty list is meant", () => {
  const some = readAddress("?b=rsi_14-xb-num_30&b=evil_1-xa-num_1");
  assert.deepEqual([some.strategy.buy.length, some.template, some.misread], [1, null, true]);
  const none = readAddress("?b=");
  assert.deepEqual([none.strategy.buy, none.template, none.misread], [[], null, false]);
  assert.equal(readAddress("?s=sma&b=rsi_14-xb-num_30").misread, false);
  assert.equal(readAddress("?t=UZTL").misread, false);
  assert.doesNotMatch(writeAddress(readAddress("?s=nosuch")), /misread|nosuch/);
});

test("§6д: the simulation has an address of its own", () => {
  assert.equal(readAddress("?mode=sim").mode, "sim");
  assert.match(writeAddress({ ...ADDRESS_DEFAULTS(), mode: "sim" }), /mode=sim/);
});

test("own dates are in the address, win over the period and give way to the usual one when they are wrong", () => {
  const asked = readAddress("?t=HMKB&s=sma&from=2025-01-01&to=2025-12-31&per=3y");
  assert.deepEqual([asked.range, asked.from], [{ from: "2025-01-01", to: "2025-12-31" }, null]);
  assert.equal(writeAddress({ ...ADDRESS_DEFAULTS(), ticker: "HMKB", range: asked.range }), "?t=HMKB&s=sma&from=2025-01-01&to=2025-12-31");
  for (const wrong of ["from=2025-12-31&to=2025-01-01", "from=2025-02-30&to=2025-05-01", "from=2025-01-01", "to=2025-01-01", "from=yesterday&to=today"]) {
    const state = readAddress(`?t=HMKB&${wrong}&per=3y`);
    assert.deepEqual([state.range, state.period], [null, "1y"], wrong);
  }
  const fromChart = { ...ADDRESS_DEFAULTS(), ticker: "HMKB", range: asked.range, from: "chart" };
  assert.deepEqual([readAddress(writeAddress(fromChart)).from, readAddress(writeAddress(fromChart)).range], ["chart", asked.range]);
  assert.equal(readAddress("?t=HMKB&from=chart&per=3y").period, "3y", "the chart's own link is no date");
});
