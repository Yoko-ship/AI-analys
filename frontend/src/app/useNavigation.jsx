import { parseInterval } from "../lib/chartIntervals.js";
import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { HIDDEN_VIEWS, localizedPath, pathToView, splitLanguagePath, viewToPath } from "./routing.jsx";
import { endPageview, trackPageview } from "../lib/track.js";
import { applyPageTitle } from "./pageTitle.js";
import { markNavigation } from "../lib/historyReturn.js";
import { moveTo, trackScrollPlaces } from "../lib/scrollPlace.js";
import { changePage, trackPresses } from "./pageTransition.js";
import { settleBondsAddress } from "../lib/marketAddress.js";

// A corporate disclosure and a day of the calendar are pages of their own that
// the news keeps in the query string. Its tabs are not: they switch what stands
// below them, and the page stays where it is.
const newsPageInAddress = () => {
  const query = new URLSearchParams(window.location.search);
  return `${query.get("event") || ""}:${query.get("date") || ""}`;
};

// `language` is the reader's UI language: every URL this hook writes is that
// language's form of the page (/uz/market for Uzbek), and a Back/Forward onto an
// entry written before a language switch is rewritten to it. usePreferences owns
// the switch itself and rewrites the current URL when it happens.
export function useNavigation({ language } = {}) {

  // Read at the moment a URL is written, not a dependency of the effect below:
  // a language switch only rewrites the current entry (usePreferences), it is not
  // a navigation and must neither push a history entry nor count a pageview.
  const languageRef = useRef(language);
  languageRef.current = language;

  const [activeView, setActiveViewState] = useState(() => {
    settleBondsAddress();
    return pathToView(window.location.pathname).view;
  });
  const [companyTicker, setCompanyTickerState] = useState(() => pathToView(window.location.pathname).ticker);
  const [newsId, setNewsIdState] = useState(() => pathToView(window.location.pathname).newsId);

  // Set by Back and Forward for the render they cause.
  const byHistory = useRef(false);
  // A change of what the page shows opens the next page from where it was asked
  // for (pageTransition.js); setting what is already shown changes nothing.
  const shownNow = useRef({ activeView, companyTicker, newsId });
  shownNow.current = { activeView, companyTicker, newsId };
  const changeTo = React.useCallback((key, value, apply) => {
    if (shownNow.current[key] === value) { apply(value); return; }
    changePage(() => apply(value), { fromHistory: byHistory.current, mark: (flag) => { byHistory.current = flag; } });
  }, []);
  const setActiveView = React.useCallback((nextView) => {
    changeTo("activeView", HIDDEN_VIEWS.has(nextView) ? "main" : nextView, setActiveViewState);
  }, [changeTo]);
  const setCompanyTicker = React.useCallback((ticker) => changeTo("companyTicker", ticker, setCompanyTickerState), [changeTo]);
  const setNewsId = React.useCallback((id) => changeTo("newsId", id, setNewsIdState), [changeTo]);
  useEffect(() => trackPresses(), []);

  const [chartState, setChartState] = useState(() => {
    const q = new URLSearchParams(window.location.search);
    const list = (k) => (q.get(k) || "").split(",").map((s) => s.trim()).filter(Boolean);
    return {
      // Left out when the address does: the chart then opens as it was last set up.
      range: q.get("range") || "",
      from: q.get("from") || "",
      to: q.get("to") || "",
      type: q.get("type") || "",
      interval: parseInterval(q.get("iv")),
      indicators: list("ind"),
      fin: list("fin"),
      compare: list("cmp").map((s) => s.toUpperCase()),
    };
  });

  const [adminSection, setAdminSection] = useState(
    () => pathToView(window.location.pathname).adminSection || "overview");

  const [prevView, setPrevView] = useState("market");

  // Every page change opens the new page at its top, by a link and by Back or
  // Forward alike (home page specification of 18.12.2026, change 4: «новая страница
  // открывается сверху»). Every page follows this one rule, so none moves the scroll
  // itself when it opens. A page reloaded is still found where the reader was.
  useEffect(() => trackScrollPlaces(), []);
  const newsPage = activeView === "news" ? newsPageInAddress() : "";
  const [, lookAgain] = useState(0);
  const place = `${activeView === "heatmap" ? "market" : activeView}:${companyTicker || ""}:${newsId || ""}:${newsPage}`;
  const shown = useRef(place);
  if (shown.current !== place) markNavigation(byHistory.current);
  const writeAddress = React.useCallback(() => {
    const target = viewToPath(activeView, companyTicker, newsId, adminSection, languageRef.current);
    const { pathname, search } = window.location;
    if (pathname !== target) {
      // The sign-in screen remembers the page it was opened from, for a sign-in
      // that leaves the site and comes back (Google).
      window.history.pushState({ view: activeView, ...(activeView === "auth" ? { from: pathname + search } : {}) }, "", target);
    }
    return target;
  }, [activeView, companyTicker, newsId, adminSection]);
  useLayoutEffect(() => {
    // Nothing was left behind on the first render, and usePreferences has yet to
    // put the saved language into the address the reader arrived with.
    if (shown.current === place) return;
    // The URL first: a page's place is kept under its address, so moving to the
    // top before it is written would overwrite the place of the page being left.
    writeAddress();
    shown.current = place;
    moveTo(0);
  }, [place, writeAddress]);

  useEffect(() => {
    const target = writeAddress();
    applyPageTitle();
    // Count the view once the URL settles. The admin's own walks through the
    // panel are not audience and would only pollute its numbers.
    if (activeView !== "admin") {
      // Analytics groups pages by their bare path (/news/{id}, /company/{T});
      // the reader's language is sent alongside, not folded into the path.
      trackPageview({
        path: splitLanguagePath(target).path,
        view: activeView,
        ticker: ["company", "chart", "bond"].includes(activeView) ? companyTicker : "",
      });
    } else {
      endPageview();
    }
  }, [activeView, companyTicker, writeAddress]);

  useEffect(() => {
    const onPop = (event) => {
      const { pathname, search, hash } = window.location;
      const localized = localizedPath(pathname, languageRef.current);
      if (localized !== pathname) {
        try { window.history.replaceState(window.history.state, "", `${localized}${search}${hash}`); } catch { /* noop */ }
      }
      const { view, ticker, newsId: popNewsId, adminSection: popSection } = pathToView(pathname);
      // The app also raises popstate itself after changing a query string. Both
      // kinds can leave the page in place, so the mark lasts only for this render.
      byHistory.current = event.isTrusted;
      window.setTimeout(() => { byHistory.current = false; }, 0);
      if (ticker) setCompanyTicker(ticker);
      if (popNewsId) setNewsId(popNewsId);
      if (popSection) setAdminSection(popSection);
      setActiveView(view);
      if (view === "news" && !shown.current.endsWith(`:${newsPageInAddress()}`)) lookAgain(n => n + 1);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [setActiveView, setCompanyTicker, setNewsId]);

  const openCompanyPage = (ticker) => {
    setPrevView(activeView);
    setCompanyTicker(ticker);
    setActiveView("company");
  };

  const openBondPage = (ticker) => {
    if (!ticker) return;
    setPrevView(activeView);
    setCompanyTicker(ticker);
    setActiveView("bond");
  };

  const openChartPage = (ticker, state) => {
    if (!ticker) return;
    setPrevView(activeView);
    setCompanyTicker(ticker);
    setChartState(state || null);
    setActiveView("chart");
  };

  const openNewsArticle = (item) => {
    const id = item && (item.id != null ? item.id : item);
    if (id == null || id === "") return;
    setNewsId(String(id));
    setActiveView("newsArticle");
  };

  const openAnnouncementArticle = (item) => {
    const id = item && (item.announcement_id != null ? item.announcement_id : item);
    if (id == null || id === "") return;
    setNewsId(String(id));
    setActiveView("announcementArticle");
  };

  const backToNewsCalendar = () => {
    // Replace the detail URL before mounting NewsView so its first render reads
    // the calendar tab from the query string instead of flashing the main feed.
    try { window.history.replaceState({}, "", localizedPath("/news?tab=calendar", languageRef.current)); } catch { /* noop */ }
    setActiveView("news");
  };
  // A section of /news, from the topbar's drop-down. The tab lives in the query
  // string, which the page reads on mount and on popstate — so when the page is
  // already open, the same event switches it.
  const openNewsTab = (tab, options = {}) => {
    const target = localizedPath(tab === "general" || tab === "all" ? "/news" : `/news?tab=${tab}${options.mode ? `&mode=${encodeURIComponent(options.mode)}` : ""}`, languageRef.current);
    try {
      if (window.location.pathname + window.location.search !== target) window.history.pushState({ view: "news" }, "", target);
    } catch { /* noop */ }
    if (activeView === "news") window.dispatchEvent(new PopStateEvent("popstate"));
    else setActiveView("news");
  };
  // A plain press on a footer link. Another page reads its address as it opens, at its
  // top. The one on screen is told of a new query (a tab of the news) and goes up. The
  // page being left is not told: it would write its own settings into the new address.
  const openAddress = (path) => {
    const target = localizedPath(path, languageRef.current);
    if (window.location.pathname + window.location.search !== target) window.history.pushState({}, "", target);
    const { view } = pathToView(window.location.pathname);
    if (view !== activeView) { setActiveView(view); return; }
    window.dispatchEvent(new PopStateEvent("popstate"));
    moveTo(0);
  };
  /** An empty comparison that asks for its two shares, for «Сравнить две бумаги». */
  const openNewComparison = React.useCallback(() => {
    window.history.pushState({ view: "companyCompare" }, "", localizedPath("/compare?companies=&choose=2", languageRef.current));
    if (shownNow.current.activeView === "companyCompare") window.dispatchEvent(new PopStateEvent("popstate"));
    else setActiveView("companyCompare");
  }, [setActiveView]);
  const openSavedScreener = id => {
    window.history.pushState({view:'market'},'',localizedPath(`/market?screener=${encodeURIComponent(id)}`,languageRef.current));
    setActiveView('market');
  };
  return { openAddress, openNewComparison, openSavedScreener, activeView, adminSection, backToNewsCalendar, openNewsTab, chartState, companyTicker, newsId, openAnnouncementArticle, openBondPage, openChartPage, openCompanyPage, openNewsArticle, prevView, setActiveView, setAdminSection };
}
