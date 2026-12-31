import React from "react";
import { useEscape } from "./ui/escape.js";
import { still } from "./ui/motion.js";

const NO_TRADES = [];

/**
 * The trades of the result and the one the reader looks at, by its place among them:
 * { trades, trade: index | null, pickTrade(index, by), stepTrade(by), wholeTest(), resets }.
 * It goes with the result it is of. `by`: "chart" shows its row, "table" its place on the chart.
 */
export function useTrades({ result, phone, setTab, chartRef }) {
  const [picked, setPicked] = React.useState(null), [resets, setResets] = React.useState(0);
  const trades = result?.trades || NO_TRADES, trade = picked && picked.result === result ? picked.index : null;
  const wholeTest = React.useCallback(() => { setPicked(null); setResets((n) => n + 1); }, []);
  const pickTrade = React.useCallback((index, by) => {
    if (index === trade) { setPicked(null); return; }
    setPicked({ index, result });
    if (by === "chart" && !phone) setTab("trades");
    if (by !== "table" || !chartRef.current) return;
    const { top, bottom } = chartRef.current.getBoundingClientRect();
    if (phone || top < 60 || bottom > innerHeight) chartRef.current.scrollIntoView({ block: "start", behavior: still() ? "auto" : "smooth" });
  }, [trade, result, phone, setTab, chartRef]);
  const stepTrade = React.useCallback((by) => {
    if (trades.length) setPicked({ index: trade == null ? (by > 0 ? 0 : trades.length - 1) : (trade + by + trades.length) % trades.length, result });
  }, [trades, trade, result]);
  useEscape(trade != null, wholeTest);
  return { trades, trade, pickTrade, stepTrade, wholeTest, resets };
}
