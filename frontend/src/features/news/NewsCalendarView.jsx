import React from "react";
import "./newsColors.css";
import "./calendar.css";
import { FilterBar, FilterChoice, FilterCount, FilterSearch } from "./FilterBar.jsx";
import { Strip } from "./Strip.jsx";
import { NEWS_TX } from "./editorial.jsx";
import { FEED_COPY } from "./corporateCopy.js";
import { eventsToCsv } from "./calendarEvents.js";
import { useNewsCalendar } from "./useNewsCalendar.js";
import { monthTitle, periodTitle, weekTitle } from "./calendarTitle.js";
import { placeOf } from "./calendarWeeks.js";
import { CalendarPulse } from "./CalendarPulse.jsx";
import { CalendarTiles } from "./CalendarTiles.jsx";
import { CalendarMonth } from "./CalendarMonth.jsx";
import { CalendarList, CalendarWeek } from "./CalendarDays.jsx";
import { CalendarCard } from "./CalendarCard.jsx";
import { saveFile } from "./saveFile.js";

const VIEWS = { tiles: CalendarTiles, month: CalendarMonth, week: CalendarWeek, list: CalendarList };

/** `card` is the open event and the ways to open and close it: the page's header opens cards too. */
export function NewsCalendarView({ language, date, card, onReport, securitiesMap, onOpenCompany, onOpenAnnouncement, onOpenNews }) {
  const cal = useNewsCalendar({ language, date }), [period, setPeriod] = React.useState(false);
  const { lang, tx, locale, view, place, own, win, today, events, visible, filtered } = cal;
  const told = events.loading || events.error ? null : events.items, coming = cal.ahead.items, month = own ? "" : place.month;
  React.useEffect(() => {
    // The grid also shows the edges of the neighbouring months; the figure is the month's own.
    onReport?.("calendar", told && { events: month ? told.filter(event => event.date.startsWith(month.slice(0, 7))) : told, ahead: coming, month });
  }, [onReport, told, coming, month]);
  const forms = (NEWS_TX[lang] || NEWS_TX.ru).forms || {};
  const ctx = { tx, locale, lang, forms, today, open: card.open, logos: securitiesMap || {} };
  const byWeek = view === "tiles" || view === "week", thisWeek = placeOf(today).week;
  const title = own ? periodTitle(own.from, own.to, ctx) : byWeek ? weekTitle(place.week, ctx) : monthTitle(place.month, ctx);
  const View = VIEWS[view];
  const page = React.useRef(null);
  const showCompany = name => {
    cal.showCompany(name);
    requestAnimationFrame(() => page.current?.scrollIntoView({ block: "start" }));
  };
  return <div className="newscal" ref={page}>
      <FilterBar label={tx.filters}>
        <div className="filterbar-row">
          <div className="newscal-nav">
            <button type="button" className="newscal-arrow" aria-label={tx.prev} onClick={() => cal.move(-1)}>‹</button>
            <button type="button" className="newscal-today" onClick={cal.goToday}>{tx.today}</button>
            <button type="button" className="newscal-arrow" aria-label={tx.next} onClick={() => cal.move(1)}>›</button>
          </div>
          <h2 className="newscal-month" aria-live="polite">{title}{byWeek && <small>{place.week === thisWeek ? tx.thisWeek : place.week < thisWeek ? tx.weekGone : tx.weekAhead}</small>}</h2>
          {view === "list" && <div className="newscal-tools">
              <button type="button" className="filter-more" aria-expanded={period} aria-controls="newscal-period" onClick={() => setPeriod(!period)}>{tx.period}</button>
              {visible.length > 0 && <button type="button" className="filter-more" onClick={() => saveFile(`calendar_${win.start}_${win.end}.csv`, "text/csv;charset=utf-8", eventsToCsv(visible, lang, tx, locale, forms))}>{tx.download}</button>}
            </div>}
          <FilterChoice className="newscal-views" label={tx.viewLabel} control="news_calendar_view" value={view} onChange={cal.setView} options={Object.entries(tx.views)} />
        </div>
        <div className="filterbar-row">
          <Strip label={tx.d.type} labels={FEED_COPY[lang]}>
            {cal.counts.map(([type, count]) => <button key={type} type="button" className={`filter-tag newscal-type ev-${type}`} aria-pressed={!cal.off.has(type)} data-track-control="news_calendar_type" data-track-value={type} onClick={() => cal.toggleType(type)}>
                <i aria-hidden="true" />{tx.types[type]} <b>{count}</b></button>)}
          </Strip>
          <FilterSearch label={tx.companyPh} value={cal.company} onChange={cal.setCompany} />
          {!events.loading && !events.error && <FilterCount shown={visible.length} total={events.items.length} language={lang} active={filtered} reset={tx.reset} onReset={cal.resetFilters} />}
        </div>
        {view === "list" && <div className="filterbar-panel" id="newscal-period" hidden={!period}>
            <label><span>{tx.from}</span><input type="date" value={own ? own.from : cal.grid.first} onChange={e => e.target.value && cal.setRange({ from: e.target.value })} /></label>
            <label><span>{tx.to}</span><input type="date" value={own ? own.to : cal.grid.last} onChange={e => e.target.value && cal.setRange({ to: e.target.value })} /></label>
          </div>}
      </FilterBar>
      {events.partial && <p className="newscal-warn">{tx.partial}</p>}
      {events.loading ? <div className="newscal-waiting" role="status"><p>{tx.loading}</p>{Array.from({ length: 12 }, (_, i) => <span key={i} aria-hidden="true" />)}</div>
        : events.error ? <p className="newscal-message" role="alert">{tx.error}<button type="button" className="ghost-btn" onClick={cal.reload}>{tx.retry}</button></p>
          : <>
            {(view === "tiles" || view === "list" && !own) && <CalendarPulse cal={cal} ctx={ctx} />}
            {!visible.length && view !== "month" ? <p className="newscal-message">{filtered ? tx.emptyFiltered : tx.empty}{filtered && <button type="button" className="ghost-btn" onClick={cal.resetFilters}>{tx.reset}</button>}</p>
              : <View cal={cal} ctx={ctx} />}
          </>}
      <p className="newscal-note">{tx.note} {tx.source}</p>
      {card.event && <CalendarCard event={card.event} events={events.items} ctx={ctx} onClose={card.close} onCompany={showCompany}
        onOpenCompany={onOpenCompany} onOpenAnnouncement={onOpenAnnouncement} onOpenNews={onOpenNews} />}
    </div>;
}
