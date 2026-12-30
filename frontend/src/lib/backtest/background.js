// Asking the worker for a task. The page itself answers where workers are not to be had.
import { runTask } from "./tasks.js";

let worker = null;
let lastId = 0;
const waiting = new Map();

function settle({ data: { id, result, error } }) {
  const asked = waiting.get(id);
  waiting.delete(id);
  if (!asked) return;
  if (error) asked.reject(new Error(error));
  else asked.resolve(result);
}

function giveUp() {
  worker?.terminate();
  worker = null;
  for (const { name, input, resolve, reject } of waiting.values()) {
    try { resolve(runTask(name, input)); } catch (error) { reject(error); }
  }
  waiting.clear();
}

/** The result of a task of tasks.js, calculated in the worker. */
export function inBackground(name, input) {
  return new Promise((resolve, reject) => {
    lastId += 1;
    waiting.set(lastId, { name, input, resolve, reject });
    try {
      if (!worker) {
        worker = new Worker(new URL("./worker.js", import.meta.url), { type: "module" });
        worker.onmessage = settle;
        worker.onerror = giveUp;
      }
      worker.postMessage({ id: lastId, name, input });
    } catch {
      giveUp();
    }
  });
}
