/** Small pieces every tab of the issuer page shares. */
import React from 'react';
import { createPortal } from 'react-dom';
import { downloadCsv } from '../../../shared/TerminalTables.jsx';
import { saveWorkbook } from '../../../lib/xlsx.js';
import { logTerminalEvent } from '../../../lib/terminalJournal.js';
import { CATALOG_STANDARDS } from '../../../lib/terminalWorkspace.js';
import { downloadFile } from '../../../session/download.js';
import { useArrival } from '../../../shared/motion/arrival.js';
import { CountUp } from '../../../shared/motion/CountUp.jsx';
import { Spark } from './charts.jsx';
import { lang, t, tn } from './i18n.js';
import { dated, drawnIn, fixedIn, statementSheet } from './sheets.js';
import { warningsOn } from '../../../lib/metricMarks.js';
import { isTwelve, metricAxis, metricCell, whyMissing, whyNoLine } from './reasons.js';
import { balanceDiffers, balanceUnsound, PART_COLOR, amountIn, axisLabel, bridgeX, kpiSize, nf, perShare, share, signed, whole, whyCorrected } from './model.js';

const GAP = 6, EDGE = 8, BARS = '.topbar,.uzc .tabs,.uzc .bnav';
/** Whether any of the sign can still be seen: not scrolled out of its table or strip, nor under a bar or a pinned column. */
const inSight = sign => {
  const r = sign.getBoundingClientRect();
  return [[.5, .5], [.1, .1], [.9, .1], [.1, .9], [.9, .9]].some(([x, y]) => sign.contains(document.elementFromPoint(r.left + r.width * x, r.top + r.height * y)));
};
/**
 * The words that open at a tapped sign. They are drawn on the page itself, not
 * inside the sign: a scrolled table or a strip of charts would cut them off.
 * Under the sign, above it where there is more room, always between the bars.
 * They go with their sign: once it is scrolled out of sight, they close.
 */
function Popover({ children, onClose }) {
  const mark = React.useRef(null), box = React.useRef(null), [page, setPage] = React.useState(null);
  React.useLayoutEffect(() => setPage(mark.current.closest('.uzc') || document.body), []);
  React.useLayoutEffect(() => {
    if (!page) return undefined;
    const sign = mark.current.parentElement;
    const place = () => {
      const el = box.current, r = sign.getBoundingClientRect(), { clientWidth, clientHeight } = document.documentElement;
      let top = 0, bottom = clientHeight;
      for (const bar of document.querySelectorAll(BARS)) {
        const b = bar.getBoundingClientRect();
        if (!b.height) continue;
        if (b.top + b.bottom < r.top + r.bottom) top = Math.max(top, b.bottom); else bottom = Math.min(bottom, b.top);
      }
      el.style.maxHeight = '';
      const below = bottom - EDGE - r.bottom - GAP, above = r.top - GAP - EDGE - top, up = el.offsetHeight > below && above > below;
      el.style.maxHeight = `${Math.max(up ? above : below, 0)}px`;
      el.style.top = `${up ? r.top - GAP - el.offsetHeight : r.bottom + GAP}px`;
      el.style.left = `${Math.max(EDGE, Math.min(clientWidth - EDGE - el.offsetWidth, r.left + (r.width - el.offsetWidth) / 2))}px`;
    };
    place();
    // Moved along first: left where they were, the words themselves could cover the sign.
    const moved = e => { if (e.target === box.current) return; place(); if (!inSight(sign)) onClose(); };
    // The end of a tap, not its start: a swipe begins with a touch too, and Safari gives a tapped button no focus to lose.
    const tapped = e => { if (!sign.contains(e.target) && !box.current?.contains(e.target)) onClose(); };
    const key = e => { if (e.key === 'Escape') onClose(); };
    const on = [[window, 'scroll', moved], [window, 'resize', moved], [document, 'pointerup', tapped], [document, 'keydown', key]];
    on.forEach(([at, what, f]) => at.addEventListener(what, f, true));
    // A card that arrives late moves the sign without a scroll: only the page's own size tells of it.
    const grown = new ResizeObserver(moved);
    grown.observe(page);
    return () => { grown.disconnect(); on.forEach(([at, what, f]) => at.removeEventListener(what, f, true)); };
  }, [page, onClose]);
  // A press on the words neither takes the focus from the sign nor counts as a tap on it.
  return <><i ref={mark} style={{ display: 'none' }} />{page && createPortal(<span ref={box} className="dqpop" role="tooltip"
    onMouseDown={e => e.preventDefault()} onClick={e => e.stopPropagation()}>{children}</span>, page)}</>;
}

/** A sign whose words open at a tap: one at a time, closed by a second tap, a tap elsewhere, Escape or Tab. `onTap` is what else a tap does. */
export function Sign({ text, label = text, className, style, onTap, children, ...rest }) {
  const [open, setOpen] = React.useState(false), close = React.useCallback(() => setOpen(false), []);
  return <button type="button" {...rest} className={className} style={style} title={text} aria-label={label} aria-expanded={open}
    onClick={() => { setOpen(o => !o); onTap?.(); }} onBlur={close}>{children}{open && <Popover onClose={close}>{text}</Popover>}</button>;
}

/** A dash or a mark that says why: the words on hover, and on a tap where there is none. */
export function Why({ text, children, className = '' }) {
  if (!text) return children;
  return <Sign text={text} label={typeof children === 'string' ? `${children}: ${text}` : text} className={`why ${className}`}>{children}</Sign>;
}

/** The company's eight figures: the tiles rise in turn and their numbers count up, once for each company. */
export function KpiTiles({ children }) {
  return <div className="kpis kpis-8" ref={useArrival()}>{React.Children.toArray(children).map((tile, i) => <div key={tile.key} className="rise-tile" style={{ '--i': i }}>{tile}</div>)}</div>;
}
/** A figure that counts up, or a dash that says why there is none. */
export function Kpi({ label, value, unit, negative = false, why = null, size = kpiSize(value), note = null, mark = null, words = t('как в отчёте · не сходится'), ...rest }) {
  const none = value === '—';
  return <div className="card kpi" {...rest}><span>{label}</span>
    <b className={none ? '' : `${negative ? 'neg' : ''} ${size}`}>{none ? <Why text={why}>—</Why> : <CountUp text={value} language={lang()} />}{unit && !none && <small>{unit}</small>}</b>{note && !none && <em>{note}</em>}
    {mark && <em className="mark"><Why text={mark}>{words}</Why></em>}</div>;
}
/** The amount of a filed line, marked where the report's own lines contradict it, or a dash that says why there is none. */
export function LineKpi({ ctx, label, code, i, value = ctx.co.g(code, i) }) {
  const { co } = ctx, mark = value == null ? co.filedMark(code, i) : null, v = mark ? co.asFiled[code][i].v : value;
  return <Kpi label={label} value={ctx.f(v)} unit={ctx.U} negative={v < 0} why={v == null ? whyNoLine(co, code, i) : null} mark={mark} />;
}
/** An indicator of period i with its twelve months, its mark, or the reason it is not there. */
export function MetricKpi({ ctx, label, k, i, digits = 2 }) {
  const { co } = ctx, c = metricCell(co, k, i, '%'), period = isTwelve(co, i) && co.twelve.metrics?.[k] && co.twelve.metrics[k].status !== 'sound_year' ? metricAxis(co, i) : null;
  return <div className="card kpi" data-metric={k}><span>{label}</span>
    <b className={c.words ? 'words' : c.value < 0 ? 'neg' : ''}>{c.value == null ? <Why text={c.why}>{c.words || '—'}</Why> : <CountUp text={nf(c.value, digits) + '%'} language={lang()} />}</b>
    {c.value != null && period && <em>{period}</em>}
    {c.notes.length > 0 && <em className="mark"><Why text={c.why}>{c.notes.join(' · ')}</Why></em>}</div>;
}
/** EPS of the shown income statement, as the server computed it. */
export function EpsKpi({ ctx, pl }) {
  const { co, ccy } = ctx, eps = co.eps[pl] ?? null, profit = co.kind === 'bank' ? 'NP' : 'F2270';
  return <Kpi data-testid="kpi-eps" title={t('Чистая прибыль за период, без пересчёта на год, на текущее число акций всех типов')}
    label={t('Прибыль на акцию · EPS')} negative={eps < 0} size="" value={eps == null ? '—' : perShare(eps)} unit={ccy === 'USD' ? '$' : t('сум')} note={co.grid.short[pl]}
    why={co.g(profit, pl) == null ? whyNoLine(co, profit, pl) : t('Нет числа акций компании, поэтому прибыль на акцию не посчитать')} />;
}
/** D/E of the shown balance, as the server computed it. */
export function DebtKpi({ ctx, balance }) {
  const own = ctx.co.de[balance] ?? null, earlier = own == null ? metricCell(ctx.co, 'de', balance, '×') : null; // the last sound year's, where the report is refused
  const doubted = earlier?.value != null && earlier.notes.length > 0, de = doubted ? earlier.value : own;
  return <Kpi data-testid="kpi-de" title={t('Все обязательства на собственный капитал; у банков в обязательства входят депозиты')}
    label={t('Долг / капитал · D/E')} size="" value={de == null ? '—' : nf(de, 2) + '×'} why={de == null ? whyMissing(ctx.co, 'de', balance) : null}
    mark={doubted ? earlier.why : null} words={doubted ? earlier.notes.join(' · ') : undefined} />;
}

/** A card's place while its answer is on its way, or another try where it did not come. */
export function PeersPending({ ctx, state = ctx.peerState, failed = 'Не удалось загрузить данные аналогов' }) {
  if (state?.error) return <div className="card box err" role="alert"><b>{t(failed)}</b> <button type="button" className="btn" onClick={state.retry}>{t('Повторить')}</button></div>;
  return <div className="card box skel" aria-busy="true"><span className="sk-line" /><span className="sk-line short" /></div>;
}

/** The yellow «За X … — показан Y.» line when the chosen period lacks the data. */
export function FbNote({ ctx, got, what }) {
  if (got === ctx.sel) return null;
  return <p className="gnote">{t('За {a} {what} — показан {b}.', { a: ctx.grid.short[ctx.sel], what: t(what), b: ctx.grid.short[got] })}</p>;
}

/** A segmented switch: options = [[value, label, {disabled,title,count}]]. */
export function Seg({ value, options, onChange, label, className = '' }) {
  return <span className={`seg ${className}`} role="group" aria-label={label}>
    {options.map(([v, l, o = {}]) => <button key={String(v)} type="button" className={v === value ? 'on' : ''} aria-pressed={v === value}
      disabled={o.disabled} title={o.title} onClick={() => onChange(v)}>{l}{o.count != null && <span className="cnt">{o.count}</span>}</button>)}
  </span>;
}

/**
 * НСБУ / МСФО of the header and the phone sheet. The page itself is the НСБУ
 * one. While the catalogue offers a single standard (CATALOG_STANDARDS) there
 * is nothing to choose, so it is a plain word.
 */
export function StandardSwitch({ msfoCount = 0, onForm, full = false }) {
  if (CATALOG_STANDARDS.length < 2) return <span className="std-one" title={t('Стандарт')}>{t('НСБУ')}</span>;
  const msfo = { disabled: !msfoCount, title: msfoCount ? `${t('МСФО')} — ${msfoCount} ${tn(msfoCount, 'отчёт', 'отчёта', 'отчётов')}` : t('Отчётов МСФО нет') };
  return <Seg className={full ? 'full' : ''} label={t('Стандарт')} value="NSBU" options={[['NSBU', t('НСБУ')], ['MSFO', t('МСФО'), msfo]]} onChange={v => { if (v !== 'NSBU') onForm(v); }} />;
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

const download = (name, sheet) => { saveWorkbook(name, dated(sheet)); logTerminalEvent('export', {}); };

/** Downloads the table as an Excel workbook; `sheet()` is one of sheets.js, built on the click. */
export function ExcelButton({ sheet, name }) {
  return <button type="button" className="btn" onClick={() => download(name, sheet())}>{t('Скачать Excel')}</button>;
}

/** «Рынок» of a past year: today's price says nothing of it, so the table gives way to this. */
export function PastMarket({ ctx }) {
  const { grid, peers } = ctx, go = ctx.years.includes(peers.live) ? peers.live : ctx.years[ctx.years.length - 1];
  return <div className="empty"><b>{t('Рыночные показатели есть только за {p}', { p: grid.short[peers.live] })}</b>
    <p>{ctx.kind === 'bank' ? t('P/E, P/B и дивидендная доходность — по сегодняшней цене акции.') : t('P/E, P/B, дивидендная доходность и другие рыночные показатели считаются по сегодняшней цене акции.')} {t('С другими компаниями сравниваем только по ней. Показатели этой компании на конец прошлых лет — на вкладке «Коэффициенты».')}</p>
    {/* The button goes away with the year: focus follows to the year now chosen. */}
    <button type="button" className="btn" style={{ marginTop: 12 }} onClick={() => { ctx.choosePeriod(go); setTimeout(() => document.querySelector('.gbar [aria-label] button[aria-pressed="true"]')?.focus()); }}>{t('Показать {p}', { p: grid.short[go] })}</button></div>;
}

export function EmptyCard({ title, children }) {
  return <div className="card box empty"><b>{title}</b>{children && <p>{children}</p>}</div>;
}

// A long group does not keep its reader waiting: the rows past the twelfth come with it.
const LAST_IN_TURN = 11;

/** A group of statement rows, which come in turn when the group is first seen. */
function RowGroup({ children }) { return <tbody ref={useArrival(2400)}>{children}</tbody>; }

/** The sign of an amount the report's own lines contradict. */
const sign = () => warningsOn() ? '⚠' : '≠';

/**
 * Statement table: rows = [{code,label,total,values}] with values[] per column of `grid`
 * (the year grid, or the quarters). `freq` shows the «Годовые / Кварталы» switch, kept in ctx.ui.
 * A row's `filed(i)` is what the checks refused there: {v, why}, an amount the report's own lines contradict,
 * printed with «≠» (⚠ while the owner has the warnings on) and left out of the trend, or a dash (`v` null) that says why; `why(i)` words any other dash.
 * Its `fixed(i)` is what the report says where the amount shown is a corrected one, a sound figure marked «*».
 */
export function StatementTable({ ctx, title, unitNote, groups, cols, exportPath, highlight = true, search = true, freq = true,
  grid = ctx.grid, cur = i => highlight && i === ctx.sel, dimTitle = t('Баланс за этот год не сходится — цифры под вопросом'),
  note = null, status = null, scrollEnd = false, fileName = null }) {
  const [closed, setClosed] = React.useState({});
  const [query, setQuery] = React.useState('');
  const [failed, setFailed] = React.useState(false);
  const box = React.useRef(null);
  const q = query.trim().toLowerCase();
  const span = cols.length + 2;
  const filedAt = (r, i) => r.values[i] == null ? r.filed?.(i) || null : null;
  const some = test => groups.some(g => g.rows.some(r => cols.some(i => test(r, i))));
  const marked = some((r, i) => filedAt(r, i)?.v != null), corrected = some(fixedIn);
  const cell = (r, i) => {
    const filed = filedAt(r, i);
    if (filed?.v != null) return <Sign text={filed.why} label={`${ctx.f(filed.v)}: ${filed.why}`} className="why asfiled">{ctx.f(filed.v)}<i>{sign()}</i></Sign>;
    if (filed) return <Why text={filed.why}>—</Why>;
    const fixed = fixedIn(r, i), why = fixed && whyCorrected(fixed, `${ctx.f(fixed.filed)} ${ctx.UC}`);
    if (fixed) return <Sign text={why} label={`${ctx.f(r.values[i])}: ${why}`} className="why fixed">{ctx.f(r.values[i])}<i>*</i></Sign>;
    return r.values[i] == null ? <span style={{ color: 'var(--muted)' }} title={r.why?.(i)}>—</span> : ctx.f(r.values[i]);
  };
  // The newest quarters are on the right of a long row: open there.
  React.useEffect(() => { if (scrollEnd && box.current) box.current.scrollLeft = box.current.scrollWidth; }, [scrollEnd, cols.length]);
  const fetchFile = ext => () => {
    setFailed(false);
    downloadFile(`${exportPath}`.replace('{ext}', ext), `${ctx.co.ticker}.${ext}`, ctx.apiFetch).catch(() => setFailed(true));
  };
  return <div className="card stm">
    <div className="stm-h"><h3>{title}</h3>
      {freq && <Seg label={t('Периодичность')} value={ctx.ui.freq || 'y'} onChange={v => ctx.setUi({ freq: v })}
        options={[['y', t('Годовые')], ['q', t('Кварталы')]]} />}
      <span className="unit">{ctx.UC} · {unitNote}</span><span className="sp" />
      {search && <input className="inp" type="search" placeholder={t('Найти показатель')} aria-label={t('Найти показатель')} value={query} onChange={e => setQuery(e.target.value)} />}
      {exportPath && <Menu label={t('Скачать')} items={[['Excel (XLSX)', fetchFile('xlsx')], ['CSV', fetchFile('csv')]]} />}
      {/* Quarters download as shown: the server's quarter export would print the withdrawn quarters. */}
      {!exportPath && fileName && !status && <Menu label={t('Скачать')} items={[
        ['Excel (XLSX)', () => download(fileName, statementSheet({ ctx, title, unitNote, groups, cols, grid, dimTitle }))],
        ['CSV', () => downloadCsv([[t('Показатель'), ...cols.map(i => grid.short[i])],
          ...groups.flatMap(g => g.rows.map(r => [r.label, ...cols.map(i => amountIn(drawnIn(r, i), ctx.unit))]))], fileName)]]} />}
    </div>
    {failed && <p className="gnote" role="alert">{t('Не удалось скачать файл.')}</p>}
    {note}
    {status ? <p className="gnote stm-status" role="status">{status}</p>
      : <div className="tbl" ref={box}><table data-own-export><thead><tr><th>{t('Показатель')}</th><th className="dyn">{t('Динамика')}</th>
      {cols.map(i => <th key={i} className={cur(i) ? 'cur' : ''}>{grid.short[i]}</th>)}</tr></thead>
      {groups.map(g => <RowGroup key={`${ctx.co.ticker}-${g.id}`}>
        {g.title && <tr className="grp" onClick={() => setClosed(c => ({ ...c, [g.id]: !c[g.id] }))}><td colSpan={span}>
          <button type="button" className="grp-btn" aria-expanded={!closed[g.id]}>{closed[g.id] ? '▸' : '▾'} {g.title}</button></td></tr>}
        {g.rows.map((r, i) => {
          const hidden = closed[g.id] || (q && !r.label.toLowerCase().includes(q));
          if (hidden) return null;
          return <tr key={r.code} className={`rise-row${r.total ? ' tot' : ''}`} style={{ '--i': Math.min(i, LAST_IN_TURN) }}>
            <td>{r.label}{r.small && <small>{r.small}</small>}</td>
            <td className="dyn"><Spark values={r.values.filter((_, i) => i !== grid.ytd)} /></td>
            {cols.map(i => <td key={i} className={`${drawnIn(r, i) < 0 ? 'neg' : ''}${cur(i) ? ' cur' : ''}`}
              style={r.dim?.(i) ? { opacity: .45 } : undefined} title={r.dim?.(i) ? (grid === ctx.grid && balanceDiffers(ctx.co, i) ? t('Итог баланса не показан: в отчётах компании разные суммы')
                : grid === ctx.grid && balanceUnsound(ctx.co, i) ? t('Итог баланса не показан: в одном из отчётов он пуст или не сходится') : dimTitle) : undefined}>{cell(r, i)}</td>)}
          </tr>;
        })}
      </RowGroup>)}</table></div>}
    {marked && !status && <p className="smallnote stm-filed" data-testid="filed-legend"><b>{sign()}</b> {t('сумма как в отчёте компании, но строки отчёта не сходятся между собой')}</p>}
    {corrected && !status && <p className="smallnote stm-filed" data-testid="fixed-legend"><b>*</b> {t('сумма исправлена: в отчёте компании указана другая')}</p>}
  </div>;
}

/** «Мост»: the server's waterfall rows with each row's share of `baseLabel`. */
export function Bridge({ ctx, bridge, baseLabel }) {
  const X = v => bridgeX(bridge, v);
  return <div className="wf"><div className="whead"><span>{t('Статья')}</span><span /><span>{ctx.UC}</span><span>{baseLabel}</span></div>
    {bridge.segs.map(s => <React.Fragment key={s.l}>
      <div className={`wr ${s.k === 'tot' ? 'tot' : s.v < 0 ? 'neg' : 'pos'}`}>
        <span className="wl">{t(s.l)}</span>
        <span className="wt">{bridge.lo < 0 && <u style={{ left: `${X(0)}%` }} />}<s style={{ left: `${X(s.a)}%`, width: `${X(s.b) - X(s.a)}%` }} /></span>
        <span className="wv">{s.k === 'tot' ? ctx.f(s.v) : signed(s.v, ctx.f(s.v))}</span>
        <span className="wp">{share(s.share)}</span>
      </div>
      {s.sub.length > 0 && <div className="wsub">{s.sub.map((x, j) => <React.Fragment key={x.l}>{j > 0 && ' · '}{t(x.l)} <b>{ctx.f(x.v)}</b></React.Fragment>)}</div>}
    </React.Fragment>)}
  </div>;
}

/** 100% bar of the server's parts with a legend showing the share change since `fromLabel`. */
export function ShareBar({ ctx, title, side, fromLabel }) {
  // A part shows in the legend when it has a share now or had one in the first year (ТЗ: zero items stay out).
  const shown = side.parts.filter(x => x.v > 0 || (x.dd != null && x.share - x.dd > 0.05));
  return <div className="sgrp"><div>{title}<span>{ctx.f(side.total)} {ctx.U}</span></div>
    <div className="sbar">{side.parts.filter(x => x.v > 0).map(x => <i key={x.l} style={{ width: `${x.share}%`, background: x.c || PART_COLOR[x.l] }} title={`${t(x.l)}: ${ctx.f(x.v)} ${ctx.U} · ${nf(x.share, 1)}%`}>{x.share >= 9 && <em>{share(x.share)}</em>}</i>)}</div>
    <div className="slg">{shown.map(x => <div key={x.l}><i style={{ background: x.c || PART_COLOR[x.l] }} /><span>{t(x.l)}</span><b>{ctx.f(x.v)}</b>
      <small className={x.dd == null || Math.abs(x.dd) < 1 ? '' : x.dd > 0 ? 'up' : 'dn'} title={fromLabel ? t('Изменение доли с {y}', { y: fromLabel }) : undefined}>{x.dd == null ? '' : `${signed(x.dd, whole(Math.abs(x.dd)))} ${t('п.п.')}`}</small></div>)}</div>
  </div>;
}

export const MONTHS = ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'];
export const periodText = (grid, i) => i === grid.ytd ? t('январь–{m} {y}', { m: t(MONTHS[grid.months - 1]), y: grid.keys[i].slice(5, 9) }) : t('{y} год', { y: grid.short[i] });
const MONTHS_GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
/** «1 января 2026» from a CBU table's ISO date. */
export const cbuDate = iso => t('{d} {m} {y}', { d: +iso.slice(8, 10), m: t(MONTHS_GEN[+iso.slice(5, 7) - 1]), y: iso.slice(0, 4) });
export const balanceDate = (grid, i) => i === grid.ytd ? `${+grid.ytdDate.slice(8, 10)} ${t(MONTHS_GEN[+grid.ytdDate.slice(5, 7) - 1])} ${grid.ytdDate.slice(0, 4)}` : t('31 декабря {y}', { y: grid.short[i] });
export const labelsFor = (grid, idx) => idx.map(i => ({ label: axisLabel(grid, i), short: axisLabel(grid, i, true) }));

/** «{n} без данных из {m} · почему»: the periods a chart leaves out, and the reason for each. */
export function MissingYears({ ctx, shown, why }) {
  const gone = ctx.grid.all.filter(i => !shown.includes(i));
  if (!gone.length || !shown.length) return null;
  const n = gone.length;
  return <p className="miss"><Why text={gone.map(i => why(i)).join('\n')}>{t('{n} {w} из {m} без данных · почему', { n, w: tn(n, 'период', 'периода', 'периодов'), m: ctx.grid.n })}</Why></p>;
}
