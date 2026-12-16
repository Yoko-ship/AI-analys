import { NEWS_TX, newsRelTime } from "./editorial.jsx";
import React from "react";
import "./newsDesk.css";
import "./publisher-picker.css";
import { PublisherLogo } from "./PublisherLogo.jsx";
import { markSearchResult, trackProductAction } from '../../lib/productActions.js';
import { CorporateEvents } from "./CorporateEvents.jsx";
import { useTranslationTick } from "./newsTranslation.js";
import { NewsDeskCard, NewsDeskLead, NewsDeskRow } from "./NewsCards.jsx";
import { groupByDay, pickFront } from "./newsFront.js";
import { tashkentToday } from "./calendarEvents.js";
import { useProgressiveCount } from "../../shared/useProgressiveCount.js";
import { RowSkeleton } from "../../shared/PageSkeleton.jsx";
import { NEWS_TABS, NEWS_INSTRUMENTS } from "./newsRouting.js";
import { NewsCalendarView } from "./NewsCalendarView.jsx";
import { useNewsFeed } from "./useNewsFeed.js";
import { RegionMap } from "./RegionMap.jsx";
import { RegionBar } from "./RegionBar.jsx";
import { RegionFloat } from "./RegionFloat.jsx";
import { nextPeriod, storyCount } from "./newsRegions.js";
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
    publishers, selection, selectPublishers,
    region, days: period, places, selectRegion, selectDays,
    corporateEventId,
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
    items: sourceItems
  } = state;
  const [sourcesOpen, setSourcesOpen] = React.useState(false);
  const activePublishers = publishers.filter(name => selection === null || selection.includes(name));
  const [newsSearch, setNewsSearch] = React.useState("");
  const searchLabel = language === "en" ? "Search news" : language === "uz" ? "Yangiliklarni qidirish" : "Поиск новостей";
  const items = React.useMemo(() => {
    const query = newsSearch.trim().toLocaleLowerCase();
    return query ? sourceItems.filter(item => [item.title, item.title_ru, item.title_en, item.title_uz,
      item.summary_ru, item.summary_en, item.summary_uz, ...(item.tickers || [])].filter(Boolean).join(" ").toLocaleLowerCase().includes(query)) : sourceItems;
  }, [sourceItems, newsSearch]);
  const latest = React.useMemo(() => [...items].sort((a,b)=>String(b.published_at||'').localeCompare(String(a.published_at||''))),[items]);
  React.useEffect(() => {
    if (!newsSearch.trim() || loading || error || ['corporate', 'calendar'].includes(tab)) return undefined;
    // Only the returned feed is searched. No input text, headline or query hash leaves the browser.
    const timer = setTimeout(() => trackProductAction({ kind: items.length ? 'search' : 'search_empty',
      query_type: 'other', search_area: 'news_feed', search_scope: 'complete', result_count: items.length, language }), 500);
    return () => clearTimeout(timer);
  }, [newsSearch, loading, error, tab, items.length, language]);
  // A search is a list of matches; the whole feed and each region have a front page.
  const front = React.useMemo(() => newsSearch.trim() ? null : pickFront(sourceItems, { region: Boolean(region) }), [sourceItems, newsSearch, region]);
  const feedItems = React.useMemo(() => front ? latest.filter(item => item !== front.lead && !front.cards.includes(item)) : latest, [latest, front]);
  const { count: drawn, more, sentinel } = useProgressiveCount(feedItems.length, { name: "news", initial: 12, step: 12 });
  const days = groupByDay(feedItems.slice(0, drawn), tashkentToday(), language);
  const openStory = item => {
    if (newsSearch.trim()) markSearchResult({ news_id: item.id, search_area: 'news_feed' });
    onOpenNews(item);
  };
  // A choice made far down the page, on a story or in the small panel, opens the
  // new list from its start; one made on the map leaves the map where it is.
  const map = React.useRef(null), results = React.useRef(null);
  const toResults = () => {
    const header = document.querySelector(".topbar")?.offsetHeight || 0;
    if (results.current?.getBoundingClientRect().top < header) results.current.scrollIntoView({ block: "start" });
  };
  const chooseRegion = code => { toResults(); selectRegion(code); };
  const chooseDays = value => { toResults(); selectDays(value); };
  const longer = nextPeriod(period);
  const story = { language, onOpen: openStory, securitiesMap, onRegion: places ? chooseRegion : undefined };
  const dtx = tx.desk || NEWS_TX.ru.desk;
  const updated = latest[0] && latest[0].published_at ? newsRelTime(latest[0].published_at, language) : "";
  const corporateDetail = tab === "corporate" && Boolean(corporateEventId);
  return <div className={`news-view led newsdesk${corporateDetail ? " newsdesk--corporate-article" : ""}`}>
      {!corporateDetail && <header className="newsdesk-head">
        <div>
          {tab === 'calendar' && <button type="button" className="newsdesk-back" onClick={() => selectTab('general')}>← {tx.title}</button>}
          <h1>{tab === 'calendar' ? language === 'en' ? 'Events calendar' : language === 'uz' ? 'Voqealar taqvimi' : 'Календарь событий' : tx.title}</h1>
          <p>{tab === "corporate" && instrument !== "all" && tx.instrumentHint && tx.instrumentHint[instrument] || tx.tabHint && tx.tabHint[tab] || tx.subtitle}</p>
        </div>
        {!loading && tab !== "calendar" && tab !== "corporate" && <div className="newsdesk-updated">
            {updated && <span>{dtx.updated} {updated}</span>}
            <span>{storyCount(items.length, newsSearch.trim() ? undefined : region ? places?.counts[region] : places?.total, language)}</span>
          </div>}
      </header>}

      <div className="newsdesk-tabbar">
      <nav className="newsdesk-tabs" aria-label={tx.title}>
        {NEWS_TABS.map(t => <button
          key={t.key}
          type="button"
          data-track-control="news_tab" data-track-value={t.key} data-tab={t.key}
          className={`newsdesk-tab ${tab === t.key ? "active" : ""}`}
          aria-current={tab === t.key ? "page" : undefined}
          onClick={() => selectTab(t.key)}
        >
            {tx.tabs && tx.tabs[t.key] || t.key}
          </button>)}
      </nav>
      </div>

      {tab === "general" && <>
        <div className="newsdesk-tools">
          <label className="newsdesk-search">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-4-4" /></svg>
            <input type="search" aria-label={searchLabel} placeholder={searchLabel} value={newsSearch} onChange={e => setNewsSearch(e.target.value)} />
          </label>
          {(publishers.length > 0 || selection !== null) && <button type="button" className="publisher-trigger"
            aria-expanded={sourcesOpen} aria-controls="news-publishers" onClick={() => setSourcesOpen(!sourcesOpen)}>
            {tx.publishers.title} <span>{selection === null ? tx.publishers.all : activePublishers.length}</span>
          </button>}
        </div>
        {sourcesOpen && <div className="publisher-panel" id="news-publishers" role="group" aria-label={tx.publishers.title}>
          <div className="publisher-actions">
            <strong>{tx.publishers.title}</strong>
            <button type="button" onClick={() => selectPublishers(null)}>{tx.publishers.selectAll}</button>
            <button type="button" onClick={() => selectPublishers([])}>{tx.publishers.deselectAll}</button>
          </div>
          <div className="publisher-options">{publishers.map(name =>
            <label key={name}>
              <input type="checkbox" checked={activePublishers.includes(name)} onChange={e => {
                const next = e.target.checked ? [...activePublishers, name] : activePublishers.filter(item => item !== name);
                selectPublishers(next.length === publishers.length ? null : next);
              }} />
              <PublisherLogo name={name} />
              {name}
            </label>
          )}</div>
        </div>}
        {places && <RegionMap {...places} region={region} days={period} language={language} tx={tx.regions}
          onRegion={chooseRegion} onDays={chooseDays} anchor={map} />}
        <div className="region-results" ref={results} />
        {places && region && <RegionBar region={region} counts={places.counts} tickers={places.tickers?.region === region ? places.tickers.named : []}
          language={language} tx={tx.regions} securitiesMap={securitiesMap} onRegion={chooseRegion} onOpenCompany={onOpenCompany} />}
      </>}

      {/* A second row, not three more tabs beside the first: this narrows
          «Корпоративные», it is not a fourth peer of it. */}
      {tab === "corporate" && !corporateDetail && <div className="newsdesk-subtabs" role="group" aria-label={tx.tabs && tx.tabs.corporate || "corporate"}>
          {NEWS_INSTRUMENTS.map(key => <button
            key={key}
            type="button"
            className={`newsdesk-subtab ${instrument === key ? "active" : ""}`}
            data-track-control="news_instrument" data-track-value={key} aria-pressed={instrument === key}
            onClick={() => selectInstrument(key)}
          >
              {tx.instruments && tx.instruments[key] || key}
            </button>)}
        </div>}

      {tab === "corporate" ? <CorporateEvents apiFetch={apiFetch} signedIn={signedIn} securitiesMap={securitiesMap} language={language} favoriteTickers={favoriteTickers} instrument={instrument} onOpenCompany={onOpenCompany} /> : tab === "calendar" ? <NewsCalendarView language={language} securitiesMap={securitiesMap} onOpenCompany={onOpenCompany} onOpenAnnouncement={onOpenAnnouncement} onOpenNews={onOpenNews} /> : loading ? <div className="newsdesk-loading" role="status" aria-label={tx.loadingText}>
          <div className="newsdesk-front" aria-hidden="true">
            <span className="newsdesk-loading-lead" />
            {[0, 1, 2, 3].map(i => <span key={i} className="newsdesk-loading-card" />)}
          </div>
          <RowSkeleton rows={4} />
        </div> : error ? <div className="led-empty">{tx.error}</div> : !items.length ? <div className="led-empty">
          {selection?.length === 0 ? tx.publishers.empty : newsSearch.trim() ? language === "en" ? "No news matches your search." : language === "uz" ? "So‘rovingiz bo‘yicha yangiliklar yo‘q." : "По вашему запросу новостей нет." : region ? <>
            {tx.regions.empty}
            <span className="region-next">
              {longer && <button type="button" onClick={() => chooseDays(longer)}>{tx.regions.longer[longer]}</button>}
              <button type="button" onClick={() => chooseRegion(null)}>{tx.regions.all}</button>
            </span>
          </> : tab === "general" ? tx.empty : tx.emptyTab || tx.empty}
        </div> : <div className="newsdesk-board">
          {front && <section className={`newsdesk-front has-${front.cards.length}`} aria-label={dtx.main}>
            <NewsDeskLead item={front.lead} {...story} />
            {front.cards.map(item => <NewsDeskCard key={item.id || item.url} item={item} {...story} />)}
          </section>}
          {feedItems.length > 0 && <section className="newsdesk-stream">
            <h2>{dtx.latest}</h2>
            <div className="newsdesk-rows">
              {days.map(({ day, label, items: stories }) => <section className="newsdesk-day" key={day || "undated"} aria-label={label || undefined}>
                <h3>{label}</h3>
                <div>{stories.map(item => <NewsDeskRow key={item.id || item.url} item={item} {...story} />)}</div>
              </section>)}
            </div>
            {more && <div ref={sentinel} className="newsdesk-more"><RowSkeleton rows={2} /></div>}
          </section>}
        </div>}
      {tab === "general" && places && <RegionFloat anchor={map} {...places} region={region} days={period} language={language} tx={tx.regions}
        onRegion={chooseRegion} onDays={chooseDays} />}

    </div>;
}
