import { dataFetch as fetch } from "../session/dataFetch.js";
import React from 'react';
import {createCatalogRequestCache, readJson} from '../lib/catalogRequestCache.js';

const uncached = {read:readJson, peek:() => null, version:0};
const CatalogData = React.createContext(uncached);

// The cache outlives a catalog visit, so coming back from another tab finds the
// issuer already loaded. It belongs to one account and never leaves memory.
const FRESH_MS = 5 * 60_000;
let visit = null;
function cacheFor(token) {
  if (visit?.token !== token) {
    visit?.cache.clear();
    visit = {token, cache:createCatalogRequestCache({ttl:FRESH_MS, fetcher:(url, options) => fetch(url, {
      ...options, headers:token ? {Authorization:`Bearer ${token}`} : {},
    })})};
  }
  return visit.cache;
}
export function clearCatalogData() {
  visit?.cache.clear();
  visit = null;
}

export function CatalogDataProvider({token, children}) {
  const [cache] = React.useState(() => cacheFor(token));
  const [version, setVersion] = React.useState(0);
  const invalidate = React.useCallback(() => {cache.clear(); setVersion(v => v + 1);}, [cache]);
  const value = React.useMemo(() => ({...cache, version, invalidate}), [cache, version, invalidate]);
  return <CatalogData.Provider value={value}>{children}</CatalogData.Provider>;
}

export const useCatalogRequests = () => React.useContext(CatalogData);
