import React from "react";
import { interceptNav } from "./editorial.jsx";
import { CategoryIcon } from "./CategoryIcon.jsx";
import { NEWSCAL_TX } from "./calendarCopy.js";
import { daysBetween, formatDay } from "./calendarEvents.js";
import { categoryOf, eventMoment, isImportant, pickText, readableDates, shortDay, splitAmounts, summaryOf } from "./corporateFeed.js";
import { clockTime } from "./newsFront.js";

/** «через 10 дней», «вчера»: how far a day is from today. */
export function fromToday(day, today, lang) {
  const n = daysBetween(today, day), tx = NEWSCAL_TX[lang];
  return n >= 0 ? tx.inDays(n) : tx.daysAgo(-n);
}

const Text = ({ children }) => splitAmounts(children).map(([piece, amount], i) => amount ? <span key={i} className="ce-amount">{piece}</span> : piece);

/** A company's disclosure, or several that repeat each other: the first one whole, the rest on request. */
export function CorporateCard({ group, categories, tx, copy, lang, locale, today, dated, pathOf, onOpen }) {
  const [open, setOpen] = React.useState(false);
  const [story, ...rest] = group;
  const id = `ce-headline-${story.story_id}`, time = clockTime(story.published_at), moment = eventMoment(story), category = categoryOf(story), summary = summaryOf(story, lang, today);
  const day = formatDay(story.published_at?.slice(0, 10), locale, { day: "numeric", month: "short" });
  return <article className={`ce-story cat-${category}`}>
      <a className="ce-story-link" href={pathOf(story.story_id)} onClick={interceptNav(() => onOpen(story.story_id))} aria-labelledby={`${id}-company ${id}`}>
        <CategoryIcon category={category} />
        <div className="ce-story-main">
          <div className="ce-story-meta">
            <span className="ce-category">{pickText(categories?.[category], lang) || tx.title}</span>
            {tx.stages[story.stage] && <span className={`ce-stage is-${story.stage}`}>{tx.stages[story.stage]}</span>}
            {isImportant(story) && <span className={`ce-priority ce-p${story.priority}`}>{copy.marks[story.priority]}</span>}
            <time dateTime={story.published_at}>{[dated && day, time].filter(Boolean).join(", ") || day}</time>
          </div>
          <p className="ce-company"><span id={`${id}-company`}>{story.organization}</span>{(story.tickers || []).map(ticker => <span key={ticker} className="ce-ticker">{ticker}</span>)}</p>
          <div className="ce-headline"><h4 id={id}>{pickText(story.title, lang)}</h4>{rest.length > 0 && <b>× {group.length}</b>}</div>
          {summary && <p className="ce-summary"><Text>{summary}</Text></p>}
        </div>
        {moment && <p className={`ce-when${moment.day >= today ? " is-ahead" : ""}`}>
            <small>{copy.moments[moment.kind]}</small>
            <strong>{shortDay(moment.day, locale, today)}</strong>
            <span>{fromToday(moment.day, today, lang)}</span>
          </p>}
      </a>
      {rest.length > 0 && <div className="ce-repeats">
          <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>{copy.similar(rest.length)} <span aria-hidden="true">{open ? "▴" : "▾"}</span></button>
          {open && <ul>{rest.map(item => <li key={item.story_id}>
              <a href={pathOf(item.story_id)} onClick={interceptNav(() => onOpen(item.story_id))}><time dateTime={item.published_at}>{clockTime(item.published_at)}</time><span><Text>{readableDates(pickText(item.summary, lang) || pickText(item.title, lang), lang, today)}</Text></span></a>
            </li>)}</ul>}
        </div>}
    </article>;
}
