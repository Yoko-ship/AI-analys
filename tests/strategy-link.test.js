import test from "node:test";
import assert from "node:assert/strict";
import { RETURN_KEY, dropChartState, keptChartState, openStrategy, strategyAddress } from "../frontend/src/lib/strategyLink.js";

function page(pathname, search = "") {
  const held = new Map(), events = [];
  const win = {
    location: { pathname, search },
    sessionStorage: { getItem: (k) => held.get(k) ?? null, setItem: (k, v) => held.set(k, v), removeItem: (k) => held.delete(k) },
    history: { pushState(_, __, address) { [win.location.pathname, win.location.search = ""] = address.split("?"); events.push(address); } },
    PopStateEvent: class { constructor(type) { this.type = type; } },
    dispatchEvent: (event) => events.push(event.type),
  };
  return { win, held, events };
}

test("the strategy test opens with the security, the interval and the period on the chart", () => {
  assert.equal(strategyAddress({ ticker: "uztl", interval: "m30", period: "1w" }), "/backtest?t=UZTL&iv=m30&per=1w&from=chart");
});

test("the way back is remembered, and the state is given to the same page once", () => {
  const { win, held, events } = page("/chart/UZTL", "?range=1w&iv=m30");
  openStrategy({ ticker: "UZTL", interval: "m30", period: "1w" }, { compare: ["HMKB"] }, { win });
  assert.equal(held.get(RETURN_KEY), "/chart/UZTL?range=1w&iv=m30");
  assert.match(events[0], /\/backtest\?t=UZTL&iv=m30&per=1w&from=chart$/);
  assert.equal(events[1], "popstate");
  assert.equal(keptChartState({ win }), null);                  // another page
  win.location.pathname = "/chart/UZTL";
  assert.deepEqual(keptChartState({ win }).compare, ["HMKB"]);
  dropChartState({ win });
  assert.equal(keptChartState({ win }), null);
});

test("blocked storage does not stop the reader", () => {
  const { win, events } = page("/company/UZTL");
  win.sessionStorage = { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("blocked"); } };
  assert.doesNotThrow(() => openStrategy({ ticker: "UZTL", interval: "D", period: "1y" }, {}, { win }));
  assert.equal(events.length, 2);
  assert.equal(keptChartState({ win }), null);
});
