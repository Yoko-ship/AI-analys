/**
 * Charts of the issuer page. Each is drawn at its card's real width (SVG
 * width/height equal the viewBox) and redrawn 180 ms after the width changes
 * (ТЗ «Графики»). Values arrive computed; these components only lay them out.
 */
import React from 'react';
import { useArrival } from '../../../shared/motion/arrival.js';
import { t } from './i18n.js';
import { money, nf, pct, share, signed } from './model.js';

/** The content width of an element, settled 180 ms after it last changed. */
export function useWidth(fallback = 600) {
  const ref = React.useRef(null);
  const [width, setWidth] = React.useState(fallback);
  React.useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return undefined;
    const read = () => {
      const style = getComputedStyle(node);
      const w = node.clientWidth - parseFloat(style.paddingLeft || 0) - parseFloat(style.paddingRight || 0);
      if (w > 0) setWidth(Math.floor(w));
    };
    read();
    let timer = 0;
    const observer = new ResizeObserver(() => { clearTimeout(timer); timer = setTimeout(read, 180); });
    observer.observe(node);
    return () => { clearTimeout(timer); observer.disconnect(); };
  }, []);
  return [ref, Math.max(260, width)];
}

const tipValue = ([, v, kind], unit, unitLabel) => kind === 'pct' ? pct(v) : `${money(v, unit)} ${unitLabel}`;

/** A chart card with a hover tip; `draw(width)` returns { svg, height, label }. */
export function ChartCard({ title, sub, unit, unitLabel = '', draw, tips, legend, className = '', highlight = false, note = null }) {
  const [ref, width] = useWidth();
  const drawing = useArrival();
  const [tip, setTip] = React.useState(null);
  const { svg, height, label, legendBelow } = draw(width);
  const move = event => {
    const col = event.target.closest?.('[data-i]');
    if (!col || !tips) { setTip(null); return; }
    const o = tips[+col.dataset.i];
    if (!o) { setTip(null); return; }
    const r = ref.current.getBoundingClientRect();
    setTip({ o, left: Math.min(r.width - 190, event.clientX - r.left + 12), top: event.clientY - r.top - 20 });
  };
  return <div className={`card chart ${highlight ? 'hl' : ''} ${className}`} ref={ref} onMouseMove={move} onMouseLeave={() => setTip(null)}>
    <h3>{title}</h3>{sub && <span className="u">{sub}</span>}
    <svg ref={drawing} width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label}>{svg}</svg>
    {(legend || legendBelow) && <div className="lg">{(legend || legendBelow).map(([name, color]) => <span key={name}><i style={{ background: color }} />{name}</span>)}</div>}
    {note}
    <div className={`ctip ${tip ? 'on' : ''}`} style={tip ? { left: tip.left, top: tip.top } : undefined} aria-hidden="true">
      {tip && <><b>{tip.o.l}</b>{tip.o.rows.map(row => <span key={row[0]}>{row[0]}<em>{tipValue(row, unit, unitLabel)}</em></span>)}{tip.o.note && <small>{tip.o.note}</small>}</>}
    </div>
  </div>;
}

const axisW = (text, min = 44) => Math.max(min, String(text).length * 6.8 + 12);

/** Grouped bars per period: series = [[name, color, values[], filed(i)]]; a bar whose `filed(i)` holds is only outlined. */
export function barsDrawing({ labels, series, cur, unit, stacked = false, describe }) {
  return width => {
    const H = 210, B = 26, T = 12;
    const vals = series.flatMap(s => s[2].filter(v => v != null));
    const tops = stacked ? labels.map((_, i) => series.reduce((a, s) => a + Math.max(0, s[2][i] || 0), 0)) : vals;
    const mx = Math.max(1e-9, ...tops), mn = stacked ? 0 : Math.min(0, ...vals);
    const L = axisW(money(mx, unit)), step = (width - L) / Math.max(1, labels.length);
    const Y = v => T + (mx - v) / (mx - mn) * (H - T - B), y0 = Y(0);
    const narrow = step < 56;
    const bw = stacked ? step * .5 : step * .7 / series.length;
    const cols = labels.map((l, i) => {
      const x = L + step * i;
      let acc = 0;
      const rects = series.map((s, j) => {
        const v = s[2][i];
        if (v == null) return null;
        if (stacked) {
          const y1 = Y(acc + v), y2 = Y(acc); acc += v;
          return <rect key={j} className="v" x={x + step / 2 - bw / 2} y={y1} width={bw} height={Math.max(0, y2 - y1)} rx={j === series.length - 1 ? 3 : 0} fill={s[1]} />;
        }
        const outlined = !!s[3]?.(i), color = v < 0 ? '#e2807a' : s[1];
        return <rect key={j} stroke={outlined ? color : undefined} className={`v grow-bar${v < 0 ? ' is-below' : ''}${outlined ? ' asfiled' : ''}`} x={x + step * .15 + j * bw} y={v >= 0 ? Y(v) : y0} width={Math.max(1, bw - 2)} height={Math.max(1, Math.abs(Y(v) - y0))} rx="3" fill={color} />;
      });
      return <g key={l} className={`col${i === cur ? ' cur' : ''}`} data-i={i} style={{ '--i': i }}>
        {stacked ? <g className="grow-bar">{rects}</g> : rects}
        <text className="ax" x={x + step / 2} y={H - 6} textAnchor="middle">{narrow ? l.short : l.label}</text>
        <rect className="hit" x={x} y="0" width={step} height={H} />
      </g>;
    });
    return {
      height: H, label: describe,
      svg: <>
        <line className="gl" x1={L} x2={width} y1={y0} y2={y0} />
        <line className="gl" x1={L} x2={width} y1={Y(mx)} y2={Y(mx)} strokeDasharray="3 4" />
        <text className="ax" x={L - 6} y={Y(mx) + 4} textAnchor="end">{money(mx, unit)}</text>
        <text className="ax" x={L - 6} y={y0 + 4} textAnchor="end">0</text>
        {cols}
      </>,
    };
  };
}

/** Lines over periods with end labels on wide charts, a legend on narrow ones. */
export function linesDrawing({ labels, series, cur, describe, wideRight = 170, coarse = 10, height = 220 }) {
  return width => {
    const all = series.flatMap(s => s[2].filter(v => v != null));
    if (!all.length) return { height: 40, label: describe, svg: null };
    let mx = Math.ceil(Math.max(coarse / 2, ...all) / coarse) * coarse;
    const mn = Math.min(0, Math.floor(Math.min(...all) / coarse) * coarse);
    if (mx - mn > coarse * 8) mx = mn + Math.ceil((mx - mn) / (coarse * 2)) * coarse * 2;
    const stp = mx - mn > coarse * 8 ? coarse * 2 : coarse;
    const H = height, L = 44, Rr = width < 640 ? 14 : wideRight, T = 12, B = 26;
    const step = (width - L - Rr) / Math.max(1, labels.length - 1), x = k => L + k * step, y = v => T + (mx - v) / (mx - mn) * (H - T - B);
    const grid = [];
    for (let v = mn; v <= mx; v += stp) grid.push(<g key={v}><line className="gl" x1={L} x2={width - Rr + 10} y1={y(v)} y2={y(v)} strokeDasharray={v === 0 ? undefined : '3 4'} /><text className="ax" x={L - 8} y={y(v) + 4} textAnchor="end">{v}%</text></g>);
    const ends = [];
    const lines = series.map(([name, color, values]) => {
      const pts = values.map((v, j) => v == null ? null : [x(j), y(v)]).filter(Boolean);
      const lastJ = values.map((v, j) => v == null ? -1 : j).filter(j => j >= 0).pop();
      if (lastJ != null) ends.push([y(values[lastJ]), `${name} ${nf(values[lastJ], 1)}%`, color]);
      return <g key={name}><polyline fill="none" stroke={color} strokeWidth="1.6" strokeLinejoin="round" points={pts.map(p => p.join(',')).join(' ')} />{pts.map((p, j) => <circle key={j} cx={p[0]} cy={p[1]} r="2.4" fill={color} />)}</g>;
    });
    ends.sort((a, b) => a[0] - b[0]);
    for (let j = 1; j < ends.length; j++) if (ends[j][0] - ends[j - 1][0] < 15) ends[j][0] = ends[j - 1][0] + 15;
    const wide = Rr > 100;
    return {
      height: H, label: describe, legendBelow: wide ? null : ends.map(([, t, c]) => [t, c]),
      svg: <>
        {cur >= 0 && <line x1={x(cur)} x2={x(cur)} y1={T} y2={H - B} stroke="var(--accent)" strokeOpacity=".35" strokeDasharray="2 3" />}
        {grid}
        {labels.map((l, k) => {
          // A point sits on the plot's edge; on a narrow chart the margin past the
          // last one is a few pixels, so its label ends at the chart's edge rather
          // than centring on the point and running out of it («9м 202»), as the
          // bars keep every label inside its own column.
          const edge = !wide && k === labels.length - 1 && labels.length > 1;
          return <text key={l.label} className="ax" x={edge ? width - 2 : x(k)} y={H - 6} textAnchor={edge ? 'end' : 'middle'} style={k === cur ? { fill: 'var(--text)' } : undefined}>{step < 56 ? l.short : l.label}</text>;
        })}
        {lines}
        {wide && ends.map(([yy, t, c]) => <text key={t} x={width - Rr + 16} y={yy + 4} style={{ font: '500 11.5px Inter,sans-serif', fill: c }}>{t}</text>)}
        {labels.map((l, k) => <g key={'h' + k} className="col" data-i={k}><rect className="hit" x={x(k) - step / 2} y="0" width={step} height={H} /></g>)}
      </>,
    };
  };
}

/** Tiny trend line for a statement row. */
export function Spark({ values }) {
  const pts = values.map((v, i) => [i, v]).filter(p => p[1] != null);
  if (pts.length < 2) return null;
  const W = 64, H = 18, mn = Math.min(...pts.map(p => p[1])), mx = Math.max(...pts.map(p => p[1]));
  const sx = i => 2 + i / Math.max(1, values.length - 1) * (W - 4), sy = v => mx === mn ? H / 2 : 2 + (mx - v) / (mx - mn) * (H - 4);
  const l = pts[pts.length - 1], f = pts[0], c = l[1] >= f[1] ? '#52bd92' : '#e2807a';
  return <svg className="spk" width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
    <polyline fill="none" stroke={c} strokeWidth="1.5" points={pts.map(p => sx(p[0]).toFixed(1) + ',' + sy(p[1]).toFixed(1)).join(' ')} />
    <circle cx={sx(l[0])} cy={sy(l[1])} r="2" fill={c} />
  </svg>;
}

/**
 * «Поток» of the server's flow: chain = [{l, v, share}] main nodes, steps[k] =
 * {ins, outs} between chain[k] and chain[k+1]; `rest` marks the difference the
 * statement lines do not explain. Only the drawing is laid out here.
 */
export function Sankey({ flow, fmt }) {
  const [ref, measured] = useWidth(760);
  const chain = flow.chain.map(c => [t(c.l), c.v, c.share]);
  const steps = flow.steps.map(st => ({ ins: st.ins.map(x => [t(x.l), x.v, x.rest]), outs: st.outs.map(x => [t(x.l), x.v, x.rest]) }));
  // `src`: what the first node is made of (a bank's interest and non-interest income), drawn as a column before it.
  const src = flow.src || [], cols = chain.length + (src.length ? 1 : 0);
  const W = Math.max(760, measured - 4), Hm = 200, yc = 230, s = Hm / chain[0][1], nw = 7;
  const X = k => 70 + (k + (src.length ? 1 : 0)) * (W - 210) / (cols - 1);
  const top = k => yc - chain[k][1] * s / 2;
  const band = (x1, a1, b1, x2, a2, b2) => { const xm = (x1 + x2) / 2; return `M ${x1} ${a1} C ${xm} ${a1}, ${xm} ${a2}, ${x2} ${a2} L ${x2} ${b2} C ${xm} ${b2}, ${xm} ${b1}, ${x1} ${b1} Z`; };
  const shapes = [], labels = [];
  let minY = 0, maxY = 0;
  steps.forEach((st, k) => {
    const x1 = X(k) + nw, x2 = X(k + 1), inSum = st.ins.reduce((a, x) => a + x[1], 0), outSum = st.outs.reduce((a, x) => a + x[1], 0), cont = chain[k][1] - outSum;
    const t1 = top(k), t2 = top(k + 1);
    shapes.push(<path key={`c${k}`} d={band(x1, t1, t1 + cont * s, x2, t2 + inSum * s, t2 + inSum * s + cont * s)} fill={k === 0 ? '#8e86d6' : '#52bd92'} opacity={k === 0 ? .3 : .2} />);
    let oy = t1 + cont * s, ny = yc + Hm / 2 + 46;
    const ox = (X(k) + X(k + 1)) / 2 + 10;
    st.outs.forEach(([l, v, rest], j) => {
      const h = Math.max(2, v * s);
      shapes.push(<g key={`o${k}${j}`}><path d={band(x1, oy, oy + v * s, ox, ny, ny + h)} fill="#e2807a" opacity=".2" /><rect x={ox} y={ny} width={nw - 2} height={h} rx="2" fill={rest ? '#9aa3b5' : '#e2807a'} /></g>);
      labels.push(<g key={`ol${k}${j}`}><text x={ox + 14} y={ny + 11} className="sk-l">{l}</text><text x={ox + 14} y={ny + 26} className="sk-v neg">−{fmt(v)}</text></g>);
      maxY = Math.max(maxY, ny + Math.max(h, 30)); oy += v * s; ny += Math.max(h, 30) + 14;
    });
    let iy = t2, my = yc - Hm / 2 - 50;
    const ix = (X(k) + X(k + 1)) / 2 - 30;
    st.ins.forEach(([l, v, rest], j) => {
      const h = Math.max(2, v * s); my -= h;
      shapes.push(<g key={`i${k}${j}`}><path d={band(ix + nw - 2, my, my + h, x2, iy, iy + v * s)} fill="#52bd92" opacity=".26" /><rect x={ix} y={my} width={nw - 2} height={h} rx="2" fill={rest ? '#9aa3b5' : '#52bd92'} /></g>);
      labels.push(<g key={`il${k}${j}`}><text x={ix - 6} y={my - 16} className="sk-l" textAnchor="end">{l}</text><text x={ix - 6} y={my - 2} className="sk-v pos" textAnchor="end">{signed(v, fmt(v))}</text></g>);
      minY = Math.min(minY, my - 30); iy += v * s; my -= 46;
    });
  });
  if (src.length) {
    const gap = 44, x0 = 70, total = src.reduce((a, x) => a + x.v, 0) * s + gap * (src.length - 1);
    let sy = yc - total / 2, ny = top(0);
    src.forEach((x, j) => {
      const h = Math.max(2, x.v * s);
      shapes.push(<g key={`s${j}`}><path d={band(x0 + nw, sy, sy + x.v * s, X(0), ny, ny + x.v * s)} fill="#8e86d6" opacity=".3" /><rect x={x0} y={sy} width={nw} height={h} rx="2" fill="#a39ae6" /></g>);
      labels.push(<g key={`sl${j}`}><text x={x0} y={sy - 24} className="sk-l">{t(x.l)}</text><text x={x0} y={sy - 9} className="sk-v">{fmt(x.v)} · {share(x.share)}</text></g>);
      minY = Math.min(minY, sy - 40); maxY = Math.max(maxY, sy + h); sy += h + gap; ny += x.v * s;
    });
  }
  chain.forEach(([l, v], k) => {
    const h = v * s, y = top(k);
    shapes.push(<rect key={`n${k}`} x={X(k)} y={y} width={nw} height={Math.max(2, h)} rx="2" fill={k === 0 ? '#a39ae6' : '#52bd92'} />);
    labels.push(<g key={`nl${k}`}><text x={X(k) + nw / 2} y={y - 24} textAnchor="middle" className="sk-l b">{l}</text><text x={X(k) + nw / 2} y={y - 9} textAnchor="middle" className="sk-v">{fmt(v)} · {share(chain[k][2])}</text></g>);
  });
  const y0 = Math.min(0, minY) - 6, height = Math.max(maxY, yc + Hm / 2) - Math.min(0, minY) + 22;
  return <div className="skw" ref={ref}>
    <svg className="sk" width={W} height={height} viewBox={`0 ${y0} ${W} ${height}`} role="img" aria-label={`${t('Поток')}: ${chain.map(([l, v]) => `${l} ${fmt(v)}`).join(', ')}`}>{shapes}{labels}</svg>
  </div>;
}
