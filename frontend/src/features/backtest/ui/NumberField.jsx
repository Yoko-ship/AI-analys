import React from "react";
import { clamp, numberText, parseNumber } from "./numberText.js";

/**
 * A number the reader types. What is typed is never rewritten («0,5» passes through «0,»);
 * the field takes its tidy form once left. An empty `optional` field means «not used».
 */
export function NumberField({ value, onChange, min, max, whole = false, optional = false, grouped = false, lang, placeholder, suffix, className = "", ...rest }) {
  const [text, setText] = React.useState(null);
  const change = (event) => {
    const typed = event.target.value;
    setText(typed);
    const number = parseNumber(typed);
    if (Number.isNaN(number)) return;
    if (number === null) { if (optional) onChange(0); return; }
    const kept = clamp(whole ? Math.trunc(number) : number, optional ? 0 : min, max);
    if (kept !== value) onChange(kept);
  };
  return (
    <span className={`bt-number ${suffix ? "has-suffix" : ""} ${className}`}>
      <input type="text" inputMode={whole ? "numeric" : "decimal"} autoComplete="off" placeholder={placeholder}
        value={text ?? numberText(value, lang, { optional, grouped })} onChange={change}
        onFocus={(event) => { setText(numberText(value, lang, { optional })); const field = event.currentTarget; requestAnimationFrame(() => { if (document.activeElement === field) field.select(); }); }}
        onBlur={() => setText(null)} {...rest} />
      {suffix && <span aria-hidden="true">{suffix}</span>}
    </span>
  );
}
