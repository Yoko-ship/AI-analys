import React from "react";
import { formatDay, weekRange } from "./calendarEvents.js";
import { EventRow, longDay } from "./CalendarEvent.jsx";
import { PastBar } from "./CalendarPast.jsx";
import { fromToday } from "./CorporateCard.jsx";

/** A day's events, the first few of them while there are many. */
function Events({ events, ctx, few, card }) {
  const [open, setOpen] = React.useState(false), { tx } = ctx;
  return <div className={card ? "newscal-cards" : "newscal-events"}>
      {(open ? events : events.slice(0, few)).map(event => <EventRow key={event.id} event={event} ctx={ctx} card={card} />)}
      {events.length > few && <button type="button" className="newscal-tile-more" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? tx.fewer : tx.moreEvents(events.length - few)}</button>}
    </div>;
}

/**
 * How to travel to a day: at once when the view has just opened on it, smoothly
 * from one day to another. A smooth ride still running when the reader goes Back
 * would carry on over the page they return to.
 */
export function useTravel() {
  const open = React.useRef(false);
  React.useEffect(() => {
    // After the effects of the first drawing, which do the opening move.
    const frame = requestAnimationFrame(() => { open.current = true; });
    return () => cancelAnimationFrame(frame);
  }, []);
  return () => open.current && !window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "smooth" : "auto";
}

/** Days with events one under another, from today on. */
export function CalendarList({ cal, ctx }) {
  const { tx, locale, today, lang } = ctx, list = React.useRef(null), travel = useTravel(), { aim } = cal;
  const days = [...cal.byDay.keys()].sort(), gone = days.filter(day => day < today);
  const folded = !cal.own && !cal.past && gone.length > 0 && cal.grid.days.includes(today), shown = folded ? days.slice(gone.length) : days;
  React.useEffect(() => {
    if (!aim?.day) return;
    // A day without events is not in the list: the next one is the closest answer.
    const all = [...list.current.querySelectorAll("[data-date]")];
    (all.find(el => el.dataset.date >= aim.day) || all.at(-1))?.scrollIntoView({ block: "start", behavior: travel() });
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `travel` only reads how
  }, [aim]);
  return <div className="newscal-list" ref={list}>
      {folded && <PastBar label={tx.pastDays} events={cal.visible.filter(event => event.date < today)} ctx={ctx} onShow={() => cal.setPast(true)} />}
      {!cal.own && cal.past && gone.length > 0 && cal.grid.days.includes(today) && <button type="button" className="newscal-link" onClick={() => cal.setPast(false)}>{tx.hidePast}</button>}
      {shown.map(day => <section key={day} data-date={day} className={["newscal-day", day === today && "is-today", day < today && "is-past", day === aim?.day && "is-target"].filter(Boolean).join(" ")}>
          <h3>{longDay(day, ctx)}<small>{formatDay(day, locale, { weekday: "long" })} · {fromToday(day, today, lang)}</small></h3>
          <Events events={cal.byDay.get(day)} ctx={ctx} few={12} card />
        </section>)}
    </div>;
}

/** Seven days side by side. */
export function CalendarWeek({ cal, ctx }) {
  const { tx, locale, today } = ctx, week = weekRange(cal.place.week).days, busy = [...cal.byDay.keys()].sort();
  // With filters on, a week may hold nothing while the month does.
  const nearest = !week.some(day => cal.byDay.has(day)) && (busy.find(day => day > week[0]) || busy.at(-1));
  return <>{nearest && <p className="newscal-elsewhere">{cal.filtered ? tx.emptyFiltered : tx.empty} <button type="button" className="ghost-btn" onClick={() => cal.goTo(nearest)}>{tx.nearest(longDay(nearest, ctx))}</button></p>}
    <div className="newscal-columns">{week.map((day, i) => {
      const events = cal.byDay.get(day) || [];
      return <section key={day} className={`newscal-wday${day === today ? " is-today" : ""}${day < today ? " is-past" : ""}`}>
          <header><b>{tx.weekdays[i]}</b> <span>{formatDay(day, locale, { day: "numeric", month: "short" })}</span></header>
          {events.length ? <Events events={events} ctx={ctx} few={8} /> : <p>—</p>}
        </section>;
    })}</div></>;
}
