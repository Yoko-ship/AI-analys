// Dividends, filed reports and splits on a price chart: where they stand and how
// they share the space. Nothing here draws.

/**
 * Which bar each event stands on: the first session on or after its day. An
 * event newer than the last trade stands on the last bar, its card carrying
 * the real date; one older than the first bar has nowhere to stand.
 */
export function placeEvents(events, points) {
  if (!points?.length) return [];
  const days = points.map((point) => String(point.date).slice(0, 10));
  return (events || []).filter((event) => event.date >= days[0]).map((event) => {
    const index = days.findIndex((day) => day >= event.date);
    return { event, index: index < 0 ? days.length - 1 : index };
  });
}

/**
 * Splits and free issues (`adjustments` of /api/price-history), each on the first
 * session at the new price. One with no drawn price before it, or no trade since,
 * has no step to explain here and is left out.
 */
export function placeSplits(adjustments, points) {
  const days = (points || []).map((point) => String(point.date).slice(0, 10));
  return (adjustments || []).flatMap(({ ex_date: date, ratio, kind }) => {
    const index = date ? days.findIndex((day) => day >= date) : -1;
    return index > 0 ? [{ event: { type: "split", date, ratio, kind }, index }] : [];
  });
}

/**
 * New shares per old one as «old:new» in whole numbers: 3 → 1:3, 1.5 → 2:3. The
 * API rounds to six decimals, so 1.694215 is read back as 121:205. Null when no
 * such pair fits: a near one would state a ratio nobody announced.
 */
export function splitRatio(ratio) {
  const value = Number(ratio);
  if (!Number.isFinite(value) || value <= 0) return null;
  for (let held = 1; held <= 1000; held += 1) {
    const now = Math.floor(value * held + 0.5);
    if (now > 0 && Math.abs(now / held - value) <= 6e-7) return `${held}:${now}`;
  }
  return null;
}

/**
 * Badges at pixel positions, none over another: a crowded one climbs a lane,
 * and past the last lane it joins the badge it would have covered. An item may be
 * wider than `size`. A split is placed first and shares its label with nothing:
 * where only splits are in the way, one more lane is opened. Nothing stands in the
 * lowest lane to the left of `clear`: the library's logo is there.
 */
export function layoutBadges(items, { size = 24, lanes = 3, clear = 0 } = {}) {
  const badges = [];
  const isSplit = ({ event }) => event.type === "split";
  const inOrder = [...items].sort((a, b) => a.x - b.x);
  [...inOrder.filter(isSplit), ...inOrder.filter((item) => !isSplit(item))].forEach((item) => {
    const { x, event, width } = item;
    const near = badges.filter((badge) => Math.abs(badge.x - x) < ((badge.width ?? size) + (width ?? size)) / 2);
    const lowest = x - (width ?? size) / 2 < clear ? 1 : 0;
    let lane = lowest;
    while (near.some((badge) => badge.lane === lane)) lane += 1;
    const shared = isSplit(item) ? [] : near.filter((badge) => badge.events[0].type !== "split");
    if (lane < lanes + lowest || !shared.length) {
      badges.push({ x, lane, events: [event], ...(width ? { width } : null) });
      return;
    }
    shared.reduce((best, badge) => (Math.abs(badge.x - x) <= Math.abs(best.x - x) ? badge : best)).events.push(event);
  });
  return badges.sort((a, b) => a.x - b.x);
}

export const eventKey = (event) => (event.type === "split" ? `split:${event.date}:${event.kind}:${event.ratio}`
  : `${event.type}:${event.date}:${event.period || event.amount}`);

/** A filed period is cumulative from January, so it is named by its months. */
export function periodLabel(period, lang) {
  const [year, quarter] = String(period).split("Q");
  if (!quarter) return lang === "en" ? `FY ${year}` : lang === "uz" ? `${year}-yil` : `${year} год`;
  const months = Number(quarter) * 3;
  return lang === "en" ? `${months}M ${year}` : lang === "uz" ? `${year}-yil ${months} oy` : `${months} мес. ${year}`;
}
