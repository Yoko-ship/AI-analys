import test from "node:test";
import assert from "node:assert/strict";
import { addressedMarketType, marketAddress, settleBondsAddress } from "../frontend/src/lib/marketAddress.js";
import { missedSession } from "../frontend/src/lib/marketSession.js";

test("the board's address names its segment in every language", () => {
  assert.equal(addressedMarketType({ pathname: "/market", search: "" }), "stock");
  assert.equal(addressedMarketType({ pathname: "/market", search: "?type=bond" }), "bond");
  assert.equal(addressedMarketType({ pathname: "/uz/market", search: "?type=bond" }), "bond");
  assert.equal(addressedMarketType({ pathname: "/bonds", search: "" }), "bond");
  assert.equal(addressedMarketType({ pathname: "/news", search: "?type=bond" }), null);
});

test("changing the segment leaves the rest of the address alone", () => {
  assert.equal(marketAddress({ pathname: "/market", search: "?view=map", hash: "#x" }, "bond"), "/market?view=map&type=bond#x");
  assert.equal(marketAddress({ pathname: "/market", search: "?type=bond&view=map" }, "stock"), "/market?view=map");
  assert.equal(marketAddress({ pathname: "/market", search: "?type=bond" }, "stock"), "/market");
});

test("an old bonds link becomes the board's address without a new history entry", () => {
  const written = [];
  const browser = (pathname) => ({ location: { pathname }, history: { state: null, replaceState: (_, __, url) => written.push(url) } });
  settleBondsAddress(browser("/bonds"));
  settleBondsAddress(browser("/market"));
  assert.deepEqual(written, ["/market?type=bond"]);
});

test("a share missed the session only when its own last trade is older", () => {
  assert.equal(missedSession({ last_trade_date: "2021-07-27" }, "2026-12-28"), true);
  assert.equal(missedSession({ last_trade_date: "2026-12-28" }, "2026-12-28"), false);
  assert.equal(missedSession({}, "2026-12-28"), false);
  assert.equal(missedSession({ last_trade_date: "2021-07-27" }, null), false);
});
