// The amount of a trade counted in shares or in lots (acceptance document, Б.8).
// The form keeps shares; a lot is only another way to type and read them.

import { roundedDisplayValue } from "./format.js";

/** Shares in a lot, as the acceptance document sets it for every security. */
export const LOT_SHARES = 100;
export const QUICK = { pieces: [100, 500, 1000], lots: [1, 5, 10] };

const sharesIn = unit => unit === "lots" ? LOT_SHARES : 1;
// The ledger keeps six digits after the point; 0.1 + 0.2 must not become more.
const clean = number => roundedDisplayValue(number, 6);
const read = value => { const number = Number(value); return value === "" || value == null || !Number.isFinite(number) ? null : number; };
const write = number => number === null ? "" : String(clean(number));

/** What the field shows for so many shares. */
export const shownAmount = (shares, unit) => { const number = read(shares); return number === null ? "" : write(number / sharesIn(unit)); };
/** The shares behind what was typed. */
export const typedShares = (typed, unit) => { const number = read(typed); return number === null ? "" : write(number * sharesIn(unit)); };
/** One step of − or +, never below zero. */
export const stepShares = (shares, unit, step) => write(Math.max(0, (read(shares) ?? 0) + step * sharesIn(unit)));
/** Choosing lots rounds the shares to whole lots, one at least; choosing shares keeps them. */
export function changeUnit(shares, unit) {
  const number = read(shares);
  if (number === null || unit !== "lots") return shares;
  return write(Math.max(LOT_SHARES, roundedDisplayValue(number / LOT_SHARES) * LOT_SHARES));
}
/** The trade's sum before fees, or null while a part of it is missing. */
export function tradeSum(shares, price) {
  const amount = read(shares), each = read(price);
  return amount > 0 && each !== null && each >= 0 ? roundedDisplayValue(amount * each, 2) : null;
}
