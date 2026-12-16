import React from "react";
import { addDays, countText, daysBetween } from "./calendarEvents.js";
import { daySummary, weeksOf } from "./calendarWeeks.js";
import { EventRow, TypeBar } from "./CalendarEvent.jsx";
import { PastBar } from "./CalendarPast.jsx";
import { weekTitle } from "./calendarTitle.js";

const FEW = 5;

/** One day of the week, or both days of its end. */
function Tile({ days, cal, ctx }) {
  const [open, setOpen] = React.useState(false);
  const { tx, today } = ctx, [first] = days, last = days.at(-1), weekend = days.length > 1;
  const events = days.flatMap(day => cal.byDay.get(day) || []), isToday = days.includes(today);
  const look = ["newscal-tile", isToday && "is-today", last < today && "is-past", !events.length && "is-empty", weekend && "is-weekend", days.includes(cal.aim?.day) && "is-target"].filter(Boolean).join(" ");
  const away = daysBetween(today, first), state = daySummary(first, events.length, cal.lastKnown);
  return <article className={look} data-date={first} data-until={last}>
      <header>
        <b>{weekend ? `${Number(first.slice(8))}–${Number(last.slice(8))}` : Number(first.slice(8))}</b>
        <span>{weekend ? tx.weekend : tx.weekdays[(new Date(`${first}T00:00Z`).getUTCDay() + 6) % 7]}<i>{isToday ? tx.inDays(0) : away >= 0 ? tx.inDays(away) : tx.daysAgo(daysBetween(last, today))}</i></span>
        {events.length > 0 && <em aria-label={tx.dayEvents(events.length)}>{events.length}</em>}
      </header>
      {events.length ? <>
          <TypeBar events={events} />
          <div className="newscal-events">{(open ? events : events.slice(0, FEW)).map(event => <EventRow key={event.id} event={event} ctx={ctx} weekday={weekend && tx.weekdays[event.date === first ? 5 : 6]} />)}</div>
          {events.length > FEW && <button type="button" className="newscal-tile-more" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? tx.fewer : tx.moreEvents(events.length - FEW)}</button>}
        </>
        : <p>{state === "unknown" ? tx.unknown : tx.noEvents}</p>}
    </article>;
}

const calm = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function CalendarTiles({ cal, ctx }) {
  const { tx, today } = ctx, board = React.useRef(null), goingTo = React.useRef(null), { aim, seeWeek } = cal;
  const weeks = weeksOf(cal.place.month), thisWeek = weeks.find(days => days.includes(today))?.[0];
  // Only weeks before this one fold, so a month that is over stays open.
  const before = weeks.filter(days => thisWeek && days[0] < thisWeek), folded = before.length > 0 && !cal.past;
  const shown = folded ? weeks.slice(before.length) : weeks;

  React.useEffect(() => {
    if (!aim) return;
    const day = aim.day && [...board.current.querySelectorAll("[data-date]")].find(el => el.dataset.date <= aim.day && aim.day <= el.dataset.until);
    // A phone leaves empty days out: such a day is answered with its week.
    const goal = day?.offsetParent ? day : day ? day.closest("[data-week]") : board.current.querySelector(`[data-week="${aim.week}"]`);
    if (!goal) return;
    goingTo.current = goal;
    goal.scrollIntoView({ block: goal === day && window.innerWidth > 760 && goal.offsetHeight < window.innerHeight / 2 ? "center" : "start", behavior: calm() ? "auto" : "smooth" });
  }, [aim]);

  // The title names the week under the bar, unless the page itself is on its way somewhere.
  React.useEffect(() => {
    let frame = 0, rest = 0;
    const look = () => {
      frame = 0;
      if (goingTo.current || !board.current) return;
      const page = getComputedStyle(board.current), line = parseFloat(page.getPropertyValue("--topbar-h")) + (parseFloat(page.getPropertyValue("--filterbar-h")) || 0) + 60;
      const sections = [...board.current.querySelectorAll("[data-week]")];
      const seen = sections.filter(el => el.getBoundingClientRect().top < line).at(-1) || sections[0];
      if (seen) seeWeek(seen.dataset.week);
    };
    // The page came to rest: short of its goal (the page may end there) the asked week keeps its name.
    const settle = () => {
      const top = goingTo.current?.getBoundingClientRect().top;
      goingTo.current = null;
      if (!(top >= 0 && top < window.innerHeight)) look();
    };
    const onScroll = () => {
      frame = frame || requestAnimationFrame(look);
      clearTimeout(rest);
      if (goingTo.current) rest = setTimeout(settle, 150);
    };
    // A reader who takes over is followed at once.
    const takeOver = () => { goingTo.current = null; };
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("wheel", takeOver, { passive: true });
    window.addEventListener("touchmove", takeOver, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(rest);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("wheel", takeOver);
      window.removeEventListener("touchmove", takeOver);
    };
  }, [seeWeek]);

  return <div className="newscal-tiles" ref={board}>
      {folded && <PastBar label={tx.pastWeeks} events={cal.visible.filter(event => event.date < thisWeek)} ctx={ctx} onShow={() => cal.setPast(true)} />}
      {shown.map(days => {
        const events = days.flatMap(day => cal.byDay.get(day) || []);
        const parts = ["meeting", "dividend"].filter(type => events.some(event => event.type === type)).map(type => countText(type, events, tx));
        return <section key={days[0]} className={`newscal-week${thisWeek && days[0] < thisWeek ? " is-past" : ""}`} data-week={days[0]}>
            <header className="newscal-week-head">
              <h3>{weekTitle(days[0], ctx)}</h3>
              {days[0] === thisWeek ? <em>{tx.thisWeek}</em> : thisWeek && days[0] === addDays(thisWeek, 7) && <em className="is-next">{tx.nextWeek}</em>}
              <p>{events.length ? [tx.dayEvents(events.length), ...parts].join(" · ") : tx.noEvents}</p>
              {!folded && before.length > 0 && days === weeks[0] && <button type="button" className="newscal-link" onClick={() => cal.setPast(false)}>{tx.hidePast}</button>}
            </header>
            <div className="newscal-week-days">
              {days.slice(0, 5).map(day => <Tile key={day} days={[day]} cal={cal} ctx={ctx} />)}
              <Tile days={days.slice(5)} cal={cal} ctx={ctx} />
            </div>
          </section>;
      })}
    </div>;
}
