// What a member keeps in the profile and a visitor in the browser: the drawings of a
// security and the set of indicators (docs/chart-backtest/contract.md). The profile is
// written after the reader pauses, one request at a time, always with the latest.
import { DRAWINGS_MAX, readItems } from "./chartDrawings.js";

const PAUSE = 600;
const text = (item) => JSON.stringify(item);

/**
 * `mine` and `theirs` both grew from `base`. A drawing added or changed on either side
 * stays; one deleted here goes, unless the other side has changed it since. With an
 * empty base (a visitor who signs in) it is everything from both.
 */
export function mergeDrawings(base, mine, theirs) {
  const was = new Map(base.map((item) => [item.id, text(item)]));
  const here = new Map(mine.map((item) => [item.id, item]));
  const there = new Set(theirs.map((item) => item.id));
  const kept = theirs.flatMap((item) => {
    const own = here.get(item.id);
    if (!own) return was.has(item.id) && was.get(item.id) === text(item) ? [] : [item];
    return [was.has(item.id) && text(own) !== was.get(item.id) ? own : item];
  });
  const added = mine.filter((item) => !there.has(item.id) && was.get(item.id) !== text(item));
  return [...kept, ...added].slice(-DRAWINGS_MAX);
}

async function answer(request, address, body) {
  const response = await request(address, body === undefined ? undefined
    : { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await response.json().catch(() => null);
  // A page served in place of the answer is no answer: the browser's copy would be dropped for it.
  if (response.ok && data?.ok === true) return data;
  throw Object.assign(new Error(`HTTP ${response.status}`), { status: response.status });
}

/**
 * The drawings of one security in the profile. `onItems` is given the list whenever it
 * is not what the screen has; `onSaved(items)` once the profile holds them.
 */
export function drawingsProfile({ ticker, request, onItems, onSaved, pause = PAUSE }) {
  const address = `/api/chart-drawings/${encodeURIComponent(ticker)}`;
  let base = null, revision = null, mine = [], timer = null, busy = null, closed = false;
  const waiting = () => base === null || text(mine) !== text(base);

  async function read() {
    const data = await answer(request, address);
    const theirs = readItems(data.items);
    const merged = mergeDrawings(base || [], mine, theirs);
    base = theirs;
    revision = data.revision ?? null;
    if (text(merged) !== text(mine)) { mine = merged; if (!closed) onItems(merged); }
  }
  async function flush() {
    // With nothing to send there is nothing to await either: `busy` would be cleared before it is set.
    if (busy || !waiting()) return busy;
    busy = (async () => {
      try {
        if (base === null) await read();
        for (let turn = 0; waiting() && turn < 3; turn += 1) {
          const sent = mine;
          try {
            const data = await answer(request, address, { items: sent, revision });
            base = sent;
            revision = data.revision ?? revision;
          } catch (error) {
            if (error.status !== 409) throw error;
            await read();                              // drawn on another device meanwhile
          }
        }
        if (!waiting()) onSaved?.(mine);
      } catch { /* kept in the browser; the next change tries again */ } finally { busy = null; }
    })();
    return busy;
  }
  return {
    open(items) { mine = items; return flush(); },
    save(items) {
      if (items === mine) return;
      mine = items;
      clearTimeout(timer);
      timer = setTimeout(flush, pause);
    },
    /** Leaving the security: what is not in the profile yet goes at once. */
    close() { closed = true; clearTimeout(timer); return base !== null && waiting() ? flush() : Promise.resolve(); },
  };
}

// ── The set of indicators ───────────────────────────────────────────────────

const SETTINGS = "/api/chart-settings";
export const INDICATORS_KEY = "uz_chart_indicators";

export function readIndicators(known, storage = globalThis.localStorage) {
  try {
    const saved = JSON.parse(storage.getItem(INDICATORS_KEY));
    return Array.isArray(saved) ? saved.filter((key) => known.includes(key)) : null;
  } catch {
    return null;
  }
}

export function saveIndicators(keys, storage = globalThis.localStorage) {
  try { storage.setItem(INDICATORS_KEY, JSON.stringify(keys)); } catch { /* storage blocked or full */ }
}

/** The member's set, or null when none was ever saved: an empty list is the server's word for both. */
export async function fetchIndicators(known, request) {
  const { settings } = await answer(request, SETTINGS);
  const keys = Array.isArray(settings?.indicators) ? settings.indicators.filter((key) => known.includes(key)) : [];
  return keys.length ? keys : null;
}

export const putIndicators = (indicators, request) => answer(request, SETTINGS, { indicators });
