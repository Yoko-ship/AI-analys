import test from "node:test";
import assert from "node:assert/strict";
import { createSimulation, dividendOf, place, step } from "../frontend/src/lib/backtest/simulation.js";
import { NEW_TICKET, changeTicket, orderOf, sentTicket, startPrice } from "../frontend/src/features/backtest/sim/ticket.js";
import { SIM_COPY } from "../frontend/src/features/backtest/sim/copy/index.js";
import { calendarOf } from "../frontend/src/features/backtest/sim/calendar.js";
import { simSpec } from "../frontend/src/features/backtest/sim/simSpec.js";
import { flightsOf, saidOf } from "../frontend/src/features/backtest/sim/effects.js";
import { cardsOf } from "../frontend/src/features/backtest/sim/cards.js";
import { goalText } from "../frontend/src/features/backtest/sim/goal.js";
import { historyRows } from "../frontend/src/features/backtest/sim/historyRows.js";
import { arc } from "../frontend/src/features/backtest/ui/motion.js";
import { SETTINGS } from "./backtest-history.js";

const plain = (text) => String(text).replace(/\s/g, " ");
const ACCOUNT = { capital: 1e6, feePct: 0, minFee: null, slippagePct: 0, liquidity: true, participationPct: 10, dividendTaxPct: null };
const day = (close, rest = {}) => ({ time: null, open: close, high: close + 1, low: close - 1, close, volume: 1e6, level: 3, turnover: 1e8, typical: 1e8, events: [], ...rest });
const simOf = (count = 80, account = {}) => createSimulation({ account: { ...ACCOUNT, ...account }, settings: SETTINGS, past: Array.from({ length: count }, (_, i) => day(100 + (i % 7))) });
const gameOf = (sim, rest = {}) => ({ id: "g", hidden: true, security: null, dates: null, sim, ...rest });
const ru = SIM_COPY.ru;

test("a ticket opens at a price and an RSI of its side, which follow the market until typed over", () => {
  assert.deepEqual([startPrice(10000, "buy", "limit"), startPrice(10000, "sell", "limit"), startPrice(10000, "buy", "stop"), startPrice(10000, "sell", "stop")], [9700, 10300, 10300, 9500]);
  assert.deepEqual([startPrice(3.21, "buy", "limit"), startPrice(250, "buy", "limit"), startPrice(0.0042, "sell", "limit")], [3.11, 242.5, 0.0043]);
  let ticket = changeTicket(NEW_TICKET, { type: "limit" });
  assert.deepEqual([orderOf(ticket, 100).price, orderOf(ticket, 200).price], [97, 194]);
  ticket = changeTicket(ticket, { price: 90 });
  assert.deepEqual([orderOf(ticket, 100).price, orderOf(ticket, 200).price], [90, 90]);
  assert.equal(orderOf(changeTicket(ticket, { price: 0 }), 100).price, 0, "a field left empty is not the default again");
  assert.equal(orderOf(changeTicket(ticket, { side: "sell" }), 100).price, 103);
  assert.deepEqual((({ above, rsi }) => [above, rsi])(orderOf(changeTicket(NEW_TICKET, { type: "rsi" }), 100)), [false, 30]);
  assert.deepEqual((({ above, rsi }) => [above, rsi])(orderOf(changeTicket(changeTicket(NEW_TICKET, { type: "rsi" }), { side: "sell" }), 100)), [true, 75]);
});

test("another unit keeps the size of the order", () => {
  const figures = { quantity: 1520, gross: 152345.67 };
  assert.equal(changeTicket(NEW_TICKET, { unit: "shares" }, figures).amount, 1520);
  assert.equal(changeTicket(NEW_TICKET, { unit: "sum" }, figures).amount, 152345);
  assert.equal(changeTicket({ ...NEW_TICKET, unit: "sum", amount: 5 }, { unit: "pct" }, figures).amount, 100);
});

test("a stop and a take go with a purchase only, and an empty one is not used", () => {
  const ticket = changeTicket(NEW_TICKET, { bracket: true });
  assert.deepEqual(orderOf(ticket, 100).bracket, { stop: 8, take: 20 });
  assert.deepEqual(orderOf({ ...ticket, stop: 0, take: 0 }, 100).bracket, { stop: 0, take: 0 }, "the switch is on with nothing set: the order is not sent");
  assert.equal(orderOf(changeTicket(ticket, { side: "sell" }), 100).bracket, null);
});

test("once sent a ticket is ready for the next order", () => {
  const sent = sentTicket({ ...NEW_TICKET, type: "rsi", rsi: 20, above: false });
  assert.deepEqual([sent.type, sent.rsi, sent.price], ["market", null, null]);
  assert.equal(sentTicket({ ...NEW_TICKET, type: "limit", price: 5 }).type, "limit");
});

test("hidden days have numbers and no dates; known ones have their dates, before and after the end", () => {
  const sim = step(step(simOf(), day(100)), day(101)), hidden = calendarOf(gameOf(sim), ru, "ru");
  assert.equal(hidden.name(sim.start), "День 1");
  assert.equal(hidden.name(sim.start + 2), "День 3");
  assert.equal(hidden.name(sim.start - 5), "до старта");
  assert.ok(hidden.times.every((time, i) => !i || time > hidden.times[i - 1]));
  const dates = Array.from({ length: 82 }, (_, i) => new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10));
  const over = calendarOf(gameOf({ ...sim, over: true }, { dates }), ru, "ru");
  assert.deepEqual(over.times, hidden.times, "the candles and what was drawn on them stay where they are");
  assert.match(over.name(sim.start), /21 мар\. 25/);
  const known = calendarOf(gameOf({ ...sim, bars: sim.bars.map((bar, i) => ({ ...bar, time: Date.UTC(2025, 0, 1 + i) / 1000 })) }, { hidden: false }), ru, "ru");
  assert.equal(known.times[0], Date.UTC(2025, 0, 1) / 1000);
  assert.equal(known.axis, null);
});

test("the chart begins sixty days before the start and has no candle that has not come", () => {
  const sim = step(simOf(140), day(105)), game = gameOf(sim), calendar = calendarOf(game, ru, "ru");
  const { spec } = simSpec({ sim, calendar, ticket: orderOf(NEW_TICKET, 105), copy: ru, lang: "ru" });
  assert.equal(spec.series[0].options.priceFormat.formatter(-1), "", "no price below zero");
  const [candles, average] = spec.series;
  assert.deepEqual([candles.data.length, average.data.length], [61, 61]);
  assert.equal(average.data.filter(({ value }) => value == null).length, 0, "SMA 50 is warmed up by the days before");
  assert.deepEqual([spec.panes.length, spec.series.length], [0, 2]);
});

test("lines of the average price and of orders, arrows of trades, and the RSI pane while it is needed", () => {
  let sim = place(simOf(), { side: "buy", type: "market", unit: "shares", amount: 100, bracket: { stop: 8, take: 20 } });
  sim = step(sim, day(100));
  sim = step(place(sim, { side: "buy", type: "market", unit: "shares", amount: 50 }), day(100));
  sim = step(place(sim, { side: "sell", type: "market", unit: "pct", amount: 50 }), day(110));
  sim = place(sim, { side: "sell", type: "rsi", above: true, rsi: 80, unit: "pct", amount: 100 });
  const build = (ticket) => simSpec({ sim, calendar: calendarOf(gameOf(sim), ru, "ru"), ticket: orderOf(ticket, 110), copy: ru, lang: "ru" }).spec;
  const spec = build(NEW_TICKET), [candles] = spec.series;
  assert.deepEqual(candles.lines.map(({ title }) => title), ["Средняя цена", "стоп-лосс", "тейк-профит"]);
  assert.ok(candles.lines.every(({ axisLabelVisible }) => axisLabelVisible));
  // The colour is the side's: both of these sell.
  assert.equal(candles.lines[1].color, candles.lines[2].color);
  assert.notEqual(candles.lines[0].color, candles.lines[1].color);
  assert.deepEqual(candles.markers.map(({ shape, text }) => [shape, plain(text)]), [["arrowUp", "купил"], ["arrowUp", "+50"], ["arrowDown", "½ +10%"]]);
  assert.notEqual(candles.markers[0].color, candles.markers[2].color);
  assert.equal(spec.panes.length, 1);
  assert.deepEqual(spec.series.at(-1).lines.map(({ price }) => price), [80]);
  sim = { ...sim, orders: [] };
  assert.equal(build(NEW_TICKET).panes.length, 0);
  assert.deepEqual(build({ ...NEW_TICKET, type: "rsi" }).series.at(-1).lines.map(({ price }) => price), [30]);
});

test("what happened on a day is said in words and flies to where it counts", () => {
  const effects = [{ kind: "triggered", side: "sell", rsi: 76.4, above: true, level: 75 }, { kind: "sell", amount: 240000 }, { kind: "sell", amount: -40000 }, { kind: "partial", side: "sell", quantity: 100, of: 250 }, { kind: "dividend", amount: 5000 }, { kind: "buy", quantity: 70 }];
  const said = plain(saidOf(effects, { copy: ru, lang: "ru", participationPct: 10 }));
  assert.match(said, /RSI 76: заявка «продать, когда RSI выше 75» сработала/);
  assert.match(said, /Продано 100 из 250 шт: за день можно взять не больше 10% объёма/);
  assert.equal(saidOf([{ kind: "sell", amount: 1 }], { copy: ru, lang: "ru", participationPct: 10 }), null);
  assert.deepEqual(flightsOf(effects), [{ to: "position", quantity: 70 }, { to: "goal", amount: 200000 }, { to: "goal", amount: 5000, dividend: true }]);
});

test("a purchase filled in part and ended the same day promises nothing more", () => {
  const say = (more) => plain(saidOf([{ kind: "partial", side: "buy", quantity: 100, of: 250 }, ...more], { copy: ru, lang: "ru", participationPct: 10 }));
  assert.match(say([]), /Остаток исполнится в следующие дни/);
  for (const more of [{ kind: "ended", reason: "stop" }, { kind: "short", side: "buy" }]) assert.doesNotMatch(say([more]), /исполнится/);
  assert.match(say([{ kind: "ended", reason: "stop" }]), /Сработал стоп-лосс: остаток покупки снят/);
});

test("a report's card has no year or date in the hidden mode and says what is held", () => {
  const report = { kind: "report", period: "Q2", income: 2e11, income_kind: "total_income", net_income: 3e10, income_yoy: 12, net_income_yoy: -7 };
  const sim = step(place(simOf(), { side: "buy", type: "market", unit: "shares", amount: 100 }), day(100, { events: [report] }));
  const make = (game) => cardsOf({ game, day: game.sim.day, calendar: calendarOf(game, ru, "ru"), copy: ru, lang: "ru" });
  const [card] = make(gameOf(sim));
  assert.deepEqual(card.rows.slice(0, 2).map(([, value]) => value), ["День 2", "6 мес."]);
  assert.match(plain(card.foot), /У вас 100 шт\. Решите, держать или продавать/);
  assert.doesNotMatch(JSON.stringify(card), /20\d\d/);
  const yearly = { ...sim, bars: sim.bars.map((bar) => ({ ...bar, events: bar.events.map((event) => ({ ...event, period: "FY" })) })) };
  assert.equal(make(gameOf(yearly))[0].rows[1][1], "год");
  const known = { ...gameOf({ ...sim, bars: sim.bars.map((bar, i) => ({ ...bar, time: i * 86400 + 1.7e9, events: bar.events.map((event) => ({ ...event, period: "2026Q2", date: "2026-07-30" })) })) }), hidden: false };
  assert.deepEqual(make(known)[0].rows.slice(0, 2).map(([, value]) => value), ["30.07.2026", "6 мес. 2026"]);
  assert.match(cardsOf({ game: gameOf({ ...sim, quantity: 0 }), day: 1, calendar: calendarOf(gameOf(sim), ru, "ru"), copy: ru, lang: "ru" })[0].foot, /Позиции нет/);
});

test("a dividend's card tells what is credited, what is still to come and what was missed", () => {
  const dividend = { kind: "dividend", id: 1, amount: 5, yield: 4, recordDay: 1, record_estimated: true, pay_estimated: false };
  let sim = step(place(simOf(), { side: "buy", type: "market", unit: "shares", amount: 100 }), day(100));
  sim = step(sim, day(100, { events: [dividend] }));
  const foot = (game, on = game.sim.day) => plain(cardsOf({ game, day: on, calendar: calendarOf(game, ru, "ru"), copy: ru, lang: "ru" })[0].foot);
  assert.match(foot(gameOf(sim)), /\+500 сум за 100 шт\./);
  assert.match(foot(gameOf(sim)), /поступят/);
  const paid = step(sim, day(100, { events: [{ kind: "payment", id: 1 }] }));
  assert.equal(foot(gameOf(paid)), "Зачислено +500 сум за 100 шт.");
  assert.equal(foot(gameOf(paid), 2), "Зачислено +500 сум за 100 шт.");
  assert.equal(foot(gameOf({ ...sim, held: [[0, 0]], quantity: 0 })), "Бумаги не было в позиции — дивиденды не получены");
  assert.equal(foot(gameOf({ ...sim, held: [[0, 0]], quantity: 100 })), "Бумаги не было в позиции на дату реестра — дивиденды не получены", "bought after that day");
  assert.equal(dividendOf(paid, dividend).paid, true);
});

test("the goal's per cent is short however far it goes", () => {
  assert.deepEqual([0, 12.4, -8, 99.96, 100, 2350].map((pct) => goalText(pct, "ru")), ["0%", "12%", "-8%", "99%", "100%", "×23,5"]);
});

test("the three languages have the same words", () => {
  const shape = (value) => (typeof value === "function" ? "()" : Array.isArray(value) ? value.map(shape) : value && typeof value === "object" ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, shape(value[key])])) : typeof value);
  assert.deepEqual(shape(SIM_COPY.uz), shape(ru));
  assert.deepEqual(shape(SIM_COPY.en), shape(ru));
});

test("a quick button gives its own share, whatever the unit was", () => {
  const inShares = changeTicket(NEW_TICKET, { unit: "shares" }, { quantity: 300, gross: 3e5 });
  assert.equal(inShares.amount, 300);
  for (const ticket of [NEW_TICKET, inShares]) assert.deepEqual((({ unit, amount }) => [unit, amount])(changeTicket(ticket, { unit: "pct", amount: 50 })), ["pct", 50]);
});

test("an order filled over several days has an arrow for each and one text for all of it", () => {
  const sim = { ...simOf(), day: 6, quantity: 50, average: 100 }, bars = [...sim.bars, ...Array.from({ length: 6 }, () => day(100))];
  const buy = (n, on, quantity, id) => ({ n, day: on, side: "buy", quantity, price: 100, fee: 0, pnl: null, pnlPct: null, part: false, order: id });
  const sell = (n, on, quantity, pnl) => ({ n, day: on, side: "sell", quantity, price: 110, fee: 0, pnl, pnlPct: 10, part: true, order: 3 });
  const trades = [buy(1, 1, 100, 1), buy(2, 2, 30, 1), buy(3, 3, 20, 2), sell(4, 5, 60, 600), { ...sell(5, 6, 40, 0), price: 100, pnlPct: 0 }];
  const game = gameOf({ ...sim, bars, trades }), { spec } = simSpec({ sim: game.sim, calendar: calendarOf(game, ru, "ru"), ticket: orderOf(NEW_TICKET, 100), copy: ru, lang: "ru" });
  assert.deepEqual(spec.series[0].markers.map(({ text }) => plain(text)), ["", "купил", "+20", "", "½ +6%"]);
});

test("a plaque goes in an arc over both ends, whole until half way, small and gone at the end", () => {
  const frames = arc({ x: 500, y: 300 }, { x: 900, y: 200 });
  const place = ({ transform }) => transform.match(/-?[\d.]+(?=px)/g).map(Number), size = ({ transform }) => Number(/scale\(([\d.]+)\)/.exec(transform)[1]);
  assert.deepEqual([frames[0].offset, frames[1].offset, frames.at(-1).offset], [0, 0.2, 1]);
  assert.deepEqual([place(frames[1]), place(frames.at(-1))], [[500, 300], [900, 200]]);
  assert.ok(Math.min(...frames.map((frame) => place(frame)[1])) < 200, "it rises over the goal");
  assert.ok(frames.every(({ offset }, i) => !i || offset > frames[i - 1].offset));
  assert.deepEqual([frames[9].opacity, size(frames[9])], [1, 1]);
  assert.deepEqual([frames.at(-1).opacity, size(frames.at(-1))], [0, 0.35]);
});

test("an order gathered over days is one row: the average price, the whole quantity, how long it took", () => {
  const thin = (price) => day(price, { open: price, volume: 1000 });
  let sim = place(simOf(80, { feePct: 1 }), { side: "buy", type: "market", unit: "shares", amount: 300 });
  for (const price of [100, 110, 120]) sim = step(sim, thin(price));
  sim = step(place(sim, { side: "sell", type: "market", unit: "shares", amount: 150 }), thin(130));
  sim = step(sim, thin(140));
  const [sale, purchase, ...rest] = historyRows(sim.trades);
  assert.equal(sim.trades.length, 5);
  assert.equal(rest.length, 0);
  assert.deepEqual([purchase.side, purchase.quantity, purchase.price, purchase.days, purchase.day, purchase.pnl], ["buy", 300, 110, 3, 3, null]);
  assert.deepEqual([sale.side, sale.quantity, sale.days, sale.part], ["sell", 150, 2, true]);
  assert.ok(Math.abs(sale.price - (100 * 130 + 50 * 140) / 150) < 1e-9);
  const sold = sim.trades.filter(({ side }) => side === "sell");
  assert.ok(Math.abs(sale.pnl - sold.reduce((sum, { pnl }) => sum + pnl, 0)) < 1e-9);
  assert.ok(Math.abs(sale.pnlPct - sale.pnl / (150 * sim.average) * 100) < 1e-6);
  assert.ok(Math.abs(purchase.fee - 330) < 1e-9);
});

test("trades without an order, dividends and those of an older game stay on their own, as they were", () => {
  const trade = (n, rest) => ({ n, day: n, side: "buy", reason: "market", quantity: 10, price: 100, fee: 1, pnl: null, pnlPct: null, part: false, ...rest });
  const trades = [trade(1), trade(2), trade(3, { order: 1 }), trade(4, { order: 1, side: "dividend", pnl: 5, pnlPct: 2 }), trade(5, { order: 7, side: "sell", pnl: 0, pnlPct: 0 })];
  const rows = historyRows(trades);
  assert.deepEqual(rows.map(({ n }) => n), [5, 4, 3, 2, 1]);
  assert.ok(rows.every(({ days, price, quantity }) => days === 1 && price === 100 && quantity === 10));
});

test("the button says what was asked for; only an order in shares promises their number", () => {
  const { ticket } = ru.sim;
  assert.equal(ticket.send("buy", ticket.size.pct.buy("100")), "Купить на 100% денег");
  assert.equal(ticket.say.spend("32 400 сум", "324", "100"), "Спишется 32 400 сум, около 324 шт по 100.");
  assert.equal(ticket.say.spendExact("32 400 сум", "324", "100"), "Спишется 32 400 сум за 324 шт по 100.");
  assert.equal(ticket.send("sell", ticket.size.pct.sell("100")), "Продать всю позицию");
  assert.equal(SIM_COPY.uz.sim.ticket.send("sell", SIM_COPY.uz.sim.ticket.size.pct.sell("50")), "Pozitsiyaning 50% ini sotish");
  assert.doesNotMatch(ru.sim.sent.market("buy", ticket.size.pct.buy("50")), /шт/);
});

test("the questions, the refusals and the notes read as asked for", () => {
  const { question, setup, notes } = ru.sim;
  assert.deepEqual([question.again("UZTL"), question.begin("UZTL"), question.stay], ["Начать заново с UZTL?", "Начать с UZTL", "Остаться"]);
  assert.equal(question.arrived("HMKB", "TMYS"), "У вас идёт игра по HMKB. Продолжить её или начать с TMYS?");
  assert.equal(question.arrived(null, "TMYS"), "У вас идёт игра со случайной бумагой. Продолжить её или начать с TMYS?");
  assert.equal(setup.refused.short({ has: 0, need: 60 }), "Нет дней с торгами, нужно 60");
  assert.match(setup.refused.short({ has: 12, need: 60 }), /12.*60/);
  assert.equal(notes.history("12.08.2026"), "История с 12.08.2026");
  assert.equal(notes.lastYears(1), "Торги прекращены, берём последний год торгов");
});

test("an order that takes longer than a day promises no filling the next day, in any language", () => {
  const promise = { ru: /исполнится|по открытию/i, uz: /bajariladi|ochilishida/i, en: /\bfills\b|open\b/i };
  for (const [lang, { sim: { ticket, sent } }] of Object.entries(SIM_COPY)) {
    for (const said of [...Object.values(ticket.slow), sent.market("buy", "X", true), sent.met("X", true), sent.quick(50, true), sent.quick(100, true)]) assert.doesNotMatch(said, promise[lang], said);
    for (const said of [sent.market("buy", "X", false), sent.met("X", false), sent.quick(50, false)]) assert.match(said, promise[lang], said);
  }
});
