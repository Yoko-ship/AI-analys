import React from "react";
import LwCanvas from "../../../charts/LwCanvas.jsx";
import { DOWN, UP, customFormat, toneFill } from "../../../charts/lwCore.js";
import { intervalMinutes } from "../../../lib/chartIntervals.js";
import { useBacktest } from "../Context.jsx";
import { useCursor, useSharedCursor } from "../chart/cursor.js";
import { LevelBars } from "../ui/Choice.jsx";
import { useLayers } from "../ui/Layers.jsx";
import { amount, dateText, duration, percent, plain, result, share, signedMoney, size } from "../model/format.js";
import { tone } from "./tone.js";

const same = (a, b) => Math.abs(a - b) < 0.05;                // what is written alike is not «лучше»

/** What the strategy earned and whether it beats buying and holding, in one sentence. */
function Verdict() {
  const { state, outcome: { result: run, stats, holdStats }, copy, lang } = useBacktest();
  const say = copy.verdict, figure = (value) => <b className={tone(value)}>{result(value, lang)}</b>;
  const ahead = stats.netPct >= holdStats.netPct;
  const mark = !stats.trades ? "" : stats.net > 0 ? (ahead ? "is-good" : "is-fair") : "is-bad";
  return (
    <p className={`bt-verdict ${mark}`} data-testid="bt-verdict"><i aria-hidden="true" />
      <span>{!stats.trades ? (run.liquidity.tooDear ? say.tooDear : run.liquidity.wanted > 0 ? say.unfilled : say.none)
        : state.strategy.hold ? <>{say.hold[0]}{figure(stats.netPct)}{say.hold[1]}{figure(stats.maxDrawdownPct)}{say.hold[2]}</>
          : <>{stats.netPct > -0.005 ? <>{say.earned}{figure(stats.netPct)}</> : <>{say.lost}<b className={tone(stats.netPct)}>{size(stats.netPct, lang)}</b></>}{say.trades(stats.trades)}
            {same(stats.netPct, holdStats.netPct) ? say.equal : ahead ? say.better : say.worse}{figure(holdStats.netPct)}{say.market(plain(stats.exposurePct, lang, 0))}{figure(stats.maxDrawdownPct)}.</>}</span></p>
  );
}

function Trust() {
  const { outcome: { trust }, copy, lang } = useBacktest();
  const why = trust.reasons.map(({ text }) => text[lang]).join("; ");
  return (
    <p className="bt-trust" data-testid="bt-trust" data-level={trust.level}><LevelBars level={trust.level} />
      <span><b>{copy.trust.title}: {copy.trust.levels[trust.level]}.</b> {why ? `${why[0].toUpperCase()}${why.slice(1)}.` : copy.trust.fine}</span></p>
  );
}

function Tiles() {
  const { state, outcome: { stats, holdStats, trust }, copy, lang } = useBacktest(), t = copy.kpi;
  const tiles = [
    ["net", t.net, result(stats.netPct, lang), tone(stats.net), `${signedMoney(stats.net, lang)} ${copy.sum}`],
    ["drawdown", t.drawdown, percent(stats.maxDrawdownPct, lang), tone(stats.maxDrawdownPct), state.strategy.hold ? `${signedMoney(stats.maxDrawdown, lang)} ${copy.sum}` : t.holdFall(percent(holdStats.maxDrawdownPct, lang))],
    ["trades", t.trades, plain(stats.trades, lang, 0), "", stats.trades ? t.lasts(duration(stats.averageSeconds, lang)) : "—"],
    ["won", t.won, stats.trades ? share(stats.winRate, lang) : "—", "", stats.trades ? t.lost(stats.trades - stats.wins) : "—"],
    ["factor", t.factor, !stats.trades ? "—" : stats.profitFactor === Infinity ? "∞" : plain(stats.profitFactor, lang), "", t.factorNote],
    ["average", t.average, stats.trades ? `${signedMoney(stats.average, lang)} ${copy.sum}` : "—", tone(stats.average), stats.trades ? percent(stats.averagePct, lang, 2) : "—"],
  ];
  return <dl className={`bt-tiles is-six ${trust.muted ? "is-muted" : ""}`} data-testid="bt-tiles">
    {tiles.map(([key, name, value, color, more]) => <div key={key} data-tile={key}><dt>{name}</dt><dd><b className={color}>{value}</b><small>{more}</small></dd></div>)}</dl>;
}

// The tabs, the tiles and the legend stand over the capital in the height given to the report.
const LEAST = 170, BESIDE = 168;
const HOLD = "#8a94a6", FALL = "#ee6a60";

/** What the pointer is at, on either chart: the day, the capital and how far it is from the first sum. */
function AtCursor() {
  const { state, set, outcome: { result: run, stats }, cursor, copy, lang } = useBacktest(), { time } = useCursor(cursor);
  const at = time == null ? -1 : set.bars.findIndex((bar) => bar.time === time);
  if (at < 0) return null;
  const value = run.equity[at], change = (value / stats.capital - 1) * 100;
  return <output className="bt-at" data-testid="bt-at">{dateText(time, lang, { hours: Boolean(intervalMinutes(state.interval)) })}  <b>{plain(value, lang, 0)} {copy.sum}</b>  <b className={tone(change)}>{percent(change, lang)}</b></output>;
}

/** Capital over and under the sum it began with, buy and hold beside it, and the drawdown on the same axis of time. */
function Capital() {
  const { state, set, outcome: { result: run, stats }, trades, trade, pickTrade, cursor, holdShown, setHoldShown, expanded, reportHeight, copy, lang } = useBacktest(), { phone } = useLayers();
  const alone = state.strategy.hold, held = holdShown && !alone;
  const spec = React.useMemo(() => {
    const line = (values) => set.bars.map((bar, i) => ({ time: bar.time, value: values[i] }));
    const sum = customFormat((value) => amount(value, lang, 2), 1), fall = customFormat((value) => `${plain(value, lang, 1)}%`);
    const quiet = { priceLineVisible: false, crosshairMarkerVisible: false };
    return {
      main: "equity", hourly: Boolean(intervalMinutes(set.interval)), panes: [{ height: 78, title: copy.kpi.drawdownChart }],
      series: [
        { key: "equity", kind: "baseline", data: line(run.equity), lines: [{ price: stats.capital, lineStyle: 0, color: "rgba(138,148,166,.55)" }],
          options: { baseValue: { type: "price", price: stats.capital }, topLineColor: UP, topFillColor1: toneFill(1, 0.28), topFillColor2: toneFill(1, 0.02), bottomLineColor: DOWN, bottomFillColor1: toneFill(-1, 0.02), bottomFillColor2: toneFill(-1, 0.28), lineWidth: 2, priceFormat: sum, ...quiet } },
        ...(held ? [{ key: "hold", kind: "line", data: line(run.buyHold.equity), options: { color: HOLD, lineWidth: 1.5, lineStyle: 2, lastValueVisible: false, priceFormat: sum, ...quiet } }] : []),
        { key: "drawdown", kind: "area", pane: 1, data: line(run.drawdown), options: { lineColor: FALL, topColor: "rgba(238,106,96,0)", bottomColor: "rgba(238,106,96,.35)", invertFilledArea: true, lineWidth: 1, priceFormat: fall, ...quiet } },
      ],
    };
  }, [set, run, stats.capital, held, copy, lang]);
  const crosshair = React.useRef(null);
  useSharedCursor(cursor, crosshair, "equity");
  const pressed = ({ index }) => {
    const found = trades.findIndex(({ entryIndex, exitIndex }) => index >= entryIndex && index <= exitIndex);
    if (found >= 0 && found !== trade) pickTrade(found, "curve");
  };
  return (
    <figure className="bt-capital">
      <figcaption className="bt-legend"><span><i style={{ background: UP }} />{copy.kpi.equity}</span>
        {!alone && <label><input type="checkbox" checked={holdShown} onChange={(event) => setHoldShown(event.target.checked)} data-testid="bt-hold-shown" /><i className="is-dashed" />{copy.kpi.hold}</label>}<AtCursor /></figcaption>
      <LwCanvas spec={spec} height={phone ? 300 : expanded ? 340 : Math.max(LEAST, reportHeight - BESIDE)} lang={lang} viewKey={`${state.ticker}|${set.interval}|${set.bars[0].time}|${set.bars.length}`} aria-label={copy.kpi.equity} role="img" data-testid="bt-equity"
        cursor={crosshair} onHover={(point) => cursor.set(point ? point.time : null, "equity")} onClick={pressed} />
    </figure>
  );
}

function Insights() {
  const { outcome: { result: { trades }, stats, reaction }, copy, lang, state } = useBacktest();
  const hours = Boolean(intervalMinutes(state.interval)), day = (time) => dateText(time, lang, { hours });
  const best = trades.reduce((top, trade) => (!top || trade.pnlPct > top.pnlPct ? trade : top), null);
  const worst = trades.reduce((low, trade) => (!low || trade.pnlPct < low.pnlPct ? trade : low), null);
  const card = (name, trade) => <div><h3>{name}</h3><p><b className={tone(trade.pnlPct)}>{percent(trade.pnlPct, lang)}</b> · {day(trade.entryTime)} → {day(trade.exitTime)}</p></div>;
  return (
    <div className="bt-insights">
      {best && card(copy.kpi.best, best)}{worst && card(copy.kpi.worst, worst)}
      {best && <div><h3>{copy.kpi.costs}</h3><p>{copy.kpi.fees(plain(stats.fees, lang, 0))} · {stats.dividends ? copy.kpi.received(plain(stats.dividends, lang, 0)) : copy.kpi.noDividends}
        {stats.dividendsAccrued > 0 && <> · {copy.kpi.accrued(plain(stats.dividendsAccrued, lang, 0))}</>}</p></div>}
      <div className="is-wide" data-testid="bt-reaction"><h3>{copy.reaction.title(reaction.count)}</h3>
        <p>{reaction.count ? <>{copy.reaction.before}<b className={tone(reaction.average)}>{percent(reaction.average, lang)}</b>{copy.reaction.after(reaction.positive, reaction.count)}</> : copy.reaction.none}{copy.reaction.hint}</p></div>
    </div>
  );
}

/** The tiles and the capital first: they are what is seen without scrolling. */
export function Overview() {
  const { copy, account } = useBacktest();
  return (
    <>
      <Tiles />
      <Capital />
      <div data-tour="verdict"><Verdict /><Trust /></div>
      <Insights />
      {account.dividends && account.dividendTaxPct == null && <p className="bt-hint bt-tax" data-testid="bt-tax-note">{copy.note.noTax}</p>}
    </>
  );
}
