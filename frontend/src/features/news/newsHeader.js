// The header's four figures and running line, from what each tab has already loaded. No markup here.
import { isImportant, shortDay } from "./corporateFeed.js";
import { clockTime } from "./newsFront.js";
import { tashkentToday } from "./calendarEvents.js";

const TAPE = 16;
const RELATED_PARTY = "21";

/** The region with the most news; the order of the codes settles a tie. */
export const busiestRegion = counts => Object.entries(counts || {}).reduce((best, [code, n]) => n > (best ? counts[best] : 0) ? code : best, null);

/** Whole country: a chosen region has its own bar below. */
export function generalFigures({ places, listed, days, names, copy }) {
  const total = places?.total ?? listed, top = busiestRegion(places?.counts), { positive = 0, negative = 0 } = places?.tones || {};
  return [
    { value: total, label: copy.stories(total, days) },
    { value: places?.placed, label: copy.placed },
    top ? { value: names[top], label: copy.often(places.counts[top]), colour: `var(--region-${top})`, words: true, name: true } : { value: null, label: copy.noPlace },
    places?.tones ? { tone: { positive, negative, neutral: Math.max(0, total - positive - negative) }, label: copy.tone } : { value: null, label: copy.tone },
  ];
}

export function corporateFigures({ stories, days, copy }) {
  const called = stories.filter(story => story.stage === "announced").length, important = stories.filter(isImportant).length;
  const related = stories.filter(story => (story.documents?.length ? story.documents : [story]).some(d => String(d.code) === RELATED_PARTY)).length;
  return [{ value: stories.length, label: copy.filed(stories.length, days) }, { value: called, label: copy.called(called) },
    { value: related, label: copy.related(related) }, { value: important, label: copy.important(important) }];
}

/** Events still ahead: of today's meetings only those whose hour has not come. */
export function eventsAhead(events, today, clock) {
  const at = event => `${event.date} ${event.time || "99"}`;
  return events.filter(event => event.date > today || event.date === today && (!event.time || event.time > clock)).sort((a, b) => at(a).localeCompare(at(b)));
}

/**
 * Payouts whose money is still to come: one being paid counts until its last
 * day, and a payout with both days ahead counts once. A decision pays nothing.
 */
function payoutsAhead(ahead) {
  const days = ahead.filter(event => event.type === "dividend" && (event.kind === "payment_start" || event.kind === "payment_end"));
  return new Set(days.map(event => String(event.id).slice(0, -event.kind.length))).size;
}

/** `events` are those of the month on screen, `ahead` the ones to come, whatever month is open. */
export function calendarFigures({ events, month, ahead, today, locale, copy }) {
  const meetings = ahead.filter(event => event.type === "meeting"), paid = payoutsAhead(ahead), [next] = meetings;
  return [{ value: events.length, label: copy.events(events.length, month) }, { value: meetings.length, label: copy.ahead(meetings.length) }, { value: paid, label: copy.paid(paid) },
    next ? { value: shortDay(next.date, locale, today), label: copy.nearest, more: next.organization || next.ticker, colour: "var(--cat-governance)", words: true } : { value: null, label: copy.noNearest }];
}

const when = (stamp, locale, today) => {
  const day = String(stamp || "").slice(0, 10), time = clockTime(stamp);
  return day === today ? time : [day && shortDay(day, locale, today), time].filter(Boolean).join(", ");
};
const newest = list => [...list].sort((a, b) => String(b.published_at || "").localeCompare(String(a.published_at || ""))).slice(0, TAPE);

export const generalTape = (items, { locale, headline, today = tashkentToday() }) => newest(items).map(item => ({
  key: String(item.id ?? item.url), item, when: when(item.published_at, locale, today), text: headline(item), tone: item.tone, ticker: item.tickers?.[0],
  colour: item.regions?.[0] && `var(--region-${item.regions[0]})` }));

export const corporateTape = (stories, { locale, pick, today = tashkentToday() }) => newest(stories).map(story => ({
  key: story.story_id, item: story, when: when(story.published_at, locale, today), who: story.organization || story.tickers?.[0], text: pick(story.title), ticker: story.tickers?.[0], category: story.category }));

export const calendarTape = (ahead, { locale, describe, today = tashkentToday() }) => ahead.slice(0, TAPE).map(event => ({
  key: event.id, item: event, when: [event.date === today ? "" : shortDay(event.date, locale, today), event.time].filter(Boolean).join(", "), who: event.organization || event.ticker, text: describe(event), ticker: event.ticker, type: event.type }));

/**
 * What a typed search keeps. A whole ticker means that security alone, so
 * «UZMK» does not bring the news of UZMKP; anything else is looked for in the
 * headline, the summary, the tickers and the publisher.
 */
export function searchNews(items, typed) {
  const words = typed.trim().toLocaleLowerCase();
  if (!words) return items;
  const about = items.filter(item => (item.tickers || []).some(ticker => ticker.toLocaleLowerCase() === words));
  return about.length ? about : items.filter(item => [item.title, item.title_ru, item.title_en, item.title_uz, item.summary_ru, item.summary_en, item.summary_uz, item.source,
    ...(item.tickers || [])].filter(Boolean).join(" ").toLocaleLowerCase().includes(words));
}
