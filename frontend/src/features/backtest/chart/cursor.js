import React from "react";

const NOWHERE = { time: null, by: null };

/** What the pointer is at, shared by the charts of a screen: { time, by: the chart it is over }. Only what listens is drawn again. */
export function createCursor() {
  let now = NOWHERE;
  const readers = new Set();
  return {
    get: () => now,
    subscribe: (run) => { readers.add(run); return () => readers.delete(run); },
    set(time, by) {
      if (now.time === time) return;
      now = time == null ? NOWHERE : { time, by };
      readers.forEach((run) => run());
    },
  };
}

export const useCursor = (cursor) => React.useSyncExternalStore(cursor.subscribe, cursor.get);

/** The crosshair of a chart (`shown`, LwCanvas's `cursor`) follows the pointer over another. */
export function useSharedCursor(cursor, shown, name) {
  React.useEffect(() => cursor.subscribe(() => { const { time, by } = cursor.get(); if (by !== name) shown.current?.show(time); }), [cursor, shown, name]);
}
