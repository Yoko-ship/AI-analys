import React from "react";
import { useBacktest } from "../Context.jsx";
import { Icon } from "../ui/Icon.jsx";
import { useLayers } from "../ui/Layers.jsx";
import { Tabs } from "../ui/Tabs.jsx";
import { Figures } from "./Figures.jsx";
import { Obstacle } from "./Notes.jsx";
import { Overview } from "./Overview.jsx";
import { Trades } from "./Trades.jsx";
import { Reliability } from "./Reliability.jsx";
import { Compare } from "./Compare.jsx";

const TABS = [
  { id: "overview", icon: "layout-dashboard", Body: Overview }, { id: "figures", icon: "gauge", Body: Figures }, { id: "trades", icon: "arrow-left-right", Body: Trades },
  { id: "reliability", icon: "shield-check", Body: Reliability }, { id: "compare", icon: "scale", Body: Compare },
];

/** The report under the chart, as high as its divider makes it; on a computer it can take the chart's place. Without a result only the comparison has something to say. */
export function Report() {
  const { copy, trades, tab, setTab, obstacle, reportRef, reportHeight, expanded, setExpanded } = useBacktest(), { phone } = useLayers();
  const { Body } = TABS.find(({ id }) => id === tab);
  const tabs = React.useMemo(() => TABS.map(({ id, icon }) => ({ id, icon, label: copy.report[id], count: id === "trades" ? trades.length : 0 })), [copy, trades.length]);
  return (
    <section className={`bt-card bt-report ${phone ? "is-page" : ""}`} aria-label={copy.report.label} ref={reportRef} style={phone || expanded ? undefined : { height: `${reportHeight}px` }}>
      <div className="bt-report-head"><Tabs tabs={tabs} tab={tab} onTab={setTab} label={copy.report.label} name="bt" tour="tabs" />
        {!phone && <button type="button" className="bt-link" aria-pressed={expanded} onClick={() => setExpanded(!expanded)} data-testid="bt-expand"><Icon name={expanded ? "minimize-2" : "maximize-2"} size={15} />{expanded ? copy.screen.collapse : copy.screen.expand}</button>}</div>
      <div className="bt-tabpanel" id="bt-tabpanel" role="tabpanel" aria-labelledby={`bt-tab-${tab}`} key={tab}>
        {obstacle && tab !== "compare" ? <Obstacle obstacle={obstacle} /> : <Body />}
      </div>
    </section>
  );
}
