import { mt } from "./shared/marketCopy.jsx";
import { Suspense, useEffect, useState, useSyncExternalStore } from "react";
import { loadConfig } from "./lib/flags.js";
import { setTrackedUser } from "./lib/track.js";
import { LandingView } from "./features/landing/index.js";
import { CatalogView, CatalogAccessNotice } from "./features/catalog/index.js";
import { CompanyComparison } from "./features/comparison/index.js";
import { BacktestView } from "./features/backtest/index.js";
import { AdminPanel } from "./app/LazyViews.jsx";
import { AnnouncementArticleView, NewsArticleView, NewsView } from "./features/news/index.js";
import { normalizeLanguage } from "./shared/i18n.jsx";
import { CompanyPage } from "./features/company/index.js";
import { AdvancedChart } from "./features/charts/index.js";
import { BondCard } from "./features/bonds/index.js";
import { PortfolioView } from "./features/portfolio/index.js";
import { MarketView, IssuerDirectory } from "./features/market/index.js";
import { BankFxPage } from "./features/currency/index.js";
import { FeedbackPage } from "./features/feedback/index.js";
import { LegalPage } from "./features/legal/index.js";
import { useSession } from "./session/useSession.js";
import { canOpenCatalog, hasCatalogTools } from "./session/catalogAccess.js";
import { useSwitchReads, useSwitchState } from "./lib/siteSwitches.js";
import { usePreferences } from "./app/usePreferences.jsx";
import { useNavigation } from "./app/useNavigation.jsx";
import { usePreloadedTabs } from "./app/usePreloadedTabs.js";
import { useToasts } from "./app/useToasts.jsx";
import { useMarketData } from "./features/market/index.js";
import { useAuthentication } from "./features/auth/index.js";
import { useResearch } from "./features/research/index.js";
import { useProfile } from "./features/profile/index.js";
import { useNotifications } from "./app/useNotifications.jsx";
import { useShell } from "./app/useShell.jsx";
import { useCreate } from "./app/useCreate.jsx";
import { Island } from "./app/Island.jsx";
import { useMediaQuery } from "./shared/useMediaQuery.js";
import { useFavorites } from "./features/profile/index.js";
import { pageData } from "./lib/pageData.js";
import { clearCatalogData } from "./shared/CatalogData.jsx";
import { useTitleForReader } from "./app/pageTitle.js";
import { FeatureBoundary } from "./app/FeatureBoundary.jsx";
import { isNativeApp, nativeView } from "./lib/nativeApp.js";
import { appGuest, guestView, openView } from "./lib/guestAccess.js";

const nativeApp = isNativeApp();

function App() {
  useEffect(() => { loadConfig(); }, []);
  // The header's thread and the tabs whose highlight glides to the next one (home
  // page specification of 18.12.2026, change 3), kept as supplied in frontend/vendor.
  // They take hold of the elements they find, so they start once the app has drawn
  // its own header in place of the prepared one.
  useEffect(() => {
    import("../vendor/uzstock-nav-motion.js");
    import("../vendor/uzstock-tabs-motion.js");
  }, []);
  const preferences = usePreferences();
  const sessionState = useSession(preferences.language);
  // Market data is read without an account until the server refuses that. On the
  // website a stored session is checked first: its owner is not a guest, and once
  // it turns out to have ended the page opens afresh for one.
  const guestOpen = useSyncExternalStore(appGuest.subscribe, appGuest.getSnapshot) === "open";
  const guest = guestOpen && (nativeApp || !sessionState.token);
  // What one account loaded must not outlive its session.
  useEffect(() => () => { pageData.clear(); clearCatalogData(); }, [sessionState.token]);
  useEffect(() => { setTrackedUser(sessionState.user && sessionState.user.id); }, [sessionState.user]);
  const destination = useNavigation({ language: preferences.language });
  // The mobile app has no landing page: its start URL "/" is the board. Its
  // personal screens, and every screen once guest access is turned off, meet a
  // signed-out user as the login screen through the same lock.
  const requestedView = nativeView(destination.activeView);
  const switches = useSwitchState();
  const preview = { development: import.meta.env.DEV, hostname: globalThis.location?.hostname };
  const session = {
   ...sessionState,
   guestOpen,
   // The website's home page stays on its public summary, so a guest there reads
   // nothing else; the app is the market on every screen.
   canRead: Boolean(sessionState.user) || (guest && (nativeApp || guestView(requestedView))),
   // The open catalog is for any account: a guest is asked to sign in there.
   canAccessCatalog: canOpenCatalog(sessionState, { ...preview, open: switches.catalogOpen, canRead: Boolean(sessionState.user), native: nativeApp }),
   catalogTools: hasCatalogTools(sessionState, preview),
   favoriteTickers: new Set((sessionState.profile?.favorites || []).map(item => String(item?.ticker || "").trim().toUpperCase()).filter(Boolean)),
   profileUser: sessionState.profile?.user || sessionState.user,
   hasProAccess: Boolean(sessionState.profile?.user?.pro_access ?? sessionState.user?.pro_access),
   loadProfile: sessionState.refreshProfile, endSession: sessionState.logout,
  };
  useSwitchReads({ canRead: session.canRead, token: session.token, view: destination.activeView });
  useTitleForReader(Boolean(session.token || session.user));
  // Registration signs the reader in and then offers one more screen. The hold
  // belongs to the view they were opened over, so going anywhere else drops it.
  const [welcomeHold, setWelcomeHold] = useState(null);
  useEffect(() => () => setWelcomeHold(null), [requestedView]);
  const welcome = {
   active: Boolean(session.user && welcomeHold === requestedView),
   begin: () => setWelcomeHold(requestedView),
   end: () => setWelcomeHold(null),
  };
  const locked = !['main', 'auth'].includes(requestedView) && !openView(requestedView)
    && (welcome.active || (!session.user
      && !(guest && guestView(requestedView))
      // A saved session still being checked is not asked to sign in again: the page says it is checking.
      && !(requestedView === 'catalog' && (session.canAccessCatalog || session.checking))));
  const navigation = { ...destination, returnView: locked ? requestedView : null, activeView: locked ? 'auth' : requestedView };
  usePreloadedTabs({ enabled: session.canRead, canAccessCatalog: session.canAccessCatalog });
  const toasts = useToasts();
  const market = useMarketData({ toasts, preferences, session, navigation });
  const auth = useAuthentication({ navigation, session, toasts, preferences, market, welcome });
  const favorites = useFavorites({ session, toasts, preferences, navigation });
  const research = useResearch({ session, toasts, preferences, navigation, market, favorites });
  const account = useProfile({ session, toasts, preferences, navigation, market, auth, favorites });
  const notifications = useNotifications({ session, toasts, navigation });
  const create = useCreate({ session, toasts, preferences, navigation, market, favorites });
  const shell = useShell({ session, preferences, navigation, market, notifications, auth, toasts, onCreate: create.onCreate });
  // A phone has its own notifications; the pill is the computer's.
  const island = useMediaQuery("(min-width: 761px)") && !nativeApp && Boolean(session.token && session.user) && !locked;
  const { activeView, setActiveView, openCompanyPage, openNewsArticle, adminSection, setAdminSection, openAnnouncementArticle, newsId, backToNewsCalendar, companyTicker, openChartPage, prevView, chartState, openBondPage } = navigation;
  const { language } = preferences;
  const { marketLoadVersion, marketRows, marketTradeStats, securitiesMap, companies, catalogStatus, setMarketType, marketMeta, marketLoading, marketError, marketMessage, marketQuery, setMarketQuery, marketType, loadMarketStocks, marketFinancials } = market;
  const { token, user, apiFetch, favoriteTickers, hasProAccess, canAccessCatalog } = session;
  const { addToast } = toasts;
  const { setAnalysisCompany } = research;
  const { handleToggleFavorite } = favorites;
  // On the website a page a session has just left is opened anew for the guest who
  // goes on reading it, with nothing on it that the account had loaded.
  const pageKey = nativeApp ? companyTicker : `${companyTicker}:${user?.id || "guest"}`;
  return shell.render(<><FeatureBoundary key={activeView === 'heatmap' ? 'market' : activeView} language={language}>
          {activeView === "main" && (
            <LandingView
              language={language}
              signedIn={Boolean(user)}
              marketOpen={guest || Boolean(user)}
              isAdmin={Boolean(token && (user?.is_admin || user?.admin_role === 'administrator'))}
              onNavigate={setActiveView}
              onOpenCompany={openCompanyPage}
              market={market}
              favoriteTickers={favoriteTickers}
              onToggleFavorite={handleToggleFavorite}
              onOpenNews={openNewsArticle}
            />
          )}

          {activeView === "companyCompare" && <CompanyComparison key={user?.id || 'guest'} language={language} apiFetch={apiFetch}
            isAdmin={Boolean(token && (user?.is_admin || user?.admin_role === 'administrator'))}
            user={user} onSignIn={() => setActiveView('auth')} />}

          {activeView === "backtest" && <Suspense fallback={<div role="status">…</div>}><BacktestView key={user?.id || 'guest'} language={language} apiFetch={apiFetch}
            userId={user?.id || null} onSignIn={() => setActiveView('auth')} logos={securitiesMap} /></Suspense>}

          {activeView === "catalog" && (
            canAccessCatalog ? <CatalogView
              language={language}
              companies={companies}
              token={token}
              addToast={addToast}
              initialStatus={catalogStatus}
              user={user}
              tools={session.catalogTools}
              theme={preferences.theme}
              onToggleTheme={preferences.toggleTheme}
            /> : <CatalogAccessNotice language={language} pending={session.checking || (!switches.ready && !nativeApp)} onBack={() => setActiveView("main")} />
          )}

          {/* Reached by direct link only — it is deliberately absent from
              navItems, because it is a tool for whoever maintains the data. */}
          {/* The panel is a page of the site, so it renders in the same content
              column as every other view. A non-admin who guesses the URL is told
              plainly rather than redirected: silently bouncing a signed-in user
              reads as a bug, and the page is not secret — its data is guarded on
              the server, where guarding belongs. */}
          {activeView === "admin" && (
            (user?.is_admin || user?.admin_role) ? (
              <Suspense fallback={<div className="panel">Loading…</div>}><AdminPanel
                apiFetch={apiFetch}
                language={language}
                section={adminSection}
                onSectionChange={setAdminSection}
                user={user}
              /></Suspense>
            ) : (
              <div className="panel" style={{ textAlign: "center", padding: 48 }}>
                <div className="panel-label">
                  {language === "en" ? "Internal" : language === "uz" ? "Xizmat" : "Служебное"}
                </div>
                <h2 style={{ margin: "0 0 8px" }}>
                  {language === "en" ? "Administrators only"
                    : language === "uz" ? "Faqat administratorlar uchun"
                      : "Только для администраторов"}
                </h2>
                <p className="muted" style={{ margin: "0 auto 18px", maxWidth: "48ch" }}>
                  {language === "en" ? "This page maintains the data behind the site. Your account does not have access to it."
                    : language === "uz" ? "Bu sahifa sayt ma'lumotlarini boshqaradi. Hisobingizda unga kirish huquqi yo'q."
                      : "Эта страница обслуживает данные сайта. У вашей учётной записи нет к ней доступа."}
                </p>
                <button type="button" className="primary-btn" onClick={() => setActiveView("main")}>
                  {language === "en" ? "Back to the site" : language === "uz" ? "Saytga qaytish" : "Вернуться на сайт"}
                </button>
              </div>
            )
          )}

          {activeView === "news" && (
            <NewsView
              key={user?.id || "guest"} apiFetch={apiFetch} signedIn={Boolean(user)} interests={session.profile?.preferences?.investment_interests || []} securitiesMap={securitiesMap}
              language={language}
              favoriteTickers={favoriteTickers}
              onOpenCompany={openCompanyPage}
              onOpenNews={openNewsArticle}
              onOpenAnnouncement={openAnnouncementArticle}
            />
          )}

          {activeView === "newsArticle" && newsId && (
            <NewsArticleView
              key={newsId}
              newsId={newsId}
              language={language}
              securitiesMap={securitiesMap}
              onOpenCompany={openCompanyPage}
              onOpenNews={openNewsArticle}
              onBack={() => setActiveView("news")}
            />
          )}

          {activeView === "announcementArticle" && newsId && (
            <AnnouncementArticleView
              key={`${newsId}-${normalizeLanguage(language)}`}
              announcementId={newsId}
              language={language}
              onBack={backToNewsCalendar}
            />
          )}

          {activeView === "company" && companyTicker && (
            <CompanyPage
              key={pageKey}
              ticker={companyTicker}
              securitiesMap={securitiesMap}
              language={language}
              marketRows={marketRows}
              tradeStats={marketTradeStats}
              favoriteTickers={favoriteTickers}
              onToggleFavorite={handleToggleFavorite}
              signedIn={Boolean(token)}
              hasProAccess={hasProAccess}
              isAdmin={Boolean(token && (user?.is_admin || user?.admin_role === 'administrator'))}
              apiFetch={apiFetch}
              onUpgrade={() => setActiveView(token ? "profile" : "auth")}
              onOpenCompany={openCompanyPage}
              onOpenChart={openChartPage}
              onAlert={create.onAlert}
              onBack={() => setActiveView(prevView || "market")}
            />
          )}

          {activeView === "chart" && companyTicker && (
            <AdvancedChart
              key={pageKey}
              ticker={companyTicker}
              securitiesMap={securitiesMap}
              marketRows={marketRows}
              tradeStats={marketTradeStats}
              lang={normalizeLanguage(language)}
              favorites={favoriteTickers}
              onToggleFavorite={handleToggleFavorite}
              signedIn={Boolean(token)}
              hasProAccess={hasProAccess}
              apiFetch={apiFetch}
              onUpgrade={() => setActiveView(token ? "profile" : "auth")}
              initial={chartState}
              onBack={() => setActiveView(prevView === "chart" ? "company" : (prevView || "company"))}
              onOpenCompany={openCompanyPage}
              // The chart hands back the toolbar it is actually showing —
              // `chartState` here is only what the URL was parsed into on a
              // cold load, and goes stale the moment anything is pressed.
              onOpenChart={(tk, state) => openChartPage(tk, state || { ...chartState, compare: [] })}
            />
          )}

          {activeView === "bond" && companyTicker && (
            <BondCard
              key={pageKey}
              ticker={companyTicker}
              language={language}
              onBack={() => {
                // The list behind the card is the board's «Облигации» segment.
                const target = prevView && prevView !== "bond" ? prevView : "market";
                if (target === "market") setMarketType("bond");
                setActiveView(target);
              }}
              onOpenChart={openChartPage}
            />
          )}

          {(activeView === "market" || activeView === "heatmap") && (
            <MarketView
              rows={marketRows}
              meta={marketMeta}
              loading={marketLoading}
              error={marketError}
              onRetry={() => { loadMarketStocks().catch(() => {}); }}
              loadVersion={marketLoadVersion}
              message={marketMessage}
              query={marketQuery}
              onQueryChange={setMarketQuery}
              type={marketType}
              onTypeChange={setMarketType}
              onRefresh={() => { loadMarketStocks(null, { refresh: true }).catch(() => addToast(mt(language, "loadFailed"), "error")); }}
              onAnalyze={(ticker) => {
                setAnalysisCompany(ticker || "");
                setActiveView("analysis");
              }}
              onOpenCompany={openCompanyPage}
              onOpenBond={openBondPage}
              onOpenBankFx={() => setActiveView("bankfx")}
              language={language}
              companies={companies}
              securitiesMap={securitiesMap}
              financials={marketFinancials}
              tradeStats={marketTradeStats}
              favoriteTickers={favoriteTickers}
              onToggleFavorite={handleToggleFavorite}
              viewMode={activeView === "heatmap" ? "heatmap" : "table"}
              onViewModeChange={(m) => setActiveView(m === "heatmap" ? "heatmap" : "market")}
              accountKey={token ? user?.id || "pending" : null}
              onSavedScreener={sessionState.refreshProfile}
              onAlert={create.onAlert}
              onTrade={create.onTrade}
              onReorderFavorites={token ? favorites.reorderFavorites : null}
              apiFetch={apiFetch}
              isAdmin={Boolean(token && (user?.is_admin || user?.admin_role === 'administrator'))}
            />
          )}

          {activeView === "portfolio" && <Suspense fallback={<div role="status">…</div>}><PortfolioView key={user?.id || 'guest'} language={language} apiFetch={apiFetch} signedIn={Boolean(user)} onSignIn={() => setActiveView("auth")} onOpenCompany={openCompanyPage} /></Suspense>}

          {activeView === "bankfx" && <BankFxPage language={language} onOpenNews={openNewsArticle} onNews={()=>setActiveView("news")} />}
          {activeView === "issuers" && <IssuerDirectory language={language} companies={companies} securitiesMap={securitiesMap} marketRows={marketRows} tradeStats={marketTradeStats} onOpenCompany={openCompanyPage}/>}

          {openView(activeView) && <LegalPage page={activeView} language={language} onOpen={setActiveView} />}

          {activeView === "feedback" && (
            <FeedbackPage language={language} signedIn={Boolean(token)} apiFetch={apiFetch}
              onSignIn={() => setActiveView("auth")} />
          )}

        {auth.view}{account.view}{research.view}{create.view}
        {/* The pages beside it are keyed by the reader's id too, and siblings must not share a key. */}
        {island && <Island key={`island-${session.user.id}`} userId={session.user.id} language={language} favorites={session.profile?.favorites} notifications={notifications.notifItems}
          marketRows={marketRows} tradeStats={marketTradeStats}
          onOpen={item => item.kind === "price" ? notifications.openNotification(notifications.notifItems.find(({ id }) => id === item.id) || item) : openCompanyPage(item.ticker)} />}
        </FeatureBoundary>
        <FeatureBoundary language={language}>{auth.welcomeSplash}</FeatureBoundary></>);
}

export default App;
