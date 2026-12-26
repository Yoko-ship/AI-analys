import { useEffect, useRef } from "react";
import { t } from "../../shared/i18n.jsx";
import { slideIn, slideOut } from "../../shared/motion/rowExit.js";
import { failureText } from '../../lib/requestError.js';
import { trackProductAction } from '../../lib/productActions.js';

const ALERTS = ["price_alert_enabled", "price_alert_above", "price_alert_below", "news_alert_enabled", "report_alert_enabled", "pattern_alert_enabled"];

export function useFavorites({ session: sessionModule, toasts: toastsModule, preferences: preferencesModule, navigation: navigationModule }) {
  const { token, apiFetch, loadProfile, profile } = sessionModule;
  const { addToast, offerUndo } = toastsModule;
  const { language } = preferencesModule;
  const { activeView, setActiveView } = navigationModule;
  // A star tapped before signing in (the mobile app reads without an account):
  // kept while the login form is open, dropped when the reader leaves it.
  const waiting = useRef(null);
  // An answer without words of its own fails with none: each place that asks says what it could not do.
  const send = async (path, method, body) => {
    const response = await apiFetch(path, { method, body: JSON.stringify(body) });
    const data = await response.json().catch(() => null);
    if (!response.ok || !data || data.ok === false) throw new Error(typeof data?.detail === "string" ? data.detail : "");
    return data;
  };
  const list = () => (Array.isArray(profile?.favorites) ? profile.favorites : []);
  const key = ticker => String(ticker || "").trim().toUpperCase();

  /** Adds the share if it is not there; settings not named here are left as they are. */
  const saveFavorite = async (ticker, companyName, settings, order) => {
    await send(`/api/favorites/${encodeURIComponent(key(ticker))}`, "PUT", { ...settings, ...(companyName ? { company_name: companyName } : {}), ...(order ? { order } : {}) });
    await loadProfile();
  };

  /** The whole list in the order the reader dragged it into. */
  const reorderFavorites = async (tickers) => {
    try {
      await send("/api/favorites/order", "POST", { tickers });
      await loadProfile();
    } catch (error) {
      addToast(failureText(error, t(language, "favorites.failed")), "error");
    }
  };

  // What a removal took away, so that «Отменить» can put it back whole: the alerts
  // the reader had set on the share, and its place in the list.
  const offerBack = (removed, order) => {
    const ticker = key(removed.ticker);
    offerUndo(t(language, "favorites.removed", { ticker }), t(language, "favorites.undo"), async () => {
      const settings = Object.fromEntries(ALERTS.filter(name => removed[name] !== undefined).map(name => [name, removed[name]]));
      try {
        await saveFavorite(ticker, removed.company_name, settings, order);
        requestAnimationFrame(() => slideIn(ticker));
      } catch (error) {
        addToast(failureText(error, t(language, "favorites.failed")), "error");
      }
    });
  };

  const handleToggleFavorite = async (ticker, companyName = "") => {
    if (!token) {
      waiting.current = { ticker: String(ticker || "").trim().toUpperCase(), companyName };
      addToast(t(language, "auth.messages.signInToSave", { ticker: waiting.current.ticker }), "info");
      setActiveView("auth");
      return;
    }
    const normalized = String(ticker || "").trim();
    if (!normalized) return;
    const before = list();
    const removed = before.find(item => key(item.ticker) === key(normalized));
    try {
      const data = await send("/api/favorites/toggle", "POST", { ticker: normalized, company_name: companyName || undefined });
      if (data.favorited === true) trackProductAction({ kind: 'favorite', ticker: normalized.toUpperCase(), language });
      if (data.favorited === false) {
        offerBack(removed || { ticker: normalized, company_name: companyName }, removed && before.map(item => key(item.ticker)));
        const settle = await slideOut(key(normalized));
        await loadProfile();
        settle?.();
      } else {
        addToast(t(language, "favorites.added", { ticker: key(normalized) }), "success");
        await loadProfile();
      }
    } catch (error) {
      addToast(failureText(error, t(language, "favorites.failed")), "error");
    }
  };
  useEffect(() => {
    const star = waiting.current;
    if (!star) return;
    if (!token) {
      if (activeView !== "auth") waiting.current = null;
      return;
    }
    waiting.current = null;
    (async () => {
      const response = await apiFetch("/api/favorites");
      if (!response.ok) throw new Error(t(language, "auth.messages.starNotSaved", { ticker: star.ticker }));
      const { favorites = [] } = await response.json();
      // The server only toggles; on an account that has it, that would remove it.
      if (favorites.some((item) => String(item?.ticker || "").toUpperCase() === star.ticker)) return;
      await handleToggleFavorite(star.ticker, star.companyName);
    })().catch((error) => addToast(failureText(error, t(language, "favorites.failed")), "error"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, activeView]);
  return { handleToggleFavorite, reorderFavorites, saveFavorite };
}
