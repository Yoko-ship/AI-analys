// Dividends and filed reports as badges on a price chart: where they stand and
// how they share the space. Nothing here draws.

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
 * Badges at pixel positions, none over another: a crowded one climbs a lane,
 * and past the last lane it joins the badge it would have covered.
 */
export function layoutBadges(items, { size = 24, lanes = 3 } = {}) {
  const badges = [];
  [...items].sort((a, b) => a.x - b.x).forEach(({ x, event }) => {
    const free = Array.from({ length: lanes }, (_, lane) => lane)
      .find((lane) => !badges.some((badge) => badge.lane === lane && Math.abs(badge.x - x) < size));
    if (free != null) {
      badges.push({ x, lane: free, events: [event] });
      return;
    }
    const nearest = badges.reduce((best, badge) => (Math.abs(badge.x - x) <= Math.abs(best.x - x) ? badge : best));
    nearest.events.push(event);
  });
  return badges;
}

export const eventKey = (event) => `${event.type}:${event.date}:${event.period || event.amount}`;

/** A filed period is cumulative from January, so it is named by its months. */
export function periodLabel(period, lang) {
  const [year, quarter] = String(period).split("Q");
  if (!quarter) return lang === "en" ? `FY ${year}` : lang === "uz" ? `${year}-yil` : `${year} год`;
  const months = Number(quarter) * 3;
  return lang === "en" ? `${months}M ${year}` : lang === "uz" ? `${year}-yil ${months} oy` : `${months} мес. ${year}`;
}
