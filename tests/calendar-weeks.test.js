import test from "node:test";
import assert from "node:assert/strict";
import { periodTitle } from "../frontend/src/features/news/calendarTitle.js";
import { companyMark, daySummary, lastKnownDay, orderEvents, placeOf, stepWeek, typeShares, weeksOf } from "../frontend/src/features/news/calendarWeeks.js";
import { calendarFile } from "../frontend/src/features/news/calendarFile.js";

const ev = (id, type, over = {}) => ({ id, type, date: "2026-12-16", organization: "Alpha", ...over });

test("a month is read as its whole weeks", () => {
  const weeks = weeksOf("2026-12-16");
  assert.deepEqual(weeks.map(w => w[0]), ["2026-11-30", "2026-12-07", "2026-12-14", "2026-12-21", "2026-12-28"]);
  assert.equal(weeks.at(-1).at(-1), "2027-01-03");
  assert.ok(weeks.every(w => w.length === 7));
});

test("stepping by weeks crosses into the next month only when this one has no such week", () => {
  const december = placeOf("2026-12-16");
  assert.deepEqual(december, { month: "2026-12-01", week: "2026-12-14" });
  const last = stepWeek(stepWeek(december, 1), 1);
  assert.deepEqual(last, { month: "2026-12-01", week: "2026-12-28" });
  const january = stepWeek(last, 1);
  assert.deepEqual(january, { month: "2027-01-01", week: "2027-01-04" });
  // 28 December is in January's weeks too, so the page need not change under the reader.
  assert.deepEqual(stepWeek(january, -1), { month: "2027-01-01", week: "2026-12-28" });
  assert.deepEqual(stepWeek(stepWeek(january, -1), -1), { month: "2026-12-01", week: "2026-12-21" });
});

test("payments come first, then meetings, notices and facts, each by the clock", () => {
  const day = [ev(1, "fact"), ev(2, "meeting"), ev(3, "meeting", { time: "10:00" }), ev(4, "notice"), ev(5, "dividend"), ev(6, "meeting", { time: "09:30" }), ev(7, "report"), ev(8, "listing")];
  assert.deepEqual(orderEvents(day).map(e => e.id), [5, 6, 3, 2, 4, 1, 7, 8]);
  assert.deepEqual(typeShares(day), [["dividend", 1], ["meeting", 3], ["notice", 1], ["fact", 1], ["report", 1], ["listing", 1]]);
});

test("a day after the last known event says so instead of saying it is empty", () => {
  const items = [ev(1, "fact", { date: "2026-12-18" }), ev(2, "fact", { date: "2026-12-30" })];
  const today = "2026-12-16", last = lastKnownDay(items, today);
  assert.equal(last, "2026-12-30");
  assert.equal(daySummary("2026-12-31", 0, last), "unknown");
  assert.equal(daySummary("2026-12-29", 0, last), "empty");
  assert.equal(daySummary("2026-12-30", 2, last), "events");
  // With nothing ahead, today and the past are still known to be empty.
  assert.equal(lastKnownDay([], today), today);
  assert.equal(daySummary("2026-12-15", 0, today), "empty");
});

test("a company without a logo is marked by its ticker, or by the first letters of its name", () => {
  assert.equal(companyMark({ ticker: "UZIR", organization: "O'zbekko'mir" }), "UZ");
  assert.equal(companyMark({ ticker: null, organization: "ASIA INSURANCE" }), "AI");
  assert.equal(companyMark({ organization: "«Единый» процесси" }), "ЕП");
  assert.equal(companyMark({ organization: "\"Toshloq\" AJ" }), "TO");
  assert.equal(companyMark({ organization: "" }), "•");
});

const file = (event, over = {}) => calendarFile(event, { title: "Собрание — Alpha, Beta; AJ", place: "https://uzstock.uz/news", now: new Date("2026-12-16T06:00:00Z"), ...over });
test("a meeting with an hour is saved at that hour of Tashkent", () => {
  const text = file(ev("m:1", "meeting", { date: "2026-12-30", time: "10:30" }));
  assert.match(text, /^BEGIN:VCALENDAR\r\nVERSION:2\.0\r\n/);
  assert.match(text, /\r\nDTSTART:20261230T053000Z\r\n/);
  assert.ok(text.includes('\r\nSUMMARY:Собрание — Alpha\\, Beta\\; AJ\r\n'), text);
  assert.match(text, /\r\nDTSTAMP:20261216T060000Z\r\n/);
  assert.ok(text.endsWith("END:VEVENT\r\nEND:VCALENDAR\r\n"));
});

test("a day without an hour is saved as a whole day, also at the end of the year", () => {
  const text = file(ev("d:1", "dividend", { date: "2026-12-31" }));
  assert.match(text, /\r\nDTSTART;VALUE=DATE:20261231\r\nDTEND;VALUE=DATE:20270101\r\n/);
  // An early hour in Tashkent is still the day before in UTC.
  assert.match(file(ev("m:2", "meeting", { date: "2027-01-01", time: "02:00" })), /DTSTART:20261231T210000Z/);
});

test("long lines are folded without cutting a letter in two", () => {
  const text = file(ev("m:1", "meeting"), { title: "Собрание акционеров ".repeat(12) });
  for (const line of text.split("\r\n")) assert.ok(Buffer.byteLength(line) <= 75, line);
  assert.ok(text.replace(/\r\n /g, "").includes("Собрание акционеров ".repeat(12).trim()));
  assert.ok(!text.includes("�"));
});

test("a period names its years when they would be missed", () => {
  const ctx = { locale: "ru-RU", lang: "ru", today: "2026-12-16" };
  const year = text => (text.match(/20\d\d/g) || []).join();
  assert.equal(year(periodTitle("2026-12-28", "2027-01-03", ctx)), "");
  assert.equal(year(periodTitle("2026-12-20", "2028-12-20", ctx)), "2026,2028");
  assert.equal(year(periodTitle("2025-03-01", "2025-03-20", ctx)), "2025");
});
