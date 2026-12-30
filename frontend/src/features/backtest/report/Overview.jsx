import React from "react";
import LwCanvas from "../../../charts/LwCanvas.jsx";
import { customFormat } from "../../../charts/lwCore.js";
import { intervalMinutes } from "../../../lib/chartIntervals.js";
import { useBacktest } from "../Context.jsx";
import { Fold, LevelBars } from "../ui/Choice.jsx";
import { Icon } from "../ui/Icon.jsx";
import { amount, chartAxis, dateText, duration, money, percent, plain, result, share, signedMoney, size } from "../model/format.js";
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
      <span>{!stats.trades ? (run.liquidity.wanted > 0 ? say.unfilled : say.none)
        : state.strategy.hold ? <>{say.hold[0]}{figure(stats.netPct)}{say.hold[1]}{figure(stats.maxDrawdownPct)}{say.hold[2]}</>
          : <>{stats.net >= 0 ? <>{say.earned}{figure(stats.netPct)}</> : <>{say.lost}<b className={tone(stats.netPct)}>{size(stats.netPct, lang)}</b></>}{say.trades(stats.trades)}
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
  const { state, outcome: { stats, holdStats, trust }, copy, lang } = useBacktest();
  const level = same(stats.netPct, holdStats.netPct), ahead = stats.netPct > holdStats.netPct;
  const tiles = [
    ["net", copy.kpi.net, result(stats.netPct, lang), tone(stats.net), `${signedMoney(stats.net, lang)} ${copy.sum}`],
    ["hold", copy.kpi.hold, result(holdStats.netPct, lang), tone(holdStats.net), state.strategy.hold ? "" : <span className={level ? "" : ahead ? "is-up" : "is-down"}>{level ? copy.kpi.equal : ahead ? copy.kpi.better : copy.kpi.worse}</span>],
    ["drawdown", copy.kpi.drawdown, percent(stats.maxDrawdownPct, lang), tone(stats.maxDrawdownPct), `${signedMoney(stats.maxDrawdown, lang)} ${copy.sum}`],
    ["trades", copy.kpi.trades, plain(stats.trades, lang, 0), "", stats.trades ? copy.kpi.won(stats.wins, duration(stats.averageSeconds, lang)) : "—"],
  ];
  return <dl className={`bt-tiles ${trust.muted ? "is-muted" : ""}`} data-testid="bt-tiles">
    {tiles.map(([key, name, value, color, more]) => <div key={key} data-tile={key}><dt>{name}</dt><dd><b className={color}>{value}</b><small>{more}</small></dd></div>)}</dl>;
}

const CAPITAL = "#7c6cf0", HOLD = "#8a94a6", FALL = "#ee6a60";

/** Capital with buy and hold beside it, and the drawdown under it on the same axis of time. */
function Capital() {
  const { state, set, outcome: { result: run }, copy, lang } = useBacktest();
  const spec = React.useMemo(() => {
    const line = (values) => set.bars.map((bar, i) => ({ time: bar.time, value: values[i] }));
    const sum = customFormat((value) => amount(value, lang, 2), 1), fall = customFormat((value) => `${plain(value, lang, 1)}%`);
    const quiet = { priceLineVisible: false, crosshairMarkerVisible: false };
    return {
      main: "equity", hourly: Boolean(intervalMinutes(set.interval)), panes: [{ height: 96, title: copy.kpi.drawdownChart }],
      series: [
        { key: "equity", kind: "area", data: line(run.equity), options: { lineColor: CAPITAL, topColor: "rgba(124,108,240,.28)", bottomColor: "rgba(124,108,240,0)", lineWidth: 2, priceFormat: sum, ...quiet } },
        { key: "hold", kind: "line", data: line(run.buyHold.equity), options: { color: HOLD, lineWidth: 1.5, lineStyle: 2, lastValueVisible: false, priceFormat: sum, ...quiet } },
        { key: "drawdown", kind: "area", pane: 1, data: line(run.drawdown), options: { lineColor: FALL, topColor: "rgba(238,106,96,0)", bottomColor: "rgba(238,106,96,.35)", invertFilledArea: true, lineWidth: 1, priceFormat: fall, ...quiet } },
      ],
    };
  }, [set, run, copy, lang]);
  const axis = React.useMemo(() => chartAxis(set.bars.map((bar) => bar.time), lang, { hours: Boolean(intervalMinutes(set.interval)) }), [set, lang]);
  return (
    <figure className="bt-capital">
      <figcaption className="bt-legend"><span><i style={{ background: CAPITAL }} />{copy.kpi.equity}</span><span><i className="is-dashed" />{copy.kpi.hold}</span></figcaption>
      <LwCanvas spec={spec} height={330} lang={lang} axis={axis} viewKey={`${state.ticker}|${set.interval}|${set.period}`} aria-label={copy.kpi.equity} role="img" data-testid="bt-equity" />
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

function Figures() {
  const { outcome: { stats, holdStats }, account, copy, lang } = useBacktest();
  const say = copy.figures, two = (value) => (value === Infinity ? "∞" : plain(value, lang)), sum = (value) => `${signedMoney(value, lang)} ${copy.sum}`;
  const tables = [
    [say.returns, [[say.start, money(stats.capital, lang)], [say.end, money(stats.final, lang)], [say.net, sum(stats.net), tone(stats.net)], [say.netPct, percent(stats.netPct, lang, 2), tone(stats.net)],
      [say.cagr, percent(stats.cagr, lang, 2), tone(stats.cagr)], [say.hold, percent(holdStats.netPct, lang, 2), tone(holdStats.netPct)], [say.grossProfit, money(stats.grossProfit, lang)], [say.grossLoss, money(stats.grossLoss, lang)], [say.profitFactor, two(stats.profitFactor)]]],
    [say.risk, [[say.drawdown, percent(stats.maxDrawdownPct, lang, 2), tone(stats.maxDrawdownPct)], [say.drawdownSum, sum(stats.maxDrawdown), tone(stats.maxDrawdown)], [say.recovery, two(stats.recovery)], [say.calmar, two(stats.calmar)],
      [say.sharpe, two(stats.sharpe)], [say.sortino, two(stats.sortino)], [say.inMarket, share(stats.exposurePct, lang)], [say.losing, plain(stats.losingStreak, lang, 0)]]],
    [say.trades, [[say.count, plain(stats.trades, lang, 0)], [say.won, stats.trades ? `${stats.wins} · ${share(stats.winRate, lang, 1)}` : "—"], [say.average, percent(stats.averagePct, lang, 2), tone(stats.averagePct)], [say.averageSum, sum(stats.average), tone(stats.average)],
      [say.averageWin, sum(stats.averageWin), tone(stats.averageWin)], [say.averageLoss, sum(stats.averageLoss), tone(stats.averageLoss)], [say.ratio, stats.payoff ? two(stats.payoff) : "—"],
      [say.bestWorst, stats.trades ? `${percent(stats.best, lang)} / ${percent(stats.worst, lang)}` : "—"], [say.duration, stats.trades ? duration(stats.averageSeconds, lang) : "—"]]],
    [say.costs, [[say.fees, money(stats.fees, lang)], [say.dividends, money(stats.dividends, lang)], ...(stats.dividendsAccrued > 0 ? [[say.accrued, money(stats.dividendsAccrued, lang)]] : []),
      [say.tax, account.dividendTaxPct == null ? say.noTax : money(stats.dividendTax, lang)]]],
  ];
  return (
    <div className="bt-figures" data-testid="bt-figures">
      {tables.map(([name, rows]) => <table key={name}><caption>{name}</caption><tbody>{rows.map(([label, value, color]) => <tr key={label}><th scope="row">{label}</th><td className={color}>{value}</td></tr>)}</tbody></table>)}
    </div>
  );
}

export function Overview() {
  const { copy, account } = useBacktest();
  const [all, setAll] = React.useState(false);
  return (
    <>
      <div data-tour="verdict"><Verdict /><Trust /></div>
      <Tiles />
      <Capital />
      <Insights />
      <button type="button" className="bt-more" aria-expanded={all} aria-controls="bt-all-figures" onClick={() => setAll(!all)}><Icon name="gauge" size={17} />{all ? copy.figures.close : copy.figures.open}<Icon name="chevron-down" size={16} /></button>
      <Fold open={all} id="bt-all-figures"><Figures /></Fold>
      {account.dividends && account.dividendTaxPct == null && <p className="bt-hint bt-tax" data-testid="bt-tax-note">{copy.note.noTax}</p>}
    </>
  );
}
