/**
 * The owner's switches (catalogue/switches.py), read once per visit by a
 * signed-in reader.
 *
 * Until the answer arrives, and when it never does, the calculated price stays
 * hidden: showing a valuation the owner has turned off is the worse mistake.
 */
import React from 'react';
import { dataFetch } from '../session/dataFetch.js';

let state = { valuation: false, metrics: 'new', ready: false };
let request = null;
const listeners = new Set();
const subscribe = listener => { listeners.add(listener); return () => listeners.delete(listener); };

export function loadSiteSwitches({ again = false } = {}) {
  if (request && !again) return request;
  request = dataFetch('/api/site/switches')
    .then(response => response.ok ? response.json() : null)
    .catch(() => null)
    .then(data => {
      if (!data) request = null; // asked again by the next page, once signed in
      state = { valuation: data?.valuation === true, metrics: data?.metrics === 'old' ? 'old' : 'new', ready: true };
      listeners.forEach(listener => listener());
    });
  return request;
}

export function useSiteSwitches() {
  React.useEffect(() => { loadSiteSwitches(); }, []);
  return React.useSyncExternalStore(subscribe, () => state);
}

/** The functions a reader is offered: «Оценка» leaves the list while it is hidden. */
export const offered = (functions, { valuation }) => valuation ? functions : functions.filter(f => (f.code ?? f) !== 'FV');
/** The screen a link opens: a hidden «Оценка» opens «Обзор» of the same company. */
export const openedFunction = (func, { valuation }) => func === 'FV' && !valuation ? 'SUM' : func;
