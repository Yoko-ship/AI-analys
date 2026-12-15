import React from "react";
import "./regionMap.css";
import { MAP_HEIGHT, MAP_WIDTH, REGION_SHAPES } from "./regionMapPaths.js";
import { NEWS_PERIODS, REGION_CODES, REGION_NAMES, storyCount } from "./newsRegions.js";

// The capital is a speck inside its region: its count stands in the empty
// corner above, joined to the city by a line.
const CAPITAL_MARK = { x: 722, y: 284 };
const markAt = code => code === "tc" ? CAPITAL_MARK : REGION_SHAPES[code];

/**
 * News by region: the map and the list are one control. The list is what the
 * keyboard and screen readers use; the drawing repeats it for the pointer.
 */
export function RegionMap({ counts, total, region, days, language, tx, onRegion, onDays }) {
  const names = REGION_NAMES[language] || REGION_NAMES.ru;
  const [pointed, setPointed] = React.useState(null);
  const list = React.useRef(null);
  const most = Math.max(1, ...REGION_CODES.map(code => counts[code] || 0));
  const ordered = [...REGION_CODES].sort((a, b) => (counts[b] || 0) - (counts[a] || 0) || names[a].localeCompare(names[b], language));
  // On a phone the list is one scrolling row, and a linked region can be past its edge.
  React.useEffect(() => {
    const row = list.current, chosen = row?.querySelector("[aria-pressed=true]");
    if (chosen && row.scrollWidth > row.clientWidth) row.scrollLeft = chosen.offsetLeft - row.offsetLeft - 48;
  }, [region]);
  const named = pointed || region;
  const pointer = code => ({
    "data-region": code, "data-track-control": "news_region", "data-track-value": code,
    onClick: () => onRegion(code === region ? null : code),
    onPointerEnter: () => setPointed(code), onPointerLeave: () => setPointed(null),
  });
  const state = code => `${counts[code] ? "" : " is-empty"}${code === region ? " is-chosen" : ""}${code === pointed ? " is-pointed" : ""}`;
  return <section className="region-map" aria-labelledby="region-map-title">
      <header className="region-head">
        <div>
          <h2 id="region-map-title">{tx.title}</h2>
          <p>{tx.hint}</p>
        </div>
        <div className="region-periods" role="group" aria-label={tx.period}>
          {NEWS_PERIODS.map(value => <button key={value} type="button" aria-pressed={days === value}
            data-track-control="news_period" data-track-value={String(value)} onClick={() => onDays(value)}>{tx.periods[value]}</button>)}
        </div>
      </header>
      <div className="region-body">
        <div className="region-canvas">
          <svg className={`region-drawing${region ? " has-choice" : ""}`} viewBox={`-4 -4 ${MAP_WIDTH + 8} ${MAP_HEIGHT + 8}`} aria-hidden="true">
            <defs>
              <pattern id="region-hatch" width="9" height="9" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                <rect width="9" height="9" className="region-hatch-back" /><rect width="3" height="9" className="region-hatch-line" />
              </pattern>
            </defs>
            {/* Shaded by the square root: the capital has many times the news of any other region. */}
            {REGION_CODES.map(code => <path key={code} className={`region-shape${state(code)}`} d={REGION_SHAPES[code].d}
              style={counts[code] ? { "--share": `${18 + 62 * Math.sqrt(counts[code] / most)}%` } : { fill: "url(#region-hatch)" }} {...pointer(code)} />)}
            <path className="region-lead" d={`M${CAPITAL_MARK.x},${CAPITAL_MARK.y}L${REGION_SHAPES.tc.x},${REGION_SHAPES.tc.y}`} />
            {REGION_CODES.map(code => {
              const { x, y } = markAt(code);
              return <g key={code} className={`region-mark${state(code)}`} {...pointer(code)}>
                  <circle className="region-hit" cx={x} cy={y} r="26" />
                  <circle className="region-dot" cx={x} cy={y} r="20" />
                  <text x={x} y={y}>{counts[code] || 0}</text>
                </g>;
            })}
          </svg>
          {named && <p className="region-caption" aria-hidden="true"><strong>{names[named]}</strong><span>{storyCount(counts[named] || 0, undefined, language)}</span></p>}
        </div>
        <div className="region-list" role="group" aria-label={tx.title} ref={list}>
          <button type="button" className="region-all" aria-pressed={!region} data-track-control="news_region" data-track-value="all"
            onClick={() => onRegion(null)}><span>{tx.all}</span><b>{total}</b></button>
          {ordered.map(code => <button key={code} type="button" data-region={code} aria-pressed={code === region}
            data-track-control="news_region" data-track-value={code} className={pointed === code ? "is-pointed" : undefined}
            onClick={() => onRegion(code === region ? null : code)}
            onPointerEnter={() => setPointed(code)} onPointerLeave={() => setPointed(null)}>
              <span>{names[code]}</span>
              <i aria-hidden="true"><i style={{ width: `${100 * (counts[code] || 0) / most}%` }} /></i>
              <b>{counts[code] || 0}</b>
            </button>)}
        </div>
      </div>
      <p className="region-credit">{tx.credit}</p>
    </section>;
}
