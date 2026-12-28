import React from "react";
import {
  MARKET_FUNCTIONS, TAB_KEYS, commandText, isEmptyCommand, parseCommand, tickerIndex,
} from "../../../lib/terminalCommands.js";
import { logTerminalEvent } from "../../../lib/terminalJournal.js";
import { catalogContext, screenFromUrl, screenUrl } from "../../../lib/terminalWorkspace.js";
import { offered, openedFunction, openedMarket, useCatalogFunctions } from "../../../lib/siteSwitches.js";
import { terminalCopy } from "./terminalCopy.js";

// Functions with a screen today. The rest are recognised (HELP lists them,
// marked «скоро») and open a "coming" panel instead of failing as unknown.
export const READY_FUNCTIONS = new Set(["SUM", "PL", "BS", "RAT", "DVD", "CF", "CN", "DQ", "RV", "REC", "FV"]);
const OVERLAYS = new Set(["HELP", "LAST"]);
const LAST_KEY = "uz_terminal_last";
const LAST_SIZE = 8;
// Customer decision 2026-10-17: the terminal opens on history from 2020, and
// the reader can extend it back to 2015 (?h=all). The stored data is unchanged.
export const DEFAULT_FROM_YEAR = 2020;

// The screen lives in the address bar (/catalog?t=SQBN&f=PL), so
// every screen is linkable and the browser's Back and Forward walk the
// terminal's history like Esc does.
function readUrl() { return screenFromUrl(window.location.href); }
function writeUrl(screen, push) {
  const url = screenUrl(screen, window.location.href);
  if (url === `${window.location.pathname}${window.location.search}${window.location.hash}`) return false;
  window.history[push ? "pushState" : "replaceState"](window.history.state, "", url);
  return true;
}

function readLast() {
  try {
    const items = JSON.parse(sessionStorage.getItem(LAST_KEY) || "[]");
    return Array.isArray(items) ? items : [];
  } catch {
    return [];
  }
}

function rememberScreen(screen) {
  const text = commandText(screen);
  const items = [{ ...screen, text, at: Date.now() }, ...readLast().filter((s) => s.text !== text)].slice(0, LAST_SIZE);
  try { sessionStorage.setItem(LAST_KEY, JSON.stringify(items)); } catch { /* private mode */ }
  return items;
}

function isTyping(target) {
  return target && (/^(input|select|textarea)$/i.test(target.tagName) || target.isContentEditable);
}

export function useTerminal({ companies, ticker, setTicker, lang }) {
  const copy = terminalCopy(lang);
  const initial = React.useRef(readUrl()).current;
  const access = useCatalogFunctions();
  const [asked, setFunc] = React.useState(initial.func);
  // A link to a function this reader does not have opens the overview of the
  // same company, and one to a market screen the company itself.
  const func = openedFunction(asked, access);
  const [form, setFormState] = React.useState(initial.form);
  const [fullHistory, setFullHistoryState] = React.useState(initial.fullHistory);
  const [askedMarket, setMarket] = React.useState(initial.market);
  const market = openedMarket(askedMarket, access);
  const [scope, setScopeState] = React.useState(initial.scope);
  const [overlay, setOverlay] = React.useState(null);
  const [message, setMessage] = React.useState(null);
  const [last, setLast] = React.useState(readLast);
  const inputRef = React.useRef(null);
  const depth = React.useRef(0);
  const index = React.useMemo(() => tickerIndex(companies), [companies]);
  const state = React.useRef({ ticker, func, form, scope, market, fullHistory });
  state.current = { ticker, func, form, scope, market, fullHistory };
  const accessRef = React.useRef(access);
  accessRef.current = access;
  const markets = React.useMemo(() => offered(MARKET_FUNCTIONS, access), [access]);

  // A ticker named in the URL opens before the catalog's default issuer does.
  // Opening a screen by link is opening it, for the journal as for the reader.
  React.useEffect(() => {
    if (!initial.ticker) return;
    setTicker(initial.ticker);
    logTerminalEvent("cmd_run", { ticker: initial.ticker, function: initial.func, standard: initial.form });
  }, [initial, setTicker]);

  // The page's own choices (an issuer clicked in the list, the first issuer
  // opened by default) keep the address in step without adding history.
  React.useEffect(() => {
    // Until the switches are read, the address keeps the function it was opened with.
    if (ticker) writeUrl({ ticker, func: access.ready ? func : asked, form, scope, market, fullHistory }, false);
  }, [ticker, func, asked, access.ready, form, scope, market, fullHistory]);

  const go = React.useCallback((next, { push = true } = {}) => {
    const requested = { ...state.current, market: null, ...next };
    const screen = { ...requested, func: openedFunction(requested.func, accessRef.current),
      market: openedMarket(requested.market, accessRef.current), ...catalogContext(requested.form, requested.scope) };
    if (!screen.ticker && !screen.market) return;
    setOverlay(null);
    setMessage(null);
    if (screen.ticker && screen.ticker !== state.current.ticker) setTicker(screen.ticker);
    setMarket(screen.market || null);
    setScopeState(screen.form === "MSFO" ? screen.scope : "separate");
    setFunc(screen.func);
    setFormState(screen.form);
    if (writeUrl(screen, push) && push) depth.current += 1;
    setLast(rememberScreen(screen));
    logTerminalEvent("cmd_run", { ticker: screen.ticker, function: screen.market || screen.func, standard: screen.form });
  }, [setTicker]);

  const run = React.useCallback((text) => {
    const parsed = parseCommand(text, index, markets);
    // A line with a word the terminal does not know runs nothing: «SQBX FA»
    // is a mistyped ticker, and opening FA for whatever issuer is on screen
    // would answer a question nobody asked.
    if (parsed.unknown.length) {
      setMessage({ tone: "error", text: copy.unknown(parsed.unknown.join(" ")) });
      logTerminalEvent("cmd_unknown", { message: String(text).trim().slice(0, 200) });
      return false;
    }
    if (parsed.market) {
      if (OVERLAYS.has(parsed.market)) {
        setOverlay(parsed.market);
        setMessage(null);
      } else if (parsed.market === "CAT") {
        go({ market: null });
        requestAnimationFrame(() => inputRef.current?.focus());
      } else {
        go({ market: parsed.market });
        return true;
      }
      logTerminalEvent("cmd_run", { function: parsed.market });
      return true;
    }
    const target = parsed.ticker || state.current.ticker;
    if (!target) {
      if (parsed.func) setMessage({ tone: "error", text: copy.needTicker });
      return false;
    }
    if (isEmptyCommand(parsed)) return false;
    go({
      ticker: target,
      func: parsed.func || state.current.func || "SUM",
      form: parsed.form || state.current.form,
    });
    return true;
  }, [index, markets, go, copy]);

  // Apply the same catalog availability rule to links, commands and controls.
  const setForm = React.useCallback((value) => {
    const context = catalogContext(value, state.current.scope);
    setFormState(context.form);
    setScopeState(context.scope);
    writeUrl({ ...state.current, ...context }, false);
  }, []);

  const setScope = React.useCallback((value) => {
    const context = catalogContext(state.current.form, value);
    setScopeState(context.scope);
    writeUrl({ ...state.current, ...context }, false);
  }, []);

  const setFullHistory = React.useCallback((value) => {
    setFullHistoryState(value);
    writeUrl({ ...state.current, fullHistory: value }, false);
  }, []);

  const back = React.useCallback(() => {
    if (depth.current > 0) {
      depth.current -= 1;
      window.history.back();
    }
  }, []);

  React.useEffect(() => {
    const onPop = () => {
      const screen = readUrl();
      if (screen.ticker && screen.ticker !== state.current.ticker) setTicker(screen.ticker);
      setMarket(screen.market || null);
      setScopeState(screen.form === "MSFO" ? screen.scope : "separate");
      setFunc(screen.func);
      setFormState(screen.form);
      setFullHistoryState(screen.fullHistory);
      setOverlay(null);
      // An entry left by a session that had more functions: its address names the screen now shown.
      const opened = { func: openedFunction(screen.func, accessRef.current), market: openedMarket(screen.market, accessRef.current) };
      if (accessRef.current.ready && (opened.func !== screen.func || opened.market !== screen.market)) {
        writeUrl({ ...screen, ticker: screen.ticker || state.current.ticker, ...opened }, false);
      }
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [setTicker]);

  React.useEffect(() => {
    const onKey = (event) => {
      const inDialog = event.target instanceof Element && event.target.closest("dialog[open]");
      if (event.defaultPrevented || inDialog || event.ctrlKey || event.metaKey || event.altKey) return;
      const typing = isTyping(event.target);
      if (event.key === "/" && !typing) {
        event.preventDefault();
        inputRef.current?.focus();
      } else if (event.key === "Escape") {
        if (overlay) setOverlay(null);
        else if (!typing) back();
      } else if (!typing && state.current.ticker) {
        const tab = TAB_KEYS.find((t) => t.key === event.key);
        if (tab && openedFunction(tab.code, accessRef.current) === tab.code) go({ func: tab.code });
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [overlay, back, go]);

  const fromYear = fullHistory ? null : DEFAULT_FROM_YEAR;
  return { func, form, setForm, scope, setScope, market, fullHistory, setFullHistory, fromYear, overlay, setOverlay, message, setMessage, last, run, go, back, inputRef, index, markets };
}
