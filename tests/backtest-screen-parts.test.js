import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_ACCOUNT } from "../frontend/src/lib/backtest/address.js";
import { barsFor } from "../frontend/src/lib/backtest/bars.js";
import { cardOf, reportPeriod } from "../frontend/src/features/backtest/chart/cards.js";
import { priceSpec, tradeMarkers } from "../frontend/src/features/backtest/chart/priceSpec.js";
import { levelsOf, lockedBy, shownNow } from "../frontend/src/features/backtest/chart/shown.js";
import { addressOf, isLink, readState } from "../frontend/src/features/backtest/data/address.js";
import { chartAddress } from "../frontend/src/features/backtest/data/leave.js";
import { eventsOn } from "../frontend/src/features/backtest/model/events.js";
import { duration, percent, points, priceText, result, size } from "../frontend/src/features/backtest/model/format.js";
import { firstSecurity, outcomeOf, tradedLately } from "../frontend/src/features/backtest/model/run.js";
import { accountOf, change } from "../frontend/src/features/backtest/model/state.js";
import { COPY } from "../frontend/src/features/backtest/model/strategy.js";
import { bestOf, ordered, tableRow } from "../frontend/src/features/backtest/report/compareRows.js";
import { bestCell, cellTint } from "../frontend/src/features/backtest/report/grid.js";
import { tone } from "../frontend/src/features/backtest/report/tone.js";
import { tradeRows } from "../frontend/src/features/backtest/report/tradeRows.js";
import { findSecurities, otherKeys } from "../frontend/src/features/backtest/model/search.js";
import { fieldProblem } from "../frontend/src/features/backtest/ui/numberText.js";
import { placeTip } from "../frontend/src/features/backtest/tour/place.js";
import { placeLabels } from "../frontend/src/charts/markerLabels.js";
import { SETTINGS, historyOf, walk, weekdays } from "./backtest-history.js";

const plain = (text) => text.replace(/\s/g, " ");
const DAYS = weekdays(400, "2025-03-03");
const HISTORY = historyOf(walk(DAYS.length), { days: DAYS, ticker: "AAAA", as_of: DAYS.at(-1) });

test("an address opens the state it was written from", () => {
  let state = readState("?t=AAAA");
  for (const action of [
    { type: "template", id: "trsi" }, { type: "interval", interval: "W" }, { type: "period", period: "5y" }, { type: "risk", key: "stop", value: 8.5 }, { type: "risk", key: "partPct", value: 50 },
    { type: "risk", key: "partGain", value: 10 }, { type: "account", key: "capital", value: 25e6 }, { type: "account", key: "minFee", value: 5000 }, { type: "account", key: "dividendTaxPct", value: 5 },
    { type: "account", key: "liquidity", value: false }, { type: "shown", key: "macd" }, { type: "shown", key: "reports" }, { type: "join", side: "buy" },
  ]) state = change(state, action);
  const again = readState(addressOf(state));
  for (const key of ["ticker", "interval", "period", "strategy", "shown", "mode"]) assert.deepEqual(again[key], state[key], key);
  assert.deepEqual({ ...again.account }, { ...state.account });
});

test("a share of the volume named by the reader is in the address even when it is the usual one", () => {
  const named = change(readState("?t=AAAA"), { type: "account", key: "participationPct", value: DEFAULT_ACCOUNT.participationPct });
  assert.equal(readState(addressOf(named)).account.participationPct, DEFAULT_ACCOUNT.participationPct);
  assert.equal(readState("?t=AAAA").account.participationPct, undefined);
  const site = { ...SETTINGS, dividend_tax_pct: 5, liquidity: { ...SETTINGS.liquidity, participation_pct: 7 } };
  assert.deepEqual([accountOf(readState("?t=AAAA"), site).participationPct, accountOf(readState("?t=AAAA"), site).dividendTaxPct], [7, 5]);
  assert.equal(accountOf(named, site).participationPct, 10);
});

test("only an address with a strategy is somebody's link", () => {
  assert.equal(isLink("?t=AAAA&iv=D&per=1y&from=chart"), false);
  assert.equal(isLink("?t=AAAA&s=sma"), true);
});

test("the way back is to a page of this site", () => {
  const kept = (value) => ({ getItem: () => value });
  assert.equal(chartAddress("AAAA", kept("/company/AAAA?range=1y")), "/company/AAAA?range=1y");
  for (const bad of [null, "https://other.site/", "//other.site", "/\\other.site"]) assert.equal(chartAddress("AAAA", kept(bad)), "/company/AAAA");
  assert.equal(chartAddress("AAAA", { getItem: () => { throw new Error("blocked"); } }), "/company/AAAA");
});

test("a first visit gets the most easily traded security that still trades", () => {
  const items = [{ ticker: "A", level: 3, halted: true }, { ticker: "B", level: 1 }, { ticker: "C", level: 3 }, { ticker: "D", level: 3 }];
  assert.equal(firstSecurity(items).ticker, "C");
  assert.equal(firstSecurity(items.slice(0, 2)).ticker, "B");
  assert.equal(firstSecurity(items.slice(0, 1)).ticker, "A");
  assert.equal(firstSecurity([]), null);
});

test("days with trades are counted among the exchange's own", () => {
  const thin = { ...HISTORY, candles: HISTORY.candles.filter((_, i) => i % 5 === 0), market_days: DAYS };
  assert.deepEqual(tradedLately(thin, 60, DAYS.at(-1)), { traded: 12, of: 60 });
});

test("what the rules use stays on the chart, with the levels of the rules", () => {
  const trsi = readState("?t=AAAA&s=trsi"), sma = readState("?t=AAAA&s=sma");
  assert.deepEqual([...lockedBy(trsi.strategy)].sort(), ["rsi", "sma200"]);
  assert.deepEqual(levelsOf(trsi.strategy, "rsi"), [40, 70]);
  assert.deepEqual(levelsOf(sma.strategy, "rsi"), [30, 70]);
  assert.deepEqual(shownNow(sma), ["vol", "reports", "dividends"]);
  assert.ok(shownNow(change(trsi, { type: "shown", key: "vol" })).includes("rsi"));
  assert.deepEqual([...lockedBy(readState("?t=AAAA&s=bh").strategy)], []);
});

test("the chart has a pane for each indicator and an arrow for each side of a trade", () => {
  const state = readState("?t=AAAA&s=trsi"), set = barsFor(HISTORY, null, "D", "1y");
  const trades = [
    { entryIndex: 3, exitIndex: 9, part: true, reason: "part", pnl: 5, pnlPct: 10 }, { entryIndex: 3, exitIndex: 20, reason: "stop", pnl: -5, pnlPct: -8 },
  ];
  const { spec, legend, panesHeight } = priceSpec({ set, strategy: state.strategy, shown: shownNow(state), trades, context: { history: HISTORY }, copy: COPY.ru, lang: "ru" });
  assert.deepEqual(spec.panes.map(({ title }) => title), ["Объём", "RSI"]);
  assert.equal(panesHeight, spec.panes.reduce((sum, pane) => sum + pane.height, 0));
  assert.deepEqual(legend.map(({ name }) => name), ["SMA(200)"]);
  const marks = spec.series[0].markers;
  assert.deepEqual(marks.map(({ shape }) => shape), ["arrowUp", "arrowDown", "arrowDown"], "one purchase, two sales");
  assert.deepEqual(marks.map(({ text }) => text), ["", "½ +10%", "Стоп -8%"].map((text) => text.replace("-", percent(-1, "ru")[0])));
  assert.deepEqual(tradeMarkers([], [], COPY.ru, "ru"), []);
});

test("a report on a day without trades stands on the next candle, one of a halted security after its last day nowhere", () => {
  const reports = [{ date: DAYS[50] }, { date: "2099-01-01" }], set = barsFor(HISTORY, null, "D", "max");
  const on = (history) => eventsOn(history, set.bars, { reports: true, dividends: true }).map(({ date }) => date);
  assert.deepEqual(on({ ...HISTORY, reports }), [DAYS[50], "2099-01-01"]);
  assert.deepEqual(on({ ...HISTORY, reports, halted: true }), [DAYS[50]]);
  assert.deepEqual(on({ ...HISTORY, reports: [{ date: "2001-01-01" }] }), []);
});

test("the cards say what the report, the dividend or the split was", () => {
  const say = { copy: COPY.ru, lang: "ru", counted: true };
  assert.equal(reportPeriod("2025Q3", COPY.ru), "9 мес. 2025");
  const rows = new Map(cardOf({ type: "report", report: { date: "2025-10-30", period: "2025Q3", income: 4.2e11, income_kind: "total_income", net_income: null, net_income_yoy: 22, income_yoy: -3 } }, say).rows);
  assert.equal(plain(rows.get(COPY.ru.events.income)), "420 млрд сум");
  assert.equal(rows.get(COPY.ru.events.net), "—");
  const paid = new Map(cardOf({ type: "dividend", dividend: { decision: "2026-06-16", pay: "2026-08-14", pay_from: "2026-07-01", pay_estimated: false, amount: 1.32, yield_pct: 6.4 } }, say).rows);
  assert.equal(paid.get(COPY.ru.events.pay), "01.07.2026 – 14.08.2026");
  assert.equal(plain(paid.get(COPY.ru.events.amount)), "1,32 сум");
  assert.equal(cardOf({ type: "split", ratio: "1:5", date: "2025-11-25" }, say).title, "Сплит 1 к 5");
});

test("a result too small to see is written finer and has no colour", () => {
  assert.equal(result(-0.02, "en").slice(1), "0.02%");
  assert.equal(result(0, "ru"), "0%");
  assert.deepEqual([tone(0.04), tone(-0.04), tone(0.2), tone(-0.2), tone(null)], ["", "", "is-up", "is-down", ""]);
});

test("the comparison: an endless factor is first, a row without a result last both ways", () => {
  const rows = [{ id: "a", stats: { netPct: 5, profitFactor: Infinity, trades: 3, winRate: 100 } }, { id: "b", stats: { netPct: 9, profitFactor: 2, trades: 4, winRate: 50 } }, { id: "c" }].map((row, i) => tableRow(row, i, ({ id }) => id));
  assert.equal(bestOf(rows).id, "b");
  assert.deepEqual(ordered(rows, "profitFactor", -1).map(({ id }) => id), ["a", "b", "c"]);
  assert.deepEqual(ordered(rows, "net", 1).map(({ id }) => id), ["a", "b", "c"]);
  assert.equal(bestOf([rows[2]]), null);
  const idle = ["a", "b"].map((id, i) => tableRow({ id, stats: { netPct: 0, trades: 0 } }, i, (row) => row.id));
  assert.equal(bestOf(idle), null, "nobody bought anything: there is no best of nothing");
  assert.equal(bestOf([...idle, tableRow({ id: "c", stats: { netPct: -4, trades: 2 } }, 2, (row) => row.id)]).id, "a");
});

test("an industry says how many shares it has, not how many trades they made", () => {
  const industry = { id: "telecom", count: 2, members: [{}, {}], stats: { netPct: 5, trades: 4, winRate: 50 } };
  const row = tableRow(industry, 0, ({ id }) => id);
  assert.deepEqual([row.shares, row.count], [2, 4]);
  const idle = tableRow({ ...industry, stats: { netPct: 0, trades: 0 } }, 0, ({ id }) => id);
  assert.deepEqual([idle.shares, idle.count, bestOf([idle])], [2, 0, null], "the best is still chosen by trades");
  assert.equal(tableRow({ id: "a", stats: { netPct: 1, trades: 1 } }, 0, ({ id }) => id).shares, undefined);
});

test("a cell is greener the better it is", () => {
  const share = (value, goal = "net") => { const [, name, part] = /--(\w+)\) (\d+)%/.exec(cellTint(value, [-10, 5, 20], goal)); return [name, Number(part)]; };
  assert.equal(cellTint(0, [-10, 0, 20], "net", 0), "var(--surface-2)", "no trades: neither a profit nor a loss");
  assert.deepEqual(share(20), ["success", 62]);
  assert.equal(share(5)[0], "success");
  assert.ok(share(5)[1] < 62);
  assert.deepEqual(share(-10), ["danger", 62]);
  assert.match(cellTint(Infinity, [0.5, Infinity], "profitFactor"), /success\) 62%/);
});

test("the file of trades has figures as numbers and the time only within the day", () => {
  const trade = { n: 1, entryTime: Date.UTC(2026, 11, 1, 10, 5) / 1000, exitTime: Date.UTC(2026, 11, 3, 15) / 1000, entryPrice: 10.004, exitPrice: 11, reason: "signal", quantity: 5, pnl: 4.987, pnlPct: 9.95, seconds: 190500, worst: -1, best: 12 };
  const [head, day] = tradeRows([trade], COPY.ru, false);
  assert.equal(head.length, day.length);
  assert.deepEqual(day.slice(0, 6), [1, "2026-12-01", 10, "2026-12-03", 11, "Сигнал"]);
  assert.equal(tradeRows([trade], COPY.ru, true)[1][1], "2026-12-01 10:05");
});

test("the tour's tip is on the screen and off its block wherever the block stands", () => {
  const over = (a, b) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
  const box = ({ left, top }, { width, height }) => ({ left, top, right: left + width, bottom: top + height });
  for (const screen of [{ width: 1280, height: 800 }, { width: 360, height: 740 }, { width: 320, height: 568 }]) {
    for (const [left, top, width, height] of [[10, 70, 300, 60], [10, screen.height - 70, 300, 60], [screen.width - 330, 100, 320, 200], [12, 80, screen.width - 24, screen.height], [20, 64, 340, screen.height - 80], [0, -200, screen.width, 900]]) {
      const tip = { width: Math.min(340, screen.width - 24), height: 190 };
      const target = { left, top, width, height, right: left + width, bottom: top + height };
      const placed = placeTip(target, tip, screen), at = box(placed.tip, tip), name = JSON.stringify({ screen, target });
      assert.ok(at.left >= 0 && at.top >= 0 && at.right <= screen.width && at.bottom <= screen.height, `on the screen: ${name}`);
      assert.equal(over(at, box(placed.hole, placed.hole)), 0, `beside: ${name}`);
    }
  }
});

test("SMA(200) runs from the first day of a year's chart, and nothing is bought before it", () => {
  const days = weekdays(700, "2023-01-02"), history = historyOf(walk(days.length, 11), { days, ticker: "AAAA", as_of: days.at(-1) });
  const set = barsFor(history, null, "D", "1y"), state = change(readState("?t=AAAA"), { type: "template", id: "trsi" });
  const { result: run } = outcomeOf({ set, strategy: state.strategy, account: accountOf(state, SETTINGS), history, settings: SETTINGS });
  const { spec } = priceSpec({ set, strategy: state.strategy, shown: shownNow(state), trades: run.trades, context: { history }, copy: COPY.ru, lang: "ru" });
  const average = spec.series.find(({ key }) => key === "price:SMA(200)");
  // The candles before the test are on the chart too, pale; the average is there from the test's first day.
  assert.equal(average.data[0].time, set.all[0].time);
  const tested = average.data.filter(({ time }) => time >= set.bars[0].time);
  assert.equal(tested[0].time, set.bars[0].time);
  assert.ok(tested.every(({ value }) => Number.isFinite(value)));
  assert.ok(run.trades.length > 0);
  assert.ok(run.trades.every(({ entryTime }) => entryTime >= set.bars[0].time));
});

test("the file is never rounded more coarsely than the page, for a share of two hundredths and for a usual one", () => {
  const deal = { n: 1, reason: "signal", quantity: 5, pnl: -0.374, pnlPct: -0.04, worst: -0.04, best: 0.03, entryTime: Date.UTC(2026, 11, 1, 10) / 1000, exitTime: Date.UTC(2026, 11, 1, 10, 7) / 1000, seconds: 420 };
  const columns = (trade, minutes) => tradeRows([trade], COPY.ru, minutes)[1];
  for (const [entryPrice, exitPrice, file] of [[0.02134, 0.98765, [0.0213, 0.9877]], [1854.404, 0.99996, [1854.4, 1]], [1, 12.345, [1, 12.35]]]) {
    const row = columns({ ...deal, entryPrice, exitPrice }, true);
    assert.deepEqual([row[2], row[4]], file);
    assert.deepEqual([row[2], row[4]].map((value) => plain(priceText(value, "ru"))), [entryPrice, exitPrice].map((value) => plain(priceText(value, "ru"))), "as on the page");
  }
  const row = columns({ ...deal, entryPrice: 10, exitPrice: 10 }, true);
  assert.equal(duration(row[9] * 86400, "ru"), duration(deal.seconds, "ru"), "seven minutes stay seven");
  assert.deepEqual([row[7], row[8], row[10], row[11]], [-0.37, -0.04, -0.04, 0.03]);
});

test("the best cell has traded; without trades there is none", () => {
  const cell = (value, trades) => ({ value, trades });
  assert.equal(bestCell([cell(0, 0), cell(-4, 2), cell(-9, 5)]).value, -4);
  assert.equal(bestCell([cell(3, 1), cell(Infinity, 2)]).value, Infinity);
  assert.equal(bestCell([cell(0, 0), cell(0, 0)]), null);
});

test("a loss that is called one has no minus", () => {
  assert.deepEqual([-8, -4.06, -0.03, 14.6].map((value) => plain(size(value, "ru"))), ["8%", "4,1%", "0,03%", "14,6%"]);
});

test("no price below zero is written beside a chart of prices", () => {
  const state = readState("?t=AAAA"), set = barsFor(HISTORY, null, "D", "1y");
  const { spec } = priceSpec({ set, strategy: state.strategy, shown: shownNow(state), trades: [], context: { history: HISTORY }, copy: COPY.ru, lang: "ru" });
  const { formatter } = spec.series[0].options.priceFormat;
  assert.equal(formatter(-4000), "");
  assert.equal(formatter(0), "0");
});

test("a difference of two per cents is in points", () => {
  assert.deepEqual(["ru", "uz", "en"].map((lang) => plain(points(-42.94, lang))), ["-42,9 п.п.", "-42,9 f.p.", "-42.9 pp"]);
  assert.equal(plain(points(3, "ru")), "+3 п.п.");
  assert.equal(points(null, "ru"), "—");
});

test("results of sales side by side stand at different heights, and none is left out", () => {
  const apart = (labels) => labels.every((a, i) => labels.slice(i + 1).every((b) => Math.abs(a.x - b.x) >= (a.width + b.width) / 2 || Math.abs(a.y - b.y) >= 14));
  const at = (x, y = 100, rest = {}) => ({ x, y, width: 44, up: true, ...rest });
  const near = placeLabels([at(50), at(60), at(75), at(200)], { height: 300 });
  assert.ok(apart(near));
  assert.deepEqual([near[0].y, near[3].y], [100, 100], "one with room of its own does not move");
  assert.ok(near[1].y < near[0].y);
  assert.deepEqual(placeLabels([at(50), at(120), at(190)], { height: 300 }).map(({ y }) => y), [100, 100, 100], "zoomed in they come back");
  // No room above: below, and still apart and inside.
  const crowd = placeLabels(Array.from({ length: 12 }, (_, i) => at(100 + i * 4, 20)), { height: 300 });
  assert.equal(crowd.length, 12);
  assert.ok(apart(crowd) && crowd.every(({ y }) => y >= 7 && y <= 293));
  const under = placeLabels([at(50, 200, { up: false }), at(60, 200, { up: false })], { height: 300 });
  assert.ok(under[1].y > under[0].y);
  // An arrow of the next candle is not written over, unless there is nowhere else.
  const [beside] = placeLabels([at(50)], { height: 300, arrows: [{ x: 60, y: 100, width: 14, height: 14 }] });
  assert.ok(beside.y <= 86);
  const [full] = placeLabels([at(50)], { height: 300, arrows: [{ x: 60, y: 150, width: 14, height: 300 }] });
  assert.equal(full.y, 100);
});

test("the simulation's address says what is played, and nothing of a share kept secret", () => {
  const link = readState("?mode=sim&t=TMYS");
  assert.deepEqual([link.asked, addressOf(link)], [{ ticker: "TMYS", link: true }, "?mode=sim&t=TMYS&s=sma"], "until it is answered a reload asks again");
  const open = change(link, { type: "played", ticker: "HMKB" });
  assert.deepEqual([open.asked, open.ticker, addressOf(open)], [null, "HMKB", "?mode=sim&t=HMKB&s=sma"]);
  const secret = change(link, { type: "played", ticker: null });
  assert.equal(addressOf(secret), "?mode=sim&s=sma");
  assert.equal(addressOf(change(secret, { type: "mode", mode: "backtest" })), "?t=TMYS&s=sma", "the backtest keeps its own");
  assert.equal(readState("?t=TMYS").asked, null);
});

test("a share chosen in the backtest is brought to the simulation, one nobody chose is not", () => {
  const sim = { type: "mode", mode: "sim" };
  assert.deepEqual(change(readState("?t=UZTL"), sim).asked, { ticker: "UZTL", link: false });
  assert.equal(change(change(readState(""), { type: "firstTicker", ticker: "HMKB" }), sim).asked, null);
  let state = change(change(readState("?t=UZTL"), sim), { type: "played", ticker: null });
  state = change(state, { type: "mode", mode: "backtest" });
  assert.equal(change(state, sim).asked, null, "there and back is not another question");
  assert.equal(change(change(state, { type: "ticker", ticker: "KVTS" }), sim).asked.ticker, "KVTS");
});

test("a ticker typed with the keyboard in the other alphabet is found, and only when nothing else is", () => {
  const items = [{ ticker: "HMKB", name: "Hamkorbank" }, { ticker: "UZTL", name: "Uztelecom" }];
  assert.deepEqual([otherKeys("рьли"), otherKeys("HMKB")], ["hmkb", "рьли"]);
  assert.deepEqual(findSecurities(items, "рьли").items.map(({ ticker }) => ticker), ["HMKB"]);
  assert.deepEqual(findSecurities(items, "Хамкорбанк").items.map(({ ticker }) => ticker), ["HMKB"]);
  assert.deepEqual(findSecurities(items, "ъъъ").items, []);
  // A ticker in Cyrillic ranks as a ticker: above a company whose name merely sounds so.
  const named = [{ ticker: "AAAA", name: "Hmkb savdo" }, ...items];
  for (const query of ["HMKB", "ХМКБ"]) assert.deepEqual(findSecurities(named, query).items.map(({ ticker }) => ticker), ["HMKB", "AAAA"], query);
});

test("a field with a name of its own says its range in short", () => {
  const say = (text, name) => fieldProblem(text, { min: 0, max: 10, value: 1, lang: "ru", name }, true);
  assert.equal(say("11", "Комиссия"), "Комиссия: от 0 до 10");
  assert.equal(say("10", "Комиссия"), null);
  assert.match(say("11", null), /^Число от 0 до 10\. В расчёте остаётся 1\./);
});

test("a chosen trade is brighter than the others, and the trades can be put away", () => {
  const history = historyOf(walk(300)), set = barsFor(history, null, "D", "1y"), at = (entryIndex, exitIndex, pnl) => ({ entryIndex, exitIndex, entryPrice: 100, exitPrice: 100 + pnl, pnl, pnlPct: pnl });
  const trades = [at(5, 20, 10), at(40, 60, -5)];
  const price = (rest) => priceSpec({ set, strategy: { buy: [], sell: [] }, shown: [], trades, context: { history }, copy: COPY.ru, lang: "ru", ...rest }).spec.series[0];
  const alpha = (color) => Number(/([\d.]+)\)$/.exec(color)[1]);
  const [won, lost] = price({}).boxes;
  assert.equal(alpha(won.fill), alpha(lost.fill));
  assert.notEqual(won.fill, lost.fill);
  const [chosen, other] = price({ selected: trades[0] }).boxes;
  assert.ok(alpha(chosen.fill) > alpha(won.fill) && alpha(other.fill) < alpha(lost.fill));
  assert.deepEqual([price({ tradesShown: false }).boxes, price({ tradesShown: false }).markers], [[], []]);
});
