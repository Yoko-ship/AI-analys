import React from "react";
import { FilterBar, FilterChoice, FilterCount, FilterSearch, FilterSwitch } from "./FilterBar.jsx";
import { Strip } from "./Strip.jsx";
import { CategoryIcon } from "./CategoryIcon.jsx";
import { CorporateCard } from "./CorporateCard.jsx";
import { CorporateSoon } from "./CorporateSoon.jsx";
import { CorporateSummary } from "./CorporateSummary.jsx";
import { NEWS_TX } from "./editorial.jsx";
import { FEED_COPY } from "./corporateCopy.js";
import { NEWSCAL_TX } from "./calendarCopy.js";
import { daysBetween, formatDay, tashkentToday } from "./calendarEvents.js";
import { categoryCounts, defaultFilters, filterStories, filtersActive, mergeRepeats, listPeriod, periodLength, pickText, inOrder, searchedInVain, upcomingMeetings } from "./corporateFeed.js";
import { periodDates } from "./newsRegions.js";
import { dayMonth } from "../../lib/dayMonth.js";
import { useProgressiveCount } from "../../shared/useProgressiveCount.js";
import { RowSkeleton } from "../../shared/PageSkeleton.jsx";

// The server answers for 400 days at most.
const LONGEST = 380;

function DayHeading({ day, count, today, copy, lang, locale }) {
  const tx = NEWSCAL_TX[lang], away = daysBetween(day, today);
  const named = away === 0 ? tx.inDays(0) : away === 1 ? tx.daysAgo(1) : formatDay(day, locale, { weekday: "long" });
  return <h3>{dayMonth(day, lang, { year: day.slice(0, 4) !== today.slice(0, 4) })}<small>{named}</small><small>{copy.disclosures(count)}</small></h3>;
}

export function CorporateFeed({ data, ahead, loading, error, onRetry, notice, filters, onFilters, instrument, onInstrument, personal, tx, lang, locale, pathOf, onOpen, onOpenDay, onEarlier }) {
  const copy = FEED_COPY[lang], today = tashkentToday();
  const [panel, setPanel] = React.useState(false);
  const change = patch => onFilters(was => ({ ...was, ...patch }));
  const all = React.useMemo(() => data.items || [], [data]);
  const shown = React.useMemo(() => inOrder(filterStories(all, filters, { lang, instrument }), filters.sort, personal, today), [all, filters, lang, instrument, personal, today]);
  const anyCategory = React.useMemo(() => filterStories(all, { ...filters, category: "" }, { lang, instrument }), [all, filters, lang, instrument]);
  const groups = React.useMemo(() => mergeRepeats(shown, lang, filters.merge), [shown, lang, filters.merge]);
  const soon = React.useMemo(() => upcomingMeetings(ahead.items, today), [ahead.items, today]);
  const { count: drawn, more, sentinel } = useProgressiveCount(groups.length, { name: "corporate-events", initial: 20, step: 20 });
  // Sorted by anything but time the list has no days to stand under.
  const byDay = filters.sort === "recent";
  const days = new Map();
  for (const group of groups.slice(0, drawn)) {
    const day = byDay ? String(group[0].published_at || "").slice(0, 10) : "";
    if (days.has(day)) days.get(day).push(group); else days.set(day, [group]);
  }
  const perDay = new Map();
  for (const { published_at: at } of shown) perDay.set(String(at || "").slice(0, 10), (perDay.get(String(at || "").slice(0, 10)) || 0) + 1);
  const active = filtersActive(filters, today) || instrument !== "all";
  const reset = () => { onFilters(was => ({ ...defaultFilters(today), merge: was.merge, earlier: was.earlier })); if (instrument !== "all") onInstrument("all"); };
  const extra = [filters.sort !== "recent", filters.code, filters.security, filters.from !== defaultFilters(today).from || filters.to !== today].filter(Boolean).length;
  const instruments = NEWS_TX[lang].instruments, waiting = loading && !all.length, period = listPeriod(filters);
  const vain = !loading && !error && searchedInVain(shown, filters);
  // A company chosen beside the end of the list is searched from its start, where the search shows it.
  const top = React.useRef(null);
  const chooseCompany = query => {
    change({ query });
    if (top.current.getBoundingClientRect().top < 0) top.current.scrollIntoView({ block: "start" });
  };
  const card = group => <CorporateCard key={group[0].story_id} group={group} categories={data.categories} tx={tx} copy={copy} lang={lang} locale={locale} today={today} dated={!byDay} pathOf={pathOf} onOpen={onOpen} />;

  return <section className="ce-feed" data-testid="corporate-events" ref={top}>
      <h2 className="sr-only">{tx.title}</h2>
      <FilterBar label={tx.title}>
        <div className="filterbar-row"><Strip label={copy.categories} labels={copy}>
          <button type="button" className="filter-tag is-all" aria-pressed={!filters.category} data-track-control="news_category" data-track-value="all" onClick={() => change({ category: "" })}>{copy.all} <b>{anyCategory.length}</b></button>
          {categoryCounts(all, anyCategory).map(([key, count]) => <button key={key} type="button" className={`filter-tag cat-${key}${count ? "" : " is-empty"}`}
            aria-pressed={filters.category === key} data-track-control="news_category" data-track-value={key} onClick={() => change({ category: filters.category === key ? "" : key })}>
              <CategoryIcon category={key} />{pickText(data.categories?.[key], lang) || key} <b>{count}</b>
            </button>)}
        </Strip></div>
        <div className="filterbar-row">
          <FilterChoice className="newsdesk-subtabs" optionClass="newsdesk-subtab" label={copy.instruments} control="news_instrument" value={instrument} onChange={onInstrument}
            options={Object.entries(instruments)} />
          <FilterSwitch checked={filters.important} onChange={important => change({ important })}>{copy.important}</FilterSwitch>
          <FilterSwitch checked={filters.merge} onChange={merge => change({ merge })}>{copy.merge}</FilterSwitch>
          <button type="button" className="filter-more" aria-expanded={panel} aria-controls="ce-more-filters" onClick={() => setPanel(!panel)}>{copy.more}{extra > 0 && <b>{extra}</b>}
            <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true"><path d="m4 6 4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg></button>
          <FilterSearch label={tx.search} value={filters.query} onChange={query => change({ query })} />
          {!waiting && !(error && !all.length) && <FilterCount shown={shown.length} total={all.length} language={lang} active={active} reset={copy.reset} onReset={reset} />}
        </div>
        <div className="filterbar-panel" id="ce-more-filters" hidden={!panel}>
          <label><span>{tx.sort}</span><select value={filters.sort} onChange={e => change({ sort: e.target.value })}>{["recent", "priority", "subscriptions"].map(key => <option key={key} value={key}>{tx[key]}</option>)}</select></label>
          <label><span>{tx.code}</span><select value={filters.code} onChange={e => change({ code: e.target.value })}><option value="">{tx.any}</option>{Object.entries(data.facts || {}).map(([id, fact]) => <option key={id} value={id}>{id} · {pickText(fact.title, lang)}</option>)}</select></label>
          <label><span>{tx.security}</span><select value={filters.security} onChange={e => change({ security: e.target.value })}><option value="">{tx.any}</option>{["ordinary", "preferred", "share", "bond"].map(key => <option key={key} value={key}>{tx[key]}</option>)}</select></label>
          <label><span>{tx.from}</span><input type="date" value={period.from} max={filters.to} onChange={e => e.target.value && change({ from: e.target.value, earlier: 0 })} /></label>
          <label><span>{tx.to}</span><input type="date" value={filters.to} min={period.from} max={today} onChange={e => e.target.value && change({ to: e.target.value })} /></label>
        </div>
      </FilterBar>
      {notice}
      {waiting ? <div className="ce-loading"><p role="status" className="ce-loading-label">{tx.loading}</p><RowSkeleton rows={6} /></div>
        : error && !all.length ? <div role="alert" className="ce-empty">{tx.error} <button type="button" className="ghost-btn" onClick={onRetry}>{tx.retry}</button></div>
        : <>
          <CorporateSoon meetings={soon} loading={ahead.loading && !ahead.items.length} error={ahead.error} onRetry={onRetry} retry={tx.retry} copy={copy} lang={lang} locale={locale} today={today} onOpenDay={onOpenDay} />
          <div className="ce-body" aria-busy={loading || undefined}>
            <div className="ce-stream">
              {!groups.length ? <p className="ce-empty">{all.length ? tx.empty : copy.quiet}{active && <button type="button" className="ghost-btn" onClick={reset}>{tx.reset}</button>}</p>
                : [...days].map(([day, list]) => <section className={`ce-day${byDay ? "" : " is-ranked"}`} key={day || "all"}>
                  {byDay && day && <DayHeading day={day} count={perDay.get(day)} today={today} copy={copy} lang={lang} locale={locale} />}
                  <div className="ce-list">{list.map(card)}</div>
                </section>)}
              {more && <div ref={sentinel} aria-hidden="true" />}
              {!more && vain && <p className="ce-vain" role="status">{copy.vain(dayMonth(vain, lang, { year: vain.slice(0, 4) !== today.slice(0, 4) }))}</p>}
              {!more && error ? <p className="ce-vain" role="alert">{copy.olderFailed} <button type="button" className="ghost-btn" onClick={onRetry}>{tx.retry}</button></p>
                : !more && periodLength(filters) < LONGEST && <button type="button" className="ce-older" disabled={loading} onClick={onEarlier}>{loading ? copy.loadingOlder : copy.older}</button>}
            </div>
            <CorporateSummary stories={shown} categories={data.categories} copy={copy} lang={lang}
              period={periodDates({ start: data.from, end: data.to }, lang)} onCompany={chooseCompany} />
          </div>
        </>}
    </section>;
}
