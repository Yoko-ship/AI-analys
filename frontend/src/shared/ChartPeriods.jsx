import React from "react";
import { RETURN_PERIODS } from "../lib/periodReturns.js";
import { trackFeature } from "../lib/track.js";
import { formatChangePercent } from "./format.jsx";

/**
 * The periods under a price chart, each with what the security did over it. The
 * highlight moves to the period picked. `hintFor` says why one cannot be picked now.
 */
export function ChartPeriods({ returns, active, onPick, hintFor, ticker, lang }) {
  const li = lang === "uz" ? 1 : lang === "en" ? 2 : 0;
  const rowRef = React.useRef(null);
  const [mark, setMark] = React.useState(null);
  React.useLayoutEffect(() => {
    const row = rowRef.current;
    const place = () => {
      const on = row.querySelector('[aria-pressed="true"]');
      setMark(on ? { left: on.offsetLeft, width: on.offsetWidth } : null);
      return on;
    };
    const on = place();
    // On a phone the row scrolls: the period picked comes to its middle.
    if (on && row.scrollWidth > row.clientWidth) row.scrollTo({ left: on.offsetLeft - (row.clientWidth - on.offsetWidth) / 2, behavior: mark ? "smooth" : "auto" });
    const observer = new ResizeObserver(place);
    observer.observe(row);
    return () => observer.disconnect();
  }, [active, lang, returns]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="pc-periods" role="group" ref={rowRef} data-testid="chart-periods"
      aria-label={["Период и доходность за него", "Davr va undagi daromadlilik", "Period and its return"][li]}>
      {mark && <i className="pc-period-mark" aria-hidden="true" style={{ width: mark.width, transform: `translateX(${mark.left}px)` }} />}
      {RETURN_PERIODS.map(({ key, label, name }) => {
        const value = returns?.[key] ?? null, why = hintFor(key);
        const change = value == null ? "—" : formatChangePercent(value, lang, Math.abs(value) >= 100 ? 0 : 1);
        return (
          <button key={key} type="button" className="pc-period" data-period={key} data-value={value ?? undefined}
            aria-pressed={active === key} aria-disabled={why ? true : undefined} title={why || name[li]} aria-label={`${name[li]}: ${change}`}
            {...(why ? null : { "data-track-control": "chart_range", "data-track-value": key, "data-track-ticker": ticker })}
            onClick={() => { if (!why && active !== key) trackFeature("chart", ticker); onPick(key); }}>
            <span>{label[li]}</span>
            <b className={value > 0 ? "pos" : value < 0 ? "neg" : ""}>{change}</b>
          </button>
        );
      })}
    </div>
  );
}
