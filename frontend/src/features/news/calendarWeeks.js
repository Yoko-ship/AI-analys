// The calendar's months, weeks and days: which are shown, in what order, and what is known about them.
import { addDays, addMonths, countByType, monthGrid, weekRange } from "./calendarEvents.js";

// Money first, then what a shareholder attends, then what was published.
export const DAY_ORDER = ["dividend", "meeting", "notice", "fact", "report", "listing"];

export function weeksOf(month) {
  const { days } = monthGrid(month);
  return Array.from({ length: days.length / 7 }, (_, i) => days.slice(i * 7, i * 7 + 7));
}

const monthStart = day => `${day.slice(0, 7)}-01`;
/** A day's place: the month that is loaded and the week that is shown. */
export const placeOf = day => ({ month: monthStart(day), week: weekRange(day).start });

/** A week further or back, staying in the loaded month while it has that week. */
export function stepWeek({ month, week }, step) {
  const next = addDays(week, 7 * step), grid = monthGrid(month);
  return { month: next >= grid.start && next <= grid.end ? month : addMonths(month, Math.sign(step)), week: next };
}

export const orderEvents = events => [...events].sort((a, b) =>
  DAY_ORDER.indexOf(a.type) - DAY_ORDER.indexOf(b.type) || (a.time || "99").localeCompare(b.time || "99"));

/** [type, count] in the day's order, for the coloured bars. */
export function typeShares(events) {
  const counts = countByType(events);
  return DAY_ORDER.filter(type => counts[type]).map(type => [type, counts[type]]);
}

/** Nobody announces events for ever: past this day an empty place means «not known», not «nothing». */
export const lastKnownDay = (events, today) => events.reduce((last, event) => event.date > last ? event.date : last, today);
export const daySummary = (day, count, lastKnown) => count ? "events" : day > lastKnown ? "unknown" : "empty";

export function companyMark({ ticker, organization }) {
  if (ticker) return ticker.slice(0, 2).toUpperCase();
  const words = String(organization || "").replace(/[^\p{L}\p{N} ]/gu, "").split(/\s+/).filter(word => word && !/^(?:AJ|АО|АЖ|MCHJ|МЧЖ|ООО)$/i.test(word));
  return (words.length > 1 ? words[0][0] + words[1][0] : (words[0] || "•").slice(0, 2)).toUpperCase();
}
