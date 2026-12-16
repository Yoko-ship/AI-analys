// What the corporate news list shows: filters, repeats, coming meetings and
// side figures. Plain data in, plain data out — no request and no markup.
import { matchesSecurity } from "../../lib/nameSearch.js";
import { dayMonth } from "../../lib/dayMonth.js";
import { addDays, daysBetween, formatDay, tashkentToday } from "./calendarEvents.js";
import { rankEvent } from "./eventPersonalization.js";

export const FEED_DAYS = 14;
export const pickText = (value, lang) => typeof value === "string" ? value : value?.[lang] || value?.ru || "";
export const categoryOf = story => story.category || "reference";
const documentsOf = story => story.documents?.length ? story.documents : [story];

export const defaultFilters = (today = tashkentToday()) => ({ category: "", important: false, merge: true, query: "",
  code: "", security: "", sort: "recent", from: addDays(today, 1 - FEED_DAYS), to: today, earlier: 0 });

/** The days on the list: the chosen ones and those the reader went further back to. */
export const listPeriod = ({ from, to, earlier }) => ({ from: addDays(from, -earlier), to });

/** Whether there is anything to reset. Merging repeats and going further back hide nothing, so they do not count. */
export function filtersActive(filters, today = tashkentToday()) {
  const { merge: _merge, earlier: _earlier, query, ...start } = defaultFilters(today);
  return Boolean(filters.query.trim()) || Object.keys(start).some(key => filters[key] !== start[key]);
}

const SORTS = ["recent", "priority", "subscriptions"], CLASSES = ["ordinary", "preferred", "share", "bond"];
/**
 * The filters as the address keeps them, without the typed search: what a reader
 * types stays in the browser. A disclosure's address names the list's whole period.
 */
export function corporateParams(filters, today = tashkentToday(), disclosure = false) {
  const start = defaultFilters(today), { from, to } = disclosure ? listPeriod(filters) : filters;
  return [["category", filters.category], ["important", filters.important && "1"], ["merge", !filters.merge && "0"], ["code", filters.code],
    ["security", filters.security], ["sort", filters.sort !== start.sort && filters.sort],
    ["start", (disclosure || from !== start.from) && from], ["end", (disclosure || to !== start.to) && to],
    ["earlier", !disclosure && filters.earlier && String(filters.earlier)]].filter(([, value]) => value);
}

export function readCorporateFilters(search, query = "", today = tashkentToday()) {
  const params = new URLSearchParams(search), start = defaultFilters(today);
  const one = (name, allowed) => allowed(params.get(name) || "") ? params.get(name) : null;
  const day = value => /^\d{4}-\d{2}-\d{2}$/.test(value) && !isNaN(Date.parse(value)), back = Number(params.get("earlier"));
  return { ...start, query, category: one("category", v => /^[a-z_]+$/.test(v)) || "", important: params.get("important") === "1", merge: params.get("merge") !== "0",
    code: one("code", v => /^\d+$/.test(v)) || "", security: one("security", v => CLASSES.includes(v)) || "", sort: one("sort", v => SORTS.includes(v)) || start.sort,
    from: one("start", day) || start.from, to: one("end", day) || start.to, earlier: Number.isInteger(back) && back > 0 && back < 400 ? back : 0 };
}

/** Priority 0 is critical and stands above 1, so both are important. */
export const isImportant = story => typeof story.priority === "number" && story.priority <= 1;

export function filterStories(stories, filters, { lang, instrument = "all" }) {
  const words = filters.query.trim().toLowerCase();
  return stories.filter(story => {
    const documents = documentsOf(story);
    if (filters.category && categoryOf(story) !== filters.category) return false;
    if (filters.important && !isImportant(story)) return false;
    if (filters.code && !documents.some(d => String(d.code) === filters.code)) return false;
    if (filters.security && !documents.some(d => (d.security_classes || []).includes(filters.security) || (d.amounts || []).some(a => a.security === filters.security))) return false;
    // Share or bond is the registry's answer about the security, not a guess from its ticker.
    if (instrument !== "all" && !documents.some(d => (d.security_types || []).includes(instrument))) return false;
    if (!words) return true;
    return [story.organization, ...(story.tickers || []), ...(story.isins || []), pickText(story.title, lang), pickText(story.summary, lang),
      ...documents.map(d => pickText(d.title, lang))].join(" ").toLowerCase().includes(words)
      || matchesSecurity(words, story.tickers || [], [story.organization]);
  });
}

/** Groups of filings that say the same thing: one company, one headline, one day. */
export function mergeRepeats(stories, lang, merge = true) {
  const groups = new Map();
  for (const story of stories) {
    const company = story.organization || story.tickers?.[0];
    const key = merge && company ? [company, String(story.published_at).slice(0, 10), pickText(story.title, lang)].join("\n") : story.story_id;
    if (groups.has(key)) groups.get(key).push(story); else groups.set(key, [story]);
  }
  return [...groups.values()];
}

/** [category, count] with the largest first. The order is that of all stories, so buttons stay put while a filter changes the numbers. */
export function categoryCounts(all, shown) {
  const count = list => list.reduce((sum, story) => sum.set(categoryOf(story), (sum.get(categoryOf(story)) || 0) + 1), new Map());
  const total = count(all), now = count(shown);
  return [...total].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([key]) => [key, now.get(key) || 0]);
}

const isMeeting = story => story.stage === "announced" || story.stage === "agenda";
/** The day a disclosure is about, named by what the disclosure itself says. */
export function eventMoment(story) {
  if (isMeeting(story) && story.event_date) return { kind: "meeting", day: story.event_date };
  if (story.payment_start) return { kind: "payment", day: story.payment_start };
  const day = story.decision_date || story.event_date;
  if (!day) return null;
  const decided = story.category === "dividends" || story.stage === "approved" || story.stage === "decision_disclosed";
  return { kind: decided ? "decision" : "event", day };
}

/** The day of a card: «19 авг.», and «5 янв. 2027» when the year is another one. */
export function shortDay(day, locale, today) {
  const other = day.slice(0, 4) !== today.slice(0, 4);
  const text = formatDay(day, locale, { day: "numeric", month: "short", ...(other ? { year: "numeric" } : {}) });
  return other ? text.replace(/\sг\.$/, "") : text;
}

/** An announced meeting's summary is its date again, and the card already shows that. */
export const summaryOf = (story, lang, today) => story.stage === "announced" && story.event_date ? "" : readableDates(pickText(story.summary, lang), lang, today);

const AMOUNT = /(\d{1,3}(?:[ \u00a0\u202f]\d{3})+(?:[.,]\d+)?(?:[ \u00a0](?:сум|so[‘'’`]m|UZS))?)/;
/** [text, isAmount] pieces: an amount must be shown whole or not at all. */
export const splitAmounts = text => String(text || "").split(AMOUNT).map((piece, i) => [piece, i % 2 === 1]).filter(([piece]) => piece);

/**
 * Meetings still ahead, one per company and day. They come from the calendar:
 * a meeting is announced weeks before, so recent filings miss the nearest ones.
 * Filings add what only they know: that dividends are on the agenda.
 */
export function upcomingMeetings(events, stories, today, limit = 14) {
  const payouts = new Set(stories.flatMap(documentsOf).filter(d => d.stage === "agenda" && d.announcement_id).map(d => String(d.announcement_id)));
  const found = new Map();
  for (const event of events) {
    if (event.type !== "meeting" || event.date < today) continue;
    const key = `${event.organization || event.id}\n${event.date}`, dividends = payouts.has(String(event.announcement_id));
    if (!found.has(key)) found.set(key, { ...event, dividends });
    else if (dividends) found.get(key).dividends = true;
  }
  const at = event => `${event.date} ${event.time || "99"}`;
  return [...found.values()].sort((a, b) => at(a).localeCompare(at(b))).slice(0, limit);
}

export function topIssuers(stories, limit = 7) {
  const counts = new Map();
  for (const { organization } of stories) if (organization) counts.set(organization, (counts.get(organization) || 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, limit);
}

/** «2027-01-05» inside a sentence, as a reader says it. This year's dates go without the year. */
export function readableDates(text, lang, today = tashkentToday()) {
  return String(text || "").replace(/(?<![\d-])(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])(?![\d-])/g, (iso, year) => {
    const day = dayMonth(iso, lang);
    return year === today.slice(0, 4) ? day : lang === "uz" ? `${year}-yil ${day}` : `${day} ${year}`;
  });
}

export const periodLength = filters => daysBetween(listPeriod(filters).from, filters.to) + 1;
/** After a step further back that added nothing to the list: the day it looked from. */
export function searchedInVain(shown, filters) {
  if (!filters.earlier) return null;
  const { from } = listPeriod(filters), before = addDays(from, FEED_DAYS);
  return shown.some(story => String(story.published_at).slice(0, 10) < before) ? null : from;
}

const newestFirst = (a, b) => String(b.published_at).localeCompare(String(a.published_at));
/** Newest first, or the chosen order with the newest first among equals. */
export function inOrder(stories, sort, mine, today) {
  const order = sort === "priority" ? (a, b) => a.priority - b.priority
    : sort === "subscriptions" ? (a, b) => rankEvent(b, mine, today) - rankEvent(a, mine, today) : () => 0;
  return [...stories].sort((a, b) => order(a, b) || newestFirst(a, b));
}
