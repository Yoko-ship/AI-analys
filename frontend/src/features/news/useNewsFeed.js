import { dataFetch as fetch } from "../../session/dataFetch.js";
import React from "react";
import { corporateParams } from "./corporateFeed.js";
import { corporateFiltersFromLocation, newsDateFromLocation, newsDaysFromLocation, newsInstrumentFromLocation, newsRegionFromLocation, newsStreamFromLocation, newsTabFromLocation } from "./newsRouting.js";
import { newsQuery } from "./newsRegions.js";
import { localizedPath, locationLanguage } from "../../lib/languagePath.js";
import { pageData } from "../../lib/pageData.js";
const storageKey = "uz_news_publishers";
// The page opens with the top stories; the rest of the period follows for the list below them.
const TOP = 60, ALL = 2000;
function feedPath(selection, region, days, limit) {
  const params = new URLSearchParams({ limit: String(limit), days: String(days),
    section: "general", include_publishers: "true", include_regions: "true" });
  if (region) params.set("region", region);
  if (selection !== null) {
    for (const name of selection.length ? selection : [""]) params.append("publisher", name);
  }
  return `/api/news/feed?${params}`;
}
const readFeed = (path, signal) => fetch(path, { signal }).then(r => r.json()).then(d => {
  if (!d?.ok) throw new Error("feed");
  return d;
});
function readAnswer(d, region) {
  const items = d.items || [], of = region ? d.regions?.[region] : d.total;
  return { items, publishers: d.publishers || [], publisherCounts: d.publisher_counts || {}, sources: d.sources || [], newest: d.newest, whole: !(of > items.length),
    places: d.regions ? { counts: d.regions, total: d.total, placed: d.placed, tones: d.tones, period: d.period, latest: d.latest,
      // The companies named in one region's news must not stand under another's while it loads.
      tickers: { region, named: d.tickers || [] } } : null };
}
// Every source we collect, and those that left the registry but still have stories. The counts keep the
// period they were made for: another period may be chosen before its answer comes.
const sourceList = (answer, days) => {
  const publishers = answer?.publishers || [];
  return { publishers, counts: answer?.publisherCounts || {}, days, all: [...new Set([...publishers, ...(answer?.sources || [])])] };
};
// The stories from the last visit open the page; the request below updates them.
function keptFeed(tab, selection, region, days) {
  const kept = tab === "general" ? pageData.peek(feedPath(selection, region, days, TOP)) : null;
  return { loading: tab === "general" && !kept, error: false, top: kept?.items || [], items: kept?.all || kept?.items || [], newest: kept?.newest, whole: Boolean(kept?.whole), restFailed: false };
}
function savedPublishers() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    return Array.isArray(saved) && saved.every(name => typeof name === "string") ? saved : null;
  } catch { return null; }
}

export function useNewsFeed({}) {
  // Typed words stay out of the address; the history entry keeps them for Back and for a reload.
  const [search, setSearchState] = React.useState(() => window.history.state?.newsQuery || "");
  const setSearch = React.useCallback(words => {
    setSearchState(words);
    try { window.history.replaceState({ ...window.history.state, newsQuery: words }, ""); } catch {/* history is unavailable in some embedded views */}
  }, []);
  const [selection, setSelection] = React.useState(savedPublishers);
  function selectPublishers(next) {
    setSelection(next);
    try {
      if (next === null) localStorage.removeItem(storageKey);
      else localStorage.setItem(storageKey, JSON.stringify(next));
    } catch { /* Preferences still apply to this visit. */ }
  }
  const [reloadKey, setReloadKey] = React.useState(0);
  const [tab, setTab] = React.useState(newsTabFromLocation);
  const [region, setRegion] = React.useState(newsRegionFromLocation);
  const [days, setDays] = React.useState(newsDaysFromLocation);
  const [sources, setSources] = React.useState(() => sourceList(pageData.peek(feedPath(selection, region, days, TOP)), days));
  // Stories per region stay on the map while another region's stories load.
  const [places, setPlaces] = React.useState(() => pageData.peek(feedPath(selection, region, days, TOP))?.places || null);
  const [state, setState] = React.useState(() => keptFeed(tab, selection, region, days));
  const [corporateEventId, setCorporateEventId] = React.useState(() => new URLSearchParams(location.search).get("event"));
  const [instrument, setInstrument] = React.useState(newsInstrumentFromLocation);
  const [stream, setStream] = React.useState(newsStreamFromLocation);
  const [calendarDate, setCalendarDate] = React.useState(newsDateFromLocation);
  // Kept here, above the tabs, so that a look at the calendar does not undo the filters.
  // The ref is for two choices made by one press: the second must see the first.
  const [corporateFilters, setCorporateFilters] = React.useState(corporateFiltersFromLocation);
  const filtersNow = React.useRef(corporateFilters);
  const keepFilters = React.useCallback(next => { filtersNow.current = next; setCorporateFilters(next); }, []);
  React.useEffect(() => {
    const onPop = () => {
      setSearchState(window.history.state?.newsQuery || "");
      setTab(newsTabFromLocation());
      setInstrument(newsInstrumentFromLocation());
      // Other tabs say nothing about the region: it waits for the reader to come back.
      if (newsTabFromLocation() === "general") {
        setRegion(newsRegionFromLocation());
        setDays(newsDaysFromLocation());
        setStream(newsStreamFromLocation());
      }
      if (newsTabFromLocation() === "corporate") keepFilters(corporateFiltersFromLocation());
      setCalendarDate(newsDateFromLocation());
      setCorporateEventId(new URLSearchParams(location.search).get("event"));
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [keepFilters]);
  // The address is written whole, then read back by `onPop` above.
  const show = React.useCallback((change, write = "replaceState") => {
    const filters = filtersNow.current, query = newsQuery({ tab, instrument, region, days, stream, corporate: corporateParams(filters), ...change });
    try {
      window.history[write]({ corporateQuery: filters.query, newsQuery: window.history.state?.newsQuery }, "", localizedPath(`/news${query}`, locationLanguage()));
      window.dispatchEvent(new PopStateEvent("popstate"));
    } catch {/* history is unavailable in some embedded views */}
  }, [tab, instrument, region, days, stream]);
  const selectTab = React.useCallback(key => show({ tab: key }), [show]);
  // A new step in the history, so that Back returns to the disclosure list.
  const openCalendarDay = React.useCallback(date => show({ tab: "calendar", date }, "pushState"), [show]);
  const selectInstrument = React.useCallback(key => show({ tab: "corporate", instrument: key }), [show]);
  const changeCorporateFilters = React.useCallback(change => {
    const next = change(filtersNow.current);
    keepFilters(next);
    try {
      window.history.replaceState({ ...window.history.state, corporateQuery: next.query }, "",
        localizedPath(`/news${newsQuery({ tab: "corporate", instrument: newsInstrumentFromLocation(), corporate: corporateParams(next) })}`, locationLanguage()));
    } catch {/* history is unavailable in some embedded views */}
  }, [keepFilters]);
  const selectRegion = React.useCallback(code => show({ region: code }), [show]);
  const selectDays = React.useCallback(value => show({ days: value }), [show]);
  const selectStream = React.useCallback(next => show({ stream: next }), [show]);
  const askRest = React.useRef(null);
  React.useEffect(() => {
    askRest.current = null;
    const controller = new AbortController();
    const initial = keptFeed(tab, selection, region, days);
    setState(initial);
    // Corporate news and the calendar fetch their own endpoints.
    if (tab !== "general") return undefined;
    const path = feedPath(selection, region, days, TOP), { signal } = controller;
    const known = pageData.peek(path)?.places;
    if (known) setPlaces(known);
    const keep = pageData.keeper(path);
    const load = async () => {
      const first = readAnswer(await readFeed(path, signal), region);
      setSources(sourceList(first, days));
      setPlaces(first.places);
      const show = (all, whole) => setState({ loading: false, error: false, restFailed: false, top: first.items, items: all, newest: first.newest, whole });
      if (first.whole) {
        keep(first);
        show(first.items, true);
        return;
      }
      // A list read before stays while it is read again: it would jump if it were cut to the first stories.
      if (!initial.whole) show(first.items, false);
      const rest = async () => {
        try {
          const { items: all } = readAnswer(await readFeed(feedPath(selection, region, days, ALL), signal), region);
          keep({ ...first, all, whole: true });
          show(all, true);
        } catch {
          if (!signal.aborted) setState(was => was.whole ? was : { ...was, restFailed: true });
        }
      };
      // Asked again, it leaves the stories already read where they are.
      askRest.current = () => { setState(was => ({ ...was, restFailed: false })); rest(); };
      await rest();
    };
    // A failed refresh is not a reason to take away stories already on screen.
    load().catch(() => {
      if (!signal.aborted) setState(was => was.loading ? { ...was, loading: false, error: true } : was.whole ? was : { ...was, restFailed: true });
    });
    return () => controller.abort();
  }, [reloadKey, tab, selection, region, days]);
  return {
    state,
    tab,
    sources,
    selection,
    selectPublishers,
    instrument,
    region, days, places, selectRegion, selectDays, stream, selectStream,
    corporateEventId,
    calendarDate, openCalendarDay,
    corporateFilters, changeCorporateFilters,
    selectTab,
    selectInstrument,
    search, setSearch,
    reload: () => setReloadKey(n => n + 1),
    retryRest: () => askRest.current ? askRest.current() : setReloadKey(n => n + 1)
  };
}
