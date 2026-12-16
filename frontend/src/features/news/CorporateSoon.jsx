import React from "react";
import { Strip } from "./Strip.jsx";
import { fromToday } from "./CorporateCard.jsx";
import { uzbekDay } from "../../lib/dayMonth.js";
import { formatDay } from "./calendarEvents.js";
import { categoryOf } from "./corporateFeed.js";

const month = (day, lang, locale) => lang === "uz" ? uzbekDay(day, { month: "long" })
  // «30 декабря», not «30 декабрь»: the month is read together with its number.
  : formatDay(day, locale, { day: "numeric", month: "long" }).replace(/\d+\s*/, "").trim();

/** The meetings the disclosures above all announce, each a way into its day of the calendar. */
export function CorporateSoon({ meetings, copy, lang, locale, today, onOpenDay }) {
  if (!meetings.length) return null;
  return <section className="ce-soon" aria-labelledby="ce-soon-title">
      <header><h3 id="ce-soon-title">{copy.soon}</h3><p>{copy.soonHint}</p></header>
      <Strip label={copy.soon} labels={copy} progress>
        {meetings.map(story => <button key={story.story_id} type="button" data-day={story.event_date} data-track-control="news_soon"
          className={`ce-soon-card cat-${categoryOf(story)}${story.event_date === today ? " is-today" : ""}`} onClick={() => onOpenDay(story.event_date)}>
            <span className="ce-soon-kind">{story.stage === "agenda" ? copy.dividends : copy.meeting}</span>
            <span className="ce-soon-day"><b>{Number(story.event_date.slice(8, 10))}</b> {month(story.event_date, lang, locale)}</span>
            <span className="ce-soon-company">{story.organization || story.tickers?.[0]}</span>
            <span className="ce-soon-when">{fromToday(story.event_date, today, lang)}</span>
          </button>)}
      </Strip>
    </section>;
}
