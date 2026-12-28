/** Moments the server names in UTC, on Tashkent's clock: the one formatter for the time of a check. */
const CLOCK = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Tashkent', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

/** {day: '2026-12-18', time: '16:28'}, null for what is no moment. A stamp without a zone is UTC too. */
export function tashkentParts(iso) {
  if (!iso) return null;
  const when = new Date(/([zZ]|[+-]\d{2}:?\d{2})$/.test(iso) ? iso : `${iso}Z`);
  if (Number.isNaN(when.getTime())) return null;
  const p = Object.fromEntries(CLOCK.formatToParts(when).map(x => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}
/** «18.12.2026, 16:28». */
export function tashkentStamp(iso) {
  const at = tashkentParts(iso);
  return at && `${at.day.split('-').reverse().join('.')}, ${at.time}`;
}
