import { readCorporateFilters } from "./corporateFeed.js";
import { STREAM_TONES } from "./newsStream.js";
import { DEFAULT_PERIOD, NEWS_PERIODS, REGION_CODES } from "./newsRegions.js";
// News feeds and the events calendar share one navigation row.
export const NEWS_TABS = [
  { key: "general", section: "general" },
  { key: "corporate", section: "corporate" },
  { key: "calendar", section: null },
];
// Old report links open issuer news; other retired topics open general news.
const LEGACY_TABS = { reporting: "corporate", reports: "corporate" };
export const NEWS_INSTRUMENTS = ["all", "stock", "bond"];
export function newsInstrumentFromLocation() {
  if (typeof window === "undefined") return "all";
  const wanted = new URLSearchParams(window.location.search).get("instrument");
  return NEWS_INSTRUMENTS.includes(wanted) ? wanted : "all";
}
export function newsTabFromLocation() {
  if (typeof window === "undefined") return "general";
  const raw = new URLSearchParams(window.location.search).get("tab");
  const wanted = LEGACY_TABS[raw] || raw;
  return NEWS_TABS.some(t => t.key === wanted) ? wanted : "general";
}
/** The typed search is not in the address: it waits in this browser's history entry. */
export const corporateFiltersFromLocation = () => newsTabFromLocation() === "corporate"
  ? readCorporateFilters(window.location.search, window.history.state?.corporateQuery) : readCorporateFilters("");
// A region and a period narrow general news only.
function generalParam(name) {
  if (typeof window === "undefined" || newsTabFromLocation() !== "general") return null;
  return new URLSearchParams(window.location.search).get(name);
}
/** The calendar day another part of the news sent the reader to. */
export function newsDateFromLocation() {
  if (typeof window === "undefined" || newsTabFromLocation() !== "calendar") return null;
  const wanted = new URLSearchParams(window.location.search).get("date");
  return /^\d{4}-\d{2}-\d{2}$/.test(wanted || "") && !isNaN(Date.parse(wanted)) ? wanted : null;
}
export function newsRegionFromLocation() {
  const wanted = generalParam("region");
  return REGION_CODES.includes(wanted) ? wanted : null;
}
const TOPICS = ["market", "regulatory", "corporate_event", "financial_report"];
/** What the feed below the front page is narrowed to. */
export function newsStreamFromLocation() {
  const topic = generalParam("topic"), tone = generalParam("tone");
  return { topic: TOPICS.includes(topic) ? topic : "", tone: STREAM_TONES.includes(tone) ? tone : "" };
}
export function newsDaysFromLocation() {
  const wanted = Number(generalParam("days"));
  return NEWS_PERIODS.includes(wanted) ? wanted : DEFAULT_PERIOD;
}
