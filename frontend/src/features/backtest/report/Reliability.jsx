import React from "react";
import { useBacktest } from "../Context.jsx";
import { Segmented } from "../ui/Choice.jsx";
import { MonteCarlo } from "./MonteCarlo.jsx";
import { Optimization } from "./Optimization.jsx";

export function Reliability() {
  const { copy, check, setCheck } = useBacktest();
  return (
    <>
      <Segmented value={check} label={copy.reliability.label} onChange={setCheck} options={[{ key: "mc", label: copy.reliability.mc, icon: "dices" }, { key: "opt", label: copy.reliability.opt, icon: "grid-3x3" }]} />
      {check === "mc" ? <MonteCarlo /> : <Optimization />}
    </>
  );
}
