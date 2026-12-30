import React from "react";
import { daysToSell, daysToSellText, levelAt } from "../../../lib/backtest/liquidity.js";
import { useBacktest } from "../Context.jsx";
import { LevelBars } from "../ui/Choice.jsx";
import { Popup } from "../ui/Layers.jsx";
import { amount, plain } from "../model/format.js";
import { numberText } from "../ui/numberText.js";

/** How easily the security trades today, and how long the reader's own sum would take to sell. */
export function Liquidity() {
  const { history, settings, account, copy, lang } = useBacktest();
  const now = levelAt(history, null, settings);
  const sum = (account.capital * account.sizePct) / 100;
  const days = daysToSell({ amount: sum, turnover: now.turnover, participationPct: account.participationPct });
  const level = copy.level[now.level];
  const row = (name, value, at) => <li><span>{name}</span><b>{value}</b>{at != null && <><LevelBars level={at} /><span className="bt-sr">{copy.level[at]}</span></>}</li>;
  return (
    <Popup name="liquidity" title={copy.liquidity.title} closeLabel={copy.close} className="bt-liquidity"
      button={<button className="bt-level-button" data-testid="bt-level" aria-label={copy.liquidity.more(level)}><LevelBars level={now.level} /><span>{level}</span></button>}>
      <p className="bt-hint"><b className={`bt-level-word is-${now.level}`}>{level}</b>{copy.liquidity.lead(now.days)}</p>
      <ul className="bt-liquidity-rows">
        {row(copy.liquidity.turnover, `${amount(now.turnover, lang)} ${copy.sum}`, now.levels.turnover)}
        {row(copy.liquidity.traded, copy.liquidity.of(now.traded, now.days), now.levels.share)}
        {row(copy.liquidity.trades, now.trades == null ? copy.liquidity.unknown : plain(now.trades, lang, 0), now.levels.trades)}
      </ul>
      <p className="bt-liquidity-sum" data-testid="bt-sell-days"><span>{copy.liquidity.sell(amount(sum, lang))}</span> <b>{daysToSellText(days, lang)}</b> <small>{copy.liquidity.share(numberText(account.participationPct, lang))}</small></p>
    </Popup>
  );
}
