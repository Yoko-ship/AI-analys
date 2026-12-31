import React from "react";
import { useTour, useTourSteps } from "../tour/Tour.jsx";
import { useLayers } from "../ui/Layers.jsx";

const STEPS = ["ticket", "type", "amount", "chart", "time", "account"];

/** The six steps of the simulation (§6б): the last is on the tab of the account. Time stands still meanwhile. */
export function useSimTour({ words, onStart, setTab }) {
  const { hide } = useLayers(), { touring } = useTour();
  const start = React.useRef(onStart);
  start.current = onStart;
  React.useEffect(() => { if (touring) start.current(); }, [touring]);
  useTourSteps(STEPS.map((id) => ({
    id, target: `[data-tour=sim-${id}]`, prepare: () => { hide(); if (id === "account") setTab("account"); }, title: words.tour[id][0], text: words.tour[id][1],
  })), hide);
}
