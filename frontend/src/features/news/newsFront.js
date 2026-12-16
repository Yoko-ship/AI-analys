import { dayMonth } from "../../lib/dayMonth.js";
// What the news page puts first, and how it divides the rest by day.
const FRONT_CARDS = 5;
const FRONT_DAYS = 3;
const DAY = /^\d{4}-\d{2}-\d{2}/;

export function storyDay(item) {
  return String(item?.published_at || "").match(DAY)?.[0] || "";
}

/**
 * The lead story and five cards around it, or null when there is too little
 * recent news for a front page. `items` come from the server ranked by impact;
 * the front is limited to the latest days so an old story cannot stay on top.
 * Stories with a photo go first: the front is made of pictures, while the list
 * below is set to carry stories without one. The cards keep the order of impact.
 *
 * A region has far fewer stories, so it has a front from the first one and from
 * the whole period.
 */
export function pickFront(items, { region = false } = {}) {
  if (region) return items.length ? arrange(items) : null;
  const newest = items.reduce((latest, item) => storyDay(item) > latest ? storyDay(item) : latest, "");
  if (!newest) return null;
  const from = new Date(`${newest}T00:00:00Z`);
  from.setUTCDate(from.getUTCDate() - (FRONT_DAYS - 1));
  const oldest = from.toISOString().slice(0, 10);
  const recent = items.filter(item => storyDay(item) >= oldest);
  if (items.length <= FRONT_CARDS + 1 || recent.length < FRONT_CARDS + 1) return null;
  return arrange(recent);
}

function arrange(stories) {
  const lead = stories.find(item => item.image_url) || stories[0];
  const rest = stories.filter(item => item !== lead);
  const chosen = new Set([...rest.filter(item => item.image_url), ...rest.filter(item => !item.image_url)].slice(0, FRONT_CARDS));
  return { lead, cards: rest.filter(item => chosen.has(item)) };
}

const RELATIVE = { ru: ["Сегодня", "Вчера"], en: ["Today", "Yesterday"], uz: ["Bugun", "Kecha"] };

export function dayLabel(day, today, language) {
  if (!day) return "";
  const days = (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${day}T00:00:00Z`)) / 86_400_000;
  const relative = (RELATIVE[language] || RELATIVE.ru)[days];
  if (relative) return relative;
  return dayMonth(day, language, { year: day.slice(0, 4) !== today.slice(0, 4) });
}

/** Keeps the given order; `items` are expected newest first. */
export function groupByDay(items, today, language) {
  const groups = [];
  for (const item of items) {
    const day = storyDay(item);
    if (groups.at(-1)?.day !== day) groups.push({ day, label: dayLabel(day, today, language), items: [] });
    groups.at(-1).items.push(item);
  }
  return groups;
}

/** HH:MM as published. Midnight is how a source without a clock time arrives. */
export function clockTime(published) {
  const time = String(published || "").match(/^\d{4}-\d{2}-\d{2}[T ](\d{2}:\d{2})/)?.[1] || "";
  return time === "00:00" ? "" : time;
}
