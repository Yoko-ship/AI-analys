// Why a security has no result to show (§4в.7).
import { copy } from "./copy.js";
import { lowerBound } from "./liquidity.js";

const REASONS = {
  short: copy("Мало истории", "Tarix kam", "Too little history"),
  thin: copy("Бумагу почти не торгуют, бэктест будет недостоверным", "Qog‘oz deyarli savdo qilinmaydi, bektest ishonchsiz bo‘ladi", "This security hardly trades, a backtest would not be reliable"),
  empty: copy("За выбранный период по бумаге не было сделок", "Tanlangan davrda qog‘oz bo‘yicha bitimlar bo‘lmagan", "The security did not trade in this period"),
};

function tradedOfLast(history, until, window) {
  const days = history.market_days.slice(0, lowerBound(history.market_days, `${until}~`)).slice(-window);
  return days.length ? history.candles.filter(([date]) => date >= days[0] && date <= until).length : 0;
}

/** { code: "short" | "empty" | "thin", text } or null when a backtest can be run. */
export function eligibility({ history, set, settings }) {
  const until = history.halted && history.last_trade < set.until ? history.last_trade : set.until;
  const code = history.candles.length < settings.min_history_days ? "short"
    : !set.bars.length ? "empty"
      : tradedOfLast(history, until, settings.liquidity.window_days) < settings.min_traded_of_60 ? "thin" : null;
  return code && { code, text: REASONS[code] };
}

export { missingHistory } from "./indicators.js";
