import React from "react";
import { Strip } from "./Strip.jsx";
import { fromToday } from "./CorporateCard.jsx";
import { uzbekDay } from "../../lib/dayMonth.js";
import { formatDay } from "./calendarEvents.js";

const month = (day, lang, locale) => lang === "uz" ? uzbekDay(day, { month: "long" })
  // «30 декабря», not «30 декабрь»: the month is read together with its number.
  : formatDay(day, locale, { day: "numeric", month: "long" }).replace(/\d+\s*/, "").trim();

/** The nearest meetings, each a way into its day of the calendar. */
export function CorporateSoon({ meetings, loading, copy, lang, locale, today, onOpenDay }) {
  if (!meetings.length && !loading) return null;
  return <section className="ce-soon" aria-labelledby="ce-soon-title">
      <header><h3 id="ce-soon-title">{copy.soon}</h3><p>{copy.soonHint}</p></header>
      <Strip label={copy.soon} labels={copy} progress>
        {loading ? [0, 1, 2, 3, 4, 5].map(i => <span key={i} className="ce-soon-card is-loading" aria-hidden="true" />) : meetings.map(meeting => <button key={meeting.id} type="button" data-day={meeting.date} data-track-control="news_soon"
          className={`ce-soon-card cat-${meeting.dividends ? "dividends" : "governance"}${meeting.date === today ? " is-today" : ""}`} onClick={() => onOpenDay(meeting.date)}>
            <span className="ce-soon-kind">{meeting.dividends ? copy.dividends : copy.meeting}</span>
            <span className="ce-soon-day"><b>{Number(meeting.date.slice(8, 10))}</b> {month(meeting.date, lang, locale)}</span>
            <span className="ce-soon-company">{meeting.organization || meeting.ticker}</span>
            <span className="ce-soon-when">{fromToday(meeting.date, today, lang)}{meeting.time ? `, ${meeting.time}` : ""}</span>
          </button>)}
      </Strip>
    </section>;
}
