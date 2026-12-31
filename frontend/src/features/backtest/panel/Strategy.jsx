import React from "react";
import { GROUPS } from "../../../lib/backtest/templates.js";
import { rulesText } from "../../../lib/backtest/indicators.js";
import { useBacktest } from "../Context.jsx";
import { Icon } from "../ui/Icon.jsx";
import { NO_RISK, sameStrategy, template, tradesNothing } from "../model/strategy.js";
import { useLayers } from "../ui/Layers.jsx";
import { MyStrategies } from "./MyStrategies.jsx";

/** When the chosen strategy buys and sells, in words. */
function Description() {
  const { state: { strategy }, copy, lang } = useBacktest();
  if (strategy.hold) return <p className="bt-about">{copy.strategy.hold}</p>;
  return (
    <p className="bt-about" data-testid="bt-about">
      <b>{copy.strategy.buy}</b> {strategy.buy.length ? rulesText(strategy.buy, strategy.buyMode, lang) : copy.strategy.noBuy}.<br />
      <b>{copy.strategy.sell}</b> {strategy.sell.length ? rulesText(strategy.sell, strategy.sellMode, lang) : copy.strategy.noSell}.
    </p>
  );
}

/** A strategy that came with a link and is worth keeping: not a ready one, nor one already kept. */
function SharedOffer() {
  const { state, copy, strategies, byLink, startSaving } = useBacktest();
  const { strategy } = state;
  const plain = state.template && Object.keys(NO_RISK).every((key) => !strategy[key]);
  if (!byLink || plain || tradesNothing(strategy) || strategies.status === "loading" || strategies.list.some((one) => sameStrategy(one.strategy, strategy))) return null;
  return <div className="bt-shared" data-testid="bt-shared"><span>{copy.save.shared}</span><button type="button" className="bt-link is-accent" onClick={startSaving}><Icon name="bookmark" size={15} />{copy.save.keepShared}</button></div>;
}

/** The reader's own strategies and the ready ones by kind, each with a line about it. One chosen closes the list. */
export function Strategy() {
  const { state, act, copy, lang } = useBacktest(), { hide } = useLayers();
  return (
    <div className="bt-strategies" data-tour="strategies">
      <SharedOffer />
      <MyStrategies />
      {!state.template && <p className="bt-own" data-testid="bt-own"><Icon name="list-checks" size={15} />{copy.strategy.ownNote}</p>}
      {GROUPS.map((group) => (
        <div className="bt-group" key={group.id} role="group" aria-label={group.name[lang]}>
          <h3>{group.name[lang]}</h3>
          <div className="bt-templates">
            {group.items.map((id) => (
              <button key={id} type="button" className="bt-template" data-template={id} aria-pressed={state.template === id} title={template(id).name[lang]}
                onClick={() => { act({ type: "template", id }); hide(); }}><Icon name={template(id).icon} /><span><b>{template(id).name[lang]}</b><small>{template(id).line[lang]}</small></span></button>
            ))}
          </div>
        </div>
      ))}
      <Description />
    </div>
  );
}
