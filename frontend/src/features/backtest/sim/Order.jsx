import React from "react";
import { AMOUNT_NEEDED, rsiMet } from "../../../lib/backtest/simulation.js";
import { daysToSellText } from "../../../lib/backtest/liquidity.js";
import { money, percent, plain } from "../model/format.js";
import { Segmented } from "../ui/Choice.jsx";
import { Icon } from "../ui/Icon.jsx";
import { NumberField } from "../ui/NumberField.jsx";
import { useSim } from "./Context.jsx";
import { QUICK, TYPES, UNITS, isPriced } from "./ticket.js";

const YEAR = 250;
/** What is wrong with a field, by the code of the refusal: the field is marked, all other reasons are only said. */
const FIELD_OF = { price: "price", rsi: "rsi", amount: "amount", tiny: "amount", spare: "amount", bracket: "bracket" };
const priceOf = (price, lang) => plain(price, lang, price < 1 ? 4 : 2);
/** How much an order is for, as it was asked: only a number of shares is known before the day opens. */
export function sizeText({ side, unit, amount }, { quantity, free }, words, lang) {
  const { size } = words.ticket;
  return unit === "shares" ? size.shares(plain(quantity, lang, 0)) : unit === "sum" ? size.sum(plain(side === "buy" ? Math.min(amount, free) : amount, lang, 0)) : size.pct[side](plain(Math.min(amount, 100), lang));
}
const marked = (on) => (on ? { "aria-invalid": true } : null);

function Price({ bad }) {
  const { ticket, order, setTicket, onWrong, words, lang } = useSim(), t = words.ticket, id = React.useId(), { side, type } = ticket;
  return (
    <div className="sim-field is-price">
      <label htmlFor={id}>{t.price[type][side]}</label>
      <NumberField id={id} value={order.price} onChange={(price) => setTicket({ price })} optional grouped min={0} max={1e12} lang={lang} suffix={t.units.sum} onWrong={(why) => onWrong("price", why)} data-testid="sim-price" aria-describedby="sim-note" {...marked(bad)} />
    </div>
  );
}

function Rsi({ bad }) {
  const { ticket, order, setTicket, onWrong, sim, words, lang } = useSim(), t = words.ticket, id = React.useId();
  const { above, rsi: level } = order, now = sim.rsi, kept = Math.max(0, Math.min(100, level || 0));
  return (
    <div className="sim-field is-rsi">
      <span className="sim-label" id={id}>{t.rsiWhen}</span>
      <div className="sim-rsi">
        <Segmented value={above ? "above" : "below"} label={t.rsiWhen} onChange={(key) => setTicket({ above: key === "above" })} options={[{ key: "below", label: t.below }, { key: "above", label: t.above }]} />
        <NumberField value={level} onChange={(rsi) => setTicket({ rsi })} optional min={1} max={99} lang={lang} onWrong={(why) => onWrong("rsi", why)} data-testid="sim-rsi" aria-labelledby={id} {...marked(bad)} />
        <div className={`sim-scale is-${ticket.side}`} aria-hidden="true" data-testid="sim-scale">
          <b style={above ? { left: `${kept}%`, right: 0 } : { left: 0, right: `${100 - kept}%` }} />{now != null && <i style={{ left: `${now}%` }} />}
          <span>0</span><span>50</span><span>100</span>
        </div>
      </div>
    </div>
  );
}

function Amount({ bad }) {
  const { ticket, setTicket, faults, onWrong, words, lang, amountRef } = useSim(), t = words.ticket, id = React.useId(), { unit, amount } = ticket;
  const sayWrong = (fault) => (fault === "number" || fault === "low" ? AMOUNT_NEEDED[lang] : fault === "high" && unit === "pct" ? t.tooMuch : null);
  return (
    <div className="sim-field is-amount" data-tour="sim-amount">
      <label htmlFor={id}>{t.amount}</label>
      <div className="sim-amount" ref={amountRef}>
        <NumberField key={unit} id={id} value={amount} onChange={(next) => setTicket({ amount: next })} optional grouped={unit !== "pct"} whole={unit === "shares"} min={0} max={unit === "pct" ? 100 : 1e13} lang={lang} onWrong={(why) => onWrong("amount", why)} sayWrong={sayWrong} aria-describedby="sim-why" data-testid="sim-amount" {...marked(bad)} />
        <Segmented value={unit} label={t.unit} onChange={(key) => setTicket({ unit: key })} options={UNITS.map((key) => ({ key, label: t.units[key] }))} />
        <div className="sim-quick" role="group" aria-label={t.quick}>
          {QUICK.map((pct) => <button key={pct} type="button" aria-pressed={unit === "pct" && amount === pct && !faults.amount} onClick={() => setTicket({ unit: "pct", amount: pct })}>{pct}%</button>)}
        </div>
      </div>
    </div>
  );
}

function Bracket({ bad }) {
  const { ticket, setTicket, onWrong, words, lang } = useSim(), t = words.ticket, id = React.useId();
  const field = (key) => (
    <span className="sim-guard"><label htmlFor={`${id}-${key}`}>{t[key]}</label>
      <NumberField id={`${id}-${key}`} value={ticket[key]} onChange={(value) => setTicket({ [key]: value })} optional min={0} max={key === "stop" ? 99 : 1000} lang={lang} suffix="%" placeholder="—" onWrong={(why) => onWrong(key, why)} data-testid={`sim-${key}`} {...marked(bad)} /></span>
  );
  return (
    <div className="sim-bracket">
      <label htmlFor={id}>{t.bracket}</label><input id={id} type="checkbox" role="switch" className="bt-switch" checked={ticket.bracket} onChange={(event) => setTicket({ bracket: event.target.checked })} data-testid="sim-bracket" />
      {ticket.bracket && <>{field("stop")}{field("take")}<small className="bt-hint">{t.bracketHint(ticket.stop > 0, ticket.take > 0)}</small></>}
    </div>
  );
}

/**
 * When the order works: its condition, against today's price or RSI. Of one that cannot be sent only
 * how far the price is; of one that takes more than a day, how long it takes is said beside this.
 */
function When({ sendable, slow }) {
  const { ticket, order, figures, faults, sim, words, lang } = useSim(), t = words.ticket, { side, type } = ticket, said = slow ? { ...t, ...t.slow } : t;
  if (type === "rsi") {
    const now = sim.rsi;
    return <span data-testid="sim-rsi-note">{now == null ? t.rsiUnknown : <>{t.rsiNow} <b>{plain(now, lang, 0)}</b>.{sendable && <> {rsiMet(order, now) ? said.rsiMet : said.rsiRule}</>}</>}{sim.bars.at(-1).level === 1 && <> <span className="is-warn">{t.rsiThin}.</span></>}</span>;
  }
  if (!isPriced(type)) return sendable && !slow ? <span>{t.say.next}</span> : null;
  const away = order.price > 0 && !faults.price && t.toNow(percent((order.price / sim.bars.at(-1).close - 1) * 100, lang));
  return <span data-testid="sim-price-note">{[away, sendable && `${figures.met ? said.met : t.waits[type][side]}.`].filter(Boolean).join(" · ")}</span>;
}

/** What the order will do, in a sentence, before it is sent. Nothing is counted from the number that was in a field before a wrong one. */
function Says() {
  const { ticket, figures, wrong, words, lang } = useSim(), t = words.ticket.say;
  const { price, quantity, fee, days, error } = figures, count = plain(quantity, lang, 0), at = priceOf(price, lang), counted = quantity > 0 && !wrong, sendable = !wrong && !error, slow = days > 1;
  return (
    <p className="sim-says" id="sim-note" data-testid="sim-figures">
      {counted && <span>{ticket.side === "buy" ? (ticket.unit === "shares" ? t.spendExact : t.spend)(money(figures.spend, lang), count, at)
        : <>{t.receive(money(figures.receive, lang), count, at)} <b className={figures.pnl > 0 ? "is-up" : figures.pnl < 0 ? "is-down" : ""}>{(figures.pnl < 0 ? t.loss : t.profit)(money(Math.abs(figures.pnl), lang), percent(figures.pnlPct, lang))}</b></>} {t.fee(money(fee, lang))}</span>} <When sendable={sendable} slow={slow} />
      {sendable && slow && <> <span className={days > 5 ? "is-warn" : ""} data-testid="sim-days">{days > YEAR ? t.year : t.days(daysToSellText(days, lang))}</span></>}
    </p>
  );
}

/** The order under the chart, in one row on a computer (§6д). Enter in any of its fields sends it. */
export function Order() {
  const { ticket, order, figures, wrong, setTicket, send, words, lang } = useSim(), t = words.ticket, { side, type } = ticket, { quantity, error, capped } = figures;
  const bad = error && FIELD_OF[error.code], kind = type === "market" ? "" : ` · ${type === "rsi" ? t.kind.rsi(order.above, plain(order.rsi, lang)) : t.kind[type]}`;
  const why = wrong ? (wrong === true ? t.wrong : wrong) : error ? error.text[lang] : capped ? t.capped(plain(quantity, lang, 0)) : "";
  return (
    <form className="sim-ticket" aria-label={t.title} noValidate onSubmit={(event) => { event.preventDefault(); send(); }} data-tour="sim-ticket" data-testid="sim-ticket">
      <div className="sim-order">
        <div className="sim-sides" role="group" aria-label={t.side}>
          {["buy", "sell"].map((key) => <button key={key} type="button" className={`is-${key}`} aria-pressed={side === key} data-value={key} onClick={() => setTicket({ side: key })}>{t[key]}</button>)}
        </div>
        <div data-tour="sim-type"><Segmented className="sim-types" value={type} label={t.type} onChange={(key) => setTicket({ type: key })} options={TYPES.map((key) => ({ key, label: t.types[key] }))} /></div>
        {isPriced(type) && <Price key={`${side}:${type}`} bad={bad === "price"} />}
        {type === "rsi" && <Rsi key={side} bad={bad === "rsi"} />}
        <Amount bad={bad === "amount"} />
        <button type="submit" className={`bt-button sim-side is-${side}`} disabled={Boolean(wrong || error)} aria-describedby={why ? "sim-why" : undefined} data-testid="sim-send">
          <Icon name={side === "buy" ? "circle-plus" : "circle-minus"} />{wrong || error ? t[side] : `${t.send(side, sizeText(ticket, figures, words, lang))}${kind}`}</button>
      </div>
      <div className="sim-line">
        {side === "buy" && <Bracket bad={bad === "bracket"} />}
        <p className={`sim-why ${bad || wrong ? "is-field" : ""}`} id="sim-why" role="status" data-testid="sim-why" hidden={!why}>{why}</p>
        <Says />
      </div>
    </form>
  );
}
