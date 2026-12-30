import React from "react";

/** What every part of the screen reads: the reader's settings, the data, the result and the words. */
const Backtest = React.createContext(null);
export const BacktestProvider = Backtest.Provider;
export const useBacktest = () => React.useContext(Backtest);
