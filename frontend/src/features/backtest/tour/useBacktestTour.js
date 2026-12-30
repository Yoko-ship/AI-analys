import { useLayers } from "../ui/Layers.jsx";
import { useTourSteps } from "./Tour.jsx";

/** The twelve steps of the backtest (§6б): each opens the sheet, section or popover its block is in. */
export function useBacktestTour({ copy, setSection, setDrawing, setTab }) {
  const { phone, show, hide } = useLayers();
  const at = (open) => () => { setDrawing(false); open(); };
  const section = (id) => ({ id, target: `[data-section="${id}"]`, prepare: at(() => { if (phone) show("settings"); else hide(); setSection(id); }) });
  const plain = (id, target, more = () => {}) => ({ id, target, prepare: at(() => { hide(); more(); }) });
  const steps = [
    section("security"), section("strategy"), section("rules"), section("risk"),
    { id: "save", target: ".bt-foot", prepare: at(() => (phone ? show("settings") : hide())) },
    plain("chart", "[data-tour=chart]"),
    { id: "time", target: "[data-tour=time]", prepare: at(() => show("time")) },
    { id: "indicators", target: "[data-tour=indicators]", prepare: at(() => show("indicators")) },
    { id: "draw", target: ".bt-stage .cdt", prepare: () => { hide(); setDrawing(true); } },
    plain("verdict", "[data-tour=verdict]", () => setTab("overview")), plain("tabs", "[data-tour=tabs]"), plain("mode", "[data-tour=mode]"),
  ].map((step) => ({ ...step, title: copy.tour.steps[step.id][0], text: copy.tour.steps[step.id][1] }));
  useTourSteps(steps, () => { hide(); setDrawing(false); });
}
