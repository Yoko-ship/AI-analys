import React from "react";
import { csvText, saveCsv } from "../../../lib/csv.js";
import { intervalMinutes } from "../../../lib/chartIntervals.js";
import { useBacktest } from "../Context.jsx";
import { Icon } from "../ui/Icon.jsx";
import { dateText, duration, percent, plain, signedMoney } from "../model/format.js";
import { tone } from "./tone.js";
import { tradeRows } from "./tradeRows.js";

const REASON = 5;                     // the one column of words
export function Trades() {
  const { state, outcome: { result: { trades } }, copy, lang } = useBacktest();
  const minutes = Boolean(intervalMinutes(state.interval)), day = (time) => dateText(time, lang, { hours: minutes });
  const price = (value) => plain(value, lang, value < 1 ? 4 : 2);
  if (!trades.length) return <p className="bt-empty">{copy.trades.none}</p>;
  return (
    <>
      <div className="bt-scroll" tabIndex={0} role="region" aria-label={copy.report.trades}>
        <table className="bt-table" data-testid="bt-trades">
          <thead><tr>{copy.trades.head.map((name, i) => <th key={i} scope="col" className={i === REASON ? "is-text" : ""}>{name}</th>)}</tr></thead>
          <tbody>{[...trades].reverse().map((trade) => (
            <tr key={trade.n}>
              <td>{trade.n}</td><td>{day(trade.entryTime)}</td><td>{price(trade.entryPrice)}</td><td>{day(trade.exitTime)}</td><td>{price(trade.exitPrice)}</td>
              <td className="is-text">{trade.part && <span className="bt-tag">{copy.trades.part}</span>} {copy.trades.reasons[trade.reason]}</td><td>{plain(trade.quantity, lang, 0)}</td>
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
