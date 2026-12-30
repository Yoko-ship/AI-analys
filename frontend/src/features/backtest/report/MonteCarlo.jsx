import React from "react";
import { useBacktest } from "../Context.jsx";
import { useBackground } from "../data/useBackground.js";
import { Icon } from "../ui/Icon.jsx";
import { useWidth } from "../ui/useWidth.js";
import { amount, percent, plain, result, share } from "../model/format.js";
import { Busy } from "./Notes.jsx";
import { tone } from "./tone.js";

const FAN = { height: 260, left: 4, right: 62, top: 10, bottom: 22 };
const HISTOGRAM = { height: 180, top: 24, bottom: 22 };

/** The corridor of the capital on a logarithmic scale, with what really happened over it. */
function Fan({ bands, real }) {
  const { copy, lang } = useBacktest();
  const [ref, width] = useWidth();
  const { height, left, right, top, bottom } = FAN, last = real.length - 1;
  const least = Math.log(Math.max(1, Math.min(...bands.p5, ...real))), most = Math.log(Math.max(1, ...bands.p95, ...real));
  const x = (i) => left + (i / last) * (width - left - right);
  const y = (value) => top + (1 - (Math.log(Math.max(1, value)) - least) / (most - least || 1)) * (height - top - bottom);
  const points = (values) => Array.from(values, (value, i) => `${x(i).toFixed(1)},${y(value).toFixed(1)}`);
  const line = (values) => `M${points(values).join("L")}`;
  const band = (upper, lower) => `M${points(upper).join("L")}L${points(lower).reverse().join("L")}Z`;
  const levels = [0, 1, 2, 3, 4].map((step) => Math.exp(least + ((most - least) * step) / 4));
  return (
    <div className="bt-svg" ref={ref}>
      <svg width={width} height={height} role="img" aria-label={copy.mc.fan} data-testid="bt-fan">
        {levels.map((value, i) => <g key={i}><path className="bt-svg-grid" d={`M${left} ${y(value)}H${width - right}`} /><text x={width - right + 6} y={y(value) + 4}>{amount(value, lang)}</text></g>)}
        <path className="bt-fan-wide" d={band(bands.p95, bands.p5)} /><path className="bt-fan-half" d={band(bands.p75, bands.p25)} />
        <path className="bt-svg-start" d={`M${left} ${y(real[0])}H${width - right}`} />
        <path className="bt-fan-middle" d={line(bands.p50)} /><path className="bt-fan-real" d={line(real)} />
        <text x={left} y={height - 5}>{copy.mc.start}</text><text x={width - right} y={height - 5} textAnchor="end">{plain(real.length, lang, 0)} {copy.time.bars(real.length)}</text>
      </svg>
    </div>
  );
}

function Histogram({ histogram: { from, to, bins }, real }) {
  const { copy, lang } = useBacktest();
  const [ref, width] = useWidth(320);
  const { height, top, bottom } = HISTOGRAM;
  const most = Math.max(...bins), step = width / bins.length, room = height - top - bottom;
  const at = Math.min(1, Math.max(0, (real - from) / (to - from || 1))) * width;
  return (
    <div className="bt-svg" ref={ref}>
      <svg width={width} height={height} role="img" aria-label={copy.mc.histogram} data-testid="bt-histogram">
        {bins.map((count, i) => { const tall = (count / most) * room; return <rect key={i} className={from + ((to - from) * (i + 1)) / bins.length <= 0 ? "is-loss" : "is-gain"} x={i * step + 1} y={height - bottom - tall} width={Math.max(1, step - 2)} height={tall} rx="1.5" />; })}
        <path className="bt-histogram-real" d={`M${at} ${top - 6}V${height - bottom}`} />
        <text className="is-real" x={at + (at > width / 2 ? -6 : 6)} y={12} textAnchor={at > width / 2 ? "end" : "start"}>{copy.mc.mark}</text>
        <text x={0} y={height - 5}>{percent(from, lang, 0)}</text><text x={width} y={height - 5} textAnchor="end">{percent(to, lang, 0)}</text>
      </svg>
    </div>
  );
}

export function MonteCarlo() {
  const { state, outcome: { result: run, stats }, copy, lang } = useBacktest();
  // The first set is always the same one, so that a link gives the same figures.
  const [seed, setSeed] = React.useState(1);
  const input = React.useMemo(() => (stats.trades ? { equity: run.equity, seed } : null), [run, stats.trades, seed]);
  const { result: found, busy, failed } = useBackground("monteCarlo", input);
  if (!stats.trades) return <p className="bt-empty">{copy.mc.none}</p>;
  if (failed) return <p className="bt-empty" role="alert">{copy.note.failedCalc}</p>;
  if (!found) return <Busy />;
  const tiles = [
    [copy.mc.median, percent(found.final.median, lang), tone(found.final.median), copy.mc.medianNote],
    [copy.mc.worst, percent(found.final.worst5, lang), tone(found.final.worst5), copy.mc.worstNote],
    [copy.mc.loss, share(found.lossPct, lang), "", copy.mc.lossNote],
    [copy.mc.drawdown, percent(found.drawdown.median, lang), tone(found.drawdown.median), copy.mc.drawdownNote(percent(found.drawdown.worst5, lang))],
  ];
  return (
    <div aria-busy={busy} data-testid="bt-mc">
      <p className="bt-hint">{state.interval === "D" ? copy.mc.lead : copy.mc.leadCandles}</p>
      <dl className="bt-tiles">{tiles.map(([name, value, color, note]) => <div key={name}><dt>{name}</dt><dd><b className={color}>{value}</b><small>{note}</small></dd></div>)}</dl>
      <p className="bt-verdict is-fair"><i aria-hidden="true" /><span>{copy.mc.real(result(found.real, lang), plain(found.rankPct, lang, 0))}{copy.mc[found.verdict]}</span></p>
      <div className="bt-mc-charts">
        <figure><figcaption>{copy.mc.fan}</figcaption><Fan bands={found.bands} real={run.equity.length === found.bands.p50.length ? run.equity : found.bands.p50} />
          <ul className="bt-legend"><li><i className="is-fan-wide" />{copy.mc.most}</li><li><i className="is-fan-half" />{copy.mc.half}</li><li><i className="is-fan-middle" />{copy.mc.middle}</li><li><i className="is-fan-real" />{copy.mc.actual}</li></ul></figure>
        <figure><figcaption>{copy.mc.histogram}</figcaption><Histogram histogram={found.histogram} real={found.real} /></figure>
      </div>
      <button type="button" className="bt-button" data-testid="bt-mc-again" onClick={() => setSeed(seed + 1)}><Icon name="dices" size={16} />{copy.mc.again}</button>
    </div>
  );
}
