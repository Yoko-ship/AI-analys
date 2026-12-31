import React from "react";
import { useLayers } from "../ui/Layers.jsx";
import { useTourSteps } from "./Tour.jsx";

/** The twelve steps of the backtest (§6б): each opens the window or the list its block is in; then all is as it was. */
export function useBacktestTour({ copy, section: opened, setSection, setDrawing, tab, setTab, setExpanded }) {
  const { show, hide } = useLayers();
  const before = React.useRef(null);
  const at = (open) => () => { before.current ??= { opened, tab }; setDrawing(false); setExpanded(false); open(); };
  const section = (id) => ({ id, target: `[data-section="${id}"]`, prepare: at(() => { show("settings"); setSection(id); }) });
  const plain = (id, target, more = () => {}) => ({ id, target, prepare: at(() => { hide(); more(); }) });
  const steps = [
    plain("security", "[data-tour=security]"),
    { id: "strategy", target: "[data-tour=strategies]", prepare: at(() => show("strategy")) },
    section("rules"), section("risk"),
    { id: "save", target: ".bt-foot", prepare: at(() => show("settings")) },
    plain("chart", "[data-tour=chart]"), plain("time", "[data-tour=time]"),
    { id: "indicators", target: "[data-tour=indicators]", prepare: at(() => show("indicators")) },
    { id: "draw", target: ".bt-stage .cdt", prepare: () => { hide(); setDrawing(true); } },
    plain("verdict", "[data-tour=verdict]", () => setTab("overview")), plain("tabs", "[data-tour=tabs]"), plain("mode", "[data-tour=mode]"),
  ].map((step) => ({ ...step, title: copy.tour.steps[step.id][0], text: copy.tour.steps[step.id][1] }));
  useTourSteps(steps, () => {
    hide();
    setDrawing(false);
    if (before.current) { setSection(before.current.opened); setTab(before.current.tab); }
    before.current = null;
  });
}
