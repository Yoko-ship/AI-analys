import React from "react";
import { preview, standing } from "../../../lib/backtest/simulation.js";
import { CompanyLogo } from "../../../shared/CompanyLogo.jsx";
import { amount, money, percent, plain } from "../model/format.js";
import { withShortName } from "../model/names.js";
import { accountOf } from "../model/state.js";
import { useTour } from "../tour/Tour.jsx";
import { Fold } from "../ui/Choice.jsx";
import { Icon } from "../ui/Icon.jsx";
import { useLayers } from "../ui/Layers.jsx";
import { still } from "../ui/motion.js";
import { Sheet } from "../ui/Sheet.jsx";
import { useToast } from "../ui/Toast.jsx";
import { calendarOf } from "./calendar.js";
import { SimProvider, useSim } from "./Context.jsx";
import { Controls } from "./Controls.jsx";
import { SIM_COPY } from "./copy/index.js";
import { DayCard } from "./DayCard.jsx";
import { saidOf } from "./effects.js";
import { End } from "./End.jsx";
import { Goal } from "./Goal.jsx";
import { Plaques } from "./Plaques.jsx";
import { playedOf } from "./played.js";
import { Notes } from "./Notes.jsx";
import { Position } from "./Position.jsx";
import { Question } from "./Question.jsx";
import { Setup } from "./Setup.jsx";
import { SimChart } from "./SimChart.jsx";
import { History, Orders } from "./Tables.jsx";
import { NEW_TICKET, changeTicket, isPriced, orderOf, sentTicket } from "./ticket.js";
import { Send, Ticket, sizeText } from "./Ticket.jsx";
import { Trouble } from "./Trouble.jsx";
import { useFlights } from "./useFlights.js";
import { useGame } from "./useGame.js";
import { useKeys } from "./useKeys.js";
import { useSimTour } from "./useSimTour.js";
import "./sim.css";

const NOTHING = [];
const DOUBLE_MS = 500;
const focusField = (box) => { const field = box?.querySelector("input"); field?.scrollIntoView({ block: "center" }); field?.focus({ preventScroll: true }); };

/** What is played: the share, or that it is kept secret, and today. */
function Head({ goalSlot, drawing, setDrawing }) {
  const { game, sim, calendar, copy, words, lang, securities } = useSim(), { phone, show } = useLayers();
  const { security } = game, listed = securities?.find(({ ticker }) => ticker === security?.ticker), today = sim.bars.at(-1).close;
  return (
    <header className="bt-chart-head sim-head">
      {security ? <><span className="bt-logo"><CompanyLogo logo={listed?.logo} ticker={security.ticker} name="" /></span>
        <div className="bt-chart-name"><h2>{security.ticker}</h2><p title={listed?.fullName}>{listed?.name || withShortName(security).name}</p></div></>
        : <><span className="bt-logo sim-secret"><Icon name="dices" /></span><div className="bt-chart-name"><h2>{words.hiddenName}</h2><p>{words.hiddenNote}</p></div></>}
      <p className="sim-today" data-testid="sim-today"><b>{calendar.name(sim.bars.length - 1)}</b><span>{plain(today, lang, today < 1 ? 4 : 2)} {copy.sum}</span></p>
      <span className="bt-tools-end">
        {phone && <button type="button" className="bt-tool is-iconic" aria-label={words.setup.title} title={words.setup.title} onClick={() => show("setup")} data-testid="sim-open-setup"><Icon name="settings-2" size={17} /></button>}
        <button type="button" className="bt-tool is-iconic" aria-label={copy.draw.aria} title={copy.draw.aria} aria-pressed={drawing} onClick={() => setDrawing(!drawing)} data-testid="sim-draw"><Icon name="pencil" size={17} /></button>
      </span>
      {goalSlot}
    </header>
  );
}

/** Beside the chart on a computer: the ticket, the position, and the share with its account folded away. */
function Panel({ positionRef, opened, setOpened }) {
  const { game, words, lang, account, prefs } = useSim(), t = words.setup;
  const share = (game ? game.security?.ticker : prefs.pick) || t.hiddenShort, open = opened || !game;
  return (
    <aside className="bt-panel sim-panel" aria-label={words.ticket.title}>
      <div className="bt-panel-scroll">
        {game && <><div className="sim-part"><Ticket /></div><div className="sim-part"><Position ref={positionRef} /></div></>}
        <section className={`bt-section ${open ? "is-open" : ""}`}>
          <h2><button type="button" aria-expanded={open} aria-controls="sim-setup" onClick={() => setOpened(!opened)} data-testid="sim-setup-open">
            <Icon name="settings-2" /><b>{t.title}</b><span>{t.summary(share, amount(account.capital, lang))}</span><Icon name="chevron-down" size={16} /></button></h2>
          <Fold open={open} id="sim-setup"><Setup /></Fold>
        </section>
      </div>
    </aside>
  );
}

/** Kept at the bottom of a phone: what is held, the account, and the two orders. */
const PhoneBar = React.forwardRef(function PhoneBar({ openTicket }, ref) {
  const { sim, words, lang } = useSim(), { quantity, over } = sim, { changePct, profitPct } = standing(sim), tone = (value) => (value > 0 ? "is-up" : value < 0 ? "is-down" : "");
  return (
    <div className="bt-phone-bar sim-bar" ref={ref} data-testid="sim-bar">
      <p><b>{quantity ? <>{plain(quantity, lang, 0)} {words.ticket.units.shares} · <em className={tone(profitPct)}>{percent(profitPct, lang)}</em></> : words.position.none}</b>
        <span>{words.position.account} <em className={tone(changePct)}>{percent(changePct, lang)}</em></span></p>
      <button type="button" className="bt-button sim-side is-buy" disabled={over} onClick={() => openTicket("buy")} data-testid="sim-bar-buy">{words.ticket.buy}</button>
      <button type="button" className="bt-button sim-side is-sell" disabled={over || !quantity} onClick={() => openTicket("sell")} data-testid="sim-bar-sell">{words.ticket.sell}</button>
    </div>
  );
});

/**
 * The trading simulation (specification §6д): a share's history a day at a time, the reader
 * trades it through orders. `onRetrySettings` is given when the settings did not load.
 */
export function Simulation({ address, onAddress, settings, onRetrySettings = null, securities, lang }) {
  const copy = SIM_COPY[lang], words = copy.sim, toast = useToast(), { phone, open, show, hide } = useLayers(), { touring } = useTour();
  const { state, session, restart: again, start, choose, asking, stay, later } = useGame({ address, onAddress, settings, lang });
  const told = async (begun) => { if (await begun) toast(words.setup.restarted, { action: copy.undo, onAction: session.back }); };
  const restart = () => told(again());
  const { game, prefs, phase, trouble } = state, sim = game?.sim || null, close = sim?.bars.at(-1).close;
  const calendar = React.useMemo(() => (game ? calendarOf(game, copy, lang) : null), [game, copy, lang]);
  const [ticket, putTicket] = React.useState(NEW_TICKET), [opened, setOpened] = React.useState(false), [drawing, setDrawing] = React.useState(false), [wrong, setWrong] = React.useState(0);
  // Another game is another order: a sale left over has nothing to sell.
  React.useEffect(() => putTicket(NEW_TICKET), [game?.id]);
  const order = React.useMemo(() => (sim ? orderOf(ticket, close) : null), [sim, ticket, close]);
  const figures = React.useMemo(() => (sim ? preview(sim, order) : null), [sim, order]);
  const account = settings ? accountOf(address, settings) : address.account;
  const onWrong = React.useCallback((is) => setWrong((count) => count + (is ? 1 : -1)), []);
  const amountRef = React.useRef(null), goalRef = React.useRef(null), positionRef = React.useRef(null), barRef = React.useRef(null), goalWidget = React.useRef(null), endRef = React.useRef(null), spotRef = React.useRef(null);

  const setTicket = (change) => putTicket((now) => changeTicket(now, change, figures));
  const sentLast = React.useRef({ at: -Infinity });
  const send = () => {
    // The second half of a double press is not another order.
    const what = `${sim?.day} ${order?.side} ${order?.type}`, at = performance.now();
    if ((sentLast.current.what === what && at - sentLast.current.at < DOUBLE_MS) || !sim || wrong || figures.error || !session.place(order)) return;
    sentLast.current = { what, at };
    const { side, type } = order;
    toast(figures.met ? words.sent.met(words.ticket.types[type]) : isPriced(type) ? words.sent.priced(words.ticket.types[type], plain(order.price, lang, order.price < 1 ? 4 : 2)) : type === "rsi" ? words.sent.rsi(side, order.above, plain(order.rsi, lang)) : words.sent.market(side, sizeText(ticket, figures, words, lang)));
    putTicket(sentTicket);
    if (phone) hide();
    // The keys of the time work again at once.
    else if (document.activeElement?.matches("input")) document.activeElement.blur();
  };
  const quickSell = (pct) => { if (session.place({ ...orderOf(NEW_TICKET, close), side: "sell", amount: pct, bracket: null })) toast(sim.orders.some(({ side, type }) => side === "buy" && type === "market") ? `${words.sent.quick(pct)}. ${words.sent.buying}` : words.sent.quick(pct)); };
  const withdraw = ({ id, pair }) => {
    const both = pair && sim.orders.filter((one) => one.pair === pair).length > 1;
    if (session.cancel(id)) toast(both ? words.sent.cancelledPair : words.sent.cancelled);
  };
  const openTicket = (side) => {
    if (ticket.side !== side) setTicket({ side });
    if (phone) { session.pause(); show("ticket"); } else requestAnimationFrame(() => focusField(amountRef.current));
  };
  const openSetup = (ref) => { if (phone) show("setup"); else setOpened(true); setTimeout(() => focusField(ref?.current || document.querySelector(".sim-setup .bt-search")), 60); };
  const startWith = (pick) => { hide(); told(start(pick)); };
  const takeLot = () => (game ? startWith(null) : choose(null));

  const landed = useFlights({ session, spotOf: (price) => spotRef.current?.(price) || null, lang, words,
    targets: { goal: () => goalWidget.current, position: () => (phone ? barRef.current : positionRef.current) },
    unit: { sum: copy.sum, shares: words.ticket.units.shares, dividend: copy.events.dividendLetter }, onGoal: (earned) => toast(words.happened.goal(money(earned, lang))) });
  const say = React.useRef(null);
  say.current = ({ sim: { account: { share } }, effects }) => { const text = saidOf(effects, { copy, lang, participationPct: share * 100 }); if (text) toast(text, { ms: 6000 }); };
  React.useEffect(() => session.onDay((day) => say.current(day)), [session]);
  useKeys({ active: phase === "ready" && !(phone && open) && !touring, onToggle: session.toggle, onNext: session.next, onSide: openTicket });
  useSimTour({ words, onStart: session.pause });
  // The end comes into view once, when the last day has just been played.
  const was = React.useRef(phase);
  React.useEffect(() => {
    if (was.current === "ready" && phase === "over") { hide(); endRef.current?.focus({ preventScroll: true }); endRef.current?.scrollIntoView({ block: "start", behavior: still() ? "auto" : "smooth" }); }
    was.current = phase;
  }, [phase, hide]);

  const value = { state, session, game, sim, calendar, prefs, prefer: session.prefer, address, setAddress: onAddress, account, securities: securities || NOTHING, later, asking: asking && { ...asking, arrived: asking.arrived && phase !== "over" }, played: game ? playedOf(game) : prefs.pick, choose, startWith, stay, restart: () => { hide(); restart(); }, copy, words, lang,
    ticket, order, figures, setTicket, wrong: wrong > 0, onWrong, send, quickSell, withdraw, takeLot, chooseShare: () => openSetup(null), openGoal: () => openSetup(goalRef), amountRef, goalRef };
  const goal = game && <Goal landed={landed} ref={goalWidget} />;
  return (
    <SimProvider value={value}>
      <div className="bt-layout sim" data-testid="bt-sim" data-phase={phase} data-day={sim?.day}>
        {!phone && <Panel positionRef={positionRef} opened={opened} setOpened={setOpened} />}
        <div className="bt-main">
          {game ? (
            <>
              {phase === "over" && <End ref={endRef} />}
              <section className="bt-card bt-chart-card sim-chart-card" aria-label={words.chart.label}>
                {phone && <div className="sim-goal-pin">{goal}</div>}
                <Head goalSlot={phone ? null : goal} drawing={drawing} setDrawing={setDrawing} />
                <Question arrived /><Notes /><Trouble />
                {/* Over the chart: in sight as soon as the page opens, and with the goal while days are played. */}
                <Controls />
                <SimChart key={game.id} drawing={drawing} spotRef={spotRef}><DayCard /></SimChart>
              </section>
              <Plaques />
              {phone && <div className="bt-card sim-part"><Position ref={positionRef} /></div>}
              <Orders /><History />
            </>
          ) : (
            <section className="bt-card">
              {trouble ? <Trouble alone /> : onRetrySettings ? <div className="bt-obstacle" role="alert" data-testid="sim-trouble" data-code="settings"><b>{words.trouble.settings}</b><button type="button" className="bt-button" onClick={onRetrySettings}>{words.end.again}</button></div>
                : <div className="bt-wait" role="status"><i aria-hidden="true" />{copy.loading}</div>}
            </section>
          )}
        </div>
      </div>
      {phone && <>
        {game && <Sheet open={open === "ticket"} name="ticket" title={words.ticket.title} closeLabel={copy.close} onClose={hide} footer={<Send />}><Ticket pinned /></Sheet>}
        <Sheet open={open === "setup"} name="setup" title={words.setup.title} closeLabel={copy.close} onClose={hide}><Setup /></Sheet>
        {game && <PhoneBar ref={barRef} openTicket={openTicket} />}
      </>}
    </SimProvider>
  );
}
