import { dataFetch as fetch } from "../../session/dataFetch.js";
import React from "react";
import { NEWS_TABS, newsInstrumentFromLocation, newsTabFromLocation } from "./newsRouting.js";
import { localizedPath, locationLanguage } from "../../lib/languagePath.js";
const storageKey = "uz_news_publishers";
function savedPublishers() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    return Array.isArray(saved) && saved.every(name => typeof name === "string") ? saved : null;
  } catch { return null; }
}

export function useNewsFeed({}) {
  const [publishers, setPublishers] = React.useState([]);
  const [selection, setSelection] = React.useState(savedPublishers);
  function selectPublishers(next) {
    setSelection(next);
    try {
      if (next === null) localStorage.removeItem(storageKey);
      else localStorage.setItem(storageKey, JSON.stringify(next));
    } catch { /* Preferences still apply to this visit. */ }
  }
  const [state, setState] = React.useState({
    loading: true,
    error: false,
    items: []
  });
  const [reloadKey, setReloadKey] = React.useState(0);
  const [tab, setTab] = React.useState(newsTabFromLocation);
  const [corporateEventId, setCorporateEventId] = React.useState(() => new URLSearchParams(location.search).get("event"));
  const [instrument, setInstrument] = React.useState(newsInstrumentFromLocation);
  React.useEffect(() => {
    const onPop = () => {
      setTab(newsTabFromLocation());
      setInstrument(newsInstrumentFromLocation());
      setCorporateEventId(new URLSearchParams(location.search).get("event"));
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  const pushQuery = React.useCallback((nextTab, nextInstrument) => {
    const p = new URLSearchParams();
    if (nextTab !== "general") p.set("tab", nextTab);
    if (nextTab === "corporate" && nextInstrument !== "all") p.set("instrument", nextInstrument);
    const q = p.toString();
    try {
      window.history.replaceState({}, "", localizedPath(q ? `/news?${q}` : "/news", locationLanguage()));
      window.dispatchEvent(new PopStateEvent("popstate"));
    } catch {/* history is unavailable in some embedded views */}
  }, []);
  const selectTab = React.useCallback(key => {
    setTab(key);
    // The instrument filter applies only to issuer disclosures.
    const nextInstrument = key === "corporate" ? instrument : "all";
    setInstrument(nextInstrument);
    pushQuery(key, nextInstrument);
  }, [instrument, pushQuery]);
  const selectInstrument = React.useCallback(key => {
    setInstrument(key);
    pushQuery("corporate", key);
  }, [pushQuery]);
  React.useEffect(() => {
    const controller = new AbortController();
    // Corporate news and the calendar fetch their own endpoints.
    if (tab !== "general") {
      setState({
        loading: false,
        error: false,
        items: []
      });
      return undefined;
    }
    setState({
      loading: true,
      error: false,
      items: []
    });
    const section = NEWS_TABS.find(t => t.key === tab).section;
    const params = new URLSearchParams({ limit: "60", days: "30", section, include_publishers: "true" });
    if (selection !== null) {
      for (const name of selection.length ? selection : [""]) params.append("publisher", name);
    }
    fetch(`/api/news/feed?${params}`, { signal: controller.signal }).then(r => r.json()).then(d => {
      if (controller.signal.aborted) return;
      if (d?.ok) setPublishers(d.publishers || []);
      setState({ loading: false, error: !d?.ok, items: d?.items || [] });
    }).catch(() => {
      if (!controller.signal.aborted) setState({ loading: false, error: true, items: [] });
    });
    return () => controller.abort();
  }, [reloadKey, tab, selection]);
  return {
    state,
    tab,
    publishers,
    selection,
    selectPublishers,
    instrument,
    corporateEventId,
    selectTab,
    selectInstrument,
    setReloadKey
  };
}
