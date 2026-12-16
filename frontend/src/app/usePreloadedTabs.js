import { useEffect } from "react";
import { MarketView } from "../features/market/index.js";
import { NewsView } from "../features/news/index.js";
import { CatalogView } from "../features/catalog/index.js";
import { FinancialColumns } from "../features/company/index.js";
import { preloadWhenIdle } from "../lib/preloadViews.js";

// The catalog opens on an issuer's statements, which are a download of their own.
const TABS = { market: [MarketView], news: [NewsView], catalog: [CatalogView, FinancialColumns] };

/** The reader is heading for this tab: start its download before the click lands. */
export function preloadTab(key) {
  for (const view of TABS[key] || []) view.preload().catch(() => {});
}

/** Once the page in front of a signed-in reader has settled, fetch the other tabs' code. */
export function usePreloadedTabs({ enabled, canAccessCatalog }) {
  useEffect(() => {
    if (!enabled) return undefined;
    return preloadWhenIdle([...TABS.market, ...TABS.news, ...(canAccessCatalog ? TABS.catalog : [])]);
  }, [enabled, canAccessCatalog]);
}
