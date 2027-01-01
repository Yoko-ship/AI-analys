const SIDE_BY_SIDE = 3;
/** First all of it in large batches; then only what failed, in smaller ones and later each time. */
export const PASSES = [{ after: 0, size: 20 }, { after: 500, size: 10 }, { after: 1500, size: 5 }, { after: 4000, size: 5 }];

const split = (list, size) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

/** Runs `job` over `list`, a few side by side. */
async function each(list, job) {
  const queue = [...list];
  await Promise.all(Array.from({ length: SIDE_BY_SIDE }, async () => { while (queue.length) await job(queue.shift()); }));
}
const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/**
 * Asks for every one of `wanted` in batches and resolves to those that could not be had. `ask(part)` answers
 * or throws; `take(part, answer)` keeps what has come. Only a batch that failed is asked for again: what an
 * answer does not have, it does not have. Nothing more is asked for once `alive()` is false.
 */
export async function loadAll(wanted, { ask, take, wait = pause, alive = () => true, passes = PASSES }) {
  let left = [...wanted];
  for (const { after, size } of passes) {
    if (!left.length || !alive()) break;
    if (after) await wait(after);
    const failed = [];
    await each(split(left, size), async (part) => {
      if (!alive()) return;
      let answer;
      try { answer = await ask(part); } catch { failed.push(...part); return; }
      take(part, answer);
    });
    left = failed;
  }
  return left;
}
