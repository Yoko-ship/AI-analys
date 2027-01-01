import React from "react";
import { preview } from "../../../lib/backtest/simulation.js";
import { money, plain } from "../model/format.js";
import { accountOf } from "../model/state.js";
import { useTour } from "../tour/Tour.jsx";
import { Divider, usePanelHeight } from "../ui/Divider.jsx";
import { useLayers } from "../ui/Layers.jsx";
import { still } from "../ui/motion.js";
import { Tabs } from "../ui/Tabs.jsx";
import { useToast } from "../ui/Toast.jsx";
import { Account } from "./Account.jsx";
import { calendarOf } from "./calendar.js";
import { SimProvider, useSim } from "./Context.jsx";
import { SIM_COPY } from "./copy/index.js";
import { DayCard } from "./DayCard.jsx";
import { saidOf } from "./effects.js";
import { historyRows } from "./historyRows.js";
import { playedOf } from "./played.js";
import { Notes } from "./Notes.jsx";
import { Order, sizeText } from "./Order.jsx";
import { Question } from "./Question.jsx";
import { Shares } from "./Shares.jsx";
import { SimChart } from "./SimChart.jsx";
import { SimTop } from "./SimTop.jsx";
import { History, Orders } from "./Tables.jsx";
import { NEW_TICKET, changeTicket, isPriced, orderOf, sentTicket } from "./ticket.js";
import { Trouble } from "./Trouble.jsx";
import { useFlights } from "./useFlights.js";
import { useGame } from "./useGame.js";
import { useKeys } from "./useKeys.js";
import { useSimTour } from "./useSimTour.js";
import "./sim.css";

const NOTHING = [];
const DOUBLE_MS = 500, UNDO_MS = 7000;
const focusField = (box) => { const field = box?.querySelector("input"); field?.scrollIntoView({ block: "center" }); field?.focus({ preventScroll: true }); };

const REPORT = { min: 200, max: 530, first: 300 };
// The tabs, the figures, the position and the legend stand over the account's line.
const LEAST = 130, BESIDE = 212;
const TABS = [{ id: "account", icon: "wallet", Body: Account }, { id: "orders", icon: "list-checks", Body: Orders }, { id: "trades", icon: "arrow-left-right", Body: History }];

/** Under the chart: the account, the orders that wait and what was done. */
function Report({ tab, setTab, height }) {
  const { sim, words } = useSim(), { phone } = useLayers(), t = words.tabs, waiting = sim.orders.length;
  const done = React.useMemo(() => historyRows(sim.trades).length, [sim.trades]);
  const tabs = React.useMemo(() => TABS.map(({ id, icon }) => ({ id, icon, label: t[id], count: { orders: waiting, trades: done }[id] || 0 })), [t, waiting, done]);
  const { Body } = TABS.find(({ id }) => id === tab);
  return (
    <section className={`bt-card bt-report ${phone ? "is-page" : ""}`} aria-label={t.label} style={phone ? undefined : { height: `${height}px` }}>
      <div className="bt-report-head"><Tabs tabs={tabs} tab={tab} onTab={setTab} label={t.label} name="sim" /></div>
      <div className="bt-tabpanel" id="sim-tabpanel" role="tabpanel" aria-labelledby={`sim-tab-${tab}`} key={tab}><Body /></div>
    </section>
  );
}

/**
 * The trading simulation (specification §6д): a share's history a day at a time, the reader
 * trades it through orders. `onRetrySettings` is given when the settings did not load.
 */
export function Simulation({ address, onAddress, settings, onRetrySettings = null, securities, lang, nav }) {
  const copy = SIM_COPY[lang], words = copy.sim, toast = useToast(), { phone, open, show, hide } = useLayers(), { touring } = useTour();
  const { state, session, restart: again, start, renew: anew, choose, asking, stay } = useGame({ address, onAddress, settings, lang });
  /** `begun` comes to true, or to what takes the new game back, when another was put away for it. */
  const told = async (begun) => { const back = await begun; if (back) toast(words.setup.restarted, { action: copy.undo, onAction: back === true ? session.back : back, ms: UNDO_MS }); };
  const restart = () => { hide(); told(again()); }, renew = (terms) => { hide(); told(anew(terms)); };
  const { game, prefs, phase, trouble } = state, sim = game?.sim || null, close = sim?.bars.at(-1).close;
  const calendar = React.useMemo(() => (game ? calendarOf(game, copy, lang) : null), [game, copy, lang]);
  const [ticket, putTicket] = React.useState(NEW_TICKET), [tab, setTab] = React.useState("account"), [seen, setSeen] = React.useState(null), [drawing, setDrawing] = React.useState(false), [faults, setFaults] = React.useState({});
  // Another game is another order: a sale left over has nothing to sell.
  React.useEffect(() => { putTicket(NEW_TICKET); setSeen(null); }, [game?.id]);
  const [height, setHeight] = usePanelHeight("uz_backtest_sim_height", REPORT);
  const order = React.useMemo(() => (sim ? orderOf(ticket, close) : null), [sim, ticket, close]);
  const figures = React.useMemo(() => (sim ? preview(sim, order) : null), [sim, order]);
  const account = settings ? accountOf(address, settings) : address.account;
  /** What is wrong by field: its own words, or true where the field says it itself. */
  const onWrong = React.useCallback((field, why) => setFaults((all) => ({ ...all, [field]: why })), []);
  const all = Object.values(faults), wrong = all.find((why) => typeof why === "string") || all.some(Boolean);
  const amountRef = React.useRef(null), goalRef = React.useRef(null), positionRef = React.useRef(null), searchRef = React.useRef(null), chartRef = React.useRef(null), goalWidget = React.useRef(null), endRef = React.useRef(null), spotRef = React.useRef(null);

  const setTicket = (change) => putTicket((now) => changeTicket(now, change, figures));
  const sentLast = React.useRef({ at: -Infinity });
  const send = () => {
    // The second half of a double press is not another order.
    const what = `${sim?.day} ${order?.side} ${order?.type}`, at = performance.now();
    if ((sentLast.current.what === what && at - sentLast.current.at < DOUBLE_MS) || !sim || wrong || figures.error || !session.place(order)) return;
    sentLast.current = { what, at };
    const { side, type } = order, slow = figures.days > 1;
    toast(figures.met ? words.sent.met(words.ticket.types[type], slow) : isPriced(type) ? words.sent.priced(words.ticket.types[type], plain(order.price, lang, order.price < 1 ? 4 : 2)) : type === "rsi" ? words.sent.rsi(side, order.above, plain(order.rsi, lang)) : words.sent.market(side, sizeText(ticket, figures, words, lang), slow));
    putTicket(sentTicket);
    // The keys of the time work again at once.
    if (document.activeElement?.matches("input")) document.activeElement.blur();
  };
  const quickSell = (pct) => {
    const ticket = { ...orderOf(NEW_TICKET, close), side: "sell", amount: pct, bracket: null }, { error, days } = preview(sim, ticket), said = words.sent.quick(pct, days > 1);
    if (error) toast(error.text[lang]);
    else if (session.place(ticket)) toast(sim.orders.some(({ side, type }) => side === "buy" && type === "market") ? `${said}. ${words.sent.buying}` : said);
  };
  const withdraw = ({ id, pair }) => {
    const both = pair && sim.orders.filter((one) => one.pair === pair).length > 1;
    if (session.cancel(id)) toast(both ? words.sent.cancelledPair : words.sent.cancelled);
  };
  const openTicket = (side) => {
    if (ticket.side !== side) setTicket({ side });
    requestAnimationFrame(() => focusField(amountRef.current));
  };
  const openGoal = () => { show("setup"); setTimeout(() => focusField(goalRef.current), 60); };
  const chooseShare = () => requestAnimationFrame(() => searchRef.current?.focus());
  const showTrade = (row) => {
    session.pause();
    setSeen({ ...row });
    const { top, bottom } = chartRef.current.getBoundingClientRect();
    if (phone || top < 60 || bottom > innerHeight) chartRef.current.scrollIntoView({ block: "start", behavior: still() ? "auto" : "smooth" });
  };
  const startWith = (pick) => { hide(); told(start(pick)); };
  const takeLot = () => (game ? startWith(null) : choose(null));

  const landed = useFlights({ session, spotOf: (price) => spotRef.current?.(price) || null, lang, words,
    targets: { goal: () => goalWidget.current, position: () => positionRef.current },
    unit: { sum: copy.sum, shares: words.ticket.units.shares, dividend: copy.events.dividendLetter }, onGoal: (earned) => toast(words.happened.goal(money(earned, lang))) });
  const say = React.useRef(null);
  say.current = ({ sim: { account: { share } }, effects }) => { const text = saidOf(effects, { copy, lang, participationPct: share * 100 }); if (text) toast(text, { ms: 6000 }); };
  React.useEffect(() => session.onDay((day) => say.current(day)), [session]);
  useKeys({ active: phase === "ready" && !(phone && open) && !touring, onToggle: session.toggle, onNext: session.next, onSide: openTicket });
  useSimTour({ words, onStart: session.pause, setTab });
  // The end comes into view once, when the last day has just been played.
  const was = React.useRef(phase);
  React.useEffect(() => {
    if (was.current === "ready" && phase === "over") {
      hide();
      setTab("account");
      requestAnimationFrame(() => { endRef.current?.focus({ preventScroll: true }); endRef.current?.scrollIntoView({ block: "nearest", behavior: still() ? "auto" : "smooth" }); });
    }
    was.current = phase;
  }, [phase, hide]);

  const value = { state, session, game, sim, calendar, prefs, prefer: session.prefer, address, setAddress: onAddress, account, securities: securities || NOTHING, asking, played: game ? playedOf(game) : prefs.pick, choose, startWith, stay, restart, renew, copy, words, lang,
    ticket, order, figures, setTicket, wrong, faults, onWrong, send, quickSell, withdraw, takeLot, chooseShare, openGoal, amountRef, goalRef,
    landed, goalWidget, positionRef, endRef, seen, showTrade, height: phone ? 220 : Math.max(LEAST, height - BESIDE) };
  return (
    <SimProvider value={value}>
      <div className="bt-terminal sim" data-testid="bt-sim" data-phase={phase} data-day={sim?.day}>
        <Shares nav={nav} searchRef={searchRef} />
        <SimTop drawing={drawing} setDrawing={setDrawing} />
        {game ? <>
          <section className="bt-card bt-chart-card sim-chart-card" aria-label={words.chart.label} ref={chartRef}>
            <Notes /><Trouble />
            <div className="bt-chart-body"><Question /><SimChart key={game.id} drawing={drawing} spotRef={spotRef}><DayCard /></SimChart></div>
            {!sim.over && <Order />}
          </section>
          {!phone && <Divider height={height} onChange={setHeight} min={REPORT.min} max={REPORT.max} label={words.tabs.divider} />}
          <Report tab={tab} setTab={setTab} height={height} />
        </> : (
          <section className="bt-card">
            {trouble ? <Trouble alone /> : onRetrySettings ? <div className="bt-obstacle" role="alert" data-testid="sim-trouble" data-code="settings"><b>{words.trouble.settings}</b><button type="button" className="bt-button" onClick={onRetrySettings}>{words.end.again}</button></div>
              : <div className="bt-wait" role="status"><i aria-hidden="true" />{copy.loading}</div>}
          </section>
        )}
      </div>
    </SimProvider>
  );
}
