import test from "node:test";
import assert from "node:assert/strict";
import {
  BRUSH_MAX, COLORS, DRAWINGS_MAX, TEXT_MAX, TOOLS, barIndex, changeDrawings, fibLevels, hitDrawing, magnetPrice, moveDrawing, moveHandle,
  openDrawings, outline, percentScale, pointsLeft, positionFigures, readDrawings, readItems, restate, rulerFigures, saveDrawings, simplify,
  startPosition, timeAt, trendPoints, xabcdRatios,
} from "../frontend/src/lib/chartDrawings.js";
import { toTime } from "../frontend/src/charts/lwCore.js";

const memory = (initial = {}) => {
  const held = new Map(Object.entries(initial));
  return { getItem: (key) => held.get(key) ?? null, setItem: (key, value) => held.set(key, value), removeItem: (key) => held.delete(key), held };
};
const KEY = "uz_chart_drawings:URTS";
const at = (date, price) => ({ time: toTime(date), price });
const near = (a, b, by = 1e-9) => assert.ok(Math.abs(a - b) <= by, `${a} is not ${b}`);
const item = (tool, points, more = {}) => ({ id: "a", tool, points, splits: [], ...more });
const run = (state, ...actions) => actions.reduce(changeDrawings, state);
const empty = () => openDrawings("URTS", memory());
/** Clicks one after another, as the canvas reports them. */
const placed = (state, tool, points, id = "a", more = {}) => run(state, { type: "tool", tool },
  ...points.map((point) => ({ type: "point", point, id, splits: [], ...more })));

const DAYS = ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-21", "2026-12-22"];
const daily = DAYS.map(toTime);

test("every tool of the reference is there and asks for its own number of points", () => {
  assert.deepEqual(Object.fromEntries(Object.entries(TOOLS).map(([key, { points }]) => [key, points])), {
    trend: 2, ray: 2, extended: 2, hline: 1, vline: 1, channel: 3, rect: 2, fib: 2, xabcd: 5, long: 1, short: 1,
    brush: 0, text: 1, emoji: 1, ruler: 2,
  });
  let state = run(empty(), { type: "tool", tool: "channel" });
  assert.equal(pointsLeft(state), 3);
  state = run(state, { type: "point", point: at(DAYS[0], 10), id: "a", splits: [] });
  assert.equal(pointsLeft(state), 2);
  assert.equal(state.items.length, 0);
  state = run(state, { type: "point", point: at(DAYS[1], 11), id: "a", splits: [] }, { type: "point", point: at(DAYS[2], 9), id: "a", splits: [] });
  assert.equal(state.items.length, 1);
  assert.deepEqual([state.tool, state.draft, state.selected], [null, [], "a"]);
});

// One of the ten tools of the specification: it is moved, recoloured and deleted like the others.
test("the ruler shows its figures and is kept", () => {
  const storage = memory();
  const state = placed(empty(), "ruler", [at(DAYS[0], 4000), at(DAYS[4], 4200)]);
  assert.deepEqual([state.items.length, state.selected], [1, "a"]);
  saveDrawings("URTS", state.items, storage);
  assert.deepEqual(readDrawings("URTS", storage), state.items);
  const figures = rulerFigures(state.items[0].points, daily);
  assert.deepEqual([figures.change, figures.bars, figures.from, figures.to], [200, 4, toTime(DAYS[0]), toTime(DAYS[4])]);
  near(figures.percent, 5);
  near(rulerFigures([at(DAYS[4], 4200), at(DAYS[0], 4000)], daily).percent, -100 / 21);
});

test("a drawing keeps the colour it was given, and nothing else passes for one", () => {
  const storage = memory();
  const drawn = placed(empty(), "trend", [at(DAYS[0], 10), at(DAYS[2], 12)]);
  const state = run(drawn, { type: "change", drawing: { ...drawn.items[0], color: COLORS[3] } });
  saveDrawings("URTS", state.items, storage);
  assert.equal(readDrawings("URTS", storage)[0].color, COLORS[3]);
  assert.equal(run(state, { type: "undo" }).items[0].color, undefined);
  assert.equal(readItems([{ ...drawn.items[0], color: "url(x)" }])[0].color, undefined);
  assert.equal(COLORS.length, 5);
});

test("drawings from the profile are not a step to undo", () => {
  const drawn = placed(empty(), "hline", [at(DAYS[0], 10)]);
  const state = run(drawn, { type: "load", items: [item("hline", [at(DAYS[0], 20)], { id: "b" })] });
  assert.deepEqual([state.items[0].id, state.selected, state.past.length], ["b", null, 1]);
});

test("Fibonacci levels run from the end of the move back to its start, up and down", () => {
  const up = fibLevels(100, 200), down = fibLevels(200, 100);
  assert.deepEqual(up.map((row) => row.level), [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1]);
  [200, 176.4, 161.8, 150, 138.2, 121.4, 100].forEach((price, i) => near(up[i].price, price, 1e-6));
  [100, 123.6, 138.2, 150, 161.8, 178.6, 200].forEach((price, i) => near(down[i].price, price, 1e-6));
});

test("a position states target, stop and the reward for the risk", () => {
  const long = positionFigures([at(DAYS[0], 4000), at(DAYS[2], 4400), at(DAYS[2], 3800)]);
  near(long.target, 10); near(long.stop, -5); near(long.ratio, 2);
  const short = positionFigures([at(DAYS[0], 4000), at(DAYS[2], 3700), at(DAYS[2], 4100)]);
  near(short.target, -7.5); near(short.stop, 2.5); near(short.ratio, 3);
  assert.equal(positionFigures([at(DAYS[0], 4000), at(DAYS[2], 4400), at(DAYS[2], 4000)]).ratio, null);
});

test("a position opens on the right side of its entry and its handles cannot cross it", () => {
  const long = startPosition("long", at(DAYS[1], 4000), { time: toTime(DAYS[4]), step: 100 });
  assert.deepEqual(long.map((point) => point.price), [4000, 4200, 3900]);
  assert.deepEqual(startPosition("short", at(DAYS[1], 4000), { time: toTime(DAYS[4]), step: 100 }).map((point) => point.price), [4000, 3800, 4100]);
  const drawing = item("long", long);
  assert.equal(moveHandle(drawing, 1, at(DAYS[5], 3500)).points[1].price, 4000);
  assert.equal(moveHandle(drawing, 2, at(DAYS[5], 4500)).points[2].price, 4000);
  const wider = moveHandle(drawing, 1, at(DAYS[6], 4300)).points;
  assert.deepEqual(wider.map((point) => point.time), [DAYS[1], DAYS[6], DAYS[6]].map(toTime));
  assert.equal(moveHandle(drawing, 0, at(DAYS[2], 5000)).points[0].price, 4200);
});

test("XABCD names the four ratios of its legs", () => {
  const ratios = xabcdRatios([100, 200, 150, 175, 110].map((price, i) => at(DAYS[i], price)));
  near(ratios.xb, 0.5); near(ratios.ac, 0.5); near(ratios.bd, 2.6); near(ratios.xd, 0.9);
  assert.equal(xabcdRatios([100, 100, 150, 175, 110].map((price, i) => at(DAYS[i], price))).xb, null);
});

test("a date stays on its own candle through days, minutes and weeks", () => {
  const m5 = DAYS.flatMap((day) => ["10:00", "10:05", "15:55"].map((time) => toTime(`${day}T${time}`)));
  const weekly = ["2026-12-18", "2026-12-22"].map(toTime);        // a week carries the last day traded in it
  assert.equal(barIndex(daily, toTime("2026-12-16")), 2);
  assert.equal(barIndex(m5, toTime("2026-12-16")), 6);            // the first candle of that day
  assert.equal(barIndex(weekly, toTime("2026-12-16")), 0);
  assert.equal(barIndex(weekly, toTime("2026-12-21")), 1);
  assert.equal(barIndex(daily, toTime("2026-12-16T10:05")), 2);   // drawn on M5, read on days
  assert.equal(barIndex(m5, toTime("2026-12-16T10:03")), 6);      // drawn on M1, read on M5
  assert.equal(barIndex(weekly, toTime("2026-12-16T10:05")), 0);
  assert.equal(barIndex(daily, toTime("2026-12-19")), 5);         // a day without a candle
  assert.equal(barIndex(daily, toTime("2027-01-20")), 6);         // nothing later is drawn yet
});

test("older than what is loaded is left of the first candle, and exact once it arrives", () => {
  const loaded = daily.slice(4);
  const early = barIndex(loaded, toTime(DAYS[0]));
  assert.ok(early < 0, `${early} must not be the first candle`);
  assert.ok(barIndex(loaded, toTime(DAYS[2])) > early);
  assert.equal(barIndex(daily, toTime(DAYS[0])), 0);
  assert.equal(timeAt(daily, 3), toTime(DAYS[3]));
  assert.equal(barIndex(daily, timeAt(daily, -3)), -3);
});

test("a brush keeps its place between two candles", () => {
  for (const place of [0.25, 2.5, 4.75, 6, 7.5, -1.5]) near(barIndex(daily, timeAt(daily, place), true), place, 1e-6);
});

test("the magnet takes the nearest of open, high, low and close, within reach", () => {
  const bar = { open: 100, high: 120, low: 90, close: 110 };
  assert.equal(magnetPrice(bar, 117, 10), 120);
  assert.equal(magnetPrice(bar, 104, 10), 100);
  assert.equal(magnetPrice(bar, 200, 10), 200);
  assert.equal(magnetPrice({ open: null, high: null, low: null, close: 110 }, 108, 10), 110);
});

test("a comparison's percent axis turns into a price and back", () => {
  const scale = percentScale(4000);
  near(scale.toAxis(4200), 5);
  near(scale.toPrice(5), 4200);
  for (const price of [0.0042, 3999.99, 56000]) near(scale.toPrice(scale.toAxis(price)), price, price * 1e-9);
});

const BOX = { width: 400, height: 200 };
const shape = (tool, spots, more) => outline(item(tool, spots.map(() => at(DAYS[0], 1)), more), spots.map(([x, y]) => ({ x, y })), BOX);

test("a ray leaves through one edge of the plot and an extended line through both", () => {
  assert.deepEqual(shape("trend", [[100, 100], [200, 50]]).lines[0].slice(0, 4), [100, 100, 200, 50]);
  assert.deepEqual(shape("ray", [[100, 100], [200, 50]]).lines[0].slice(0, 4), [100, 100, 300, 0]);
  assert.deepEqual(shape("ray", [[200, 50], [100, 100]]).lines[0].slice(0, 4), [200, 50, 0, 150]);
  assert.deepEqual(shape("extended", [[100, 100], [200, 50]]).lines[0].slice(0, 4), [0, 150, 300, 0]);
  assert.deepEqual(shape("ray", [[100, 100], [100, 50]]).lines[0].slice(0, 4), [100, 100, 100, 0]);
  assert.deepEqual(shape("hline", [[100, 70]]).lines[0].slice(0, 4), [0, 70, 400, 70]);
  assert.deepEqual(shape("vline", [[100, 70]]).lines[0].slice(0, 4), [100, 0, 100, 200]);
  // A ray that starts beyond the plot and still crosses it.
  assert.deepEqual(shape("ray", [[-100, 100], [0, 100]]).lines[0].slice(0, 4), [0, 100, 400, 100]);
  assert.deepEqual(shape("ray", [[-100, 100], [-200, 100]]).lines, []);
});

test("letters and dates stay on the plot while what they name is on it", () => {
  const say = { price: String, percent: String, ratio: String, date: () => "28 дек.", words: {}, width: () => 40 };
  const labels = (tool, spots) => outline(item(tool, spots.map((_, i) => at(DAYS[i], i + 1))), spots.map(([x, y]) => ({ x, y })), BOX, say).labels;
  const letter = labels("xabcd", [[50, 199], [100, 2], [150, 100], [200, 50], [250, 198]]).filter(({ text }) => "XABCD".includes(text));
  assert.equal(letter.length, 5);
  letter.forEach(({ y }) => assert.ok(y >= 12 && y <= 195, `${y}`));
  assert.deepEqual(labels("vline", [[380, 50]]).map(({ x, align }) => [x < 380, align]), [[true, "right"]]);
  assert.deepEqual(labels("vline", [[100, 50]]).map(({ x, align }) => [x > 100, align]), [[true, "left"]]);
});

test("a note and a ruler's figures are whole on a narrow plot", () => {
  const say = { price: String, percent: String, words: {}, width: (words) => words.length * 10, ruler: (_, short) => (short ? "+5 (2%)" : "+5 (2%) · 68 свечей · 4 июн. 26 г. – 8 сент. 26 г.") };
  const drawn = (tool, spots, width) => outline(item(tool, spots.map((_, i) => at(DAYS[i], i + 1)), { text: "Купить тут" }), spots.map(([x, y]) => ({ x, y })), { width, height: 200 }, say);
  assert.equal(drawn("ruler", [[50, 100], [150, 50]], 300).labels[0].text, "+5 (2%)");
  assert.match(drawn("ruler", [[50, 100], [150, 50]], 900).labels[0].text, /сент/);
  const note = drawn("text", [[280, 100]], 300);
  assert.equal(note.labels[0].x, 200);
  assert.deepEqual(note.areas[0].map(([x]) => x).sort((a, b) => a - b)[0], 200);
  assert.equal(drawn("text", [[100, 100]], 300).labels[0].x, 100);
  assert.equal(drawn("text", [[-40, 100]], 300).labels[0].x, -40);        // scrolled away, and goes with its day
});

test("a press finds the line under it, a handle first, and nothing beside it", () => {
  const drawings = [
    { drawing: item("trend", [], { id: "low" }), spots: [{ x: 0, y: 150 }, { x: 400, y: 150 }] },
    { drawing: item("trend", [], { id: "top" }), spots: [{ x: 100, y: 0 }, { x: 100, y: 200 }] },
    { drawing: item("rect", [], { id: "box" }), spots: [{ x: 200, y: 20 }, { x: 300, y: 80 }] },
  ].map(({ drawing, spots }) => ({ id: drawing.id, shape: outline(drawing, spots, BOX) }));
  assert.deepEqual(hitDrawing(drawings, { x: 50, y: 153 }, 6), { id: "low", handle: null });
  assert.deepEqual(hitDrawing(drawings, { x: 100, y: 150 }, 6), { id: "top", handle: null });   // the later one lies on top
  assert.equal(hitDrawing(drawings, { x: 50, y: 170 }, 6), null);
  assert.equal(hitDrawing(drawings, { x: 250, y: 50 }, 6), null);                               // inside a rectangle the chart still moves
  assert.deepEqual(hitDrawing(drawings, { x: 250, y: 20 }, 6), { id: "box", handle: null });
  assert.deepEqual(hitDrawing(drawings, { x: 398, y: 151 }, 6, "low"), { id: "low", handle: 1 });
});

test("moving a drawing keeps its shape, and stops at the last candle", () => {
  const line = item("trend", [at(DAYS[1], 10), at(DAYS[3], 12)]);
  assert.deepEqual(moveDrawing(line, { bars: 2, price: 1 }, daily).points, [at(DAYS[3], 11), at(DAYS[5], 13)]);
  assert.deepEqual(moveDrawing(line, { bars: 30, price: 0 }, daily).points.map((point) => point.time), [toTime(DAYS[4]), toTime(DAYS[6])]);
  // A minute kept from a finer interval is not lost by moving the price alone.
  const minute = item("trend", [at("2026-12-15T10:05", 10), at("2026-12-17T10:05", 12)]);
  assert.equal(moveDrawing(minute, { bars: 0, price: 1 }, daily).points[0].time, toTime("2026-12-15T10:05"));
  assert.equal(moveDrawing(item("hline", [at(DAYS[1], 10)]), { bars: 3, price: 2 }, daily).points[0].time, toTime(DAYS[1]));
});

test("everything can be undone and done again, and picking a tool is not a step", () => {
  let state = placed(empty(), "hline", [at(DAYS[0], 10)]);
  state = placed(state, "trend", [at(DAYS[0], 10), at(DAYS[2], 12)], "b");
  assert.equal(state.items.length, 2);
  assert.equal(trendPoints(state), 2);
  state = run(state, { type: "change", drawing: { ...state.items[1], points: [at(DAYS[1], 1), at(DAYS[2], 2)] } }, { type: "undo" });
  assert.equal(state.items[1].points[0].price, 10);
  state = run(state, { type: "undo" });
  assert.deepEqual(state.items.map((one) => one.id), ["a"]);
  state = run(state, { type: "redo" }, { type: "redo" });
  assert.equal(state.items[1].points[0].price, 1);
  state = run(state, { type: "select", id: "a" }, { type: "remove" });
  assert.deepEqual([state.items.length, state.selected], [1, null]);
  state = run(state, { type: "clear" });
  assert.deepEqual([state.items.length, state.cleared], [0, true]);
  state = run(state, { type: "undo" });
  assert.deepEqual([state.items.length, state.cleared], [1, false]);
  assert.equal(run(empty(), { type: "undo" }, { type: "redo" }, { type: "clear" }).past.length, 0);
});

test("Esc gives up the draft first, then the tool, then the selection", () => {
  let state = run(placed(empty(), "hline", [at(DAYS[0], 10)]), { type: "tool", tool: "trend" }, { type: "point", point: at(DAYS[0], 1), id: "b", splits: [] });
  assert.equal(trendPoints(state), 1);
  state = run(state, { type: "escape" });
  assert.deepEqual([state.tool, state.draft.length, state.items.length], [null, 0, 1]);
  state = run(state, { type: "select", id: "a" }, { type: "escape" });
  assert.equal(state.selected, null);
  assert.equal(run(state, { type: "escape" }), state);               // nothing left: the key belongs to the page
});

test("what is drawn returns for that security only, and damaged storage is an empty chart", () => {
  const storage = memory();
  const state = placed(placed(empty(), "trend", [at(DAYS[0], 10), at(DAYS[2], 12)]), "text", [at(DAYS[1], 11)], "b", { text: "  уровень <b>  " });
  saveDrawings("urts", state.items, storage);
  assert.deepEqual([...storage.held.keys()], [KEY]);
  assert.deepEqual(readDrawings("URTS", storage), state.items);
  assert.equal(state.items[1].text, "уровень <b>");
  assert.deepEqual(readDrawings("UZNF", storage), []);
  saveDrawings("URTS", [], storage);
  assert.equal(storage.held.size, 0);
  for (const raw of ["{", "null", "[]", '{"v":9,"items":[]}', '{"v":1,"items":{"a":1}}']) assert.deepEqual(readDrawings("URTS", memory({ [KEY]: raw })), []);
  const good = item("hline", [at(DAYS[0], 10)]);
  const bad = [null, { ...good, tool: "constructor" }, { ...good, points: [] }, { ...good, points: [{ time: "x", price: 1 }] },
    { ...good, points: [{ time: 1, price: null }] }, item("text", [at(DAYS[0], 1)], { text: "" }), item("emoji", [at(DAYS[0], 1)], { text: "<img>" })];
  assert.deepEqual(readDrawings("URTS", memory({ [KEY]: JSON.stringify({ v: 1, items: [...bad, good] }) })), [good]);
  const blocked = { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("full"); }, removeItem() { throw new Error("blocked"); } };
  assert.deepEqual(readDrawings("URTS", blocked), []);
  saveDrawings("URTS", state.items, blocked);
});

test("the store has limits", () => {
  let state = empty();
  for (let i = 0; i < DRAWINGS_MAX + 3; i += 1) state = placed(state, "hline", [at(DAYS[0], i + 1)], `d${i}`);
  assert.equal(state.items.length, DRAWINGS_MAX);
  assert.equal(state.full, true);
  const text = placed(empty(), "text", [at(DAYS[0], 1)], "a", { text: "ж".repeat(500) });
  assert.equal(text.items[0].text.length, TEXT_MAX);
  assert.equal(placed(empty(), "text", [at(DAYS[0], 1)], "a", { text: "   " }).items.length, 0);

  const wave = Array.from({ length: 5000 }, (_, i) => ({ x: i / 4, y: Math.sin(i / 5) * 80 }));
  const kept = simplify(wave, 1);
  assert.ok(kept.length <= BRUSH_MAX && kept.length > 50, `${kept.length} points`);
  assert.deepEqual([kept[0], kept.at(-1)], [wave[0], wave.at(-1)]);
  assert.equal(simplify(Array.from({ length: 300 }, (_, i) => ({ x: i, y: i })), 1).length, 2);
});

test("a split moves what was drawn before it once, and not again after a reload", () => {
  const split = { ex_date: "2026-12-17", ratio: 5, factor: 0.2, kind: "split" };
  const old = { ex_date: "2024-11-26", ratio: 5, factor: 0.2, kind: "split" };
  const storage = memory();
  const drawn = placed(empty(), "trend", [at(DAYS[0], 4000), at(DAYS[4], 4200)], "a", { splits: [old] });
  saveDrawings("URTS", drawn.items, storage);
  const stored = () => readDrawings("URTS", storage);
  const prices = (items) => items[0].points.map((point) => point.price);
  const before = stored();
  assert.equal(restate(before, [old]), before);                      // known when it was drawn
  const once = restate(before, [old, split]);
  assert.deepEqual(prices(once), [800, 4200]);                       // a point after the split is in the new share already
  saveDrawings("URTS", once, storage);
  assert.deepEqual(prices(restate(stored(), [split, old])), [800, 4200]);
  // The same split under a date corrected by a day is not another one.
  assert.deepEqual(prices(restate(stored(), [old, { ...split, ex_date: "2026-12-16" }])), [800, 4200]);
  // An answer that covers a shorter span names fewer splits; nothing is taken back.
  assert.deepEqual(prices(restate(stored(), [])), [800, 4200]);
  assert.deepEqual(prices(restate(before, [{ ex_date: "2026-12-17", ratio: 5 }])), [800, 4200]);
  // Undo does not bring back a price of the old share.
  const state = run(run(drawn, { type: "remove" }), { type: "restate", splits: [old, split] }, { type: "undo" });
  assert.deepEqual(prices(state.items), [800, 4200]);
  // The levels of a position belong to its entry.
  const position = item("long", [at(DAYS[0], 4000), at(DAYS[5], 4400), at(DAYS[5], 3800)]);
  assert.deepEqual(prices(restate([position], [split])), [800, 880, 760]);
});
