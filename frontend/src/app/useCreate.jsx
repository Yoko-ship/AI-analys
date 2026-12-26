import { Suspense, useCallback, useMemo, useState } from "react";
import { prepareMarketRows } from "../lib/marketData.js";
import { marketDisplayPrice } from "../shared/marketModel.jsx";
import { PriceAlertDialog } from "../features/alerts/index.js";
import { TradeDialog } from "../features/portfolio/index.js";

/**
 * The trade and the price alert that can be made from any page: from «+ Создать» in the
 * header, from the buttons of a market row and from the card beside the board.
 */
export function useCreate({ session, toasts, preferences, navigation, market, favorites }) {
  const { language } = preferences;
  const { token, apiFetch, profile, hasProAccess } = session;
  const { setActiveView, openNewComparison } = navigation;
  const [dialog, setDialog] = useState(null);
  const openDialog = useCallback(next => { if (token) setDialog(next); else setActiveView("auth"); }, [token, setActiveView]);
  const onAlert = useCallback(ticker => openDialog({ kind: "alert", ticker }), [openDialog]);
  const onTrade = useCallback((ticker, price) => openDialog({ kind: "trade", ticker, price }), [openDialog]);
  const onCreate = useCallback(kind => { if (kind === "compare") openNewComparison(); else openDialog({ kind }); }, [openDialog, openNewComparison]);
  // The prices the board shows, prepared only while a dialog is open.
  const { marketRows, marketTradeStats } = market, shown = Boolean(dialog);
  const rows = useMemo(() => shown ? prepareMarketRows(marketRows, marketTradeStats) : [], [shown, marketRows, marketTradeStats]);
  const priceOf = ticker => marketDisplayPrice(rows.find(row => row.ticker === ticker) || {});
  const close = () => setDialog(null);
  const saved = message => { close(); toasts.addToast(message, "success"); };
  const view = token && dialog ? <Suspense fallback={null}>
    {dialog.kind === "alert" ? <PriceAlertDialog ticker={dialog.ticker} lang={language} rows={rows} favorites={profile?.favorites || []}
      hasProAccess={hasProAccess} pricesMuted={profile?.preferences?.notify_price === false} onClose={close}
      onSave={async (ticker, name, settings, message) => { await favorites.saveFavorite(ticker, name, settings); saved(message); }} />
      : <TradeDialog lang={language} apiFetch={apiFetch} onClose={close} onSaved={saved}
        priceOf={priceOf} start={dialog.ticker ? { ticker: dialog.ticker, price: dialog.price ?? priceOf(dialog.ticker) ?? "" } : null} />}
  </Suspense> : null;
  return { onAlert, onTrade, onCreate, view };
}
