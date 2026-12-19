/** Small pieces every tab of the issuer page shares. */
import { roundedDisplayValue } from '../../../lib/format.js';
import React from 'react';
import { downloadCsv } from '../../../shared/TerminalTables.jsx';
import { downloadFile } from '../../../session/download.js';
import { Spark } from './charts.jsx';
import { kpiSize, nf, axisLabel, bridge } from './model.js';

export function Kpi({ label, value, unit, negative = false }) {
  return <div className="card kpi"><span>{label}</span><b className={`${negative ? 'neg' : ''} ${kpiSize(value)}`}>{value}{unit && value !== '—' && <small>{unit}</small>}</b></div>;
}
export const pctText = v => v == null || !Number.isFinite(v) ? '—' : nf(v, v === 0 ? 0 : 1) + '%';
export function KpiPct({ label, value, digits = 2 }) {
  return <div className="card kpi"><span>{label}</span><b className={value < 0 ? 'neg' : ''}>{value == null || !Number.isFinite(value) ? '—' : nf(value, digits) + '%'}</b></div>;
}

/** The yellow «За X … — показан Y.» line when the chosen period lacks the data. */
export function FbNote({ ctx, got, what }) {
  if (got === ctx.sel) return null;
  return <p className="gnote">За {ctx.grid.short[ctx.sel]} {what} — показан {ctx.grid.short[got]}.</p>;
}

/** A segmented switch: options = [[value, label, {disabled,title,count}]]. */
export function Seg({ value, options, onChange, label, className = '' }) {
  return <span className={`seg ${className}`} role="group" aria-label={label}>
    {options.map(([v, l, o = {}]) => <button key={String(v)} type="button" className={v === value ? 'on' : ''} aria-pressed={v === value}
      disabled={o.disabled} title={o.title} onClick={() => onChange(v)}>{l}{o.count != null && <span className="cnt">{o.count}</span>}</button>)}
  </span>;
}

/** «Скачать ▾» style menu that closes on an outside click or Esc. */
export function Menu({ label, items, primary = false }) {
  const [open, setOpen] = React.useState(false);
  const ref = React.useRef(null);
  React.useEffect(() => {
    if (!open) return undefined;
    const close = e => { if (e.type === 'keydown' ? e.key === 'Escape' : !ref.current?.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', close); };
  }, [open]);
  return <span className="more" ref={ref}>
    <button type="button" className={`btn ${primary ? 'pri' : ''}`} aria-expanded={open} aria-haspopup="menu" onClick={() => setOpen(o => !o)}>{label} ▾</button>
    <div className={`menu ${open ? 'on' : ''}`} role="menu">
      {items.map(([text, run]) => <button key={text} type="button" role="menuitem" onClick={() => { setOpen(false); run(); }}>{text}</button>)}
    </div>
  </span>;
}

export function CsvButton({ rows, name }) {
  return <button type="button" className="btn" onClick={() => downloadCsv(rows(), name)}>Скачать CSV</button>;
}

export function EmptyCard({ title, children }) {
  return <div className="card box empty"><b>{title}</b>{children && <p>{children}</p>}</div>;
}

/** Statement table: rows = [[code, label, total]] with values[] per period. */
export function StatementTable({ ctx, title, unitNote, groups, cols, exportPath, highlight = true }) {
  const [closed, setClosed] = React.useState({});
  const [query, setQuery] = React.useState('');
  const [failed, setFailed] = React.useState(false);
  const q = query.trim().toLowerCase();
  const span = cols.length + 2;
  const cell = v => v == null ? <span style={{ color: 'var(--muted)' }}>—</span> : ctx.f(v);
  const download = ext => () => {
    setFailed(false);
    downloadFile(`${exportPath}`.replace('{ext}', ext), `${ctx.co.ticker}.${ext}`, ctx.apiFetch).catch(() => setFailed(true));
  };
  return <div className="card stm">
    <div className="stm-h"><h3>{title}</h3>
      <span className="unit">{ctx.U} сум · {unitNote}</span><span className="sp" />
      <input className="inp" type="search" placeholder="Найти показатель" aria-label="Найти показатель" value={query} onChange={e => setQuery(e.target.value)} />
      {exportPath && <Menu label="Скачать" items={[['Excel (XLSX)', download('xlsx')], ['CSV', download('csv')]]} />}
    </div>
    {failed && <p className="gnote" role="alert">Не удалось скачать файл.</p>}
    <div className="tbl"><table data-own-export><thead><tr><th>Показатель</th><th className="dyn">Динамика</th>
      {cols.map(i => <th key={i} className={highlight && i === ctx.sel ? 'cur' : ''}>{ctx.grid.short[i]}</th>)}</tr></thead>
      <tbody>{groups.map(g => <React.Fragment key={g.id}>
        {g.title && <tr className="grp" onClick={() => setClosed(c => ({ ...c, [g.id]: !c[g.id] }))}><td colSpan={span}>
          <button type="button" className="grp-btn" aria-expanded={!closed[g.id]}>{closed[g.id] ? '▸' : '▾'} {g.title}</button></td></tr>}
        {g.rows.map(r => {
          const hidden = closed[g.id] || (q && !r.label.toLowerCase().includes(q));
          if (hidden) return null;
          return <tr key={r.code} className={r.total ? 'tot' : ''}>
            <td>{r.label}{r.small && <small>{r.small}</small>}</td>
            <td className="dyn"><Spark values={r.values.filter((_, i) => i !== ctx.grid.ytd)} /></td>
            {cols.map(i => <td key={i} className={`${r.values[i] < 0 ? 'neg' : ''}${highlight && i === ctx.sel ? ' cur' : ''}`}
              style={r.dim?.(i) ? { opacity: .45 } : undefined} title={r.dim?.(i) ? 'Баланс за этот год не сходится — цифры под вопросом' : undefined}>{cell(r.values[i])}</td>)}
          </tr>;
        })}
      </React.Fragment>)}</tbody></table></div>
  </div>;
}

/** «Мост»: waterfall rows; steps = [[label, value, 'tot'|'d', sub?]]. */
export function Bridge({ ctx, steps, base, baseLabel }) {
  const { segs, lo, X } = bridge(steps);
  return <div className="wf"><div className="whead"><span>Статья</span><span /><span>{ctx.U} сум</span><span>{baseLabel}</span></div>
    {segs.map(s => <React.Fragment key={s.l}>
      <div className={`wr ${s.k === 'tot' ? 'tot' : s.v < 0 ? 'neg' : 'pos'}`}>
        <span className="wl">{s.l}</span>
        <span className="wt">{lo < 0 && <u style={{ left: `${X(0)}%` }} />}<s style={{ left: `${X(s.a)}%`, width: `${X(s.b) - X(s.a)}%` }} /></span>
        <span className="wv">{s.k === 'tot' ? '' : s.v > 0 ? '+' : ''}{ctx.f(s.v)}</span>
        <span className="wp">{base ? roundedDisplayValue(s.v / base * 100) + '%' : ''}</span>
      </div>
      {s.sub && s.sub.some(x => x[1]) && <div className="wsub">{s.sub.filter(x => x[1]).map(([n, v], j) => <React.Fragment key={n}>{j > 0 && ' · '}{n} <b>{ctx.f(v)}</b></React.Fragment>)}</div>}
    </React.Fragment>)}
  </div>;
}

/** 100% bar of parts with a legend showing the share change since `from`. */
export function ShareBar({ ctx, title, total, parts, before, fromLabel }) {
  const shown = parts.filter(x => x[1] > 0 || (before && (before.p.find(y => y[0] === x[0]) || [0, 0])[1] > 0));
  return <div className="sgrp"><div>{title}<span>{ctx.f(total)} {ctx.U}</span></div>
    <div className="sbar">{parts.filter(x => x[1] > 0).map(([n, v, c]) => { const sh = v / total * 100; return <i key={n} style={{ width: `${sh}%`, background: c }} title={`${n}: ${ctx.f(v)} ${ctx.U} · ${nf(sh, 1)}%`}>{sh >= 9 && <em>{roundedDisplayValue(sh)}%</em>}</i>; })}</div>
    <div className="slg">{shown.map(([n, v, c]) => {
      const sh = v / total * 100, f0 = before ? before.p.find(y => y[0] === n) : null, s0 = f0 ? f0[1] / before.A * 100 : null, dd = s0 == null ? null : sh - s0;
      return <div key={n}><i style={{ background: c }} /><span>{n}</span><b>{ctx.f(v)}</b>
        <small className={dd == null || Math.abs(dd) < 1 ? '' : dd > 0 ? 'up' : 'dn'} title={fromLabel ? `Изменение доли с ${fromLabel}` : undefined}>{dd == null ? '' : (dd > 0 ? '+' : dd < 0 ? '−' : '') + Math.abs(roundedDisplayValue(dd)) + ' п.п.'}</small></div>;
    })}</div>
  </div>;
}

const MONTHS = ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'];
export const periodText = (grid, i) => i === grid.ytd ? `январь–${MONTHS[grid.months - 1]} ${grid.keys[i].slice(5, 9)}` : `${grid.short[i]} год`;
const MONTHS_GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
export const balanceDate = (grid, i) => i === grid.ytd ? `${+grid.ytdDate.slice(8, 10)} ${MONTHS_GEN[+grid.ytdDate.slice(5, 7) - 1]} ${grid.ytdDate.slice(0, 4)}` : `31 декабря ${grid.short[i]}`;
export const labelsFor = (grid, idx) => idx.map(i => ({ label: axisLabel(grid, i), short: axisLabel(grid, i, true) }));
