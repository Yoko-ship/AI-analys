import test from "node:test";
import assert from "node:assert/strict";
import { islandNews, remember } from "../frontend/src/lib/island.js";

const row = (ticker, percent, day = "20261225", last = day) => ({ ticker, last_price: 10, last_trade_date: last, latestTradeChange: { day, value: 1, percent } });
const favorites = ["GRBK", "HMKB", "UZTL", "OLD1", "AAAA"].map(ticker => ({ ticker }));
const rows = [row("GRBK", -10.33), row("HMKB", 5), row("UZTL", 5.01), row("OLD1", 40, "20261224"), row("KVTS", 60), { ticker: "AAAA", last_price: 5 }];

test("only a favourite's move over 5% in the latest session is told, the largest first", () => {
  assert.deepEqual(islandNews({ favorites, rows, session: "20261225" }).map(item => [item.ticker, item.percent]), [["GRBK", -10.33], ["UZTL", 5.01]]);
});

test("a fired price alert comes before moves, and a read one is not told", () => {
  const notifications = [{ id: "a", kind: "price_threshold", ticker: "hmkb", price: 120, threshold: 110 }, { id: "b", kind: "price_threshold", ticker: "UZTL", read: true }, { id: "c", kind: "report", ticker: "UZTL" }];
  assert.deepEqual(islandNews({ notifications, favorites, rows, session: "20261225" }).map(item => item.key), ["price:a", "move:GRBK:20261225", "move:UZTL:20261225"]);
});

test("what was told is not told again until another session", () => {
  const told = new Set(remember(new Set(), "move:GRBK:20261225"));
  assert.deepEqual(islandNews({ favorites, rows, session: "20261225", told }).map(item => item.ticker), ["UZTL"]);
  const next = [row("GRBK", 6, "20261226")];
  assert.equal(islandNews({ favorites, rows: next, session: "20261226", told }).length, 1);
  assert.equal(remember(new Set(["1", "2", "3"]), "4", 2).join(), "3,4");
});
