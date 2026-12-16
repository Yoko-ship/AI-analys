// What the corporate news list shows: filters, repeats, coming meetings and
// side figures. Plain data in, plain data out — no request and no markup.
import { matchesSecurity } from "../../lib/nameSearch.js";
import { dayMonth } from "../../lib/dayMonth.js";
import { addDays, daysBetween, tashkentToday } from "./calendarEvents.js";
import { rankEvent } from "./eventPersonalization.js";

export const FEED_DAYS = 14;
export const pickText = (value, lang) => typeof value === "string" ? value : value?.[lang] || value?.ru || "";
export const categoryOf = story => story.category || "reference";
const documentsOf = story => story.documents?.length ? story.documents : [story];

export const defaultFilters = (today = tashkentToday()) => ({ category: "", important: false, merge: true, query: "",
  code: "", security: "", sort: "recent", from: addDays(today, 1 - FEED_DAYS), to: today });

/** Whether there is anything to reset. Merging repeats hides nothing, so it does not count. */
export function filtersActive(filters, today = tashkentToday()) {
  const { merge: _merge, query, ...start } = defaultFilters(today);
  return Boolean(filters.query.trim()) || Object.keys(start).some(key => filters[key] !== start[key]);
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

/** Meetings still ahead, one per company and day. */
export function upcomingMeetings(stories, today, limit = 14) {
  const found = new Map();
  for (const story of stories) {
    if (!isMeeting(story) || !story.event_date || story.event_date < today) continue;
    const key = `${story.organization || story.story_id}\n${story.event_date}`;
    if (!found.has(key)) found.set(key, story);
  }
  return [...found.values()].sort((a, b) => a.event_date.localeCompare(b.event_date)).slice(0, limit);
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

/** The same period with two more weeks in front of it. */
export const earlierStart = filters => addDays(filters.from, -FEED_DAYS);
export const periodLength = filters => daysBetween(filters.from, filters.to) + 1;

const newestFirst = (a, b) => String(b.published_at).localeCompare(String(a.published_at));
/** Newest first, or the chosen order with the newest first among equals. */
export function inOrder(stories, sort, mine, today) {
  const order = sort === "priority" ? (a, b) => a.priority - b.priority
    : sort === "subscriptions" ? (a, b) => rankEvent(b, mine, today) - rankEvent(a, mine, today) : () => 0;
  return [...stories].sort((a, b) => order(a, b) || newestFirst(a, b));
}
