import { marketRowDay } from "../../lib/valuation.js";
import { buildMarketStats } from "../../shared/marketModel.jsx";
export function summarizeMarket({
  activeIndustry,
  byClass,
  isDormant,
  windowed,
  matchesIndustry,
  mktCapOf
}) {
  const cardIndustry = activeIndustry;
  const stats = buildMarketStats(byClass.filter(r => !isDormant(r)), {
    windowed
  });
  const cardStats = cardIndustry ? buildMarketStats(byClass.filter(r => !isDormant(r) && matchesIndustry(r)), {
    windowed
  }) : stats;
  const capPeriodChange = (() => {
    if (!windowed) return null;
    const pool = byClass.filter(r => !isDormant(r) && matchesIndustry(r));
    let now = 0;
    let before = 0;
    pool.forEach(r => {
      const cap = mktCapOf(r);
      const pct = r.changePercent;
      if (!(cap > 0) || !Number.isFinite(pct) || pct <= -100) return;
      now += cap;
      before += cap / (1 + pct / 100);
    });
    return before > 0 ? (now - before) / before * 100 : null;
  })();
  const sectorDormant = cardIndustry ? byClass.filter(r => isDormant(r) && matchesIndustry(r)).length : 0;
  // The app's map: the most traded securities of the same rows the counters are over.
  const mapped = byClass.filter(r => !isDormant(r) && (!cardIndustry || matchesIndustry(r)) && r.stockVolume > 0 && Number.isFinite(r.changePercent)
    && (windowed || marketRowDay(r) === cardStats.boardDay));
  const leaders = [...mapped].sort((a, b) => b.stockVolume - a.stockVolume).slice(0, 8);
  return {
    cardIndustry,
    leaders,
    stats,
    cardStats,
    capPeriodChange,
    sectorDormant
  };
}
