// "2024Q2" → {y: 2024, q: 2}; anything else → null.
export const parseQPeriod = (p) => {
  const m = /^(\d{4})Q([1-4])$/.exec(String(p));
  return m ? { y: +m[1], q: +m[2] } : null;
};

// How the Финансы table names a period, in every language: «Q3 2026», or
// «Q3'26» where space is short; a year is itself. A quarter keeps its year
// on its line (a note on a phone broke «Q1 / 2024»).
export const finPeriodLabel = (p, compact) => {
  const pq = parseQPeriod(p);
  return pq ? (compact ? `Q${pq.q}'${String(pq.y).slice(2)}` : `Q${pq.q}\u00a0${pq.y}`) : String(p);
};

// The periods of the axis in which at least one of the fields has a figure.
// A quarterly axis holds every quarter of the tab, but a quarter whose flows
// cannot be differenced (KVTS 2026Q2, with no Q1 beside it) has no income.
export const periodsWithData = (fields, series, periods) =>
  (periods || []).filter((p) => (fields || []).some((f) => Number.isFinite(series?.[f]?.values?.[p])));
