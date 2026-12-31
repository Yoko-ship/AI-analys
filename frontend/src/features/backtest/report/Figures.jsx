import React from "react";
import { useBacktest } from "../Context.jsx";
import { duration, money, percent, plain, share, signedMoney } from "../model/format.js";
import { tone } from "./tone.js";

/** Every figure of the strategy, with that of buying and holding beside it. */
export function Figures() {
  const { state, outcome: { stats, holdStats }, account, copy, lang } = useBacktest();
  const say = copy.figures, alone = state.strategy.hold;
  const two = (value) => (value === Infinity ? "∞" : plain(value, lang)), sum = (value) => `${signedMoney(value, lang)} ${copy.sum}`;
  const pct = (key, digits = 2) => [(one) => percent(one[key], lang, digits), (one) => tone(one[key])], cash = (key) => [(one) => money(one[key], lang)], signed = (key) => [(one) => sum(one[key]), (one) => tone(one[key])], bare = (key) => [(one) => two(one[key])];
  const traded = (write) => [(one) => (one.trades ? write(one) : "—")];
  const groups = [
    [say.returns, [[say.start, ...cash("capital")], [say.end, ...cash("final")], [say.net, ...signed("net")], [say.netPct, ...pct("netPct")], [say.cagr, ...pct("cagr")], [say.grossProfit, ...cash("grossProfit")], [say.grossLoss, ...cash("grossLoss")], [say.profitFactor, ...bare("profitFactor")],
      [say.dividends, ...cash("dividends")], ...(stats.dividendsAccrued > 0 || holdStats.dividendsAccrued > 0 ? [[say.accrued, ...cash("dividendsAccrued")]] : []), [say.tax, (one) => (account.dividendTaxPct == null ? say.noTax : money(one.dividendTax, lang))], [say.fees, ...cash("fees")]]],
    [say.risk, [[say.drawdown, ...pct("maxDrawdownPct")], [say.drawdownSum, ...signed("maxDrawdown")], [say.recovery, ...bare("recovery")], [say.calmar, ...bare("calmar")], [say.sharpe, ...bare("sharpe")], [say.sortino, ...bare("sortino")],
      [say.inMarket, (one) => share(one.exposurePct, lang)], [say.losing, (one) => plain(one.losingStreak, lang, 0)]]],
    [say.trades, [[say.count, (one) => plain(one.trades, lang, 0)], [say.won, ...traded((one) => `${one.wins} · ${share(one.winRate, lang, 1)}`)], [say.average, ...pct("averagePct")], [say.averageSum, ...signed("average")], [say.averageWin, ...signed("averageWin")], [say.averageLoss, ...signed("averageLoss")],
      [say.ratio, (one) => (one.payoff ? two(one.payoff) : "—")], [say.bestWorst, ...traded((one) => `${percent(one.best, lang)} / ${percent(one.worst, lang)}`)], [say.duration, ...traded((one) => duration(one.averageSeconds, lang))]]],
  ];
  return (
    <div className="bt-figures" data-testid="bt-figures">
      {groups.map(([name, rows]) => (
        <table key={name}><caption>{name}</caption>
          <thead><tr><td />{alone ? <th scope="col">{copy.kpi.hold}</th> : <><th scope="col">{copy.section.strategy}</th><th scope="col">{copy.kpi.hold}</th></>}</tr></thead>
          <tbody>{rows.map(([label, write, colour = () => ""]) => <tr key={label}><th scope="row">{label}</th><td className={colour(stats)}>{write(stats)}</td>{!alone && <td className={colour(holdStats)}>{write(holdStats)}</td>}</tr>)}</tbody></table>
      ))}
    </div>
  );
}
