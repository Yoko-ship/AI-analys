import { dataFetch as fetch } from "../../session/dataFetch.js";
import React from "react";
import { normalizeLanguage } from "../../shared/i18n.jsx";
import { EVENT_TYPES, NEWSCAL_TX, NEWS_CALENDAR_POLL_MS } from "./calendarCopy.js";
import { pageData } from "../../lib/pageData.js";
import { addDays, addMonths, daysBetween, filterEvents, groupByDay, monthGrid, tashkentToday } from "./calendarEvents.js";
import { returnedByHistory } from "../../lib/historyReturn.js";
import { lastKnownDay, orderEvents, placeOf, stepWeek } from "./calendarWeeks.js";

export const UPCOMING_DAYS = 60;
const VIEWS = ["tiles", "month", "week", "list"];
const VIEW_KEY = "uzstock:newscal:view";
const WAITING = { loading: true, error: false, partial: false, items: [] };

function readView() {
  try {
    const v = window.localStorage.getItem(VIEW_KEY);
    return VIEWS.includes(v) ? v : "tiles";
  } catch {
    return "tiles";
  }
}

/** One fetch of /api/news/calendar/events, refetched whenever `tick` moves. */
export function useCalendarEvents(start, end, tick) {
  const path = `/api/news/calendar/events?start=${start}&end=${end}`;
  const [answer, setAnswer] = React.useState(null);
  // Another window's events must not stand in this one while it loads.
  const state = answer?.path === path ? answer : pageData.peek(path) || WAITING;
  React.useEffect(() => {
    let alive = true;
    const keep = pageData.keeper(path), known = pageData.peek(path);
    const show = next => { if (alive) setAnswer({ ...next, path }); };
    // A failed refresh is not a reason to take away events already on screen.
    const failed = () => show(known || { ...WAITING, loading: false, error: true });
    fetch(path).then(r => r.json()).then(d => {
      if (!d?.ok) { failed(); return; }
      const next = { loading: false, error: false, partial: Object.values(d.sources || {}).some(s => s?.ok === false), items: d.items || [] };
      keep(next);
      show(next);
    }).catch(failed);
    return () => { alive = false; };
  }, [path, tick]);
  return state;
}

/** Moves while the page is open: on a timer and when the reader comes back to the tab. */
function useTick() {
  const [tick, setTick] = React.useState(0);
  React.useEffect(() => {
    const refresh = () => {
      if (!document.hidden) setTick((n) => n + 1);
    };
    const timer = window.setInterval(refresh, NEWS_CALENDAR_POLL_MS);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);
  return [tick, () => setTick(n => n + 1)];
}

// The calendar as the reader left it, for the browser's Back button. In memory alone: it holds a typed search.
let left = null;

export function useNewsCalendar({ language, date }) {
  const [kept] = React.useState(() => returnedByHistory() && left?.date === date ? left : null);
  const lang = normalizeLanguage(language), tx = NEWSCAL_TX[lang] || NEWSCAL_TX.ru;
  const locale = lang === "en" ? "en-GB" : lang === "uz" ? "uz" : "ru-RU", today = tashkentToday();
  const [view, setViewState] = React.useState(() => kept?.view || (date ? "tiles" : readView()));
  const [place, setPlace] = React.useState(() => kept?.place || placeOf(date || today));
  // A period of the reader's own, for the list only.
  const [own, setOwn] = React.useState(() => kept?.own || null);
  const [off, setOff] = React.useState(() => kept?.off || new Set());
  const [company, setCompany] = React.useState(() => kept?.company || "");
  const [day, setDay] = React.useState(() => kept ? kept.day : date || today);
  const [past, setPast] = React.useState(() => kept ? kept.past : Boolean(date) && date < placeOf(today).week);
  // Where the page goes once its days are drawn; `n` tells two presses on one day apart.
  const [aim, setAim] = React.useState(() => date && !kept ? { day: date, n: 1 } : null);
  React.useEffect(() => { left = { date, view, place, own, off, company, day, past }; }, [date, view, place, own, off, company, day, past]);
  // The days are being walked with the arrows: the next one takes the focus when it is drawn.
  const walking = React.useRef(false);
  const aimAt = to => setAim(was => ({ ...to, n: (was?.n || 0) + 1 }));

  const grid = monthGrid(place.month);
  const listed = view === "list" && own;
  const win = listed ? { start: own.from, end: own.to } : { start: grid.start, end: grid.end };
  const [tick, reload] = useTick();
  const events = useCalendarEvents(win.start, win.end, tick);
  const ahead = useCalendarEvents(today, addDays(today, UPCOMING_DAYS), tick);

  const setView = v => {
    setViewState(v);
    setAim(null);
    try {
      window.localStorage.setItem(VIEW_KEY, v);
    } catch {
      /* a private window keeps the default */
    }
  };
  const goTo = to => {
    setOwn(null);
    setDay(to);
    // A day on the edge of two months is shown in the month already open.
    setPlace(was => ({ month: to >= grid.start && to <= grid.end ? was.month : placeOf(to).month, week: placeOf(to).week }));
    if (to < today && view !== "month") setPast(true);
    aimAt({ day: to });
  };
  const goToday = () => {
    setOwn(null);
    setPast(false);
    setDay(today);
    setPlace(placeOf(today));
    aimAt({ day: today });
  };
  const move = step => {
    if (listed) {
      const span = (daysBetween(own.from, own.to) + 1) * step;
      setOwn({ from: addDays(own.from, span), to: addDays(own.to, span) });
    } else if (view === "month" || view === "list") {
      const month = addMonths(place.month, step);
      setPlace({ month, week: placeOf(month).week });
      setDay(today.slice(0, 7) === month.slice(0, 7) ? today : null);
      setAim(null);
    } else {
      const next = stepWeek(place, step);
      setPlace(next);
      if (next.week < placeOf(today).week) setPast(true);
      aimAt({ week: next.week });
    }
  };
  // The page was scrolled to another week of the same month.
  const seeWeek = React.useCallback(week => setPlace(was => was.week === week ? was : { ...was, week }), []);
  const setRange = next => setOwn(was => {
    const merged = { ...(was || { from: grid.first, to: grid.last }), ...next };
    if (merged.to >= merged.from) return merged;
    return next.from ? { from: next.from, to: next.from } : { from: next.to, to: next.to };
  });

  const counts = EVENT_TYPES.map(type => [type, events.items.filter(ev => ev.type === type).length]).filter(([type, n]) => n || off.has(type));
  // Switching off the last kind would leave an empty calendar: it brings all of them back.
  const toggleType = type => setOff(was => {
    const next = new Set(was);
    if (!next.delete(type)) next.add(type);
    return counts.every(([key]) => next.has(key)) ? new Set() : next;
  });
  const visible = React.useMemo(() => filterEvents(events.items, { types: new Set(EVENT_TYPES.filter(type => !off.has(type))), company }), [events.items, off, company]);
  const byDay = React.useMemo(() => new Map([...groupByDay(visible)].map(([key, list]) => [key, orderEvents(list)])), [visible]);

  return {
    lang, tx, locale, today, view, setView, place, grid, own: listed, setRange, win, move, goToday, goTo, seeWeek,
    off, counts, toggleType, company, setCompany, filtered: off.size > 0 || company.trim() !== "",
    // Everything the company has in this month, what is over included.
    showCompany: name => { setCompany(name); setPast(true); setAim(null); }, reload,
    resetFilters: () => { setOff(new Set()); setCompany(""); },
    day, setDay, walking, past, setPast, aim, events, ahead, visible, byDay,
    lastKnown: lastKnownDay([...events.items, ...ahead.items], today),
  };
}
