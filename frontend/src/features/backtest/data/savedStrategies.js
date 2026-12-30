// «Мои стратегии»: in the profile of a member, in the browser of a guest.
import { INDICATORS } from "../../../lib/backtest/indicators.js";
import { EMPTY } from "../model/strategy.js";

export const SAVED_KEY = "uz_backtest_strategies";
export const MOST_SAVED = 50;
export const LONGEST_NAME = 60;

const known = (rule) => [rule?.left, rule?.right].every((side) => side && (side.id === "num" ? Number.isFinite(side.value) : INDICATORS[side.id]));

/** A stored strategy, or null where it is not one any more. */
export function readSaved(entry) {
  const strategy = entry?.strategy;
  if (!entry?.id || !entry.name || !strategy || !Array.isArray(strategy.buy) || !Array.isArray(strategy.sell)) return null;
  if (![...strategy.buy, ...strategy.sell].every(known)) return null;
  return { id: String(entry.id), name: String(entry.name), strategy: { ...EMPTY, ...strategy }, result: entry.result || null };
}

export function readBrowser(storage = globalThis.localStorage) {
  try { return (JSON.parse(storage.getItem(SAVED_KEY)) || []).map(readSaved).filter(Boolean); } catch { return []; }
}

export function writeBrowser(list, storage = globalThis.localStorage) {
  if (list.length) storage.setItem(SAVED_KEY, JSON.stringify(list));
  else storage.removeItem(SAVED_KEY);
}

const sameName = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();
export const named = (list, name) => list.find((one) => sameName(one.name, name)) || null;

/** «Моя (2)»: the name itself while it is free, or with the first number that is. */
export function freeName(list, name) {
  let free = name;
  for (let n = 2; named(list, free); n += 1) free = `${name.slice(0, LONGEST_NAME - ` (${n})`.length)} (${n})`;
  return free;
}

/** The list with an entry put on top, or in the place of the one that has its id. */
export const put = (list, entry) => (list.some((one) => one.id === entry.id) ? list.map((one) => (one.id === entry.id ? entry : one)) : [entry, ...list]);
