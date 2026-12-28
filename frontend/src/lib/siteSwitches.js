/**
 * The owner's switches (catalogue/switches.py), read once per session by a
 * signed-in reader.
 *
 * Until the answer arrives, and when it never does, the calculated price stays
 * hidden and the catalog closed: showing what the owner has turned off is the
 * worse mistake.
 */
import React from 'react';
import { dataFetch } from '../session/dataFetch.js';
import { TOKEN_KEY } from '../session/session.js';
import { showWarnings } from './metricMarks.js';

let state = { valuation: false, metrics: 'new', warnings: false, catalogOpen: false, ready: false };
let request = null, askedBy = null;
const listeners = new Set();
const subscribe = listener => { listeners.add(listener); return () => listeners.delete(listener); };
const publish = next => { state = next; showWarnings(next.warnings); listeners.forEach(listener => listener()); };
const reader = () => globalThis.localStorage?.getItem(TOKEN_KEY) || globalThis.sessionStorage?.getItem(TOKEN_KEY) || '';

export function loadSiteSwitches({ again = false } = {}) {
  if (request && !again && askedBy === reader()) return request;
  if (askedBy !== reader()) {
    // Another session: what the last one was told does not open the catalog for this one.
    askedBy = reader();
    if (state.ready) publish({ ...state, catalogOpen: false, ready: false });
  }
  const asked = dataFetch('/api/site/switches')
    .then(response => response.ok ? response.json() : null)
    .catch(() => null)
    .then(data => {
      if (request !== asked) return; // a later question is on its way
      if (!data) request = null; // asked again by the next page, once signed in
      publish({ valuation: data?.valuation === true, metrics: data?.metrics === 'old' ? 'old' : 'new', warnings: data?.warnings === true, catalogOpen: data?.catalog === 'open', ready: true });
    });
  request = asked;
  return request;
}

/** The switches as they are known now, without asking for them. */
export const useSwitchState = () => React.useSyncExternalStore(subscribe, () => state);

/**
 * The shell stays mounted from sign-in to sign-out, so it asks once the reader
 * may read (`canRead`), again for another session, and after a failure when
 * the reader moves to another page (`view`).
 */
export function useSwitchReads({ canRead, token, view }) {
  React.useEffect(() => { if (canRead) loadSiteSwitches(); }, [canRead, token, view]);
}

export function useSiteSwitches() {
  React.useEffect(() => { loadSiteSwitches(); }, []);
  return useSwitchState();
}

/** Whether this reader has the catalog's administrator tools (session/catalogAccess.js); nobody does until told. */
export const CatalogTools = React.createContext(false);

/** What decides which of the catalog's functions this reader has: the switches and the reader. */
export function useCatalogFunctions() {
  const switches = useSiteSwitches(), tools = React.useContext(CatalogTools);
  return React.useMemo(() => ({ ...switches, tools }), [switches, tools]);
}

// The open catalog keeps these for administrators; «Оценка» is hidden from them too while its switch is off.
const TOOLS = new Set(['EQS', 'MON', 'PNL', 'ADM', 'FV']);
export const hasFunction = (code, { valuation, tools }) => !TOOLS.has(code) || Boolean(tools && (code !== 'FV' || valuation));

/** The functions a reader is offered. */
export const offered = (functions, access) => functions.filter(f => hasFunction(f.code ?? f, access));
/** The screen a link opens: a closed «Оценка» opens «Обзор» of the same company. */
export const openedFunction = (func, access) => hasFunction(func, access) ? func : 'SUM';
/** A closed market screen opens the catalog's own page instead. */
export const openedMarket = (market, access) => market && hasFunction(market, access) ? market : null;
