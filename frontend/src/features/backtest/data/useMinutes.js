import React from "react";
import { useIntradayBars } from "../../../shared/useIntradayBars.js";
import { intervalMinutes, sessionIsOpen, tashkentDay } from "../../../lib/chartIntervals.js";
import { periodCutoff } from "../../../lib/periods.js";

const SESSION_MINUTES = 360;
// The longest an indicator looks back (SMA of 300) and the sessions in a month.
const WARM_UP = 300, MONTH = 23;

/** The minute candles behind a period and enough before it for the indicators; null by the day and longer. */
export function useMinutes(ticker, interval, period, asOf, range = null) {
  const minutes = intervalMinutes(interval);
  const start = range?.from || null;
  const need = React.useMemo(() => (start ? { sessions: Math.ceil(WARM_UP / (SESSION_MINUTES / (minutes || SESSION_MINUTES))) + 1, from: start } : {
    sessions: Math.ceil(WARM_UP / (SESSION_MINUTES / (minutes || SESSION_MINUTES))) + (period === "1m" ? MONTH : period === "1w" ? 6 : 1),
    from: asOf && period !== "1d" ? periodCutoff(period, asOf) : null,
  }), [minutes, period, asOf, start]);
  const read = useIntradayBars(minutes && asOf ? ticker : null, interval, need);
  const { bars, ready, failed, since, retry } = read;
  const intraday = React.useMemo(() => (minutes && ready && !failed ? {
    points: bars.map(({ turnover, ...bar }) => ({ ...bar, value: turnover })),
    openDay: sessionIsOpen(new Date()) ? tashkentDay(new Date()) : null,
  } : null), [minutes, ready, failed, bars]);
  return { needed: Boolean(minutes), intraday, failed, since, retry };
}
