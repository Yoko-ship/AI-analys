import { NEWS_TX } from "./editorial.jsx";
import React from "react";
import "./newsDesk.css";
import { markSearchResult, trackProductAction } from '../../lib/productActions.js';
import { CorporateEvents } from "./CorporateEvents.jsx";
import { useTranslationTick } from "./newsTranslation.js";
import { FrontSkeleton, NewsFront } from "./NewsFront.jsx";
import { pickFront } from "./newsFront.js";
import { NewsStream } from "./NewsStream.jsx";
import { RowSkeleton } from "../../shared/PageSkeleton.jsx";
import { NewsHeader } from "./NewsHeader.jsx";
import { NewsTabs } from "./NewsTabs.jsx";
import { NewsSearch, useSearchKey } from "./NewsSearch.jsx";
import { SourcePicker } from "./SourcePicker.jsx";
import { HEADER_COPY } from "./headerCopy.js";
import { searchNews } from "./newsHeader.js";
import { newestStamp } from "./newsStream.js";
import { STREAM_COPY } from "./streamCopy.js";
import { defaultFilters } from "./corporateFeed.js";
import { useNewsHeader } from "./useNewsHeader.js";
import { useStoryArrival } from "./useStoryArrival.js";
import { ReadingProgress } from "./ReadingProgress.jsx";
import { NewsCalendarView } from "./NewsCalendarView.jsx";
import { useEventCard } from "./useEventCard.js";
import { useNewsFeed } from "./useNewsFeed.js";
import { RegionMap } from "./RegionMap.jsx";
import { RegionBar } from "./RegionBar.jsx";
import { RegionFloat } from "./RegionFloat.jsx";
import { nextPeriod } from "./newsRegions.js";
import { HeaderActions } from "../../shared/HeaderActions.jsx";
import { isNativeApp } from "../../lib/nativeApp.js";

const nativeApp = isNativeApp();
const storyKey = item => item.id ?? item.url;

export function NewsView({
  language,
  onOpenCompany,
  onOpenNews,
  onOpenAnnouncement,
  favoriteTickers, apiFetch, signedIn, securitiesMap
}) {
  const tx = NEWS_TX[language] || NEWS_TX.ru;
  useTranslationTick();
  const {
    state,
    tab,
    instrument,
    publishers, publisherCounts, selection, selectPublishers,
    region, days: period, places, selectRegion, selectDays, stream, selectStream, reload, retryRest, search: newsSearch, setSearch,
    corporateEventId,
    corporateFilters, changeCorporateFilters,
    calendarDate, openCalendarDay,
    selectTab,
    selectInstrument
  } = useNewsFeed({});

  // Kept in the URL so a tab can be linked and survives a reload — as a query,
  // not a path, because /news/{slug} is already the article route.

  // One writer for the query string: the tab and the instrument share it, and
  // two callbacks each rebuilding the URL from their own state dropped the
  // other's parameter every time either was pressed.

  const {
    loading,
    error,
    items: sourceItems, newest, top, whole, restFailed
  } = state;
  const eventCard = useEventCard();
  const [sourcesOpen, setSourcesOpen] = React.useState(false);
  // The app opens on the stories; the search and the map of regions wait behind their buttons.
  const [appPanel, setAppPanel] = React.useState(null);
  const flipPanel = name => {
    if (name === "search" && appPanel === "search") setSearch("");
    setAppPanel(now => now === name ? null : name);
  };
  const activePublishers = publishers.filter(name => selection === null || selection.includes(name));
  const searching = newsSearch.trim() !== "";
  const items = React.useMemo(() => searchNews(sourceItems, newsSearch), [sourceItems, newsSearch]);
  const latest = React.useMemo(() => [...items].sort((a,b)=>String(b.published_at||'').localeCompare(String(a.published_at||''))),[items]);
  React.useEffect(() => {
    if (!newsSearch.trim() || loading || error || !(whole || restFailed) || ['corporate', 'calendar'].includes(tab)) return undefined;
    // Only the returned feed is searched. No input text, headline or query hash leaves the browser.
    const timer = setTimeout(() => trackProductAction({ kind: items.length ? 'search' : 'search_empty',
      query_type: 'other', search_area: 'news_feed', search_scope: 'complete', result_count: items.length, language }), 500);
    return () => clearTimeout(timer);
  }, [newsSearch, loading, error, whole, restFailed, tab, items.length, language]);
  // A search is a list of matches; the whole feed and each region have a front page.
  // A small region's front would take every story and leave no list to filter: a filter asked for by the address gets the list.
  const front = React.useMemo(() => {
    if (searching) return null;
    const picked = pickFront(top, { region: Boolean(region) });
    return picked && (stream.topic || stream.tone) && picked.cards.length + 1 >= sourceItems.length ? null : picked;
  }, [top, searching, region, stream, sourceItems.length]);
  const feedItems = React.useMemo(() => {
    const above = new Set(front ? [front.lead, ...front.cards].map(storyKey) : []);
    return latest.filter(item => !above.has(storyKey(item)));
  }, [latest, front]);
  const openStory = item => {
    if (newsSearch.trim()) markSearchResult({ news_id: item.id, search_area: 'news_feed' });
    onOpenNews(item);
  };
  // A choice made far down the page, on a story or in the small panel, opens the
  // new list from its start; one made on the map leaves the map where it is.
  const map = React.useRef(null), results = React.useRef(null);
  const restart = React.useRef(false);
  const toResults = () => {
    const header = document.querySelector(".topbar")?.offsetHeight || 0;
    restart.current = results.current?.getBoundingClientRect().top < header;
  };
  // A search is answered where it is typed: the header gives way to the matches.
  // At once, since the browser's own scrolling to the field being typed in would cut a smooth ride short.
  const tools = React.useRef(null), typed = React.useRef(false);
  const setNewsSearch = words => { typed.current = true; setSearch(words); };
  React.useEffect(() => {
    if (!typed.current || !searching || !tools.current) return;
    const header = document.querySelector(".topbar")?.offsetHeight || 0;
    if (tools.current.getBoundingClientRect().top > header + 24) tools.current.scrollIntoView({ block: "start" });
  }, [searching]);
  // Once the choice is drawn: what stands above the list differs with a region and without.
  React.useLayoutEffect(() => {
    if (restart.current) results.current?.scrollIntoView({ block: "start" });
    restart.current = false;
  }, [region, period]);
  const chooseRegion = code => { toResults(); selectRegion(code); };
  const chooseDays = value => { toResults(); selectDays(value); };
  const longer = nextPeriod(period);
  const story = { language, onOpen: openStory, securitiesMap, region, onRegion: places ? chooseRegion : undefined };
  const copy = HEADER_COPY[language] || HEADER_COPY.ru;
  const page = React.useRef(null);
  useSearchKey(page);
  useStoryArrival(page);
  const header = useNewsHeader({ tab, language, general: { items: top, newest, listed: sourceItems.length, places, days: period, ready: !loading && !error } });
  // A headline pressed in the running line is found below, whatever hid it: a search or the feed's own filters.
  const [sought, setSought] = React.useState(null);
  React.useEffect(() => {
    if (!sought) return undefined;
    const found = page.current.querySelector(`[data-story="${CSS.escape(String(sought.id))}"]`);
    if (!found) { onOpenNews(sought.item); return undefined; }
    found.scrollIntoView({ block: "center", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    found.querySelector("a")?.focus({ preventScroll: true });
    found.classList.add("is-found");
    const timer = setTimeout(() => found.classList.remove("is-found"), 2600);
    return () => { clearTimeout(timer); found.classList.remove("is-found"); };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- only a press starts the search for it
  }, [sought]);
  const pickLine = ({ item }) => {
    if (tab === "calendar") eventCard.open(item);
    else if (tab === "corporate") {
      // Of the period on the list, whatever kinds were chosen: the company's own disclosure must be among them.
      changeCorporateFilters(({ from, to, earlier, merge }) => ({ ...defaultFilters(), from, to, earlier, merge, query: item.organization || item.tickers?.[0] || "" }));
      if (instrument !== "all") selectInstrument("all");
      tabs.current.scrollIntoView({ block: "start" });
      tabs.current.querySelector(".active").focus({ preventScroll: true });
    } else {
      setNewsSearch("");
      if (stream.topic || stream.tone) selectStream({ topic: "", tone: "" });
      setSought({ id: storyKey(item), item });
    }
  };
  const tabs = React.useRef(null), often = places?.tickers?.region === region ? places.tickers.named : [];
  const corporateDetail = tab === "corporate" && Boolean(corporateEventId);
  return <div className={`news-view led newsdesk${corporateDetail ? " newsdesk--corporate-article" : ""}${searching ? " is-searching" : ""}`} ref={page}>
      {nativeApp && tab === "general" && <HeaderActions>
        {places && <button type="button" className="app-icon-button" aria-pressed={appPanel === "regions"} aria-label={tx.regions.title || "Регионы"} onClick={() => flipPanel("regions")}><svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden="true"><path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z" /><circle cx="12" cy="9.5" r="2.5" /></svg></button>}
        <button type="button" className="app-icon-button" aria-pressed={appPanel === "search"} aria-label={language === "en" ? "Search" : language === "uz" ? "Qidiruv" : "Поиск"} onClick={() => flipPanel("search")}><svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-4-4" /></svg></button>
      </HeaderActions>}
      <ReadingProgress region={tab === "general" ? region : null} />
      {!corporateDetail && !nativeApp && <NewsHeader tab={tab} title={tx.title} section={tab !== "general" && tx.tabs?.[tab]} language={language}
        hint={tab === "corporate" && instrument !== "all" && tx.instrumentHint?.[instrument] || copy.hints[tab]}
        {...header} onPick={pickLine} counts={places?.counts} region={region} />}
      <div className="newsdesk-tabbar" ref={tabs}><NewsTabs tab={tab} names={tx.tabs} title={tx.title} count={tab === "general" && !loading && !error ? places?.total ?? sourceItems.length : undefined} onSelect={selectTab} /></div>

      {tab === "general" && <>
        <div className="newsdesk-tools" ref={tools} hidden={nativeApp && appPanel !== "search" && !searching}>
          <NewsSearch value={newsSearch} onChange={setNewsSearch} language={language} />
          {(publishers.length > 0 || selection !== null) && <button type="button" className="publisher-trigger"
            aria-expanded={sourcesOpen} aria-controls="news-publishers" onClick={() => setSourcesOpen(!sourcesOpen)}>
            {tx.publishers.title} <span>{selection === null ? tx.publishers.all : activePublishers.length}</span>
          </button>}
        </div>
        {sourcesOpen && <SourcePicker publishers={publishers} counts={publisherCounts} selection={selection} onSelect={selectPublishers} language={language} tx={tx.publishers} />}
        {/* A chosen region names its own securities in its bar. */}
        {!region && places && (!nativeApp || appPanel === "search") && (often.length > 0 || places.tickers.region !== null) && <div className="news-often" role="group" aria-label={copy.often6}><span aria-hidden="true">{copy.often6}:</span>
            {often.map(({ ticker, count }) => {
              const chosen = newsSearch.trim().toUpperCase() === ticker;
              return <button key={ticker} type="button" aria-pressed={chosen} title={copy.only(ticker)} data-track-control="news_often" data-track-value={ticker} onClick={() => setNewsSearch(chosen ? "" : ticker)}><b>{ticker}</b> {count}</button>;
            })}</div>}
        {/* A search is answered right below it, not under the map. */}
        {places && !searching && (!nativeApp || appPanel === "regions") && <RegionMap {...places} region={region} days={period} language={language} tx={tx.regions}
          onRegion={chooseRegion} onDays={chooseDays} anchor={map} />}
        <div className="region-results" ref={results} />
        {places && region && <RegionBar region={region} counts={places.counts} tickers={places.tickers?.region === region ? places.tickers.named : []}
          language={language} tx={tx.regions} securitiesMap={securitiesMap} onRegion={chooseRegion} onOpenCompany={onOpenCompany} />}
      </>}

      {tab === "corporate" ? <CorporateEvents apiFetch={apiFetch} signedIn={signedIn} securitiesMap={securitiesMap} language={language} favoriteTickers={favoriteTickers} instrument={instrument} onInstrument={selectInstrument} filters={corporateFilters} onFilters={changeCorporateFilters} onOpenDay={openCalendarDay} onOpenCompany={onOpenCompany} onReport={header.report} /> : tab === "calendar" ? <NewsCalendarView key={calendarDate || "today"} date={calendarDate} card={eventCard} onReport={header.report} language={language} securitiesMap={securitiesMap} onOpenCompany={onOpenCompany} onOpenAnnouncement={onOpenAnnouncement} onOpenNews={onOpenNews} /> : loading ? <div className="newsdesk-loading" role="status" aria-label={tx.loadingText}>
          <FrontSkeleton />
          <RowSkeleton rows={4} />
        </div> : error ? <div className="led-empty" role="alert">{tx.error}<span className="region-next"><button type="button" onClick={reload}>{(STREAM_COPY[language] || STREAM_COPY.ru).retry}</button></span></div> : !items.length && whole ? <div className="led-empty">
          {selection?.length === 0 ? tx.publishers.empty : newsSearch.trim() ? language === "en" ? "No news matches your search." : language === "uz" ? "So‘rovingiz bo‘yicha yangiliklar yo‘q." : "По вашему запросу новостей нет." : region ? <>
            {tx.regions.empty}
            <span className="region-next">
              {longer && <button type="button" onClick={() => chooseDays(longer)}>{tx.regions.longer[longer]}</button>}
              <button type="button" onClick={() => chooseRegion(null)}>{tx.regions.all}</button>
            </span>
          </> : <>{tx.empty}{longer && <span className="region-next"><button type="button" onClick={() => chooseDays(longer)}>{tx.regions.longer[longer]}</button></span>}</>}
        </div> : <div className="newsdesk-board">
          {front && <NewsFront front={front} story={story} />}
          {(feedItems.length > 0 || !whole) && <NewsStream items={feedItems} all={latest} newest={newestStamp(sourceItems, newest)} whole={whole} failed={restFailed} onRetry={retryRest} searching={searching}
            place={[region || "", period, selection === null ? "*" : selection.join(","), newsSearch.trim().toLowerCase()].join("|")} filters={stream} onFilters={selectStream} story={story} language={language} />}
        </div>}
      {tab === "general" && places && !searching && !nativeApp && <RegionFloat anchor={map} {...places} region={region} days={period} language={language} tx={tx.regions}
        onRegion={chooseRegion} onDays={chooseDays} />}

    </div>;
}
