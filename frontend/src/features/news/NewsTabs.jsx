import React from "react";
import { NEWS_TABS } from "./newsRouting.js";

/** The page's sections. The line under the chosen one slides to the one under the mouse and back. */
export function NewsTabs({ tab, names, title, count, onSelect }) {
  const nav = React.useRef(null), line = React.useRef(null);
  // The other sections do not load this number; it stays, so the tabs keep their places.
  const [known, setKnown] = React.useState(count);
  if (count !== undefined && count !== known) setKnown(count);
  const moveTo = React.useCallback(button => {
    if (!button) return;
    line.current.style.width = `${button.offsetWidth}px`;
    line.current.style.transform = `translate(${button.offsetLeft}px, ${button.offsetTop + button.offsetHeight - nav.current.clientHeight}px)`;
  }, []);
  const home = React.useCallback(() => moveTo(nav.current.querySelector(".active")), [moveTo]);
  React.useLayoutEffect(home, [home, tab, names, known]);
  React.useEffect(() => {
    if (typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(home);
    observer.observe(nav.current);
    return () => observer.disconnect();
  }, [home]);
  return <nav className="newsdesk-tabs" aria-label={title} ref={nav} onMouseLeave={home}>
      {NEWS_TABS.map(({ key }) => <button key={key} type="button" data-track-control="news_tab" data-track-value={key} data-tab={key}
        className={`newsdesk-tab ${tab === key ? "active" : ""}`} aria-current={tab === key ? "page" : undefined} onMouseEnter={event => moveTo(event.currentTarget)} onClick={() => onSelect(key)}>
          <span>{names?.[key] || key}</span>{key === "general" && <b className={known === undefined ? "is-unknown" : undefined} aria-hidden="true">{known ?? 0}</b>}</button>)}
      <i className="newsdesk-tab-line" ref={line} aria-hidden="true" />
    </nav>;
}
