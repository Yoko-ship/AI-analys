import React from "react";
import { rsiMet } from "../../../lib/backtest/simulation.js";
import { daysToSellText } from "../../../lib/backtest/liquidity.js";
import { money, percent, plain } from "../model/format.js";
import { Fold, Segmented } from "../ui/Choice.jsx";
import { Icon } from "../ui/Icon.jsx";
import { NumberField } from "../ui/NumberField.jsx";
import { useSim } from "./Context.jsx";
import { QUICK, TYPES, UNITS, isPriced } from "./ticket.js";

export const FORM = "sim-ticket-form";
const TYPE_ICONS = { market: "zap", limit: "target", stop: "shield", rsi: "activity" };
const signed = (value, lang) => `${value > 0 ? "+" : ""}${money(value, lang)}`;
/** How much an order is for, as it was asked: only a number of shares is known before the day opens. */
export function sizeText({ side, unit, amount }, { quantity, free }, words, lang) {
  const { size } = words.ticket;
  return unit === "shares" ? size.shares(plain(quantity, lang, 0)) : unit === "sum" ? size.sum(plain(side === "buy" ? Math.min(amount, free) : amount, lang, 0)) : size.pct[side](plain(Math.min(amount, 100), lang));
}
const toneOf = (value) => (value > 0 ? "is-up" : value < 0 ? "is-down" : "");

function Price() {
  const { ticket, order, figures, setTicket, onWrong, sim, words, lang } = useSim(), t = words.ticket;
  const id = React.useId(), { side, type } = ticket, { close } = sim.bars.at(-1);
  return (
    <div className="sim-field">
      <label htmlFor={id}>{t.price[type][side]}</label>
      <NumberField id={id} className="is-wide" value={order.price} onChange={(price) => setTicket({ price })} optional grouped min={0} max={1e12} lang={lang} suffix={t.units.sum} onWrong={onWrong} data-testid="sim-price" aria-describedby={`${id}-note`} />
      <p className="bt-hint" id={`${id}-note`} data-testid="sim-price-note">{order.price > 0 ? `${t.toNow(percent((order.price / close - 1) * 100, lang))} · ` : ""}{figures.met ? t.met : t.waits[type][side]}</p>
    </div>
  );
}

function Rsi() {
  const { ticket, order, setTicket, onWrong, sim, words, lang } = useSim(), t = words.ticket;
  const { above, rsi: level } = order, now = sim.rsi, kept = Math.max(0, Math.min(100, level || 0));
  const id = React.useId();
  return (
    <div className="sim-field">
      <span className="sim-label" id={id}>{t.rsiWhen}</span>
      <div className="sim-rsi">
        <Segmented value={above ? "above" : "below"} label={t.rsiWhen} onChange={(key) => setTicket({ above: key === "above" })} options={[{ key: "above", label: t.above }, { key: "below", label: t.below }]} />
        <NumberField value={level} onChange={(rsi) => setTicket({ rsi })} optional min={1} max={99} lang={lang} onWrong={onWrong} data-testid="sim-rsi" aria-labelledby={id} />
      </div>
      <div className={`sim-scale is-${ticket.side}`} aria-hidden="true" data-testid="sim-scale">
        <b style={above ? { left: `${kept}%`, right: 0 } : { left: 0, right: `${100 - kept}%` }} />{now != null && <i style={{ left: `${now}%` }} />}
        <span>0</span><span>50</span><span>100</span>
      </div>
      <p className="bt-hint" data-testid="sim-rsi-note">{now == null ? t.rsiUnknown : <>{t.rsiNow} <b>{plain(now, lang, 0)}</b>. {rsiMet(order, now) ? t.rsiMet : t.rsiRule}</>}</p>
      {sim.bars.at(-1).level === 1 && <p className="bt-warn"><Icon name="triangle-alert" size={14} />{t.rsiThin}</p>}
    </div>
  );
}

function Amount() {
  const { ticket, setTicket, onWrong, words, lang, amountRef } = useSim(), t = words.ticket;
  const id = React.useId(), { unit, amount } = ticket;
  return (
    <div className="sim-field" data-tour="sim-amount">
      <label htmlFor={id}>{t.amount}</label>
      <div className="sim-amount" ref={amountRef}>
        <NumberField key={unit} id={id} value={amount} onChange={(next) => setTicket({ amount: next })} optional grouped={unit !== "pct"} whole={unit === "shares"} min={0} max={unit === "pct" ? 100 : 1e13} lang={lang} onWrong={onWrong} data-testid="sim-amount" />
        <Segmented value={unit} label={t.unit} onChange={(key) => setTicket({ unit: key })} options={UNITS.map((key) => ({ key, label: t.units[key] }))} />
      </div>
      <div className="sim-quick" role="group" aria-label={t.quick}>
        {QUICK.map((pct) => <button key={pct} type="button" aria-pressed={unit === "pct" && amount === pct} onClick={() => setTicket({ unit: "pct", amount: pct })}>{pct}%</button>)}
      </div>
    </div>
  );
}

function Bracket() {
  const { ticket, setTicket, onWrong, words, lang } = useSim(), t = words.ticket;
  const id = React.useId();
  const row = (key) => (
    <div className="bt-row is-sub"><label htmlFor={`${id}-${key}`}>{t[key]}</label>
      <NumberField id={`${id}-${key}`} value={ticket[key]} onChange={(value) => setTicket({ [key]: value })} optional min={0} max={key === "stop" ? 99 : 1000} lang={lang} suffix="%" placeholder="—" onWrong={onWrong} data-testid={`sim-${key}`} /></div>
  );
  return (
    <div>
      <div className="bt-row"><label htmlFor={id}>{t.bracket}</label><input id={id} type="checkbox" role="switch" className="bt-switch" checked={ticket.bracket} onChange={(event) => setTicket({ bracket: event.target.checked })} data-testid="sim-bracket" /></div>
      <Fold open={ticket.bracket} id={`${id}-fold`}><div className="sim-bracket">{row("stop")}{row("take")}<p className="bt-hint">{t.bracketHint(ticket.stop > 0, ticket.take > 0)}</p></div></Fold>
    </div>
  );
}

/** What the order will do, before it is sent. */
function Figures() {
  const { ticket, figures, sim, words, lang } = useSim(), t = words.ticket.row, { side, type } = ticket;
  const { price, quantity, gross, fee, days } = figures, whole = (value) => plain(value, lang, 0);
  const row = (name, value, tone = "", strong = false) => <div className={strong ? "is-total" : ""}><dt>{name}</dt><dd className={tone}>{value}</dd></div>;
  return (
    <dl className="sim-figures" data-testid="sim-figures">
      {row(type === "market" || figures.met ? t.atOpen : figures.slips ? t.slipped : type === "rsi" ? t.now : t.price, `${plain(price, lang, price < 1 ? 4 : 2)} ${words.ticket.units.sum}`)}
      {row(t.quantity, `${side === "buy" && ticket.unit !== "shares" && quantity ? "≈ " : ""}${whole(quantity)} ${words.ticket.units.shares}${side === "sell" && sim.quantity ? words.ticket.of(whole(sim.quantity)) : ""}`)}
      {row(t.gross, money(gross, lang))}{row(t.fee, money(fee, lang))}
      {days != null && row(t.days, daysToSellText(days, lang), days > 5 ? "is-warn" : "")}
      {side === "buy" ? <>{figures.waiting > 0 && row(t.waiting, money(figures.waiting, lang))}{row(t.spend, money(figures.spend, lang), "", true)}{row(t.left, money(figures.cashAfter, lang))}</>
        : <>{row(t.receive, money(figures.receive, lang), "", true)}
          {row(t.fix, quantity ? `${signed(figures.pnl, lang)} · ${percent(figures.pnlPct, lang)}` : "—", quantity ? toneOf(figures.pnl) : "")}{row(t.rest, `${whole(figures.left)} ${words.ticket.units.shares}`)}</>}
    </dl>
  );
}

/** The button says what it will do, and what stands under it why it cannot. */
export function Send() {
  const { ticket, order, figures, wrong, words, lang } = useSim(), t = words.ticket, { quantity, error, capped, met } = figures;
  const { side, type } = ticket, kind = type === "market" ? "" : ` · ${type === "rsi" ? t.kind.rsi(order.above, plain(order.rsi, lang)) : t.kind[type]}`;
  // The number of shares comes from the price of the day it fills on, or from what is held then.
  const about = ticket.unit !== "shares" && quantity > 0 && (side === "sell" && ticket.unit === "pct" ? t.aboutHeld : t.about)(plain(quantity, lang, 0), type === "market" || type === "rsi" || met);
  const why = wrong ? t.wrong : error ? error.text[lang] : capped ? t.capped(plain(quantity, lang, 0)) : "", said = why || about;
  return (
    <div className="sim-send">
      <button type="submit" form={FORM} className={`bt-button sim-side is-${side}`} disabled={Boolean(wrong || error)} aria-describedby={said ? `${FORM}-why` : undefined} data-testid="sim-send">
        <Icon name={side === "buy" ? "circle-plus" : "circle-minus"} />{error ? t[side] : `${t.send(side, sizeText(ticket, figures, words, lang))}${kind}`}</button>
      <p className={`sim-why ${why ? "" : "is-note"}`} id={`${FORM}-why`} role="status" data-testid="sim-why">{said}</p>
    </div>
  );
}

/** The order (§6д). Enter in any of its fields sends it. */
export function Ticket({ pinned = false }) {
  const { ticket, setTicket, send, words } = useSim(), t = words.ticket, { side, type } = ticket;
  return (
    <form id={FORM} className="sim-ticket" aria-label={t.title} noValidate onSubmit={(event) => { event.preventDefault(); send(); }} data-tour="sim-ticket">
      <div className="sim-sides" role="group" aria-label={t.side}>
        {["buy", "sell"].map((key) => <button key={key} type="button" className={`is-${key}`} aria-pressed={side === key} data-value={key} onClick={() => setTicket({ side: key })}>{t[key]}</button>)}
      </div>
      <div className="sim-field" data-tour="sim-type"><span className="sim-label">{t.type}</span>
        <Segmented className="sim-types" value={type} label={t.type} onChange={(key) => setTicket({ type: key })} options={TYPES.map((key) => ({ key, label: t.types[key], icon: TYPE_ICONS[key] }))} /></div>
      {isPriced(type) && <Price key={`${side}:${type}`} />}
      {type === "rsi" && <Rsi key={side} />}
      <Amount />
      {side === "buy" && <Bracket />}
      <Figures />
      {!pinned && <Send />}
    </form>
  );
}
