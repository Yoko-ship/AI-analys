import React from "react";
import { useBacktest } from "../Context.jsx";
import { Fold } from "../ui/Choice.jsx";
import { Icon } from "../ui/Icon.jsx";
import { Popup, useLayers } from "../ui/Layers.jsx";
import { Account, accountSummary } from "./Account.jsx";
import { Risk, riskSummary } from "./Risk.jsx";
import { Rules, rulesSummary } from "./Rules.jsx";
import { SaveForm } from "./Save.jsx";

export const SECTIONS = [
  { id: "rules", icon: "list-checks", Body: Rules, summary: ({ state, copy, lang }) => rulesSummary(state, copy, lang) },
  { id: "risk", icon: "shield", Body: Risk, summary: ({ state, copy, lang }) => riskSummary(state, copy, lang) },
  { id: "account", icon: "wallet", Body: Account, summary: ({ state, copy, lang }) => accountSummary(state, copy, lang) },
];

function Section({ section, open, onToggle }) {
  const backtest = useBacktest();
  const value = section.summary(backtest), id = `bt-section-${section.id}`;
  return (
    <section className={`bt-section ${open ? "is-open" : ""}`} data-section={section.id}>
      <h2><button type="button" aria-expanded={open} aria-controls={id} onClick={onToggle}>
        <Icon name={section.icon} /><b>{backtest.copy.section[section.id]}</b><span title={value}>{value}</span><Icon name="chevron-down" size={16} /></button></h2>
      <Fold open={open} id={id}><div className="bt-section-body"><section.Body /></div></Fold>
    </section>
  );
}

function Foot() {
  const { copy, saving, startSaving, stopSaving, resultText, resultTone, showReport } = useBacktest();
  const { phone } = useLayers();
  const button = React.useRef(null);
  return (
    <div className="bt-foot">
      {saving && <SaveForm onDone={stopSaving} buttonRef={button} />}
      <div className="bt-foot-buttons">
        <button type="button" ref={button} className={`bt-button ${phone || saving ? "" : "is-main"}`} aria-expanded={saving} data-testid="bt-save" onClick={() => (saving ? stopSaving() : startSaving())}><Icon name={saving ? "x" : "bookmark"} size={17} />{saving ? copy.cancel : copy.save.open}</button>
        {phone && <button type="button" className="bt-button is-main" data-testid="bt-show-result" onClick={showReport}><Icon name="chart-no-axes-combined" size={17} />{copy.result} <b className={resultTone}>{resultText}</b></button>}
      </div>
    </div>
  );
}

/** The rules, the exits by risk and the account, one of them open at a time: a window under its button, a sheet on a phone. What is set counts at once. */
export function Settings() {
  const { copy, section, setSection } = useBacktest();
  return (
    <Popup name="settings" title={copy.settings} closeLabel={copy.close} className="bt-wide-popup is-settings" footer={<Foot />}
      button={<button className="bt-tool" data-testid="bt-configure" data-tour="settings"><Icon name="settings-2" size={17} /><span>{copy.settings}</span><Icon name="chevron-down" size={14} /></button>}>
      {SECTIONS.map((one) => <Section key={one.id} section={one} open={section === one.id} onToggle={() => setSection(section === one.id ? null : one.id)} />)}
    </Popup>
  );
}
