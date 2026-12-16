import React from "react";
import "./regionMap.css";
import { edHeadline } from "./editorial.jsx";
import { useBrowserHeadline } from "./newsTranslation.js";
import { RegionList } from "./RegionList.jsx";
import { MAP_HEIGHT, MAP_WIDTH, REGION_SHAPES } from "./regionMapPaths.js";
import { NEWS_PERIODS, REGION_CODES, REGION_NAMES, REGION_SHORT, periodDates, storyCount } from "./newsRegions.js";
import { WEST_TO_EAST, regionZoom } from "./regionZoom.js";
import { ARRIVAL_STEP, useRegionArrival } from "./useRegionArrival.js";

// The capital is a speck inside its region: its count stands in the empty
// corner above, joined to the city by a line, until the city itself is drawn large.
const CAPITAL_MARK = { x: 722, y: 284 };
// The small regions of the east stand shoulder to shoulder: the list beside the map names them.
const UNNAMED = new Set(["an", "fe", "nm", "si", "tr"]);
const VIEW_BOX = `-4 -4 ${MAP_WIDTH + 8} ${MAP_HEIGHT + 8}`;

export function PeriodSwitch({ days, tx, onDays }) {
  return <div className="region-periods" role="group" aria-label={tx.period}>
      {NEWS_PERIODS.map(value => <button key={value} type="button" aria-pressed={days === value}
        data-track-control="news_period" data-track-value={String(value)} onClick={() => onDays(value)}>{tx.periods[value]}</button>)}
    </div>;
}

/** The outlines alone, for the map and for its small copy. */
function RegionShapes({ counts, region, pointed, pointer, striped }) {
  return REGION_CODES.map(code => <path key={code} d={REGION_SHAPES[code].d}
    className={`region-shape${counts[code] ? "" : " is-empty"}${code === region ? " is-chosen" : ""}${code === pointed ? " is-pointed" : ""}`}
    style={{ "--region": `var(--region-${code})`, "--order": `${WEST_TO_EAST.indexOf(code) * ARRIVAL_STEP}ms`, ...(striped && !counts[code] && { fill: "url(#region-none)" }) }} {...pointer(code)} />);
}
const pick = (code, region, onRegion) => ({
  "data-region": code, "data-track-control": "news_region", "data-track-value": code,
  onClick: () => onRegion(code === region ? null : code),
});
export function MiniMap({ counts, region, onRegion }) {
  return <svg className={`region-mini${region ? " has-choice" : ""}`} viewBox={VIEW_BOX} aria-hidden="true">
      <RegionShapes counts={counts} region={region} pointer={code => pick(code, region, onRegion)} />
    </svg>;
}

function Caption({ name, count, latest, language }) {
  const { machine } = useBrowserHeadline(latest, language);
  return <p className="region-caption" aria-hidden="true">
      <strong>{name}</strong><span>{storyCount(count, undefined, language)}</span>
      {latest && <em>{edHeadline(latest, language, machine).text}</em>}
    </p>;
}

/**
 * News by region: the map and the list are one control. The list is what the
 * keyboard and screen readers use; the drawing repeats it for the pointer.
 */
export function RegionMap({ counts, total, latest, period, region, days, language, tx, onRegion, onDays, anchor }) {
  const names = REGION_NAMES[language] || REGION_NAMES.ru;
  const [pointed, setPointed] = React.useState(null);
  // After a press the drawing moves under a mouse that stands still: the region
  // that slides beneath it was not pointed at.
  const pressed = React.useRef(null);
  const onMove = event => {
    const at = pressed.current;
    if (!at || Math.hypot(event.clientX - at.x, event.clientY - at.y) < 4) return;
    pressed.current = null;
    setPointed(event.target.closest("[data-region]")?.dataset.region || null);
  };
  const drawing = React.useRef(null);
  const { share, waiting } = useRegionArrival(drawing, REGION_CODES.length, Boolean(region));
  const zoom = regionZoom(region);
  const pointer = code => ({ ...pick(code, region, onRegion), onPointerEnter: () => { if (!pressed.current) setPointed(code); }, onPointerLeave: () => setPointed(null),
    onClick: event => { pressed.current = { x: event.clientX, y: event.clientY }; setPointed(null); onRegion(code === region ? null : code); } });
  const markAt = code => {
    const { x, y } = code === "tc" && region !== "tc" ? CAPITAL_MARK : REGION_SHAPES[code];
    return `translate(${x * zoom.scale + zoom.x}px, ${y * zoom.scale + zoom.y}px)`;
  };
  return <section className="region-map" aria-labelledby="region-map-title" ref={anchor}>
      <header className="region-head">
        <div>
          <h2 id="region-map-title" tabIndex={-1}>{tx.title}</h2>
          <p>{tx.hint}</p>
        </div>
        <div>
          <PeriodSwitch days={days} tx={tx} onDays={onDays} />
          {period && <p className="region-dates">{periodDates(period, language)}</p>}
        </div>
      </header>
      <div className="region-body">
        <div className="region-canvas">
          <svg ref={drawing} onPointerMove={onMove} onPointerLeave={() => { pressed.current = null; }} className={`region-drawing${region ? " has-choice" : ""}${waiting ? " is-waiting" : share < 1 ? " is-arriving" : ""}${share ? "" : " is-uncounted"}`} viewBox={VIEW_BOX} aria-hidden="true">
            <defs><pattern id="region-none" width="9" height="9" patternUnits="userSpaceOnUse" patternTransform={`rotate(45) scale(${1 / zoom.scale})`}>
              <rect width="9" height="9" className="region-none-ground" /><rect width="4" height="9" className="region-none-stripe" /></pattern></defs>
            <g className="region-stage" style={{ transform: `translate(${zoom.x}px, ${zoom.y}px) scale(${zoom.scale})` }}>
              <RegionShapes counts={counts} region={region} pointed={pointed} pointer={pointer} striped />
              {region !== "tc" && <path className="region-lead" d={`M${CAPITAL_MARK.x},${CAPITAL_MARK.y}L${REGION_SHAPES.tc.x},${REGION_SHAPES.tc.y}`} />}
            </g>
            {REGION_CODES.map(code => <g key={code} style={{ transform: markAt(code) }}
              className={`region-mark${counts[code] ? "" : " is-empty"}${code === region ? " is-chosen" : ""}`} {...pointer(code)}>
                <circle className="region-hit" r="26" />
                <circle className="region-dot" r="20" />
                <text>{Math.floor((counts[code] || 0) * share)}</text>
                {(!UNNAMED.has(code) || code === region) && <text className="region-name" y={code === "tc" && region !== "tc" ? -33 : 35}>{(REGION_SHORT[language] || REGION_SHORT.ru)[code]}</text>}
              </g>)}
          </svg>
          {region && <button type="button" className="region-whole" onClick={() => onRegion(null)}>{tx.wholeMap}</button>}
          {pointed && <Caption name={names[pointed]} count={counts[pointed] || 0} latest={latest?.[pointed]} language={language} />}
        </div>
        <RegionList counts={counts} total={total} region={region} language={language} tx={tx} onRegion={onRegion} pointed={pointed} onPoint={setPointed} />
      </div>
      <footer className="region-foot">
        <p className="region-legend" aria-hidden="true">
          <span><i className="is-region">{["kk", "na", "bu"].map(code => <b key={code} style={{ background: `var(--region-${code})` }} />)}</i>{tx.legend[0]}</span>
          <span><i className="is-count">3</i>{tx.legend[1]}</span>
          <span><i className="is-none" />{tx.legend[2]}</span>
        </p>
        <p className="region-credit">{tx.credit}</p>
      </footer>
    </section>;
}
