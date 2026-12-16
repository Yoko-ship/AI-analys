import React from "react";
import { formatDay } from "./calendarEvents.js";
import { TypeBar } from "./CalendarEvent.jsx";

/** A bar for every day of the month: how much happens, of what kind, and the way to that day. */
export function CalendarPulse({ cal, ctx }) {
  const { tx, locale } = ctx, strip = React.useRef(null), days = cal.grid.days;
  const most = Math.max(1, ...days.map(day => cal.byDay.get(day)?.length || 0));
  const month = cal.grid.first.slice(0, 7), chosen = cal.aim?.day;
  // On a phone the bars are a row to swipe: it stands on the chosen day, or on today.
  React.useEffect(() => {
    const row = strip.current, bar = row.querySelector(".is-chosen") || row.querySelector(".is-today");
    if (bar && row.scrollWidth > row.clientWidth) row.scrollLeft = bar.offsetLeft - (row.clientWidth - bar.offsetWidth) / 2;
  }, [month, chosen]);
  return <section className="newscal-pulse" aria-label={tx.pulse}>
      <header><h3>{tx.pulse}</h3><p>{tx.pulseHint}</p></header>
      <div className="newscal-pulse-days" ref={strip}>{days.map((day, i) => {
        const events = cal.byDay.get(day) || [];
        const look = ["newscal-pulse-day", day === cal.today && "is-today", day < cal.today && "is-past", day === chosen && "is-chosen", !day.startsWith(month) && "is-outside", i % 7 > 4 && "is-weekend", i % 7 === 0 && i > 0 && "is-monday"].filter(Boolean).join(" ");
        const name = `${formatDay(day, locale, { weekday: "long", day: "numeric", month: "long" })}: ${events.length ? tx.dayEvents(events.length) : tx.noEvents}`;
        return <button key={day} type="button" className={look} data-day={day} title={name} aria-label={name} aria-current={day === cal.today ? "date" : undefined} onClick={() => cal.goTo(day)}>
            <span className="newscal-pulse-count" aria-hidden="true">{events.length || ""}</span>
            <span className="newscal-pulse-bar" style={{ height: events.length ? `${8 + 46 * events.length / most}px` : "3px" }}><TypeBar events={events} /></span>
            <span className="newscal-pulse-number" aria-hidden="true"><i>{tx.weekdays[i % 7]}</i>{Number(day.slice(8))}</span>
          </button>;
      })}</div>
    </section>;
}
