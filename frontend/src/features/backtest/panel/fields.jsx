import React from "react";
import { NumberField } from "../ui/NumberField.jsx";

/** A setting: its name on the left, its field on the right. */
export function NumberRow({ label, sub = false, wide = false, testId, ...field }) {
  const id = React.useId();
  return (
    <div className={`bt-row ${sub ? "is-sub" : ""}`}>
      <label htmlFor={id}>{label}</label>
      <NumberField id={id} className={wide ? "is-wide" : ""} data-testid={testId} {...field} />
    </div>
  );
}

export function SwitchRow({ label, on, onChange, testId }) {
  const id = React.useId();
  return (
    <div className="bt-row">
      <label htmlFor={id}>{label}</label>
      <input id={id} type="checkbox" role="switch" className="bt-switch" checked={on} onChange={(event) => onChange(event.target.checked)} data-testid={testId} />
    </div>
  );
}
