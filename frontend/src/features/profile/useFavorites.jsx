import { useEffect, useRef } from "react";
import { t } from "../../shared/i18n.jsx";
import { trackProductAction } from '../../lib/productActions.js';

export function useFavorites({ session: sessionModule, toasts: toastsModule, preferences: preferencesModule, navigation: navigationModule }) {
  const { token, apiFetch, loadProfile } = sessionModule;
  const { addToast } = toastsModule;
  const { language } = preferencesModule;
  const { activeView, setActiveView } = navigationModule;
  // A star tapped before signing in (the mobile app reads without an account):
  // kept while the login form is open, dropped when the reader leaves it.
  const waiting = useRef(null);
  const handleToggleFavorite = async (ticker, companyName = "") => {
    if (!token) {
      waiting.current = { ticker: String(ticker || "").trim().toUpperCase(), companyName };
      addToast(t(language, "auth.messages.signInToSave", { ticker: waiting.current.ticker }), "info");
      setActiveView("auth");
      return;
    }
    const normalized = String(ticker || "").trim();
    if (!normalized) return;
    try {
      const res = await apiFetch("/api/favorites/toggle", {
        method: "POST",
        body: JSON.stringify({ ticker: normalized, company_name: companyName || undefined }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Could not update favorites");
      if (data.favorited === true) trackProductAction({ kind: 'favorite', ticker: normalized.toUpperCase(), language });
      addToast(`${normalized} ${data.favorited ? "saved" : "removed"}`, "success");
      await loadProfile();
    } catch (error) {
      addToast(error.message, "error");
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
    })().catch((error) => addToast(error.message, "error"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, activeView]);
  return { handleToggleFavorite };
}
