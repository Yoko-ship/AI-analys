import test from "node:test";
import assert from "node:assert/strict";
import { loadAll } from "../frontend/src/features/backtest/data/loadAll.js";

const SHARES = Array.from({ length: 104 }, (_, i) => `S${i}`);

/** Histories in memory, with the delays asked for instead of any waiting. `refuses(part, n)`: whether the n-th request fails. */
function shelf({ refuses = () => false, absent = [], alive } = {}) {
  const held = new Set(), asked = [], waits = [];
  let now = 0, most = 0;
  const run = (wanted) => loadAll(wanted, {
    ask: async (part) => {
      const n = asked.push(part);
      most = Math.max(most, now += 1);
      await new Promise(setImmediate);
      now -= 1;
      if (refuses(part, n)) throw Object.assign(new Error("503"), { status: 503 });
      return part.filter((ticker) => !absent.includes(ticker));
    },
    take: (part, got) => got.forEach((ticker) => held.add(ticker)),
    wait: async (ms) => { waits.push(ms); }, ...(alive && { alive }),
  });
  return { run, held, asked, waits, most: () => most };
}

test("three batches of six that fail once come by themselves, and only they are asked for again", async () => {
  const { run, held, asked, waits, most } = shelf({ refuses: (_, n) => n <= 3 });
  assert.deepEqual(await run(SHARES), []);
  assert.equal(held.size, 104);
  assert.deepEqual(waits, [500]);
  assert.deepEqual(asked.map((part) => part.length), [20, 20, 20, 20, 20, 4, 10, 10, 10, 10, 10, 10]);
  assert.deepEqual(asked.slice(6).flat().sort(), SHARES.slice(0, 60).sort());
  assert.equal(most(), 3);
});

test("what stays broken is asked for three times more, later each time, and then named; the rest is kept", async () => {
  const { run, held, asked, waits } = shelf({ refuses: (part) => part.includes("S25") });
  assert.deepEqual(await run(SHARES), ["S25", "S26", "S27", "S28", "S29"]);
  assert.deepEqual(waits, [500, 1500, 4000]);
  assert.equal(held.size, 99);
  assert.deepEqual(asked.slice(6).map((part) => part.length), [10, 10, 5, 5, 5]);
});

test("a share the answer does not have is not a failure and is not asked for again", async () => {
  const { run, held, asked, waits } = shelf({ absent: ["S3", "S50"] });
  assert.deepEqual(await run(SHARES), []);
  assert.deepEqual([held.size, asked.length, waits], [102, 6, []]);
});

test("once the page has left nothing more is asked for", async () => {
  let here = true;
  const { run, asked } = shelf({ refuses: () => { here = false; return true; }, alive: () => here });
  await run(SHARES);
  assert.equal(asked.length, 3, "the three on their way");
});

test("with nothing to ask for it asks for nothing", async () => {
  const { run, asked, waits } = shelf();
  assert.deepEqual([await run([]), asked, waits], [[], [], []]);
});
