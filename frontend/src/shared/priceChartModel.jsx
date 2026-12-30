/* ── Comparison ─────────────────────────────────────────────────────────────
 * The lines are drawn as PERCENT from a shared start, never in сумы. On this
 * market KSCM closes near 111 000 and UZTL near 12 000 — a shared price axis
 * would flatten one of them onto the frame and compare nothing. Percent is also
 * what «сравнить» means here: which of the two moved more.
 */
// Up to three peers (specification of 25.12.2026, §2). Their colours have to be told
// apart from the security's own green and red and from the averages, on both themes.
const QC_COLORS = ["#f472b6", "#0ea5c6", "#d19a08"];

const QC_MAX = QC_COLORS.length;

// YYYYMMDD (the stored quote history) → YYYY-MM-DD (the price-history feed).
// ONE rule, here, because a series half in each form orders by its leading
// digits and draws a scrambled line — the same trap store_quote_history guards
// on the way in.
function compareIsoDay(v) {
  const s = String(v || "").trim();
  return /^\d{8}$/.test(s) ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}` : s;
}

/**
 * Peers on one percent scale with the security, over the WHOLE series the
 * chart holds (so dragging back through history keeps the peers on screen).
 *
 * Every line is rebased at the SAME session, the first one from `windowStart` on that
 * all of them have: rebasing each at its own first point would draw a peer at 0 % on
 * a day the security already stood at +40 %. Null when there is nothing to compare;
 * `dropped` carries the peers with no stored session there, and `start` is set when
 * the shared one is later than asked for. Peer closes are carried forward, not interpolated: a price on a
 * session a security sat out is the last one it printed, which is what the
 * exchange itself carries.
 */
function buildCompareAligned(source, compare, windowStart) {
  const wanted = Array.isArray(compare) ? compare : [];
  if (!source.length || !wanted.length) return null;
  const from = String(windowStart || source[0].date);
  const prepared = [];
  const dropped = [];
  for (const c of wanted) {
    const norm = (Array.isArray(c.points) ? c.points : [])
      .map((p) => (Array.isArray(p)
        ? [compareIsoDay(p[0]), Number(p[1]), Number(p[2]) || 0]
        : [compareIsoDay(p.date || p.trade_date), Number(p.close ?? p.close_price),
           Number(p.value ?? p.turnover ?? 0) || 0]))
      .filter(([d, v]) => d && Number.isFinite(v) && v > 0)
      .sort((a, b) => a[0].localeCompare(b[0]));
    const volHist = norm.map(([d, , tv]) => ({ date: d, turnover: tv }));
    if (norm.filter(([d]) => d >= from).length < 2) dropped.push(c);
    else prepared.push({ ...c, pts: norm, volHist });
  }
  if (!prepared.length) return { series: [], dropped, start: null, baseIdx: -1 };
  const start = prepared.reduce((m, c) => {
    const first = c.pts.find(([d]) => d >= from)?.[0] || from;
    return first > m ? first : m;
  }, from);
  const baseIdx = source.findIndex((p) => String(p.date).slice(0, 10) >= start);
  if (baseIdx < 0 || source.length - baseIdx < 2) {
    return { series: [], dropped: [...dropped, ...prepared], start: null, baseIdx: -1 };
  }
  const base0 = source[baseIdx].close;
  const basePct = source.map((p) => (p.close / base0 - 1) * 100);
  const series = [];
  for (const c of prepared) {
    let j = 0;
    let last = null;
    const closes = source.map((p) => {
      const d = String(p.date).slice(0, 10);
      while (j < c.pts.length && c.pts[j][0] <= d) { last = c.pts[j][1]; j += 1; }
      return last;
    });
    const first = closes[baseIdx];
    if (!Number.isFinite(first) || first <= 0) { dropped.push(c); continue; }
    series.push({ ...c, closes, pct: closes.map((v) => (v == null ? null : (v / first - 1) * 100)) });
  }
  return { basePct, base0, series, dropped, start: start > from ? start : null, baseIdx };
}

export { quickComparePeers } from "../lib/quickComparePeers.js";
export { QC_COLORS, QC_MAX, buildCompareAligned };
