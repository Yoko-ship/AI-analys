import React from "react";
import { Strip } from "./Strip.jsx";
import { fromToday } from "./CorporateCard.jsx";
import { uzbekDay } from "../../lib/dayMonth.js";
import { returnedByHistory } from "../../lib/historyReturn.js";
import { formatDay } from "./calendarEvents.js";

const month = (day, lang, locale) => lang === "uz" ? uzbekDay(day, { month: "long" })
  // «30 декабря», not «30 декабрь»: the month is read together with its number.
  : formatDay(day, locale, { day: "numeric", month: "long" }).replace(/\d+\s*/, "").trim();

let leftAt = 0;

/** The nearest meetings, each a way into its day of the calendar. */
export function CorporateSoon({ meetings, loading, error, onRetry, retry, copy, lang, locale, today, onOpenDay }) {
  const row = React.useRef(null);
  const ready = meetings.length > 0;
  // Back from the calendar, the row stands where the reader left it.
  React.useLayoutEffect(() => {
    if (ready && returnedByHistory()) row.current.querySelector(".strip-row").scrollLeft = leftAt;
  }, [ready]);
  // «No meetings» and «not loaded» are different answers.
  if (error && !ready) return <p className="ce-soon-failed" role="alert">{copy.soonFailed} <button type="button" className="ghost-btn" onClick={onRetry}>{retry}</button></p>;
  if (!ready && !loading) return null;
  const openDay = day => {
    leftAt = row.current.querySelector(".strip-row").scrollLeft;
    onOpenDay(day);
  };
  return <section ref={row} className="ce-soon" aria-labelledby="ce-soon-title">
      <header><h3 id="ce-soon-title">{copy.soon}</h3><p>{copy.soonHint}</p></header>
      <Strip label={copy.soon} labels={copy} progress>
        {loading ? [0, 1, 2, 3, 4, 5].map(i => <span key={i} className="ce-soon-card is-loading" aria-hidden="true"><span className="ce-soon-kind">·</span><span className="ce-soon-day"><b>0</b></span><span className="ce-soon-company">·<br />·</span><span className="ce-soon-when">·</span></span>) : meetings.map(meeting => <button key={meeting.id} type="button" data-day={meeting.date} data-track-control="news_soon"
          className={`ce-soon-card cat-${meeting.dividends ? "dividends" : "governance"}${meeting.date === today ? " is-today" : ""}`} onClick={() => openDay(meeting.date)}>
            <span className="ce-soon-kind">{meeting.dividends ? copy.dividends : copy.meeting}</span>
            <span className="ce-soon-day"><b>{Number(meeting.date.slice(8, 10))}</b> {month(meeting.date, lang, locale)}</span>
            <span className="ce-soon-company">{meeting.organization || meeting.ticker}</span>
            <span className="ce-soon-when">{fromToday(meeting.date, today, lang)}{meeting.time ? `, ${meeting.time}` : ""}</span>
          </button>)}
      </Strip>
    </section>;
}
