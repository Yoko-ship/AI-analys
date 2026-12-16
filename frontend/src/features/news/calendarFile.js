// One calendar event as an .ics file: what phones and desktop calendars open.
import { addDays } from "./calendarEvents.js";

const compact = day => day.replaceAll("-", "");
const instant = date => date.toISOString().replace(/[-:]|\.\d+/g, "");
const escape = text => String(text).replace(/[\;,]/g, "\\$&").replace(/\r?\n/g, "\\n");

// A line may hold 75 bytes; the rest goes on, after a space. Cyrillic letters take two.
function fold(line) {
  const bytes = new TextEncoder(), parts = [""];
  let size = 0;
  for (const letter of line) {
    const width = bytes.encode(letter).length;
    if (size + width > 74) { parts.push(""); size = 0; }
    parts[parts.length - 1] += letter;
    size += width;
  }
  return parts.join("\r\n ");
}

/** `place` is the page the event came from. Tashkent has no summer time, so its hours are written in UTC. */
export function calendarFile(event, { title, place, now = new Date() }) {
  const when = event.time ? [`DTSTART:${instant(new Date(`${event.date}T${event.time}:00+05:00`))}`]
    : [`DTSTART;VALUE=DATE:${compact(event.date)}`, `DTEND;VALUE=DATE:${compact(addDays(event.date, 1))}`];
  return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//UZStock//Calendar//RU", "BEGIN:VEVENT", `UID:${escape(event.id)}@uzstock.uz`,
    `DTSTAMP:${instant(now)}`, ...when, `SUMMARY:${escape(title)}`, `URL:${place}`, "END:VEVENT", "END:VCALENDAR", ""].map(fold).join("\r\n");
}
