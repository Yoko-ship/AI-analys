import test from "node:test";
import assert from "node:assert/strict";
import {
  categoryCounts, defaultFilters, eventMoment, filterStories, filtersActive, isImportant, mergeRepeats,
  readableDates, topIssuers, upcomingMeetings,
} from "../frontend/src/features/news/corporateFeed.js";

const story = (over = {}) => {
  const item = { story_id: String(over.id ?? 1), organization: "Hamkorbank", tickers: ["HMKB"], isins: ["UZ7011340005"],
    category: "transactions", stage: "disclosed", priority: 2, title: { ru: "Сделка со связанной стороной", en: "Related party transaction" },
    summary: { ru: "Предмет: дизельное топливо." }, published_at: "2026-12-07T18:55:00", event_date: null, security_types: ["stock"], ...over };
  return { ...item, documents: over.documents || [{ ...item, code: over.code }] };
};
const only = (items, change, options = {}) =>
  filterStories(items, { ...defaultFilters(), ...change }, { lang: "ru", instrument: "all", ...options }).map(s => s.story_id);

test("important covers the critical priority above it and nothing below", () => {
  assert.deepEqual([0, 1, 2, 3, null, undefined].map(priority => isImportant({ priority })), [true, true, false, false, false, false]);
});

test("each filter narrows the list and they combine", () => {
  const items = [
    story({ id: 1 }),
    story({ id: 2, category: "governance", priority: 1, organization: "Asakabank", tickers: ["ASAK4B5"], security_types: ["bond"] }),
    story({ id: 3, category: "governance", organization: "ASIA INSURANCE", tickers: [], security_types: [], summary: { ru: "Собрание назначено на 2027-01-06." } }),
    story({ id: 4, priority: 0, code: 23, title: { ru: "Компания утратила лицензию" }, security_types: ["stock", "bond"] }),
  ];
  assert.deepEqual(only(items, {}), ["1", "2", "3", "4"]);
  assert.deepEqual(only(items, { category: "governance" }), ["2", "3"]);
  assert.deepEqual(only(items, { important: true }), ["2", "4"]);
  assert.deepEqual(only(items, {}, { instrument: "bond" }), ["2", "4"]);
  assert.deepEqual(only(items, {}, { instrument: "stock" }), ["1", "4"]);
  assert.deepEqual(only(items, { category: "governance", important: true }), ["2"]);
  assert.deepEqual(only(items, { code: "23" }), ["4"]);
});

test("the search reads the company, its tickers and ISINs, the headline and the summary", () => {
  const items = [story({ id: 1 }), story({ id: 2, organization: "O‘zbektelekom", tickers: ["UZTL"], isins: ["UZ7011030002"], summary: null, title: { ru: "Начислен доход" } })];
  assert.deepEqual(only(items, { query: " дизельное " }), ["1"]);
  assert.deepEqual(only(items, { query: "начислен" }), ["2"]);
  assert.deepEqual(only(items, { query: "uztl" }), ["2"]);
  assert.deepEqual(only(items, { query: "UZ7011030002" }), ["2"]);
  // The company is found by the same rule as everywhere else on the site.
  assert.deepEqual(only(items, { query: "узбектелеком" }), ["2"]);
  assert.deepEqual(only(items, { query: "нет такого" }), []);
});

test("a filter is active once anything differs from the start, dates included", () => {
  const start = defaultFilters("2026-12-16");
  assert.deepEqual([start.from, start.to], ["2026-12-03", "2026-12-16"]); // fourteen days with today
  assert.equal(filtersActive(start, "2026-12-16"), false);
  assert.equal(filtersActive({ ...start, query: "  " }, "2026-12-16"), false);
  // Keeping repeats apart changes how the list is drawn, not what is in it.
  assert.equal(filtersActive({ ...start, merge: false }, "2026-12-16"), false);
  for (const change of [{ category: "risks" }, { important: true }, { query: "HMKB" }, { code: "3" }, { security: "bond" }, { sort: "priority" }, { from: "2026-10-01" }, { to: "2026-12-10" }])
    assert.equal(filtersActive({ ...start, ...change }, "2026-12-16"), true, JSON.stringify(change));
});

test("repeats are one company's filings with one headline on one day", () => {
  const items = [
    story({ id: 1 }), story({ id: 2, published_at: "2026-12-07T10:00:00" }),
    story({ id: 3, organization: "O'zbekneftgaz" }),
    story({ id: 4, title: { ru: "Компания привлекла значительный кредит" } }),
    story({ id: 5, published_at: "2026-12-06T10:00:00" }),
    // Without a company there is nothing to say these two belong together.
    story({ id: 6, organization: "", tickers: [] }), story({ id: 7, organization: "", tickers: [] }),
  ];
  const ids = groups => groups.map(g => g.map(s => s.story_id));
  assert.deepEqual(ids(mergeRepeats(items, "ru")), [["1", "2"], ["3"], ["4"], ["5"], ["6"], ["7"]]);
  assert.deepEqual(ids(mergeRepeats(items, "ru", false)), items.map(s => [s.story_id]));
});

test("categories are ordered by size and keep their place while other filters change", () => {
  const all = [story({ id: 1 }), story({ id: 2, category: "governance" }), story({ id: 3, category: "governance" }), story({ id: 4, category: null })];
  assert.deepEqual(categoryCounts(all, all), [["governance", 2], ["reference", 1], ["transactions", 1]]);
  assert.deepEqual(categoryCounts(all, [all[0]]), [["governance", 0], ["reference", 0], ["transactions", 1]]);
});

test("the event date is named by what the disclosure says about it", () => {
  const at = change => { const m = eventMoment(story(change)); return m && [m.kind, m.day]; };
  assert.deepEqual(at({ category: "governance", stage: "announced", event_date: "2027-01-05" }), ["meeting", "2027-01-05"]);
  assert.deepEqual(at({ category: "dividends", stage: "agenda", event_date: "2026-12-30" }), ["meeting", "2026-12-30"]);
  assert.deepEqual(at({ category: "dividends", stage: "scheduled", event_date: "2026-11-30", decision_date: "2026-11-30", payment_start: "2026-12-20" }), ["payment", "2026-12-20"]);
  // An accrual carries the day of the decision; calling it the payment day would be wrong.
  assert.deepEqual(at({ category: "dividends", stage: "accrued", event_date: "2026-08-19", decision_date: "2026-08-19" }), ["decision", "2026-08-19"]);
  assert.deepEqual(at({ category: "governance", stage: "decision_disclosed", event_date: "2026-12-04" }), ["decision", "2026-12-04"]);
  assert.deepEqual(at({ stage: "disclosed", event_date: "2026-12-07" }), ["event", "2026-12-07"]);
  assert.equal(at({ event_date: null }), null);
  assert.equal(at({ event_date: "" }), null);
});

test("coming up takes announced meetings from today, one per company and day, soonest first", () => {
  const meeting = (id, organization, event_date, over = {}) => story({ id, organization, event_date, stage: "announced", category: "governance", ...over });
  const items = [
    meeting(1, "Z", "2027-01-05"), meeting(2, "A", "2026-12-16"), meeting(3, "A", "2026-12-16"), meeting(4, "A", "2026-12-15"),
    meeting(5, "B", "2026-12-20", { stage: "agenda", category: "dividends" }), meeting(6, "C", "2026-12-21", { stage: "decision_disclosed" }), meeting(7, "D", null),
  ];
  assert.deepEqual(upcomingMeetings(items, "2026-12-16").map(s => s.story_id), ["2", "5", "1"]);
  const many = Array.from({ length: 20 }, (_, i) => meeting(i, `Org ${i}`, "2026-12-20"));
  assert.equal(upcomingMeetings(many, "2026-12-16").length, 14);
});

test("companies that disclose most come first, ties by name", () => {
  const items = ["B", "A", "B", "C", "", "A", "B"].map((organization, id) => story({ id, organization }));
  assert.deepEqual(topIssuers(items, 2), [["B", 3], ["A", 2]]);
});

test("dates inside a summary are written the way people say them", () => {
  const today = "2026-12-16";
  assert.equal(readableDates("Собрание назначено на 2027-01-05. Решения раскрываются отдельно.", "ru", today), "Собрание назначено на 5 января 2027. Решения раскрываются отдельно.");
  assert.equal(readableDates("Собрание назначено на 2026-12-30.", "ru", today), "Собрание назначено на 30 декабря.");
  assert.equal(readableDates("Meeting scheduled for 2027-01-05.", "en", today), "Meeting scheduled for 5 January 2027.");
  assert.equal(readableDates("Yig‘ilish 2026-12-30 sanasiga belgilangan.", "uz", today), "Yig‘ilish 30-dekabr sanasiga belgilangan.");
  // Not dates: a number inside a longer code, and a day that does not exist.
  assert.equal(readableDates("Договор 12026-12-301 и 2026-13-45", "ru", today), "Договор 12026-12-301 и 2026-13-45");
  assert.equal(readableDates("", "ru", today), "");
});
