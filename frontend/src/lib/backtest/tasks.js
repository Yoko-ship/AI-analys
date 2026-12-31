// What takes over 100 ms, by name, so that the worker and the page run the same code.
import { barsFor } from "./bars.js";
import { compareIndustries, compareSecurities, compareStrategies } from "./compare.js";
import { monteCarlo } from "./montecarlo.js";
import { optimize } from "./optimize.js";

const TASKS = {
  monteCarlo: ({ equity, ...options }) => monteCarlo(equity, options),
  optimize: ({ intraday, interval, period, range = null, ...input }) => optimize({ ...input, set: input.set || barsFor(input.history, intraday, interval, period, { range }) }),
  compareStrategies, compareSecurities, compareIndustries,
};

export function runTask(name, input) {
  if (!Object.hasOwn(TASKS, name)) throw new Error(`Unknown backtest task: ${name}`);
  return TASKS[name](input);
}
