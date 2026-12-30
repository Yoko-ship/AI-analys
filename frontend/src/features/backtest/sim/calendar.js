// The days of the chart: their place on the time axis and their names. Hidden days stand
// a day apart from a made-up beginning; once known they keep the place and get their dates.
import { syntheticTime } from "../../../charts/lwCore.js";
import { dateText, dayText, timeOf } from "../model/format.js";

/** { times, name(index), axis: LwCanvas's names of the days, or null where the times are real }. */
export function calendarOf({ hidden, dates, sim }, copy, lang) {
  const { bars, start } = sim;
  if (!hidden) return { times: bars.map(({ time }) => time), name: (index) => dateText(bars[index]?.time, lang), axis: null };
  const times = bars.map((_, i) => syntheticTime(i));
  const name = (index) => (dates ? dateText(timeOf(dates[index] || ""), lang) : index < start ? copy.sim.before : copy.sim.day(index - start + 1));
  const at = new Map(times.map((time, i) => [time, i]));
  // The library leaves room for eight characters: «21.10.24».
  const short = (iso) => dayText(iso).replace(/\.\d\d(\d\d)$/, ".$1");
  const tick = (time) => { const i = at.get(time); return i == null || (!dates && i < start) ? "" : dates ? short(dates[i]) : String(i - start + 1); };
  return { times, name, axis: { tick, title: (time) => (at.has(time) ? name(at.get(time)) : "") } };
}
