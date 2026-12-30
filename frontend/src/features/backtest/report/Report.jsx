import React from "react";
import { useBacktest } from "../Context.jsx";
import { Icon } from "../ui/Icon.jsx";
import { Obstacle } from "./Notes.jsx";
import { Overview } from "./Overview.jsx";
import { Trades } from "./Trades.jsx";
import { Reliability } from "./Reliability.jsx";
import { Compare } from "./Compare.jsx";

const TABS = [
  { id: "overview", icon: "layout-dashboard", Body: Overview }, { id: "trades", icon: "arrow-left-right", Body: Trades },
  { id: "reliability", icon: "shield-check", Body: Reliability }, { id: "compare", icon: "scale", Body: Compare },
];

function Tabs({ tab, onTab }) {
  const { copy } = useBacktest();
  const root = React.useRef(null), line = React.useRef(null);
  const place = React.useCallback(() => {
    const on = root.current?.querySelector("[aria-selected=true]");
    if (on && line.current) Object.assign(line.current.style, { width: `${on.offsetWidth}px`, transform: `translateX(${on.offsetLeft}px)` });
  }, []);
  React.useLayoutEffect(place, [place, tab, copy]);
  React.useEffect(() => { const watch = new ResizeObserver(place); watch.observe(root.current); return () => watch.disconnect(); }, [place]);
  const onKeyDown = (event) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const at = (TABS.findIndex(({ id }) => id === tab) + step + TABS.length) % TABS.length;
    onTab(TABS[at].id);
    root.current.querySelectorAll("[role=tab]")[at].focus();
  };
  return (
    <div className="bt-tabs" role="tablist" aria-label={copy.report.label} ref={root} onKeyDown={onKeyDown} data-tour="tabs">
      {TABS.map(({ id, icon }) => <button key={id} type="button" role="tab" id={`bt-tab-${id}`} aria-selected={id === tab} aria-controls="bt-tabpanel" tabIndex={id === tab ? 0 : -1} onClick={() => onTab(id)}><Icon name={icon} size={17} /><span>{copy.report[id]}</span></button>)}
      <i ref={line} aria-hidden="true" />
    </div>
  );
}

/** The report under the chart. Without a result only the comparison has something to say. */
export function Report() {
  const { copy, tab, setTab, outcome, obstacle, reportRef } = useBacktest();
  const { Body } = TABS.find(({ id }) => id === tab);
  const why = obstacle || outcome.obstacle;
  return (
    <section className="bt-card bt-report" aria-label={copy.report.label} ref={reportRef}>
      <Tabs tab={tab} onTab={setTab} />
      <div className="bt-tabpanel" id="bt-tabpanel" role="tabpanel" aria-labelledby={`bt-tab-${tab}`} key={tab}>
        {why && tab !== "compare" ? <Obstacle obstacle={why} /> : <Body />}
      </div>
    </section>
  );
}
