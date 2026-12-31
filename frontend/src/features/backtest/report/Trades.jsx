import React from "react";
import { csvText, saveCsv } from "../../../lib/csv.js";
import { intervalMinutes } from "../../../lib/chartIntervals.js";
import { useBacktest } from "../Context.jsx";
import { Icon } from "../ui/Icon.jsx";
import { dateText, duration, percent, plain, priceText, signedMoney } from "../model/format.js";
import { tone } from "./tone.js";
import { tradeRows } from "./tradeRows.js";

const REASON = 5;                     // the one column of words
export function Trades() {
  const { state, trades, trade: chosen, pickTrade, copy, lang } = useBacktest();
  const body = React.useRef(null);
  // Picked on the chart, its row comes into view within the report; the page stays.
  React.useEffect(() => {
    const row = chosen == null ? null : body.current?.querySelector("[aria-selected=true]"), panel = row?.closest(".bt-tabpanel");
    if (!panel || panel.scrollHeight <= panel.clientHeight) return;
    const at = row.getBoundingClientRect(), seen = panel.getBoundingClientRect(), head = row.closest("table").tHead.offsetHeight;
    if (at.top < seen.top + head) panel.scrollTop -= seen.top + head - at.top; else if (at.bottom > seen.bottom) panel.scrollTop += at.bottom - seen.bottom;
  }, [chosen]);
  const minutes = Boolean(intervalMinutes(state.interval)), day = (time) => dateText(time, lang, { hours: minutes });
  if (!trades.length) return <p className="bt-empty">{copy.trades.none}</p>;
  return (
    <>
      <div className="bt-scroll" tabIndex={0} role="region" aria-label={copy.report.trades}>
        <table className="bt-table is-trades" data-testid="bt-trades">
          <thead><tr>{copy.trades.head.map((name, i) => <th key={i} scope="col" className={i === REASON ? "is-text" : ""}>{name}</th>)}</tr></thead>
          <tbody ref={body}>{trades.map((trade, index) => (
            <tr key={trade.n} data-trade={index + 1} tabIndex={0} aria-selected={index === chosen} onClick={() => pickTrade(index, "table")}
              onKeyDown={(event) => { if (event.key !== "Enter" && event.key !== " ") return; event.preventDefault(); pickTrade(index, "table"); }}>
              <td>{trade.n}</td><td>{day(trade.entryTime)}</td><td>{priceText(trade.entryPrice, lang)}</td><td>{day(trade.exitTime)}</td><td>{priceText(trade.exitPrice, lang)}</td>
              <td className="is-text">{trade.part && <span className="bt-tag">{copy.trades.part}</span>} {copy.trades.reasons[trade.reason]}</td><td>{plain(trade.quantity, lang, 0)}</td>
              <td className={tone(trade.pnl)}>{signedMoney(trade.pnl, lang)}</td><td className={tone(trade.pnlPct)}>{percent(trade.pnlPct, lang)}</td><td>{duration(trade.seconds, lang)}</td>
              <td><span className={tone(trade.worst)}>{percent(trade.worst, lang)}</span> / <span className={tone(trade.best)}>{percent(trade.best, lang)}</span></td>
            </tr>
          )).reverse()}</tbody>
        </table>
      </div>
      <button type="button" className="bt-button" data-testid="bt-csv" onClick={() => saveCsv(`backtest-${state.ticker}-${state.interval}-${state.range ? `${state.range.from}-${state.range.to}` : state.period}`, csvText(tradeRows(trades, copy, minutes), lang))}><Icon name="download" size={16} />{copy.trades.csv}</button>
    </>
  );
}
