import React from "react";

/** What every part of the simulation reads: the game, the ticket, the words and what can be done. */
const Sim = React.createContext(null);
export const SimProvider = Sim.Provider;
export const useSim = () => React.useContext(Sim);
