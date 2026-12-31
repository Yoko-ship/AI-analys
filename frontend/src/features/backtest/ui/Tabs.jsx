import React from "react";
import { Icon } from "./Icon.jsx";

/** The tabs of a report, with a line that moves to the one open: tabs are [{ id, icon, label, count }]. */
export function Tabs({ tabs, tab, onTab, label, name, tour }) {
  const root = React.useRef(null), line = React.useRef(null);
  const place = React.useCallback(() => {
    const on = root.current?.querySelector("[aria-selected=true]");
    if (on && line.current) Object.assign(line.current.style, { width: `${on.offsetWidth}px`, transform: `translateX(${on.offsetLeft}px)` });
  }, []);
  React.useLayoutEffect(place, [place, tab, tabs]);
  React.useEffect(() => { const watch = new ResizeObserver(place); watch.observe(root.current); return () => watch.disconnect(); }, [place]);
  const onKeyDown = (event) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const at = (tabs.findIndex(({ id }) => id === tab) + step + tabs.length) % tabs.length;
    onTab(tabs[at].id);
    root.current.querySelectorAll("[role=tab]")[at].focus();
  };
  return (
    <div className="bt-tabs" role="tablist" aria-label={label} ref={root} onKeyDown={onKeyDown} data-tour={tour}>
      {tabs.map(({ id, icon, label: text, count }) => <button key={id} type="button" role="tab" id={`${name}-tab-${id}`} aria-selected={id === tab} aria-controls={`${name}-tabpanel`} tabIndex={id === tab ? 0 : -1} onClick={() => onTab(id)}><Icon name={icon} size={17} /><span>{text}</span>{count > 0 && <b className="bt-count">{count}</b>}</button>)}
      <i ref={line} aria-hidden="true" />
    </div>
  );
}
