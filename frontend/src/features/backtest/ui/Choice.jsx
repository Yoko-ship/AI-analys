import React from "react";
import { Icon } from "./Icon.jsx";
import { still } from "./motion.js";

/** One of a few: options are [{ key, label, icon, disabled, hint }]. */
export function Segmented({ value, options, onChange, label, className = "" }) {
  return (
    <div className={`bt-seg ${className}`} role="group" aria-label={label}>
      {options.map(({ key, label: text, icon }) => (
        <button key={key} type="button" data-value={key} aria-pressed={key === value} onClick={() => { if (key !== value) onChange(key); }}>
          {icon && <Icon name={icon} />}<span>{text}</span></button>
      ))}
    </div>
  );
}

/** Buttons whose backing moves to the one chosen; one that does not fit is grey, says why and shakes. */
export function Pills({ value, options, onChange, onRefused, label, testId }) {
  const root = React.useRef(null), mark = React.useRef(null);
  const place = React.useCallback(() => {
    const on = root.current?.querySelector("[aria-pressed='true']"), back = mark.current;
    if (!back) return;
    if (!on) { back.style.width = "0"; return; }
    Object.assign(back.style, { left: `${on.offsetLeft}px`, top: `${on.offsetTop}px`, width: `${on.offsetWidth}px`, height: `${on.offsetHeight}px` });
  }, []);
  React.useLayoutEffect(place, [place, value, options]);
  React.useEffect(() => {
    const watch = new ResizeObserver(place);
    watch.observe(root.current);
    return () => watch.disconnect();
  }, [place]);
  const refuse = (event, option) => {
    if (!still()) event.currentTarget.animate([0, -3, 3, -3, 3, 0].map((x) => ({ transform: `translateX(${x}px)` })), { duration: 350 });
    onRefused?.(option);
  };
  return (
    <div className="bt-pills" role="group" aria-label={label} ref={root} data-testid={testId}>
      <span className="bt-pills-mark" ref={mark} aria-hidden="true" />
      {options.map((option) => (
        <React.Fragment key={option.key}>
          {option.apart && <i className="bt-pills-gap" aria-hidden="true" />}
          <button type="button" data-value={option.key} aria-pressed={option.key === value} aria-disabled={option.disabled || undefined}
            title={option.hint} aria-label={option.name}
            onClick={(event) => { if (option.disabled) refuse(event, option); else if (option.key !== value) onChange(option.key); }}>{option.label}</button>
        </React.Fragment>
      ))}
    </div>
  );
}

/** Opens by height; what is closed cannot be tabbed into. */
export function Fold({ open, id, children }) {
  return <div className={`bt-fold ${open ? "is-open" : ""}`} id={id} {...(open ? null : { inert: "" })}><div>{children}</div></div>;
}

const LEVELS = [1, 2, 3];
/** The three bars of a level: liquidity, or trust in a result. */
export function LevelBars({ level }) {
  return <span className={`bt-level is-${level || 0}`} aria-hidden="true">{LEVELS.map((step) => <i key={step} className={step <= level ? "is-on" : ""} />)}</span>;
}
