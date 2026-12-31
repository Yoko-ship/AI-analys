import React from "react";
import { money, percent, plain, signedMoney } from "../model/format.js";
import { tone } from "../report/tone.js";
import { Icon } from "../ui/Icon.jsx";
import { useSim } from "./Context.jsx";
import { historyRows } from "./historyRows.js";

const NUMBERS_FROM = 2;
// On a phone this column is a line of the one beside it.
const FOLDED = { "sim-history": 0 };
const priceText = (value, lang) => plain(value, lang, value < 1 ? 4 : 2);

function Table({ id, title, none, head, children, empty }) {
  return (
    <section className="sim-table" aria-label={title}>
      {empty ? <p className="bt-hint">{none}</p> : (
        <div className="bt-scroll" tabIndex={0} role="region" aria-label={title}>
          <table className={`bt-table ${id === "sim-history" ? "is-trades" : ""}`} data-testid={id}><thead><tr>{head.map((name, i) => <th key={name} scope="col" className={`${i < NUMBERS_FROM ? "is-text" : ""} ${i === FOLDED[id] ? "sim-wide-only" : ""}`}>{name}</th>)}</tr></thead><tbody>{children}</tbody></table>
        </div>
      )}
    </section>
  );
}

/** The orders that wait: what for, how much of it is done, and why not all. Withdrawing a stop of a pair takes its take away too. */
export function Orders() {
  const { sim, words, lang, withdraw } = useSim(), t = words.orders, { units } = words.ticket;
  const nameOf = ({ type, reason, side }) => (reason === "stop" && side === "sell" ? words.history.stopLoss : reason === "take" ? words.history.reasons.take : t.byPrice[type]);
  const whenOf = ({ type, price, above, rsi, reason, side }) => (type === "rsi" ? <>{t.rsi(above, plain(rsi, lang))}{sim.rsi != null && <small>{t.now(plain(sim.rsi, lang, 0))}</small>}</>
    : price > 0 && type !== "market" ? <>{nameOf({ type, reason, side })} {priceText(price, lang)}</> : t.atOpen);
  const sizeOf = ({ unit, amount, side }) => (unit === "shares" ? `${plain(amount, lang, 0)} ${units.shares}` : unit === "sum" ? money(amount, lang) : `${plain(amount, lang)}% ${side === "buy" ? t.ofMoney : t.ofPosition}`);
  const doneOf = ({ id, rest, side }) => {
    const done = sim.trades.reduce((sum, trade) => (trade.order === id && trade.side === side ? sum + trade.quantity : sum), 0);
    return rest == null ? null : { done, of: done + rest };
  };
  return (
    <Table id="sim-orders" title={t.title} none={t.none} empty={!sim.orders.length} head={[...t.head, ""]}>
      {sim.orders.map((order) => {
        const part = doneOf(order);
        return (
          <tr key={order.id} data-order={order.type}>
            <td><b className={order.side === "buy" ? "is-up" : "is-down"}>{t[order.side]}</b>{order.bracket && <small>{t.withBracket}</small>}</td>
            <td className="is-text">{whenOf(order)}</td>
            <td>{part ? <>{t.filled(plain(part.done, lang, 0), plain(part.of, lang, 0))}<span className="sim-done" aria-hidden="true"><i style={{ width: `${(part.done / part.of) * 100}%` }} /></span></> : sizeOf(order)}</td>
            <td className="sim-state">{part && order.type === "market" ? t.states.room(plain(sim.account.share * 100, lang)) : order.type === "market" ? t.states.open : t.states.price}</td>
            <td><button type="button" className="bt-link is-danger" aria-label={`${t.action}: ${t[order.side]}`} onClick={() => withdraw(order)}><span>{t.action}</span><Icon name="x" size={16} /></button></td>
          </tr>
        );
      })}
    </Table>
  );
}

/** What was done, one row an order, the newest first; a sale by RSI says where the price went after it. A press shows it on the chart. */
export function History() {
  const { sim, calendar, copy, words, lang, seen, showTrade } = useSim(), t = words.history, { close } = sim.bars.at(-1);
  const rows = React.useMemo(() => historyRows(sim.trades), [sim.trades]);
  return (
    <Table id="sim-history" title={t.title} none={t.none} empty={!rows.length} head={t.head}>
      {rows.map(({ key, day, days, side, reason, part, quantity, price, pnl, pnlPct }) => (
        <tr key={key} data-side={side} tabIndex={0} title={t.show} aria-selected={seen?.key === key} onClick={() => showTrade({ key, from: day - days + 1, to: day })}
          onKeyDown={(event) => { if (event.key !== "Enter" && event.key !== " ") return; event.preventDefault(); showTrade({ key, from: day - days + 1, to: day }); }}>
          <td className="sim-wide-only">{calendar.name(sim.start + day)}</td>
          <td className="is-text"><b className={side === "sell" ? "is-down" : "is-up"}>{side === "sell" && part ? t.part : t[side]}</b>
            {side !== "dividend" && <small>{t.reasons[reason]}{side === "sell" && reason === "rsi" && ` · ${t.since(percent((close / price - 1) * 100, lang))}`}{days > 1 && ` · ${t.took(days)}`}</small>}<small className="sim-phone-only">{calendar.name(sim.start + day)}</small></td>
          <td>{plain(quantity, lang, 0)}</td><td>{priceText(price, lang)}</td>
          <td className={tone(pnl)}>{pnl == null ? "—" : <>{signedMoney(pnl, lang)} {copy.sum}{side === "sell" && <small className={tone(pnlPct)}>{percent(pnlPct, lang)}</small>}</>}</td>
        </tr>
      ))}
    </Table>
  );
}
