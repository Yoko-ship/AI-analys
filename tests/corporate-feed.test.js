import test from "node:test";
import assert from "node:assert/strict";
import { formatDay } from "../frontend/src/features/news/calendarEvents.js";
import {
  categoryCounts, corporateParams, defaultFilters, eventMoment, filterStories, filtersActive, isImportant, listPeriod, mergeRepeats,
  readCorporateFilters, readableDates, searchedInVain, shortDay, splitAmounts, summaryOf, topIssuers, upcomingMeetings,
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

test("coming up is the calendar's meetings from today, one per company and day, soonest first", () => {
  const meeting = (id, organization, date, over = {}) => ({ id: `meeting:${id}`, announcement_id: String(id), type: "meeting", organization, date, time: null, ...over });
  const events = [
    meeting(1, "Z", "2027-01-05"), meeting(2, "A", "2026-12-16", { time: "15:00" }), meeting(3, "A", "2026-12-16"), meeting(4, "A", "2026-12-15"),
    meeting(5, "B", "2026-12-20"), meeting(7, "D", "2026-12-16", { time: "10:00" }), { id: "fact:1", type: "fact", organization: "F", date: "2026-12-17" },
  ];
  // Only the filing knows that dividends are on the agenda; the announcement's number says which meeting it is.
  const filings = [story({ id: 9, stage: "agenda", organization: "B AJ", announcement_id: "5" }), story({ id: 8, stage: "announced", announcement_id: "1" })];
  assert.deepEqual(upcomingMeetings(events, filings, "2026-12-16").map(m => [m.id, m.dividends]), [["meeting:7", false], ["meeting:2", false], ["meeting:5", true], ["meeting:1", false]]);
  assert.deepEqual(upcomingMeetings([], filings, "2026-12-16"), []);
  const many = Array.from({ length: 20 }, (_, i) => meeting(i, `Org ${i}`, "2026-12-20"));
  assert.equal(upcomingMeetings(many, [], "2026-12-16").length, 14);
});

test("loading earlier days lengthens the list without counting as a filter", () => {
  const today = "2026-12-16", start = defaultFilters(today);
  assert.deepEqual(listPeriod(start), { from: "2026-12-03", to: "2026-12-16" });
  assert.deepEqual(listPeriod({ ...start, earlier: 28 }), { from: "2026-11-05", to: "2026-12-16" });
  assert.equal(filtersActive({ ...start, earlier: 28 }, today), false);
});

test("a search of earlier days that found nothing says from which day it looked", () => {
  const today = "2026-12-16", filters = { ...defaultFilters(today), earlier: 14 };
  const items = [story({ id: 1, published_at: "2026-12-07T10:00:00" })];
  assert.equal(searchedInVain(items, filters), "2026-11-19");
  assert.equal(searchedInVain([], filters), "2026-11-19");
  assert.equal(searchedInVain([...items, story({ id: 2, published_at: "2026-11-25T10:00:00" })], filters), null);
  // Further back the last press counts, not the first one.
  assert.equal(searchedInVain([...items, story({ id: 2, published_at: "2026-11-25T10:00:00" })], { ...filters, earlier: 28 }), "2026-11-05");
  assert.equal(searchedInVain(items, defaultFilters(today)), null);
});

test("filters survive in the address, and the typed search is never written there", () => {
  const today = "2026-12-16", start = defaultFilters(today);
  const read = (filters, words) => readCorporateFilters("?" + new URLSearchParams(corporateParams(filters, today)), words, today);
  assert.deepEqual(corporateParams(start, today), []);
  assert.deepEqual(read(start), start);
  const all = { ...start, category: "governance", important: true, merge: false, code: "21", security: "bond", sort: "priority", from: "2026-11-01", to: "2026-12-01", earlier: 14 };
  assert.deepEqual(read(all), all);
  assert.equal(JSON.stringify(corporateParams({ ...all, query: "Hamkorbank" }, today)).includes("Hamkorbank"), false);
  assert.equal(read({ ...start, query: "Hamkorbank" }, "Hamkorbank").query, "Hamkorbank");
  // An address typed by hand must not break the page.
  assert.deepEqual(readCorporateFilters("?sort=x&start=2026-13-45&end=abc&earlier=-5&security=zzz", undefined, today), start);
  // A disclosure's own address names the whole period its list had.
  const link = new URLSearchParams(corporateParams({ ...start, earlier: 14 }, today, true));
  assert.deepEqual([link.get("start"), link.get("end"), link.get("earlier")], ["2026-11-19", "2026-12-16", null]);
});

test("every month keeps its name on a card", () => {
  const days = Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, "0")}-19`);
  for (const day of days) for (const locale of ["ru-RU", "en-GB", "uz-UZ"])
    assert.equal(shortDay(day, locale, "2026-12-16"), formatDay(day, locale, { day: "numeric", month: "short" }), `${day} ${locale}`);
  assert.match(shortDay("2026-08-19", "ru-RU", "2026-12-16"), /^19 авг/);
  // Another year is named, without the Russian «г.» after it.
  assert.match(shortDay("2027-08-19", "ru-RU", "2026-12-16"), /^19 авг\.? 2027$/);
  assert.equal(shortDay("2027-01-05", "en-GB", "2026-12-16"), "5 Jan 2027");
});

test("an amount is one piece of text, and other numbers stay in the sentence", () => {
  const parts = text => splitAmounts(text).filter(([, whole]) => whole).map(([piece]) => piece);
  assert.deepEqual(parts("Предмет: Дизельное топливо. Сумма сделки: 465 020 650 000 сум."), ["465 020 650 000 сум"]);
  assert.deepEqual(parts("Summa: 52 240,50 so‘m, 1 200 UZS"), ["52 240,50 so‘m", "1 200 UZS"]);
  assert.deepEqual(parts("Автобензин АИ-92, 30 dona, 7 декабря 2026"), []);
  for (const text of ["Сумма сделки: 88 808 740 сум", "Без суммы", ""]) assert.equal(splitAmounts(text).map(([piece]) => piece).join(""), text);
});

test("a summary that only repeats the date of an announced meeting is left out", () => {
  const text = { ru: "Собрание назначено на 2026-12-30." };
  assert.equal(summaryOf(story({ stage: "announced", event_date: "2026-12-30", summary: text }), "ru", "2026-12-16"), "");
  // Without a date the sentence is the only place that says so; an agenda tells what is on it.
  assert.equal(summaryOf(story({ stage: "announced", event_date: null, summary: { ru: "Дата собрания требует подтверждения." } }), "ru", "2026-12-16"), "Дата собрания требует подтверждения.");
  assert.equal(summaryOf(story({ stage: "agenda", event_date: "2026-12-30", summary: text }), "ru", "2026-12-16"), "Собрание назначено на 30 декабря.");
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
