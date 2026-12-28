import { useEffect, useRef, useState } from "react";
import { mt } from "../../shared/marketCopy.jsx";
import { splitLanguagePath } from "../../lib/languagePath.js";
import { requestMarketData } from "../../lib/marketStartup.js";

export function useMarketData({ toasts: toastsModule, preferences: preferencesModule, session: sessionModule, navigation: navigationModule }) {
  const { addToast } = toastsModule;
  const { language } = preferencesModule;
  const { apiFetch, canAccessCatalog, canRead, token } = sessionModule;
  const { activeView } = navigationModule;
  // Guest access may be refused while a read is under way: the sign-in screen
  // then says what to do, and a failure of that read has nothing to add.
  const reading = useRef(canRead);
  reading.current = canRead;
  // Comparison owns its bounded data request; avoid fetching the full market
  // and catalog again in the shell. Load normal data when leaving it.
  const needsCatalog = Boolean(canRead || (activeView === "catalog" && canAccessCatalog)) && activeView !== "companyCompare" && (activeView !== "catalog" || canAccessCatalog);
  const [companies, setCompanies] = useState([]);

  const [catalogStatus, setCatalogStatus] = useState(null);

  const [marketRows, setMarketRows] = useState([]);

  const [marketMeta, setMarketMeta] = useState({ updated_at: null, count: 0 });

  const [marketType, setMarketType] = useState(() => (
    splitLanguagePath(window.location.pathname).path.replace(/\/+$/, "") === "/bonds" ? "bond" : "stock"));

  const [marketQuery, setMarketQuery] = useState("");

  const [marketLoading, setMarketLoading] = useState(false);
  const marketRequest = useRef(0);
  const marketPending = useRef(false);
  const marketCheckedAt = useRef(0);
  const [marketLoadVersion, setMarketLoadVersion] = useState(0);

  const [marketMessage, setMarketMessage] = useState("");
  const [marketError, setMarketError] = useState(false);
  // Which instrument the rows on screen are: shares must not stay up as «bonds».
  const loadedType = useRef(null);

  const [securitiesMap, setSecuritiesMap] = useState({});

  const [marketFinancials, setMarketFinancials] = useState({});

  const [marketTradeStats, setMarketTradeStats] = useState({});
  // Share-class switches filter the same equity snapshot. Only an instrument
  // type change needs a different request; explicit refresh still reloads it.
  // The app's watchlist holds whatever the reader starred, bonds included, so it
  // reads the whole board (an empty type is every security).
  const quoteType = activeView === "watchlist" ? ""
    : ["main", "profile", "issuers"].includes(activeView) || ["ordinary", "preferred"].includes(marketType) ? "stock" : marketType;

  useEffect(() => {
    if (!needsCatalog) return;
    loadCompanies().catch((error) => {
      if (token) addToast(error.message, "error");
      else if (reading.current) addToast(mt(language, "loadFailed"), "error");
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [language, needsCatalog]);

  useEffect(() => {
    if (!needsCatalog || !canAccessCatalog || activeView === "catalog") return;
    apiFetch("/api/catalog/status")
      .then((r) => r.json())
      .then((d) => { if (d.ok) setCatalogStatus(d); })
      .catch(() => {});
  }, [apiFetch, needsCatalog, canAccessCatalog, activeView]);

  useEffect(() => {
    // "main": the landing's ticker tape, board preview and movers are the real
    // board, so the "/" page needs the same rows the market view reads.
    if (!canRead) return;
    if (activeView !== "issuers" && activeView !== "market" && activeView !== "heatmap"
      && activeView !== "company" && activeView !== "chart" && activeView !== "main" && activeView !== "auth"
      && activeView !== "profile" && activeView !== "watchlist") return;
    loadMarketStocks(quoteType).catch(() => {
      // An empty board reports the failure itself; a toast is for rows that stayed.
      const boardSaysIt = ["market", "heatmap"].includes(activeView) && loadedType.current !== quoteType;
      if (!boardSaysIt && reading.current) addToast(mt(language, "loadFailed"), "error");
    });
    if (activeView !== "market") return;
    // Collector writes do not push into an open browser. Re-read the stored
    // board while visible and on return, without forcing a server refresh.
    const check = () => {
      if (document.visibilityState !== "visible" || Date.now() - marketCheckedAt.current < 15_000) return;
      loadMarketStocks(quoteType, { background: true }).catch(() => {});
    };
    const timer = window.setInterval(check, 60_000);
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
    // `token`: when a session ends the app keeps reading as a guest, so the read
    // the server refused is made again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeView, quoteType, language, canRead, token]);

  useEffect(() => {
    // The board's supplements (change columns, instrument list) re-read when
    // the load version moves. Opening the board with the previous visit's
    // version made them read once for it and again for this visit's load, so
    // leaving the board clears it: the next visit waits for its own load.
    if (activeView !== "market" && activeView !== "heatmap") setMarketLoadVersion(0);
  }, [activeView]);

  useEffect(() => {
    if (!needsCatalog) return;
    requestMarketData("/api/securities", apiFetch)
      .then((r) => r.json())
      .then((d) => { if (d.ok && d.securities) setSecuritiesMap(d.securities); })
      .catch(() => {});
  }, [apiFetch, needsCatalog]);

  const loadTradeStats = async () => {
    try {
      const response = await requestMarketData("/api/market/trade-stats");
      const data = await response.json();
      return data.ok ? data : null;
    } catch { return null; }
  };

  const loadCompanies = async () => {
    const res = await requestMarketData("/api/companies", apiFetch);
    const data = await res.json();
    if (!res.ok) throw new Error(data.detail || "Could not load companies");
    setCompanies(data.companies || []);
  };

  const loadMarketStocks = async (typeOverride = null, { refresh = false, background = false } = {}) => {
    if (background && marketPending.current) return;
    marketPending.current = true;
    marketCheckedAt.current = Date.now();
    const requestId = ++marketRequest.current;
    if (!refresh && !background) setMarketLoadVersion(requestId);
    if (!background) {
      setMarketLoading(true);
      setMarketError(false);
      setMarketMessage(mt(language, "loading"));
    }
    const needsStats = ["issuers", "market", "heatmap", "company", "chart", "main", "watchlist"].includes(activeView);
    // Cold navigation starts independent reads together. A forced refresh waits
    // for new quotes before fetching their supplements, preserving freshness.
    const statsRequest = needsStats && !refresh ? loadTradeStats() : null;
    // "ordinary"/"preferred" are share-type subsets the server can't filter (it
    // only knows stock/bond), so fetch stocks and narrow client-side.
    const requestedType = typeof typeOverride === "string" ? typeOverride : marketType;
    const apiType = (requestedType === "preferred" || requestedType === "ordinary") ? "stock" : requestedType;
    try {
      const params = new URLSearchParams();
      params.set("type", apiType);
      if (refresh) params.set("refresh", "true");
      const res = await requestMarketData(`/api/market/stocks${params.toString() ? `?${params}` : ""}`, apiFetch);
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Could not load stock prices");
      if (requestId !== marketRequest.current) return;
      loadedType.current = apiType;
      setMarketRows(Array.isArray(data.stocks) ? data.stocks : []);
      // Merge, don't replace: `refreshed_at`/`trade_date` come from the
      // trade-stats call, which runs on its own and must survive a reload here.
      setMarketMeta((prev) => ({ ...prev, updated_at: data.updated_at || null, count: data.count || 0, type: data.type || requestedType }));
      if (refresh || background) setMarketLoadVersion(requestId);
      if (needsStats) void (statsRequest || loadTradeStats()).then(data => {
        if (!data || requestId !== marketRequest.current) return;
        if (data.stats) setMarketTradeStats(data.stats);
        // Apply the timestamp with its quotes, even when statistics arrived first.
        setMarketMeta(prev => ({...prev, refreshed_at:data.quotes_refreshed_at || null,
          trade_date:data.trade_date || null, validation:data.validation || null}));
      });
      setMarketError(false);
      setMarketMessage(mt(language, "ready"));
    } catch (error) {
      if (requestId !== marketRequest.current) return;
      if (!background) {
        if (loadedType.current !== apiType) setMarketRows([]);
        setMarketError(true);
        setMarketMessage(error.message);
      }
      throw error;
    } finally {
      if (requestId === marketRequest.current) {
        marketPending.current = false;
        setMarketLoading(false);
      }
    }
  };

  const resolveTicker = (value) => {
    const normalized = String(value || "").trim();
    if (!normalized) return "";
    const upper = normalized.toUpperCase();
    const match = companies.find((item) => item.ticker.toUpperCase() === upper || item.company_name.toLowerCase() === normalized.toLowerCase());
    return match?.ticker || upper;
  };
  return { marketLoadVersion, catalogStatus, companies: canRead ? companies : [], loadMarketStocks,
    marketFinancials: canRead ? marketFinancials : {}, marketLoading, marketError, marketMessage, marketMeta,
    marketQuery, marketRows: canRead ? marketRows : [], marketTradeStats: canRead ? marketTradeStats : {},
    marketType, resolveTicker, securitiesMap: canRead ? securitiesMap : {}, setMarketQuery, setMarketType };
}
