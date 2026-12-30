import React from "react";
import { dropChartState, keptChartState } from "../lib/strategyLink.js";

/** The chart as it was left for the strategy test, for the page opened on the way back. */
export function useReturnedChart() {
  const [kept] = React.useState(() => keptChartState());
  React.useEffect(() => { dropChartState(); }, []);
  return kept;
}
