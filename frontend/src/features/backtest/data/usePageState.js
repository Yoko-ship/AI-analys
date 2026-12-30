import React from "react";
import { splitLanguagePath } from "../../../lib/languagePath.js";
import { change } from "../model/state.js";
import { addressOf, isLink, readState } from "./address.js";

const here = () => splitLanguagePath(window.location.pathname).path === "/backtest";
// Left in the entry of history: a page reloaded is not a link from somebody.
const MINE = "backtestOwn";

/**
 * The page's settings, kept in its address: [state, act, byLink]. Changes replace the
 * address, so «Back» leaves the page; an address opened anew is read again.
 */
export function usePageState() {
  const [state, act] = React.useReducer(change, null, () => readState(window.location.search));
  const [byLink, setByLink] = React.useState(() => isLink(window.location.search) && !window.history.state?.[MINE]);
  React.useEffect(() => {
    if (!here()) return;
    const search = addressOf(state);
    if (search !== window.location.search || !window.history.state?.[MINE]) window.history.replaceState({ ...window.history.state, [MINE]: true }, "", `${window.location.pathname}${search}${window.location.hash}`);
  }, [state]);
  React.useEffect(() => {
    const onPop = () => {
      if (!here()) return;
      setByLink(isLink(window.location.search) && !window.history.state?.[MINE]);
      act({ type: "open", state: readState(window.location.search) });
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  return [state, act, byLink];
}
