import React from "react";
import "./filterBar.css";

/** The two-row block of filters. It stays under the site header while its list scrolls, and tells the page its height. */
export function FilterBar({ label, children }) {
  const bar = React.useRef(null);
  React.useEffect(() => {
    const el = bar.current, page = el.closest(".newsdesk") || document.documentElement;
    const tell = () => page.style.setProperty("--filterbar-h", getComputedStyle(el).position === "sticky" ? `${el.offsetHeight}px` : "0px");
    tell();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(tell);
    observer?.observe(el);
    return () => { observer?.disconnect(); page.style.removeProperty("--filterbar-h"); };
  }, []);
  return <section className="filterbar" ref={bar} aria-label={label}>{children}</section>;
}

/** One choice of several: a segment of equal buttons. */
export function FilterChoice({ label, options, value, onChange, control, className = "", optionClass = "" }) {
  return <div className={`filter-choice ${className}`} role="group" aria-label={label}>
      {options.map(([key, text]) => <button key={key} type="button" className={`${optionClass}${value === key ? " active" : ""}`} aria-pressed={value === key}
        data-track-control={control} data-track-value={control && key} onClick={() => onChange(key)}>{text}</button>)}
    </div>;
}

export function FilterSwitch({ checked, onChange, children }) {
  return <label className="filter-switch"><input type="checkbox" role="switch" checked={checked} onChange={e => onChange(e.target.checked)} /><i aria-hidden="true" />{children}</label>;
}

export function FilterSearch({ label, value, onChange, ...input }) {
  return <label className="filter-search">
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-4-4" /></svg>
      <input type="search" aria-label={label} placeholder={label} value={value} onChange={e => onChange(e.target.value)} {...input} />
    </label>;
}

/** «12 из 58» and the way back to everything. */
export function FilterCount({ shown, total, language, active, reset, onReset }) {
  const of = language === "en" ? ["", " of "] : language === "uz" ? null : ["", " из "];
  return <p className="filter-count"><span role="status">{of ? <><b>{shown}</b>{of[1]}{total}</> : <>{total} tadan <b>{shown}</b></>}</span>
      <button type="button" className={active ? undefined : "is-idle"} onClick={onReset}>{reset}</button></p>;
}
