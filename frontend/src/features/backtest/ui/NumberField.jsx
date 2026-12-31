import React from "react";
import { fieldProblem, numberText, parseNumber } from "./numberText.js";

/**
 * A number the reader types. What is typed is never rewritten («0,5» passes through «0,»);
 * the field takes its tidy form once left. Entered, it is selected whole, unless typing has begun. An empty `optional` field means «not used».
 * What cannot be used stays as typed, marked, with what can beside it, and the last good
 * number goes on counting. With `onWrong(wrong)` nothing goes on: the one who asks decides.
 */
export function NumberField({ value, onChange, onWrong = null, named = null, min, max, whole = false, optional = false, grouped = false, lang, placeholder, suffix, className = "", "aria-describedby": described, ...rest }) {
  const [text, setText] = React.useState(null), [left, setLeft] = React.useState(false);
  const note = `${React.useId()}-wrong`, rules = { min, max, whole, optional, value, lang, kept: !onWrong, name: named };
  const problem = text === null ? null : fieldProblem(text, rules, left);
  const change = (event) => {
    const typed = event.target.value, number = parseNumber(typed);
    setText(typed);
    // Nothing is taken that the field itself would call wrong once left.
    if (fieldProblem(typed, rules, true) || (number === null && !optional)) return;
    const next = number ?? 0;
    if (next !== value) onChange(next);
  };
  // Set from elsewhere, a ready strategy say, it is no longer what was typed here.
  const known = React.useRef(value), input = React.useRef(null);
  React.useEffect(() => {
    if (known.current === value) return;
    known.current = value;
    if (document.activeElement !== input.current) setText(null);
  }, [value]);
  const wrong = Boolean(problem), tell = React.useRef(onWrong);
  tell.current = onWrong;
  React.useEffect(() => {
    if (!wrong) return undefined;
    tell.current?.(true);
    return () => tell.current?.(false);
  }, [wrong]);
  return (
    <>
      <span className={`bt-number ${suffix ? "has-suffix" : ""} ${className}`}>
        <input ref={input} type="text" inputMode={whole ? "numeric" : "decimal"} autoComplete="off" placeholder={placeholder}
          value={text ?? numberText(value, lang, { optional, grouped })} onChange={change}
          onFocus={(event) => { setLeft(false); setText(event.target.value); const field = event.currentTarget, was = field.value; requestAnimationFrame(() => { if (document.activeElement === field && field.value === was) field.select(); }); }}
          onBlur={() => { if (fieldProblem(text, rules, true)) setLeft(true); else setText(null); }}
          aria-invalid={wrong || undefined} aria-describedby={[described, wrong && note].filter(Boolean).join(" ") || undefined} {...rest} />
        {suffix && <span aria-hidden="true">{suffix}</span>}
      </span>
      {wrong && <small className="bt-wrong" id={note} role="alert" data-testid="bt-wrong">{problem}</small>}
    </>
  );
}
