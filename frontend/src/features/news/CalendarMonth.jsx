import React from "react";
import { addDays, countText, formatDay } from "./calendarEvents.js";
import { daySummary, typeShares } from "./calendarWeeks.js";
import { EventMark, EventRow, longDay } from "./CalendarEvent.jsx";
import { fromToday } from "./CorporateCard.jsx";

// How many logos fit a day's cell, and how many a narrow one; the rest are counted.
const FACES = 4, FEW_FACES = 2;
const STEPS = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 7, ArrowUp: -7 };

/** The month at once; the chosen day is read beside it. */
export function CalendarMonth({ cal, ctx }) {
  const { tx, locale, today, lang, logos } = ctx, { days, first, last } = cal.grid, cells = React.useRef(null), panel = React.useRef(null);
  const busy = days.filter(day => cal.byDay.has(day)), most = Math.max(1, ...busy.map(day => cal.byDay.get(day).length));
  const chosen = days.includes(cal.day) ? cal.day : days.includes(today) ? today : busy.find(day => day >= first) || first;
  const events = cal.byDay.get(chosen) || [];
  const earlier = busy.filter(day => day < chosen).at(-1), later = busy.find(day => day > chosen), nearest = later || earlier;
  const choose = day => {
    cal.setDay(day);
    // Under the grid the day's panel may be below the screen.
    if (window.matchMedia("(max-width: 1180px)").matches) requestAnimationFrame(() => panel.current?.scrollIntoView({ block: "nearest" }));
  };
  const walk = event => {
    if (!STEPS[event.key]) return;
    event.preventDefault();
    cal.walking.current = true;
    cal.goTo(addDays(chosen, STEPS[event.key]));
  };
  // Past the edge of the grid another month loads, and the keyboard goes there with it.
  React.useEffect(() => {
    if (cal.walking.current) cells.current.querySelector(`[data-date="${chosen}"]`)?.focus();
    cal.walking.current = false;
  }, [chosen, cal.walking]);
  const step = (day, name, sign) => <button type="button" className="newscal-arrow" disabled={!day} aria-label={name} title={name} onClick={() => cal.setDay(day)}>{sign}</button>;
  return <div className="newscal-month-layout">
      <div className="newscal-grid" ref={cells} role="group" aria-label={cal.title}>
        {tx.weekdays.map((name, i) => <div key={name} className={`newscal-dow${i > 4 ? " is-weekend" : ""}`}>{name}</div>)}
        {days.map((day, i) => {
          const list = cal.byDay.get(day) || [], kinds = typeShares(list);
          const look = ["newscal-cell", (day < first || day > last) && "is-outside", day < today && "is-past", day === today && "is-today", i % 7 > 4 && "is-weekend"].filter(Boolean).join(" ");
          const name = `${formatDay(day, locale, { weekday: "long", day: "numeric", month: "long" })}: ${list.length ? kinds.map(([type]) => countText(type, list, tx)).join(", ") : tx.noEvents}`;
          return <button key={day} type="button" className={look} data-date={day} style={{ "--heat": list.length / most }} aria-label={name} aria-pressed={day === chosen} aria-current={day === today ? "date" : undefined}
            tabIndex={day === chosen ? 0 : -1} onClick={() => choose(day)} onKeyDown={walk}>
              <span className="newscal-cell-day"><b>{Number(day.slice(8))}</b>{day === today && <i>{tx.inDays(0)}</i>}{list.length > 0 && <em>{list.length}</em>}</span>
              {list.length > 0 && <>
                <span className="newscal-faces">{list.slice(0, FACES).map(event => <EventMark key={event.id} event={event} logos={logos} />)}{list.length > FACES && <span className="newscal-mark is-more">+{list.length - FACES}</span>}{list.length > FEW_FACES && <span className="newscal-mark is-more is-narrow">+{list.length - FEW_FACES}</span>}</span>
                <span className="newscal-kinds">{kinds.map(([type, count]) => <span key={type} className={`ev-${type}`}><i /><span className="is-long">{countText(type, list, tx)}</span><span className="is-short">{count} {tx.short[type]}</span></span>)}</span>
                <span className="newscal-dots">{kinds.map(([type]) => <i key={type} className={`ev-${type}`} />)}</span>
              </>}
            </button>;
        })}
      </div>
      <aside className="newscal-agenda" ref={panel} aria-live="polite">
        <header>
          <div><h3>{formatDay(chosen, locale, { weekday: "long" })}, {longDay(chosen, ctx)}</h3><p>{[fromToday(chosen, today, lang), events.length && tx.dayEvents(events.length)].filter(Boolean).join(" · ")}</p></div>
          {step(earlier, tx.prevDay, "‹")}{step(later, tx.nextDay, "›")}
        </header>
        {typeShares(events).map(([type, count]) => <section key={type} className={`ev-${type}`}>
            <h4><i aria-hidden="true" />{tx.types[type]} <b>{count}</b></h4>
            <div className="newscal-events">{events.filter(event => event.type === type).map(event => <EventRow key={event.id} event={event} ctx={ctx} />)}</div>
          </section>)}
        {!events.length && <div className="newscal-nothing"><p>{daySummary(chosen, 0, cal.lastKnown) === "unknown" ? tx.unknown : tx.noEvents}</p>
            {nearest && <button type="button" className="ghost-btn" onClick={() => cal.setDay(nearest)}>{tx.nearest(longDay(nearest, ctx))}</button>}</div>}
      </aside>
    </div>;
}
