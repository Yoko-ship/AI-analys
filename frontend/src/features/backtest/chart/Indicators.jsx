import React from "react";
import { useBacktest } from "../Context.jsx";
import { Icon } from "../ui/Icon.jsx";
import { Popup } from "../ui/Layers.jsx";
import { SHOWN } from "../model/state.js";
import { lockedBy, shownNow } from "./shown.js";

export function Indicators() {
  const { state, act, copy } = useBacktest();
  const locked = lockedBy(state.strategy), shown = shownNow(state);
  return (
    <Popup name="indicators" title={copy.indicators.title} closeLabel={copy.close}
      button={<button className="bt-tool" data-testid="bt-indicators"><Icon name="activity" size={17} /><span>{copy.indicators.title}</span><b className="bt-count">{shown.length}</b><Icon name="chevron-down" size={14} /></button>}>
      <div className="bt-indicators" role="group" aria-label={copy.indicators.list} data-tour="indicators">
        {SHOWN.map((key) => (
          <button key={key} type="button" data-indicator={key} aria-pressed={shown.includes(key)} aria-disabled={locked.has(key) || undefined}
            onClick={() => { if (!locked.has(key)) act({ type: "shown", key }); }}>
            <span>{copy.indicators[key]}</span>{locked.has(key) ? <small>{copy.indicators.inRules}</small> : shown.includes(key) && <Icon name="check" size={15} />}</button>
        ))}
      </div>
    </Popup>
  );
}
