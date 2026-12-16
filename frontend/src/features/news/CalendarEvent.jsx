import React from "react";
import { CompanyLogo } from "../../shared/CompanyLogo.jsx";
import { safeHref } from "../../lib/safeHref.js";
import { dayMonth } from "../../lib/dayMonth.js";
import { eventTitle, paymentText } from "./calendarEvents.js";
import { companyMark, typeShares } from "./calendarWeeks.js";

/** The company's logo, or its first letters in the colour of the event. */
export function EventMark({ event, logos = {}, className = "" }) {
  const ticker = event.ticker || event.tickers?.[0] || "", logo = safeHref(logos[ticker]?.logo_url);
  return <span className={`newscal-mark ev-${event.type} ${className}`} aria-hidden="true">
      <CompanyLogo key={logo || ticker} logo={logo} name="" ticker={ticker} fallback={companyMark(event)} />
    </span>;
}

/** One event as a line: who, what or how much, and when in the day. */
export function EventRow({ event, ctx, weekday, card = false }) {
  const { tx, locale, lang, forms, open, logos } = ctx;
  const title = eventTitle(event, lang, tx, locale, forms), name = event.organization || event.ticker;
  const paid = event.type === "dividend", named = ["report", "listing"].includes(event.type) ? title : tx.row[event.type];
  return <button type="button" className={`newscal-event ev-${event.type}${card ? " is-card" : ""}`} onClick={() => open(event)} title={[name, event.title || title].filter(Boolean).join(" — ")} data-track-control="news_calendar_event" data-track-value={event.type}>
      <EventMark event={event} logos={logos} />
      <span className="newscal-event-text">
        <b>{name}</b>
        {paid ? <small className={event.kind === "payment_start" ? "is-sum" : undefined}>{paymentText(event, tx, locale)}</small>
          : <small>{[event.ticker, named].filter(Boolean).join(" · ")}</small>}
      </span>
      {(event.time || weekday) && <span className="newscal-event-time">{weekday && <i>{weekday}</i>}{event.time}</span>}
    </button>;
}

/** What a day or a week consists of, as one bar. */
export function TypeBar({ events, className = "newscal-shares" }) {
  return <span className={className} aria-hidden="true">{typeShares(events).map(([type, count]) => <i key={type} className={`ev-${type}`} style={{ flexGrow: count }} />)}</span>;
}

export const longDay = (day, ctx) => dayMonth(day, ctx.lang, { year: day.slice(0, 4) !== ctx.today.slice(0, 4) });
