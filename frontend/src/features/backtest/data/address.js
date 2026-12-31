// Between the page's state and its address, which holds every setting (§2, §6в).
import { DEFAULT_ACCOUNT, readAddress, writeAddress } from "../../../lib/backtest/address.js";
import { openState } from "../model/state.js";

export function readState(search) {
  const { template: _, from, indicators, account, ...given } = readAddress(search);
  // Not named by the link: as the site has it set.
  const participationPct = new URLSearchParams(search).has("part") ? account.participationPct : undefined;
  return openState({ ...given, shown: indicators, cameFrom: from, account: { ...account, participationPct } });
}

export function addressOf(state) {
  const { participationPct } = state.account;
  // In the simulation the address says what is played, and nothing of a share kept secret.
  const ticker = state.mode !== "sim" ? state.ticker : state.asked ? state.asked.ticker : state.played ?? null;
  const search = writeAddress({ ...state, ticker, indicators: state.shown, from: state.cameFrom });
  return participationPct === DEFAULT_ACCOUNT.participationPct ? `${search}${search ? "&" : "?"}part=${participationPct}` : search;
}

/** The address for someone else, who did not come from the reader's chart. */
export function sharedAddress(href) {
  const url = new URL(href);
  for (const key of ["from", "src"]) if (url.searchParams.get(key) === "chart") url.searchParams.delete(key);
  return url.href;
}

/** The address was opened with a strategy of someone's, not written by this page. */
export const isLink = (search) => ["s", "b", "x"].some((key) => new URLSearchParams(search).has(key));
