import React from "react";
import { fetchIndicators, putIndicators, readIndicators, saveIndicators } from "../lib/profileStore.js";
import { INDICATOR_KEYS } from "./chartOptions.jsx";

const FIRST = ["volume"];

/**
 * The indicators the reader keeps on: [keys, toggle]. A member's set comes from the
 * profile, a visitor's from the browser and goes to the profile at sign-in. `linked` is
 * what a link asks for: it is shown and not saved until the reader changes it.
 */
export function useChartSettings({ signedIn = false, apiFetch = null, linked = null }) {
  const [keys, setKeys] = React.useState(() => {
    const named = (linked || []).filter((key) => INDICATOR_KEYS.includes(key));
    return named.length ? named : readIndicators(INDICATOR_KEYS) || FIRST;
  });
  const touched = React.useRef(Boolean(linked?.length));
  const request = React.useRef(apiFetch);
  request.current = apiFetch;
  React.useEffect(() => {
    if (!signedIn || !request.current) return undefined;
    let alive = true;
    fetchIndicators(INDICATOR_KEYS, request.current).then((kept) => {
      if (!alive || touched.current) return undefined;
      if (kept) { saveIndicators(kept); setKeys(kept); return undefined; }
      const own = readIndicators(INDICATOR_KEYS);
      return own?.length ? putIndicators(own, request.current) : undefined;
    }).catch(() => { /* the browser's own set stays */ });
    return () => { alive = false; };
  }, [signedIn]);

  const keysRef = React.useRef(keys);
  keysRef.current = keys;
  const toggle = React.useCallback((key) => {
    touched.current = true;
    const next = keysRef.current.includes(key) ? keysRef.current.filter((one) => one !== key) : [...keysRef.current, key];
    keysRef.current = next;
    setKeys(next);
    saveIndicators(next);
    if (signedIn && request.current) putIndicators(next, request.current).catch(() => {});
  }, [signedIn]);
  return [keys, toggle];
}
