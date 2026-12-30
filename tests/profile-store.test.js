import test from "node:test";
import assert from "node:assert/strict";
import { drawingsProfile, fetchIndicators, mergeDrawings, readIndicators, saveIndicators } from "../frontend/src/lib/profileStore.js";

const level = (id, price = 10) => ({ id, tool: "hline", points: [{ time: 1, price }], splits: [] });
const ids = (items) => items.map((item) => item.id).join("");
const later = (ms = 15) => new Promise((resolve) => setTimeout(resolve, ms));

/** A profile kept by a server that refuses a write made from an older revision. */
function server(items = [], { fail = false } = {}) {
  const held = { items, revision: 1, fail, puts: 0 };
  held.request = async (address, options) => {
    if (held.fail) return new Response("{}", { status: 503 });
    if (options?.method === "PUT") {
      held.puts += 1;
      const body = JSON.parse(options.body);
      if (body.revision !== held.revision) return Response.json({ ok: false }, { status: 409 });
      held.items = body.items;
      held.revision += 1;
    }
    held.address = address;
    return Response.json({ ok: true, items: held.items, revision: held.revision });
  };
  return held;
}
const profile = (held, seen = {}) => drawingsProfile({ ticker: "UZTL", request: held.request, pause: 1,
  onItems: (items) => { seen.items = items; }, onSaved: (items) => { seen.saved = items; } });

test("what was drawn before signing in joins what the profile has", async () => {
  const held = server([level("a")]), seen = {};
  await profile(held, seen).open([level("b")]);
  assert.equal(held.address, "/api/chart-drawings/UZTL");
  assert.deepEqual([ids(seen.items), ids(held.items), ids(seen.saved)], ["ab", "ab", "ab"]);
});

test("nothing drawn here: the profile is read and not written", async () => {
  const held = server([level("a")]), seen = {};
  await profile(held, seen).open([]);
  assert.deepEqual([ids(seen.items), held.puts], ["a", 0]);
});

test("changes in a row are one write with the last of them", async () => {
  const held = server([]);
  const one = profile(held);
  await one.open([]);
  one.save([level("a")]); one.save([level("a"), level("b")]); one.save([level("b")]);
  await later();
  assert.deepEqual([ids(held.items), held.puts], ["b", 1]);
});

test("a change taken back before it was sent does not stop the ones after it", async () => {
  const held = server([level("a")]);
  const one = profile(held);
  await one.open([]);
  one.save([level("b")]); one.save([level("a")]);
  await later();
  one.save([level("c")]);
  await later();
  assert.deepEqual([ids(held.items), held.puts], ["c", 1]);
});

test("another device: added stays, deleted here goes, changed there stays", async () => {
  assert.equal(ids(mergeDrawings([level("a"), level("b")], [level("b"), level("c")], [level("a"), level("b"), level("d")])), "bdc");
  assert.equal(mergeDrawings([level("a")], [], [level("a", 99)])[0].points[0].price, 99);
  assert.equal(mergeDrawings([level("a")], [level("a", 5)], [level("a", 10)])[0].points[0].price, 5);
  assert.equal(ids(mergeDrawings([level("a")], [level("a")], [])), "");                  // deleted there
  const held = server([level("a")]);
  const one = profile(held);
  await one.open([]);
  held.items = [level("a"), level("z")];
  held.revision = 7;
  one.save([level("a"), level("b")]);
  await later();
  assert.equal(ids(held.items), "azb");
});

test("a failed write is made again with the next change, and leaving writes at once", async () => {
  const held = server([]), seen = {};
  const one = profile(held, seen);
  await one.open([]);
  held.fail = true;
  one.save([level("a")]);
  await later();
  assert.equal(seen.saved.length, 0);
  held.fail = false;
  one.save([level("a"), level("b")]);
  await one.close();
  assert.equal(ids(held.items), "ab");
});

test("the profile that cannot be read is never overwritten", async () => {
  const held = server([level("a")], { fail: true });
  const one = profile(held);
  await one.open([level("b")]);
  await one.close();
  assert.deepEqual([ids(held.items), held.puts], ["a", 0]);
});

test("a page served in place of the answer does not count as saved", async () => {
  for (const body of ["<!doctype html>", "{}"]) {
    const seen = {}, asked = [];
    const request = async (_, options) => { asked.push(options?.method || "GET"); return new Response(body, { status: 200 }); };
    await profile({ request }, seen).open([level("b")]);
    assert.deepEqual([seen.saved, seen.items, asked], [undefined, undefined, ["GET"]], body);
  }
});

test("the set of indicators: an empty answer is «never saved», unknown keys are dropped", async () => {
  const known = ["volume", "sma20"];
  const says = (settings) => fetchIndicators(known, async () => Response.json({ ok: true, settings }));
  assert.equal(await says({ indicators: [] }), null);
  assert.equal(await says({}), null);
  assert.deepEqual(await says({ indicators: ["sma20", "gone"] }), ["sma20"]);
  const held = new Map(), storage = { getItem: (k) => held.get(k) ?? null, setItem: (k, v) => held.set(k, v) };
  assert.equal(readIndicators(known, storage), null);
  saveIndicators([], storage);
  assert.deepEqual(readIndicators(known, storage), []);         // everything switched off is a choice
});
