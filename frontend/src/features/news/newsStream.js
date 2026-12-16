// How the general feed reads as a magazine: what is said of a day, and which
// form each of its stories takes. No markup here.
import { clockTime, storyDay } from "./newsFront.js";

export const STREAM_STEP = 24;
export const STREAM_TONES = ["positive", "negative"];
const FRESH_HOURS = 6;

const NUMBER = "\\d{1,3}(?:[ \\u00a0\\u202f]\\d{3})+(?:[.,]\\d+)?|\\d+(?:[.,]\\d+)?";
const SCALE = "трлн|млрд|млн|тыс\\.?|trillion|billion|million|thousand|trln|mlrd|mln|bn|ming";
const MONEY = "долл(?:ар[а-яё]*|\\.)?|сум[а-яё]*|евро|руб(?:л[а-яё]*|\\.)?|юан[а-яё]*|usd|eur|uzs|dollars?|euros?|soums?|sums?|so[‘’ʻ'`]m|dollar|yevro|yuan|rubl";
const UNIT = "тонн[а-яё]*|гвт(?:[·-]ч)?|мвт|квт(?:[·-]ч)?|км|га|кв\\.\\s?м|куб(?:ометр[а-яё]*|\\.\\s?м)|баррел[а-яё]*|унци[а-яё]*|раза?|tonn(?:es?|a)|tons|gw|mw|kw|km|hectares?|barrels?|ounces?|times|marta|gektar";
const END = "(?![\\p{L}\\p{N}])";
// «73,2 млрд» of nothing in particular is not a figure: a currency, a percent or a unit has to say of what.
const FIGURE = new RegExp(
  `(?<![\\p{L}\\p{N}.,$€-])(?:`
  + `(?:US)?[$€£]\\s?(?:${NUMBER})(?:\\s?(?:${SCALE})${END})?`
  + `|(?:${NUMBER})(?:\\s?[–—-]\\s?(?:${NUMBER}))?\\s?%`
  + `|(?:${NUMBER})(?:\\s?(?:${SCALE}))?\\s?(?:${MONEY}|${UNIT})${END}`
  + `)`, "iu");

/** «$73,2 млрд», «16,8%», «1,5 раза»: the headline's own figure, or nothing. A bare number (a year, a count) is not one. */
export const headlineFigure = title => String(title || "").match(FIGURE)?.[0].trim() || "";

const stamp = item => Date.parse(String(item.published_at || "").replace(" ", "T").slice(0, 19)) || 0;
/** `known` is the time the server gives; without it, the newest of the stories loaded. */
export const newestStamp = (items, known) => known ? stamp({ published_at: known }) : items.reduce((latest, item) => Math.max(latest, stamp(item)), 0);
/** Published within six hours of the newest story of the whole feed, not of a search or a region. A day without a clock time is not a moment. */
export const isFresh = (item, newest) => Boolean(clockTime(item.published_at)) && newest - stamp(item) < FRESH_HOURS * 3600e3;

/** What the day's card says, from every story of the day. */
export function dayFacts(items) {
  const hours = Array(24).fill(0), named = new Map();
  for (const item of items) {
    const time = clockTime(item.published_at);
    if (time) hours[Number(time.slice(0, 2))]++;
    for (const ticker of new Set(item.tickers || [])) named.set(ticker, (named.get(ticker) || 0) + 1);
  }
  const most = Math.max(...hours);
  return {
    count: items.length,
    positive: items.filter(item => item.tone === "positive").length,
    negative: items.filter(item => item.tone === "negative").length,
    // One story an hour is no peak.
    hours, peak: most > 1 ? hours.indexOf(most) : null,
    tickers: [...named].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([ticker, count]) => ({ ticker, count })),
  };
}

/**
 * The day's stories as blocks, in the order of time. The day's first story with
 * a photo is a full-width card. One with nothing to read or nothing to look at
 * is a brief, two to a row. The rest go round in fives: a row, a row, a pair of
 * cards, a row. A story left without its pair becomes a row,
 * and the pair's turn comes again.
 */
export function arrangeDay(items, { hasText }) {
  const blocks = [];
  let pair = [], briefs = [], turn = 0, featured = false;
  const close = () => {
    if (briefs.length) blocks.push({ form: "briefs", items: briefs });
    if (pair.length) blocks.push(pair.length === 2 ? { form: "pair", items: pair } : { form: "row", items: pair });
    if (pair.length === 1) turn = 2;
    briefs = []; pair = [];
  };
  for (const item of items) {
    if (item.image_url && !featured) {
      close();
      blocks.push({ form: "feature", items: [item] });
      featured = true;
    } else if (!hasText(item) || !item.image_url && !item.regions?.length) {
      if (pair.length) close();
      briefs.push(item);
      if (briefs.length === 2) close();
    } else {
      if (briefs.length) close();
      const slot = turn++ % 5;
      if (slot === 2 || slot === 3) {
        pair.push(item);
        if (pair.length === 2) close();
      } else {
        close();
        blocks.push({ form: "row", items: [item] });
      }
    }
  }
  close();
  return blocks;
}

/** Days up to `limit` stories. A block is shown whole, so one more story can never change the look of those already read. */
export function drawnDays(days, limit) {
  let left = limit;
  const drawn = [];
  for (const day of days) {
    if (left <= 0) break;
    const blocks = [];
    for (const block of day.blocks) {
      if (left <= 0) break;
      blocks.push(block);
      left -= block.items.length;
    }
    drawn.push({ ...day, blocks });
  }
  return drawn;
}

/** Stories per topic and tone, and the ones the reader asked for. */
export function filterStream(items, { topic, tone }) {
  return items.filter(item => (!topic || item.type === topic) && (!tone || item.tone === tone));
}
export function countTopics(items) {
  const counts = new Map();
  for (const item of items) if (item.type) counts.set(item.type, (counts.get(item.type) || 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]);
}
export { storyDay };
