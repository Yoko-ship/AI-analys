import React from "react";
import "./newsStream.css";
import { RowSkeleton } from "../../shared/PageSkeleton.jsx";
import { returnedByHistory } from "../../lib/historyReturn.js";
import { EDNEWS_TX } from "./editorial.jsx";
import { FilterChoice } from "./FilterBar.jsx";
import { Strip } from "./Strip.jsx";
import { STREAM_COPY } from "./streamCopy.js";
import { STREAM_STEP, STREAM_TONES, arrangeDay, countTopics, dayFacts, drawnDays, filterStream, isFresh, newestStamp } from "./newsStream.js";
import { groupByDay } from "./newsFront.js";
import { storyCount } from "./newsRegions.js";
import { DayStories, Line } from "./StreamStories.jsx";
import { addDays, formatDay, tashkentToday } from "./calendarEvents.js";
import { monthOf } from "./calendarTitle.js";
import { edSummary } from "./newsText.jsx";

const VIEW_KEY = "uz_news_stream_view";
function savedView() {
  try { return localStorage.getItem(VIEW_KEY) === "compact" ? "compact" : "magazine"; } catch { return "magazine"; }
}

/** The day beside its stories: the date, how many, their tone, when they came and whom they named. */
function DayCard({ day, facts, today, language, copy }) {
  const locale = language === "en" ? "en-GB" : language === "uz" ? "uz" : "ru-RU", { count, positive, negative, hours, peak, tickers } = facts;
  const weekday = day === today ? copy.today : day === addDays(today, -1) ? copy.yesterday : formatDay(day, locale, { weekday: "long" });
  const most = Math.max(1, ...hours), neutral = count - positive - negative, hour = String(peak).padStart(2, "0");
  return <header className="stream-day">
      <h3><span>{weekday}</span> <b>{Number(day.slice(8))}</b> <em>{monthOf(day, language, locale)}{day.slice(0, 4) !== today.slice(0, 4) && ` ${day.slice(0, 4)}`}</em></h3>
      <p className="stream-day-count">{storyCount(count, undefined, language)}</p>
      <div className="stream-day-tone" role="img" aria-label={copy.toneOf(positive, negative)} title={copy.toneOf(positive, negative)}>
        {[["positive", positive], ["neutral", neutral], ["negative", negative]].map(([tone, share]) => share > 0 && <i key={tone} className={`is-${tone}`} style={{ flexGrow: share }} />)}</div>
      <p className="stream-day-marks" aria-hidden="true">{positive > 0 && <span className="pos">↑ {positive}</span>}{negative > 0 && <span className="neg">↓ {negative}</span>}{!positive && !negative && copy.toneless}</p>
      {peak !== null && <div className="stream-day-hours" title={copy.hours}>
          <p aria-hidden="true">{hours.map((stories, at) => <i key={at} className={stories ? at === peak ? "is-peak" : "is-on" : undefined} style={{ height: `${stories ? 25 + 75 * stories / most : 8}%` }} />)}</p>
          <span><span aria-hidden="true">00</span>{copy.peak(hour)}<span aria-hidden="true">24</span></span>
        </div>}
      {tickers.length > 0 && <p className="stream-day-tickers" aria-label={copy.named}>{tickers.map(({ ticker, count: times }) => <b key={ticker}>{ticker}{times > 1 && <i>×{times}</i>}</b>)}</p>}
    </header>;
}

// How far the reader had got, for the browser's Back button.
let left = { key: "", limit: 0 };

/**
 * Every story of the period that is not on the front page, by day. `place` names
 * the list (region, period, search): a new one opens from its first stories.
 */
export function NewsStream({ items, whole, failed, onRetry, place, searching, filters, onFilters, story, language }) {
  const copy = STREAM_COPY[language] || STREAM_COPY.ru, topics = (EDNEWS_TX[language] || EDNEWS_TX.ru).cat, today = tashkentToday();
  const [view, setViewState] = React.useState(savedView);
  const setView = next => {
    setViewState(next);
    try { localStorage.setItem(VIEW_KEY, next); } catch { /* the choice still holds for this visit */ }
  };
  const { topic, tone } = filters, key = [place, topic, tone, view].join("|");
  const [grown, setGrown] = React.useState(() => returnedByHistory() && left.key === key ? left : { key, limit: STREAM_STEP });
  const limit = grown.key === key ? grown.limit : STREAM_STEP;
  React.useEffect(() => { left = { key, limit }; }, [key, limit]);

  const shown = React.useMemo(() => filterStream(items, { topic, tone }), [items, topic, tone]);
  const newest = React.useMemo(() => newestStamp(items), [items]);
  const days = React.useMemo(() => groupByDay(shown, today, language).map(group => ({ day: group.day, facts: dayFacts(group.items),
    blocks: view === "compact" ? group.items.map(item => ({ form: "line", items: [item] })) : arrangeDay(group.items, { hasText: item => Boolean(edSummary(item, language)) }) })), [shown, today, language, view]);
  const drawn = drawnDays(days, limit), count = drawn.reduce((sum, day) => sum + day.blocks.reduce((all, block) => all + block.items.length, 0), 0);
  const rest = shown.length - count, told = { ...story, copy, isFresh: item => isFresh(item, newest) };
  const toned = name => items.filter(item => item.tone === name).length;
  const choose = patch => onFilters({ ...filters, ...patch });
  return <section className={`newsdesk-stream is-${view}`} aria-labelledby="news-stream-title">
      <header className="stream-head">
        <h2 id="news-stream-title">{searching ? copy.found : copy.stream} <span>{storyCount(shown.length, undefined, language)}</span></h2>
        {whole && <div className="stream-controls" role="group" aria-label={copy.controls}>
          <Strip label={copy.topics} labels={copy}>
            <button type="button" className="filter-tag is-all" aria-pressed={!topic} data-track-control="news_topic" data-track-value="all" onClick={() => choose({ topic: "" })}>{copy.all} <b>{items.length}</b></button>
            {countTopics(items).filter(([type]) => topics[type]).map(([type, stories]) => <button key={type} type="button" className={`filter-tag is-all topic-${type}`} aria-pressed={topic === type}
              data-track-control="news_topic" data-track-value={type} onClick={() => choose({ topic: topic === type ? "" : type })}><i aria-hidden="true" />{topics[type]} <b>{stories}</b></button>)}
          </Strip>
          <FilterChoice label={copy.tone} control="news_tone" value={tone} onChange={next => choose({ tone: next })}
            options={[["", copy.anyTone], ...STREAM_TONES.map(name => [name, <React.Fragment key={name}><span className={name === "positive" ? "pos" : "neg"} aria-hidden="true">{name === "positive" ? "↑" : "↓"}</span><span className="sr-only">{copy.tones[name]}: </span> {toned(name)}</React.Fragment>])]} />
          <FilterChoice label={copy.view} control="news_stream_view" value={view} onChange={setView} options={Object.entries(copy.views)} />
        </div>}
      </header>
      {!whole && !failed ? <RowSkeleton rows={6} /> : <>
        {drawn.map(({ day, facts, blocks }) => <section className="newsdesk-day" key={day || "undated"}>
            {day && <DayCard day={day} facts={facts} today={today} language={language} copy={copy} />}
            {view === "compact" ? <div className="stream-items">{blocks.map(({ items: [item] }) => <Line key={item.id || item.url} item={item} story={told} />)}</div> : <DayStories blocks={blocks} story={told} />}
          </section>)}
        {!shown.length && <p className="stream-nothing">{copy.nothing} <button type="button" className="ghost-btn" onClick={() => onFilters({ topic: "", tone: "" })}>{copy.reset}</button></p>}
        {failed && <p className="stream-nothing" role="alert">{copy.restFailed} <button type="button" className="ghost-btn" onClick={onRetry}>{copy.retry}</button></p>}
        {rest > 0 && <button type="button" className="stream-more" data-track-control="news_more" onClick={() => setGrown({ key, limit: count + STREAM_STEP })}><b>{copy.more(Math.min(STREAM_STEP, rest))}</b><span>{copy.left(storyCount(rest, undefined, language))}</span></button>}
      </>}
    </section>;
}
