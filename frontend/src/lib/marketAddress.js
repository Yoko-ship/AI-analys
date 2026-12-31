// Shares and bonds are two segments of one page. Bonds are named in its address
// (/market?type=bond), so a link, a reload and Back open them; shares are the bare
// /market. Every other part of the query (screener, view) belongs to someone else.
import { localizedPath, splitLanguagePath } from "./languagePath.js";

export const BONDS_ADDRESS = "/market?type=bond";
const barePath = (pathname) => splitLanguagePath(pathname).path.replace(/\/+$/, "") || "/";

/** «bond» or «stock» as the address says, null when it is not the board's address. */
export function addressedMarketType({ pathname, search }) {
  const path = barePath(pathname);
  if (path === "/bonds") return "bond";
  if (path !== "/market") return null;
  return new URLSearchParams(search).get("type") === "bond" ? "bond" : "stock";
}

/** The board's address with its segment set to `type`, the rest of it unchanged. */
export function marketAddress({ pathname, search, hash = "" }, type) {
  const query = new URLSearchParams(search);
  if (type === "bond") query.set("type", "bond"); else query.delete("type");
  const text = query.toString();
  return `${pathname}${text ? `?${text}` : ""}${hash}`;
}

/** An old /bonds link becomes the board's own address, in place. */
export function settleBondsAddress(browser = window) {
  const { pathname } = browser.location;
  if (barePath(pathname) !== "/bonds") return;
  browser.history.replaceState(browser.history.state, "", localizedPath(BONDS_ADDRESS, splitLanguagePath(pathname).language));
}
