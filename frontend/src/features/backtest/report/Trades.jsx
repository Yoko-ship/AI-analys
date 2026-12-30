import React from "react";
import { csvText, saveCsv } from "../../../lib/csv.js";
import { intervalMinutes } from "../../../lib/chartIntervals.js";
import { useBacktest } from "../Context.jsx";
import { Icon } from "../ui/Icon.jsx";
import { dateText, duration, percent, plain, signedMoney } from "../model/format.js";
import { tone } from "./Overview.jsx";

const REASON = { signal: "signal", stop: "stop", take: "take", time: "hold", part: "part", end: "end" };
const two = (value) => Number(value.toFixed(2));
const when = (time, minutes) => new Date(time * 1000).toISOString().slice(0, minutes ? 16 : 10).replace("T", " ");

/** The rows of the file: figures as numbers, for the reader's own spreadsheet. */
export const tradeRows = (trades, copy, minutes) => [copy.trades.file, ...trades.map((trade) => [
  trade.n, when(trade.entryTime, minutes), two(trade.entryPrice), when(trade.exitTime, minutes), two(trade.exitPrice), copy.trades.reasons[REASON[trade.reason]], trade.quantity,
  two(trade.pnl), two(trade.pnlPct), Number((trade.seconds / 86400).toFixed(minutes ? 3 : 0)), two(trade.worst), two(trade.best)])];

export function Trades() {
  const { state, outcome: { result: { trades } }, copy, lang } = useBacktest();
  const minutes = Boolean(intervalMinutes(state.interval)), day = (time) => dateText(time, lang, { hours: minutes });
  const price = (value) => plain(value, lang, value < 1 ? 4 : 2);
  if (!trades.length) return <p className="bt-empty">{copy.trades.none}</p>;
  return (
    <>
      <div className="bt-scroll" tabIndex={0} role="region" aria-label={copy.report.trades}>
        <table className="bt-table" data-testid="bt-trades">
          <thead><tr>{copy.trades.head.map((name, i) => <th key={i} scope="col">{name}</th>)}</tr></thead>
          <tbody>{[...trades].reverse().map((trade) => (
            <tr key={trade.n}>
              <td>{trade.n}</td><td>{day(trade.entryTime)}</td><td>{price(trade.entryPrice)}</td><td>{day(trade.exitTime)}</td><td>{price(trade.exitPrice)}</td>
              <td className="is-text">{trade.part && <span className="bt-tag">{copy.trades.part}</span>} {copy.trades.reasons[REASON[trade.reason]]}</td><td>{plain(trade.quantity, lang, 0)}</td>
              <td className={tone(trade.pnl)}>{signedMoney(trade.pnl, lang)}</td><td className={tone(trade.pnlPct)}>{percent(trade.pnlPct, lang)}</td><td>{duration(trade.seconds, lang)}</td>
              <td><span className={tone(trade.worst)}>{percent(trade.worst, lang)}</span> / <span className={tone(trade.best)}>{percent(trade.best, lang)}</span></td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      <button type="button" className="bt-button" data-testid="bt-csv" onClick={() => saveCsv(`backtest-${state.ticker}-${state.interval}-${state.period}`, csvText(tradeRows(trades, copy, minutes), lang))}><Icon name="download" size={16} />{copy.trades.csv}</button>
    </>
  );
}
