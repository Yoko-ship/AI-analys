import { dataFetch as fetch } from "../../session/dataFetch.js";
import React from "react";
import { corporateParams } from "./corporateFeed.js";
import { corporateFiltersFromLocation, newsDateFromLocation, newsDaysFromLocation, newsInstrumentFromLocation, newsRegionFromLocation, newsTabFromLocation } from "./newsRouting.js";
import { DEFAULT_PERIOD, newsQuery } from "./newsRegions.js";
import { localizedPath, locationLanguage } from "../../lib/languagePath.js";
import { pageData } from "../../lib/pageData.js";
const storageKey = "uz_news_publishers";
function feedPath(selection, region, days) {
  // A chosen region or period is read as a list, so it asks for all the server gives.
  const params = new URLSearchParams({ limit: region || days !== DEFAULT_PERIOD ? "200" : "60", days: String(days),
    section: "general", include_publishers: "true", include_regions: "true" });
  if (region) params.set("region", region);
  if (selection !== null) {
    for (const name of selection.length ? selection : [""]) params.append("publisher", name);
  }
  return `/api/news/feed?${params}`;
}
// The stories from the last visit open the page; the request below updates them.
function keptFeed(tab, selection, region, days) {
  const kept = tab === "general" ? pageData.peek(feedPath(selection, region, days)) : null;
  return { loading: tab === "general" && !kept, error: false, items: kept?.items || [] };
}
function savedPublishers() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    return Array.isArray(saved) && saved.every(name => typeof name === "string") ? saved : null;
  } catch { return null; }
}

export function useNewsFeed({}) {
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
  const [publishers, setPublishers] = React.useState(() => pageData.peek(feedPath(selection, region, days))?.publishers || []);
  // Stories per region stay on the map while another region's stories load.
  const [places, setPlaces] = React.useState(() => pageData.peek(feedPath(selection, region, days))?.places || null);
  const [state, setState] = React.useState(() => keptFeed(tab, selection, region, days));
  const [corporateEventId, setCorporateEventId] = React.useState(() => new URLSearchParams(location.search).get("event"));
  const [instrument, setInstrument] = React.useState(newsInstrumentFromLocation);
  const [calendarDate, setCalendarDate] = React.useState(newsDateFromLocation);
  // Kept here, above the tabs, so that a look at the calendar does not undo the filters.
  // The ref is for two choices made by one press: the second must see the first.
  const [corporateFilters, setCorporateFilters] = React.useState(corporateFiltersFromLocation);
  const filtersNow = React.useRef(corporateFilters);
  const keepFilters = React.useCallback(next => { filtersNow.current = next; setCorporateFilters(next); }, []);
  React.useEffect(() => {
    const onPop = () => {
      setTab(newsTabFromLocation());
      setInstrument(newsInstrumentFromLocation());
      // Other tabs say nothing about the region: it waits for the reader to come back.
      if (newsTabFromLocation() === "general") {
        setRegion(newsRegionFromLocation());
        setDays(newsDaysFromLocation());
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
    const filters = filtersNow.current, query = newsQuery({ tab, instrument, region, days, corporate: corporateParams(filters), ...change });
    try {
      window.history[write]({ corporateQuery: filters.query }, "", localizedPath(`/news${query}`, locationLanguage()));
      window.dispatchEvent(new PopStateEvent("popstate"));
    } catch {/* history is unavailable in some embedded views */}
  }, [tab, instrument, region, days]);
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
  React.useEffect(() => {
    const controller = new AbortController();
    const initial = keptFeed(tab, selection, region, days);
    setState(initial);
    // Corporate news and the calendar fetch their own endpoints.
    if (tab !== "general") return undefined;
    const path = feedPath(selection, region, days);
    const known = pageData.peek(path)?.places;
    if (known) setPlaces(known);
    const keep = pageData.keeper(path);
    // A failed refresh is not a reason to take away stories already on screen.
    const failed = () => setState(initial.loading ? { loading: false, error: true, items: [] } : initial);
    fetch(path, { signal: controller.signal }).then(r => r.json()).then(d => {
      if (controller.signal.aborted) return;
      if (!d?.ok) { failed(); return; }
      const counted = d.regions ? { counts: d.regions, total: d.total, period: d.period, latest: d.latest,
        // The companies named in one region's news must not stand under another's while it loads.
        tickers: { region, named: d.tickers || [] } } : null;
      keep({ items: d.items || [], publishers: d.publishers || [], places: counted });
      setPublishers(d.publishers || []);
      setPlaces(counted);
      setState({ loading: false, error: false, items: d.items || [] });
    }).catch(() => {
      if (!controller.signal.aborted) failed();
    });
    return () => controller.abort();
  }, [reloadKey, tab, selection, region, days]);
  return {
    state,
    tab,
    publishers,
    selection,
    selectPublishers,
    instrument,
    region, days, places, selectRegion, selectDays,
    corporateEventId,
    calendarDate, openCalendarDay,
    corporateFilters, changeCorporateFilters,
    selectTab,
    selectInstrument,
    setReloadKey
  };
}
