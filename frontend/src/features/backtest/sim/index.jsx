import React from "react";

/**
 * The trading simulation (specification §6д). Its place is ready: the switch, the address
 * and the props below; the screen itself is built on the engine's simulation.js.
 *
 * { address, onAddress, settings, securities, lang, signedIn, apiFetch }
 */
export function Simulation() {
  return <div className="bt-card" data-testid="bt-sim" />;
}
