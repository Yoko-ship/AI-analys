import React from "react";
import { useTour, useTourSteps } from "../tour/Tour.jsx";
import { useLayers } from "../ui/Layers.jsx";

const STEPS = [["ticket", true], ["type", true], ["amount", true], ["chart"], ["time"], ["account"]];

/** The six steps of the simulation (§6б): on a phone the ticket's are in its sheet. Time stands still meanwhile. */
export function useSimTour({ words, onStart }) {
  const { phone, show, hide } = useLayers(), { touring } = useTour();
  const start = React.useRef(onStart);
  start.current = onStart;
  React.useEffect(() => { if (touring) start.current(); }, [touring]);
  useTourSteps(STEPS.map(([id, inTicket]) => ({
    id, target: `[data-tour=sim-${id}]`, prepare: () => (inTicket && phone ? show("ticket") : hide()), title: words.tour[id][0], text: words.tour[id][1],
  })), hide);
}
