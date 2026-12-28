/** «Оценка», «Дивиденды», «Отчёты», «Новости» and «Качество данных». */
import React from 'react';
import { ExcelButton, EmptyCard, MONTHS, Menu, Seg, Sign } from './common.jsx';
import { useArrival } from '../../../shared/motion/arrival.js';
import { PeersPending } from './BankTabs.jsx';
import { lang, t, tn } from './i18n.js';
import { headed, perShareColumn, perShareIn } from './sheets.js';
import { periodLabel } from '../../../lib/metricMarks.js';
import { CALC } from './reasons.js';
import { DQROWS, qualitySummary, issuerText, reportsText, stampText, axisLabel, dfmt, dqText, metricName, money, nf, auditPeriodName, periodName, perShare, share, unitText } from './model.js';

const MNAME = { peers_pb: ['По аналогам — капитал', 'P/B'], peers_pe: ['По аналогам — прибыль', 'P/E'], gordon: ['По дивидендам', 'модель Гордона'], justified_pb: ['Обоснованный P/B', 'для банков'] };
const WHY = { MARKET_BASIS_UNAVAILABLE: 'нет проверенной цены или капитализации', NOT_A_BANK: 'метод только для банков', ORDINARY_SHARES_ONLY: 'считается только для обычных акций', RECENT_DIVIDEND_UNAVAILABLE: 'не было дивиденда по обычной акции за последний год' };
const pctOf = v => v == null ? null : Math.abs(v) < 1 ? v * 100 : v;
const num = v => v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v);
const why = m => WHY[m.why] ? t(WHY[m.why]) : m.why;
const mname = (k, j) => t(MNAME[k][j]);

/** /api/admin/terminal/valuation/{T} (calculated once on the server) as the page shows it. */
export function valuationModel(data, lastDividend) {
  if (!data) return null;
  const sm = data.summary || {};
  const models = Object.entries(data.models || {}).filter(([k]) => MNAME[k]).map(([k, m]) => {
    const ps = m?.per_share || m || {};
    return { k, v: num(ps.value), lo: num(ps.low), hi: num(ps.high), why: ps.reason || m?.reason || '', mult: num(m?.multiple), peers: num(m?.peer_count) };
  });
  return { price: num(data.current_price), date: data.market_date, v: num(sm.value), lo: num(sm.low), hi: num(sm.high), p2v: num(sm.price_to_value_pct),
    wide: !!sm.wide_spread, r: pctOf(num(data.required_return)), g: pctOf(num(data.parameters?.growth)), per: data.period, base: data.base, models, lastDiv: lastDividend };
}

/** The price against the estimate in words: «выше оценки в 1,8 раза», «ниже оценки на 12%». */
const verdictOf = p2v => p2v == null ? t('не сравнить с оценкой') : p2v >= 150 ? t('выше оценки в {n} раза', { n: nf(p2v / 100, 1) })
  : p2v >= 100 ? t('выше оценки на {n}%', { n: share(p2v - 100).replace('%', '') }) : t('ниже оценки на {n}%', { n: share(100 - p2v).replace('%', '') });

/** Which report the models stand on: the unified calculation names its own twelve months. */
const basedOn = V => V.base
  ? t('Посчитано по отчётности: {p}. Оценка не прогнозирует цену акции.', { p: V.base.kind === 'ttm' ? periodLabel(V.base, lang()) : t('{y} год', { y: V.base.year }) })
  : t('Посчитано по отчётности за {p} год. Оценка не прогнозирует цену акции.', { p: V.per });

/** The page cannot see why an answer is late, so it explains only one that is: a slow line takes a second or two. */
const EXPLAIN_AFTER_MS = 5000;
function Calculating() {
  const [late, setLate] = React.useState(false);
  React.useEffect(() => { const timer = setTimeout(() => setLate(true), EXPLAIN_AFTER_MS); return () => clearTimeout(timer); }, []);
  return <div className="tabc"><div className="card box"><b>{t('Считаем оценку…')}</b><div className="progress" role="progressbar" aria-label={t('Считаем оценку')}><i /></div>
    {late && <p className="smallnote" role="status">{t('Дольше обычного: скорее всего, сервер заново читает отчёты эмитентов. Обычно это меньше минуты, другие вкладки можно открывать.')}</p>}</div></div>;
}

export function ValuationTab({ ctx }) {
  const st = ctx.valuation;
  if (st?.forbidden) return <div className="tabc"><EmptyCard title={t('Оценка доступна пользователям каталога')}>{t('Войдите под учётной записью с доступом к каталогу.')}</EmptyCard></div>;
  if (!st || st.loading) return <Calculating />;
  if (st.error) return <div className="tabc"><div className="card box err" role="alert"><b>{t('Не удалось загрузить данные')}</b> <button type="button" className="btn" onClick={st.retry}>{t('Повторить')}</button></div></div>;
  const V = valuationModel(st.data, ctx.dividends?.last), M = V.models;
  const ok = M.filter(m => m.v != null), off = M.filter(m => m.v == null);
  if (!ok.length) return <div className="tabc"><div className="card box empty"><b>{t('Оценку сейчас не посчитать')}</b><p>{t('Ни один метод не подходит, причины ниже. Чаще всего мешает то, что у акции нет свежей цены.')}{!V.price && V.date ? ' ' + t('Последняя сделка по акции была {d}.', { d: dfmt(V.date) }) : ''}</p>
    <ul>{M.map(m => <li key={m.k}><b>{mname(m.k, 0)} · {mname(m.k, 1)}</b><span>{why(m)}</span></li>)}</ul></div></div>;
  const above = V.p2v >= 100;
  const vals = [V.price, ...ok.flatMap(m => [m.lo, m.hi, m.v])].filter(x => x > 0);
  const L0 = Math.log10(Math.min(...vals) / 1.35), L1 = Math.log10(Math.max(...vals) * 1.35), X = v => (Math.log10(v) - L0) / (L1 - L0) * 100;
  const ticks = []; for (let e = Math.floor(L0); e <= Math.ceil(L1); e++) [1, 2, 5].forEach(k => { const v = k * 10 ** e; if (X(v) > 3 && X(v) < 97) ticks.push(v); });
  const tk = ticks.length > 7 ? ticks.filter((_, i) => i % 2 === 0) : ticks;
  const basis = m => m.k === 'gordon'
    ? t('Последний дивиденд {d} сум, рост {g}% в год, требуемая доходность {r}%', { d: perShare(V.lastDiv?.o), g: V.g == null ? '—' : nf(V.g, 1), r: V.r == null ? '—' : nf(V.r, 2) })
    : t('{what} на акцию × {how} ({m})', { what: m.k === 'peers_pb' || m.k === 'justified_pb' ? t('Капитал') : t('Прибыль'), how: m.k === 'justified_pb' ? t('обоснованный P/B') : t('медиана {x} у {n} аналогов', { x: MNAME[m.k][1], n: m.peers ?? '—' }), m: m.mult == null ? '—' : nf(m.mult, 2) });
  const sheet = () => ({ ...headed(ctx, t('Оценка')), subtitle: V.price > 0 ? `${t('Цена акции')}: ${perShare(V.price)} ${t('сум')} ${t('на {d}', { d: dfmt(V.date) })}` : '',
    notes: [basedOn(V)],
    columns: [{ title: t('Метод') }, ...[['v', t('Оценка, сум')], ['lo', t('От')], ['hi', t('До')]].map(([k, l]) => perShareColumn(l, ok.map(m => perShareIn(m[k])))), { title: t('Как считали') }],
    rows: ok.map(m => ({ cells: [`${mname(m.k, 0)} · ${mname(m.k, 1)}`, perShareIn(m.v), perShareIn(m.lo), perShareIn(m.hi), basis(m)] })) });
  return <div className="tabc">
    {ctx.ccy === 'USD' && <p className="gnote">{t('Цена и оценка — в сумах на акцию: так их считает биржа.')}</p>}
    <div className="fvtop">
      <div className="card kpi"><span>{t('Цена акции')}</span><b>{perShare(V.price)}<small>{t('сум')}</small></b><em>{t('на {d}', { d: dfmt(V.date) })}</em></div>
      <div className="card kpi"><span>{t('Расчётная оценка')}</span><b>{perShare(V.v)}<small>{t('сум')}</small></b><em>{t('середина {n} {w} · от {a} до {b}', { n: ok.length, w: tn(ok.length, 'метода', 'методов', 'методов'), a: perShare(V.lo), b: perShare(V.hi) })}</em></div>
      <div className="card kpi fvv"><span className="pill" style={{ '--pc': above ? 'var(--danger)' : 'var(--success)' }}>{t('Цена {v}', { v: verdictOf(V.p2v) })}</span><p>{basedOn(V)}</p></div>
    </div>
    {V.wide && <div className="warn">{t('Методы расходятся больше чем в 3 раза, поэтому одной итоговой цифре верить трудно. Ниже каждый метод отдельно.')}</div>}
    <div className="card box"><div className="hrow"><div><h3>{t('Как считали')}</h3><p className="sub">{t('Сум на одну акцию · шкала логарифмическая')}</p></div><span className="sp" /><ExcelButton name={`${ctx.co.ticker}-valuation`} sheet={sheet} /></div>
      <div className="meth">{ok.map((m, i) => <div key={m.k} className="mrow"><div className="ml"><b>{mname(m.k, 0)} <span className="muted">· {mname(m.k, 1)}</span></b><small>{basis(m)}</small></div>
        <div className="trk">{m.lo > 0 && m.hi > 0 && <s className="rg" style={{ left: `${X(m.lo)}%`, width: `${X(m.hi) - X(m.lo)}%` }} title={t('Разброс: {a} – {b} сум', { a: perShare(m.lo), b: perShare(m.hi) })} />}
          {V.v > 0 && <span className="md" style={{ left: `${X(V.v)}%` }} />}{V.price > 0 && <span className="pl" style={{ left: `${X(V.price)}%` }} />}{i === 0 && V.price > 0 && <span className="lab" style={{ left: `${X(V.price)}%` }}>{t('цена')}</span>}
          <i className="dot" style={{ left: `${X(m.v)}%` }} /></div>
        <div className="mv">{perShare(m.v)}<small>{perShare(m.lo)} – {perShare(m.hi)}</small></div></div>)}
        <div className="mrow axis"><div className="ml" /><div className="trk">{tk.map(v => <span key={v} style={{ left: `${X(v)}%` }}>{perShare(v)}</span>)}</div><div className="mv" /></div></div>
      <div className="mleg"><span><i style={{ width: 12, height: 12, borderRadius: '50%', background: '#a39ae6' }} />{t('оценка метода')}</span><span><i style={{ width: 22, height: 8, borderRadius: 999, background: 'color-mix(in srgb,#a39ae6 35%,transparent)' }} />{t('разброс')}</span><span><i style={{ width: 2, height: 14, background: 'var(--accent)' }} />{t('цена акции')}</span><span><i style={{ height: 14, borderLeft: '2px dashed var(--muted)' }} />{t('итоговая оценка')}</span></div>
      {off.length > 0 && <p className="smallnote" style={{ marginTop: 12 }}>{t('Не применялись:')} {off.map(m => `${mname(m.k, 0)} — ${why(m)}`).join('; ')}.</p>}
      <details style={{ marginTop: 12 }}><summary>{t('Допущения расчёта')}</summary><p>{t('Требуемая доходность — {r}% в год, долгосрочный рост — {g}%. Аналоги берутся того же типа, стандарта и года отчётности. Разброс по аналогам считается от первой до третьей четверти выборки, для дивидендной модели — при доходности ±1 п.п.', { r: V.r == null ? '—' : nf(V.r, 2), g: V.g == null ? '—' : nf(V.g, 1) })}</p></details>
    </div></div>;
}

const YIELD_NOTE = { no_recent: 'не было выплаты за последний год', no_price: 'нет свежей цены акции', last_to_price: 'последний дивиденд к цене акции' };

function YearBars({ years, top }) {
  return <div className="dbars" ref={useArrival()}>{years.map(({ y, v }, i) => <div key={y} style={{ '--i': i }} title={`${y}: ${v ? perShare(v) + ' ' + t('сум') : t('не платили')}`}>{v ? <em>{perShare(v)}</em> : null}<s className={v ? 'grow-bar' : 'z'} style={{ height: `${v / top * 100}%` }} /><span>{String(y).slice(2)}</span></div>)}</div>;
}

/** «Дивиденды» of /api/catalog/issuer/{T}/dividends: every figure arrives computed. */
export function DividendsTab({ ctx }) {
  if (ctx.dividendsState === 'loading') return <div className="tabc"><div className="card box skel" aria-busy="true"><span className="sk-line" /><span className="sk-line short" /></div></div>;
  if (ctx.dividendsState === 'error') return <div className="tabc"><div className="card box err" role="alert"><b>{t('Не удалось загрузить данные')}</b></div></div>;
  const P = ctx.dividends, D = P.rows;
  if (!D.length) return <div className="tabc"><EmptyCard title={t('Компания не объявляла дивиденды')}>{t('В базе нет решений о выплате за последние 10 лет.')}</EmptyCard></div>;
  const lastO = P.last, unpaid = P.total - P.paid;
  const bars = [[t('Дивидендная доходность'), P.yield, '#52bd92'], [t('Прибыль к цене (E/P)'), P.ep, '#a39ae6'], [t('Депозит в сумах, ЦБ'), P.deposit, 'var(--muted)']];
  const bmax = Math.max(1e-9, ...bars.map(b => b[1] || 0));
  const ymax = Math.max(0, ...P.years.map(y => y.v));
  return <div className="tabc">
    {ctx.ccy === 'USD' && <p className="gnote">{t('Дивиденды — в сумах на акцию: так их объявляет компания.')}</p>}
    <div className="dkp">
      <div className="card kpi"><span>{t('Последний дивиденд')}</span><b>{lastO ? perShare(lastO.o) : '—'}<small>{t('сум на акцию')}</small></b><em>{lastO ? t('решение {d}', { d: dfmt(lastO.d) }) : t('по обычным акциям не платили')}</em></div>
      <div className="card kpi"><span>{t('Дивидендная доходность')}</span><b>{P.yield == null ? '—' : nf(P.yield, 2) + '%'}</b><em>{t(YIELD_NOTE[P.yieldNote])}</em></div>
      <div className="card kpi"><span>{t('Выплат по обычной акции')}</span><b>{P.paid} <small>{t('из {n}', { n: P.total })}</small></b><em>{unpaid ? t('решений с {y} года; в {n} {w} не платили', { y: P.since, n: unpaid, w: tn(unpaid, 'случае', 'случаях', 'случаях') }) : t('решений с {y} года, платили каждый раз', { y: P.since })}</em></div>
    </div>
    <div className="card box"><h3>{t('Дивиденды и депозит')}</h3><p className="sub">{P.gap == null ? t('Доходность сейчас не посчитать, поэтому на полосах только то, что есть.') : P.gap < 0 ? t('Депозит в сумах сейчас даёт на {n} п.п. больше, чем дивиденды.', { n: nf(-P.gap, 1) }) : t('Дивиденды дают на {n} п.п. больше депозита.', { n: nf(P.gap, 1) })}</p>
      <div className="cmp">{bars.map(([l, v, c]) => <div key={l}><span>{l}</span><s style={{ '--bc': c, width: `${v == null ? 0 : v / bmax * 100}%` }} /><em>{v == null ? '—' : nf(v, 2) + '%'}</em></div>)}</div>
      <p className="smallnote" style={{ marginTop: 10 }}>{P.depositPeriod ? t('Ставка по депозитам средняя, по данным ЦБ за {m} {y}.', { m: t(MONTHS[+P.depositPeriod.slice(5, 7) - 1]), y: P.depositPeriod.slice(0, 4) }) : t('Ставка по депозитам — средняя по данным ЦБ.')} {t('Доходность посчитана по последней цене без учёта даты закрытия реестра.')}</p></div>
    {ymax > 0 && <div className="card box"><h3>{t('Дивиденд на обычную акцию по годам')}</h3><p className="sub">{t('Сум на акцию, по году решения')}</p>
      <YearBars years={P.years} top={ymax} /></div>}
    <div className="card box"><div className="hrow"><h3>{t('История выплат')}</h3><span className="sp" /><ExcelButton name={`${ctx.co.ticker}-dividends`} sheet={() => ({ ...headed(ctx, t('История выплат')),
      columns: [{ title: t('Решение'), type: 'date' }, perShareColumn(t('Обычная, сум'), D.map(d => d.o)), perShareColumn(t('Привилег., сум'), D.map(d => d.p)), { title: t('Реестр'), type: 'date' }, { title: t('Выплата до'), type: 'date' }],
      rows: D.map(d => ({ cells: [d.d, d.o, d.p, d.s, d.e] })) })} /></div>
      <div className="tbl"><table className="dvt" data-own-export><thead><tr><th>{t('Решение')}</th><th>{t('Обычная акция, сум')}</th><th>{t('Привилег., сум')}</th><th>{t('Реестр → выплата до')}</th></tr></thead><tbody>
        {D.map(d => <tr key={d.d + d.o} className={d.o > 0 || d.p > 0 ? '' : 'zero'}><td>{dfmt(d.d)}</td><td title={d.op ? t('{n}% от номинала', { n: nf(d.op, 2) }) : ''}>{d.o > 0 ? perShare(d.o) : <span className="muted">{t('не платили')}</span>}</td><td title={d.pp ? t('{n}% от номинала', { n: nf(d.pp, 2) }) : ''}>{d.p > 0 ? perShare(d.p) : <span className="muted">—</span>}</td><td>{d.s ? `${dfmt(d.s)} → ${dfmt(d.e)}` : '—'}</td></tr>)}
      </tbody></table></div><p className="smallnote" style={{ marginTop: 10 }}>{t('При наведении на сумму видно, сколько это процентов от номинала.')}</p></div>
  </div>;
}

const AN = [['financial', 'Финансовый анализ'], ['ratio', 'Коэффициенты'], ['dynamics', 'Динамика показателей'], ['quarter_compare', 'Сравнение кварталов'], ['annual_compare', 'Сравнение годовых отчётов'], ['swot', 'SWOT-анализ'], ['recommendation', 'Аналитический вывод'], ['multi_company', 'Сравнение компаний']];
const safe = u => /^(https?:)?\/\//.test(u || '') || String(u || '').startsWith('/') ? u : null;
/** /api/catalog/index/{T} availability as report rows of one form. */
export const reportRows = (index, form) => {
  const a = index?.availability?.[form] || {};
  return [...(a.annual || []).map(r => ({ ...r, quarter: 0 })), ...(a.quarter || [])].map(r => ({
    form, y: r.year, q: Number(r.quarter || 0), d: r.published_at ? String(r.published_at).slice(0, 10) : '', guess: r.period_source === 'publication_date', named: r.period_source === 'file_name',
    pdf: r.has_pdf !== false && safe(r.pdf_url) && !String(r.pdf_url).includes('/reports/to_pdf') ? r.pdf_url : null, xls: safe(r.excel_url), raw: r }));
};

export function ReportsTab({ ctx }) {
  const N = reportRows(ctx.index, 'NSBU'), MS = reportRows(ctx.index, 'MSFO'), AU = reportRows(ctx.index, 'Audition');
  const cf = ctx.ui.cf;
  if (!ctx.index) return <div className="tabc"><div className="card box skel" aria-busy="true"><span className="sk-line" /><span className="sk-line short" /></div></div>;
  const last = N.filter(r => r.d && r.y).sort((a, b) => (b.y * 10 + (b.q || 5)) - (a.y * 10 + (a.q || 5)))[0];
  const qn = q => t({ 1: '3 мес.', 2: '6 мес.', 3: '9 мес.', 4: '12 мес.' }[q]);
  const ft = r => [r.xls ? 'XLSX' : '', r.pdf ? 'PDF' : ''].filter(Boolean).join(' · ');
  const chip = r => { const href = r.xls || r.pdf; const body = <><b>{r.d ? dfmt(r.d, false) : t('файл')}</b><small>{ft(r) || t('нет файла')}</small></>;
    return href ? <a className={`fchip ${r === last ? 'last' : ''}`} href={href} target="_blank" rel="noreferrer" title={`${t('Опубликован {d}', { d: dfmt(r.d) })}${r.guess ? ' · ' + t('год определён по дате публикации') : r.named ? ' · ' + t('год прочитан из имени файла') : ''}`}>{body}</a> : <span className={`fchip ${r === last ? 'last' : ''}`}>{body}</span>; };
  let body;
  if (cf === 'NSBU') {
    const ys = [...new Set(N.map(r => r.y).filter(Boolean))].sort((a, b) => b - a);
    body = <table className="cfg" data-own-export><thead><tr><th>{t('Год')}</th><th>{t('3 мес.')}</th><th>{t('6 мес.')}</th><th>{t('9 мес.')}</th><th title={t('Годовой отчёт')}>{t('12 мес.')}</th></tr></thead>
      <tbody>{ys.map(y => <tr key={y}><td><b>{y}</b></td>{[1, 2, 3, 0].map(q => { const r = N.find(x => x.y === y && x.q === q); return r ? <td key={q}>{chip(r)}</td> : <td key={q} className="no">—</td>; })}</tr>)}</tbody></table>;
  } else {
    const L = (cf === 'MSFO' ? MS : AU).slice().sort((a, b) => (b.d || '').localeCompare(a.d || ''));
    body = L.length ? <table className="cfg" data-own-export><thead><tr><th>{t('За год')}</th><th>{t('Опубликован')}</th><th>{t('Файл')}</th></tr></thead><tbody>{L.map(r => <tr key={`${r.y}-${r.q}-${r.d}`}><td><b>{r.y || '—'}</b>{r.guess && <> <span className="muted tip" title={t('Год в источнике не указан, определён по дате публикации')}>≈</span></>}{r.named && <> <span className="muted tip" title={t('Год в листинге не указан, прочитан из имени файла')}>≈</span></>}</td><td>{dfmt(r.d)}</td><td>{chip(r)}</td></tr>)}</tbody></table> : <p className="placeholder">{t('Отчётов этого типа нет')}</p>;
  }
  return <div className="tabc">
    <div className="card box cfbar"><div className="lt"><span>{t('Последний отчёт')}</span><b>{t('НСБУ')} · {last ? (last.q ? `${qn(last.q)} ${last.y}` : t('{y} год', { y: last.y })) : '—'}</b> <span style={{ display: 'inline' }} className="muted">· {t('опубликован {d}', { d: last ? dfmt(last.d) : '—' })}</span></div><span className="sp" />
      {last?.xls ? <a className="btn" href={last.xls} target="_blank" rel="noreferrer">{t('Скачать XLSX')}</a> : <button type="button" className="btn" disabled title={t('нет файла')}>{t('Скачать XLSX')}</button>}
      {last && <Menu primary label={t('Разобрать отчёт')} items={AN.map(([k, l]) => [t(l), () => ctx.onAnalyze?.(last.raw, k)])} />}</div>
    <div className="card box"><div className="hrow"><h3>{t('Все отчёты')}</h3><span className="sp" />
      <Seg label={t('Тип отчёта')} value={cf} onChange={v => ctx.setUi({ cf: v })} options={[['NSBU', t('НСБУ'), { count: N.length, disabled: !N.length }], ['MSFO', t('МСФО'), { count: MS.length, disabled: !MS.length }], ['Audition', t('Аудит'), { count: AU.length, disabled: !AU.length }]]} /></div>
      <div className="tbl" role="region" aria-label={t('Финансовые отчёты')} tabIndex={0}>{body}</div>
      <p className="smallnote" style={{ marginTop: 10 }}>{t('Файлы взяты с openinfo.uz. Нажмите на дату, чтобы скачать отчёт. Последний обведён рамкой.')}</p></div>
    {ctx.reportsExtra}
  </div>;
}

const TONE = { positive: ['var(--success)', 'позитивная'], neutral: ['var(--muted)', 'нейтральная'], negative: ['var(--danger)', 'негативная'] };
const toneName = g => TONE[g.tone] ? t(TONE[g.tone][1]) : '';
const srcName = s => String(s || '').replace(' — material facts', ' · ' + t('существенный факт')).replace(/ — .*$/, '');
export function NewsTab({ ctx }) {
  const st = ctx.news;
  if (!st || (!st.data && !st.error)) return <div className="tabc"><div className="card box skel" aria-busy="true"><span className="sk-line" /><span className="sk-line short" /></div></div>;
  if (st.error) return <div className="tabc"><div className="card box err" role="alert"><b>{t('Не удалось загрузить данные')}</b></div></div>;
  const A = (st.data.items || []).map(n => ({ d: String(n.published_at || '').slice(0, 10), src: n.source || '', tone: n.tone, type: n.type, imp: n.impact, title: n[`title_${lang()}`] || n.title_ru || n.title || '', url: safe(n.url) }));
  if (!A.length) return <div className="tabc"><EmptyCard title={t('За последние 90 дней новостей нет')}>{t('Здесь будут статьи СМИ о компании и её существенные факты.')}</EmptyCard></div>;
  const S = { pos: A.filter(n => n.tone === 'positive').length, neu: A.filter(n => n.tone !== 'positive' && n.tone !== 'negative').length, neg: A.filter(n => n.tone === 'negative').length };
  const nCo = A.filter(n => n.type === 'corporate_event').length, nMk = A.length - nCo, cn = ctx.ui.cn;
  const L = A.filter(n => cn === 'all' || (cn === 'co' ? n.type === 'corporate_event' : n.type !== 'corporate_event'));
  const groups = [], byKey = {};
  L.forEach(n => { const fact = /openinfo/i.test(n.src), clean = fact ? n.title.replace(/^.*?AJ:\s*/, '').replace(/\s*\(\d+\)$/, '') : n.title, key = fact ? 'f:' + clean : 'n:' + n.title + n.d;
    if (byKey[key]) { byKey[key].dates.push(n.d); return; } byKey[key] = { ...n, clean, fact, dates: [n.d] }; groups.push(byKey[key]); });
  const tot = S.pos + S.neu + S.neg || 1;
  return <div className="tabc">
    <div className="card box"><div className="hrow"><div><h3>{t('Новости за 90 дней')}</h3><p className="sub">{A.length} {tn(A.length, 'материал', 'материала', 'материалов')}: {S.pos} {tn(S.pos, 'позитивный', 'позитивных', 'позитивных')}, {S.neu} {tn(S.neu, 'нейтральный', 'нейтральных', 'нейтральных')}, {S.neg} {tn(S.neg, 'негативный', 'негативных', 'негативных')}</p></div><span className="sp" />
      <Seg label={t('Тип новостей')} value={cn} onChange={v => ctx.setUi({ cn: v })} options={[['all', t('Все'), { count: A.length }], ['co', t('О компании'), { count: nCo, disabled: !nCo }], ['mk', t('Рынок и отрасль'), { count: nMk, disabled: !nMk }]]} /></div>
      <div className="tone" title={t('Тональность новостей')}>{[['pos', 'var(--success)'], ['neu', 'var(--border-hover)'], ['neg', 'var(--danger)']].map(([k, c]) => <i key={k} style={{ width: `${S[k] / tot * 100}%`, background: c }} />)}</div></div>
    <div className="card box"><ul className="nl">{groups.map(g => <li key={g.fact ? g.clean : g.title + g.d} style={{ '--tc': TONE[g.tone] ? TONE[g.tone][0] : 'var(--muted)' }}>
      <span className="td" title={toneName(g)} />
      {g.url ? <a href={g.url} target="_blank" rel="noreferrer">{g.fact ? g.clean : g.title}{g.dates.length > 1 && <span className="cnt">×{g.dates.length}</span>}</a> : <span>{g.fact ? g.clean : g.title}</span>}
      {g.imp === 'high' ? <span className="imp">{t('важно')}</span> : <span />}
      <small>{g.dates.length > 1 ? t('последний') + ' ' : ''}{dfmt(g.d)} · {srcName(g.src)}</small>
      {g.dates.length > 1 && <details><summary>{t('Все даты ↓')}</summary><div>{g.dates.map(d => <span key={d}>{dfmt(d, false)}</span>)}</div></details>}</li>)}</ul>
      {groups.some(g => g.dates.length > 1) && <p className="smallnote" style={{ marginTop: 8 }}>{t('Одинаковые раскрытия (например, сделки с аффилированными лицами) собраны в одну строку.')}</p>}</div>
  </div>;
}

/** The published figures the auditor can withhold (audit/withhold.py). */
const MW = { pe: 'P/E', pb: 'P/B', ps: 'P/S', bvps: 'BVPS', roe: 'ROE', roa: 'ROA', net_margin: 'чистая маржа', equity_assets: 'капитал / активы' };
const mwName = m => m === 'net_margin' ? t('чистая маржа') : m === 'equity_assets' ? t('капитал / активы') : MW[m] || m;
const DQC = { block: 'var(--danger)', warn: '#d6a35e', ok: 'var(--success)', info: 'var(--muted)' };
const rank = { block: 3, warn: 2, info: 1 };
const cap = s => s ? s[0].toUpperCase() + s.slice(1) : s;
function DqCell({ hits, have, row }) {
  if (row === 'have' && hits[0]?.code !== 'report_unreadable') return hits.length ? <span className="dqc na" title={hits[0].txt}>—</span> : <span className="dqc" style={{ '--dc': 'var(--success)' }} aria-label={t('есть')}>✓</span>;
  if (have && row !== 'have') return <span className="dqc na">·</span>;
  // A note on the issuer's report (a catch-all line) is listed below the table, not marked in it;
  // a note of the site's own (a balance taken from the next opening) is marked «i».
  hits = hits.filter(x => x.lvl !== 'info' || row !== 'filing');
  if (!hits.length) return <span className="dqc" style={{ '--dc': 'var(--success)' }} aria-label={t('нет расхождений')}>✓</span>;
  const top = hits.slice().sort((x, y) => rank[y.lvl] - rank[x.lvl])[0], text = hits.map(x => x.txt).join('\n');
  return <Sign text={text} className="dqc" style={{ '--dc': DQC[top.lvl] }}>{top.lvl === 'block' ? '✕' : top.lvl === 'warn' ? '!' : 'i'}</Sign>;
}

/** What the check found, as a reader is told it (server/audit/reader.py). */
const FOUND = {
  balance: 'активы в отчёте не равны капиталу и обязательствам', scale: 'цифра сильно отличается от соседних отчётов', close: 'итог на конец года не совпадает с началом следующего',
  lines: 'строки отчёта не сходятся между собой', unread: 'отчёт есть, но цифры в нём не прочитаны', reserves: 'резервы больше половины кредитов',
  twice: 'отчёт повторяет соседний год', one_off: 'на показатели повлияла разовая операция',
};
/** One status for the company and its short reasons. Until the owner turns the warnings on the server sends none, and none is said. */
function StatusCard({ ctx }) {
  const a = ctx.badge, loading = !a && ctx.badgeState === 'loading', at = stampText(a?.last_run_at), reports = reportsText(ctx.co.reports);
  const [words, tone] = loading ? [t('Загрузка…'), 'info'] : a?.status === 'warning' ? [t('⚠ Есть предупреждение'), 'warn'] : a?.status === 'note' ? [t('Есть пометка за {y} год', { y: a.year }), 'info']
    : a?.status === 'ok' ? [t('Расхождений не найдено'), 'ok'] : [];
  return <div className="card box" data-testid="data-check" aria-busy={loading || undefined}><div className="hrow"><div><h3>{t('Проверка данных')}</h3>
    <p className="sub">{at ? t('Отчёты компании сверяются автоматически · последняя проверка {at}', { at }) : t('Отчёты компании сверяются автоматически')}</p></div><span className="sp" />
    {words && <span className="dqs" style={{ '--dc': DQC[tone] }}>{words}</span>}</div>
    {ctx.badgeState === 'error' && <p className="smallnote">{t('Не удалось загрузить итог проверки.')}</p>}
    {a?.reasons?.length > 0 && <><ul className="dql">{a.reasons.filter(r => FOUND[r.kind]).map((r, j) => <li key={j} style={{ '--dc': DQC[tone] }}>{r.period && <b>{auditPeriodName(r.period)}</b>}<span>{cap(t(FOUND[r.kind]))}</span></li>)}</ul>
      <p className="smallnote">{a.status === 'note' ? t('Это прошлые годы. На цифры последнего отчёта пометка не влияет.') : t('На эти цифры опирайтесь осторожно: сверьте их с отчётом компании на Openinfo.uz.')}</p></>}
    {reports && <p className="smallnote" data-testid="reports-told">{reports}</p>}
  </div>;
}

/** «Качество данных»: a reader gets the status and the checks of the calculation, the administrator the auditor's tables as well. */
export function QualityTab({ ctx }) {
  return <div className="tabc">
    <StatusCard ctx={ctx} />
    {(ctx.co.twelve || ctx.calcChecks?.supported) && <CalcChecks ctx={ctx} />}
    {ctx.isAdmin && <AuditTables ctx={ctx} />}
  </div>;
}

/** The auditor's own tables: read from the administrator's addresses, so no reader is ever sent them. */
function AuditTables({ ctx: page }) {
  const { quality, qualityState } = page;
  const ctx = React.useMemo(() => ({ ...page, co: { ...page.co, dq: quality?.dq || [], audit: quality?.audit || [], auditIssuer: quality?.auditIssuer || [] }, badge: page.adminBadge }), [page, quality]);
  if (qualityState.error) return <div className="card box err" role="alert"><b>{t('Не удалось загрузить таблицы аудитора')}</b> <button type="button" className="btn" onClick={qualityState.retry}>{t('Повторить')}</button></div>;
  if (!quality) return <div className="card box" aria-busy="true"><p className="smallnote">{t('Загружаем итог аудитора…')}</p></div>;
  return <AuditorCards ctx={ctx} />;
}

function AuditorCards({ ctx }) {
  const { co, grid } = ctx, a = ctx.badge;
  const [allFiling, setAllFiling] = React.useState(false);
  const checks = co.dq.map(c => ({ ...c, txt: dqText(c, grid.short, ctx.unit, ctx.UC) }));
  const loading = !a && ctx.badgeState === 'loading';
  // Counted from the auditor's findings on the table's own lines, each in a column of it.
  const sum = a ? qualitySummary(a, co, grid, ctx.unit, ctx.ccy) : null;
  const stTxt = loading ? ['Загрузка…', 'info'] : !a ? ['Нет данных', 'info'] : sum.blocking ? ['Есть блокирующие ошибки', 'block'] : sum.warnings ? ['Есть предупреждения', 'warn'] : ['Ошибок нет', 'ok'];
  const at = stampText(a?.last_run_at);
  // The issuer's own report errors get their own list below the table.
  const list = checks.filter(x => x.lvl !== 'info' && x.row !== 'filing').sort((x, y) => rank[y.lvl] - rank[x.lvl] || x.y - y.y);
  const filing = checks.filter(x => x.row === 'filing').map(x => ({ ...x, p: x.y >= 0 ? grid.short[x.y] : periodName(x.args?.period) }))
    .sort((x, y) => String(y.args?.period).localeCompare(String(x.args?.period)));
  const hidden = sum ? [...sum.hiddenBal, ...sum.fields.map(mwName)] : [];
  const reasons = !sum ? [] : sum.blockList.map(b => t('{p} — {why}', { p: b.p, why: b.text }));
  const balanceErrors = checks.some(x => x.y >= 0 && x.row === 'bal' && x.lvl === 'block');
  return <>
    <div className="card box" aria-busy={loading || undefined}><div className="hrow"><div><h3>{t('Аудитор сайта')} <small className="dq-own">{t('Видит только администратор')}</small></h3><p className="sub">{loading ? t('Автоматическая сверка данных эмитента · загружаем итог последней проверки…') : at ? t('Автоматическая сверка данных эмитента · последняя проверка {at}', { at }) : t('Автоматическая сверка данных эмитента')}</p></div><span className="sp" /><span className="dqs" style={{ '--dc': DQC[stTxt[1]] }}>{t(stTxt[0])}</span></div>
      {a ? <><div className="pos" style={{ marginTop: 12 }}>
        <div className="card"><span>{t('Блокирующих ошибок')}</span><b style={{ color: sum.blocking ? 'var(--danger)' : 'inherit' }}>{sum.blocking}</b><p>{t('показатели, построенные на ошибочных данных, скрываются с карточки')}</p></div>
        <div className="card"><span>{t('Предупреждений')}</span><b style={{ color: sum.warnings ? '#d6a35e' : 'inherit' }}>{sum.warnings}</b><p>{t('показатели видны, но требуют проверки')}</p></div>
        <div className="card"><span>{t('Скрыто до исправления')}</span><b style={{ fontSize: 15, lineHeight: 1.35 }}>{hidden.length ? hidden.join(', ') : t('ничего')}</b>
          {!hidden.length && sum.blocking > 0 && <p>{t('ошибки касаются прошлых периодов или данных, которых на карточке нет')}</p>}
          {sum.settled.map((x, j) => <p key={j}>{cap(x)}</p>)}</div></div>
        {(reasons.length > 0 || sum.warnList.length > 0 || sum.issuer.length > 0) && <ul className="dql">{reasons.map((r, j) => <li key={j} style={{ '--dc': 'var(--danger)' }}><b>{t('Причина')}</b><span>{cap(r)}</span></li>)}
          {sum.warnList.map((w, j) => <li key={`w${j}`} style={{ '--dc': DQC.warn }}><b>{t('Предупреждение')}</b><span>{t('{p} — {why}', { p: w.p, why: w.text })}</span></li>)}
          {/* Said of the issuer as a whole (a stale report), not of a column: outside the counts. */}
          {sum.issuer.map((x, j) => <li key={`i${j}`} className="dqi" style={{ '--dc': DQC.info }}><b>{t('Об эмитенте')}</b><span>{cap(x)}</span></li>)}</ul>}</>
        : <p className="smallnote">{loading ? t('Загружаем итог аудитора…') : ctx.badgeState === 'error' ? t('Не удалось загрузить итог аудитора.') : t('По этому эмитенту аудитор ещё не запускался.')}</p>}
    </div>
    <div className="card box"><div className="hrow"><div><h3>{t('Где именно расходится')}</h3><p className="sub">{t('Проверка строк отчётности НСБУ по годам · наведите на значок (на телефоне — нажмите), чтобы увидеть цифры')}</p></div></div>
      <div className="tbl" style={{ marginTop: 10 }}><table className="dqg" data-own-export><thead><tr><th>{t('Проверка')}</th>{grid.all.map(i => <th key={i} className={i === ctx.sel ? 'cur' : ''}>{axisLabel(grid, i)}</th>)}</tr></thead><tbody>
        {DQROWS.filter(([k]) => k !== 'next' || co.twelve || checks.some(x => x.row === k)).map(([k, l, h]) => <tr key={k}><td>{t(l)}<small>{t(h)}</small></td>{grid.all.map(i => <td key={i}><DqCell row={k} hits={checks.filter(x => x.row === k && x.y === i)} have={checks.some(x => x.row === 'have' && x.y === i)} /></td>)}</tr>)}</tbody></table></div>
      {list.length ? <div className="dqd">{list.slice(0, 12).map((x, j) => <div key={j} style={{ '--dc': DQC[x.lvl] }}><b>{grid.short[x.y]}</b><span>{x.lvl === 'block' ? t('ошибка') : t('предупреждение')}</span><br />{x.txt}</div>)}</div> : <p className="smallnote" style={{ marginTop: 10 }}>{t('По строкам отчётности расхождений не найдено.')}</p>}
      {balanceErrors && <p className="smallnote" style={{ marginTop: 10 }}>{t('Годы с ошибкой в балансе не участвуют в расчёте коэффициентов и графиков — на вкладках они пропускаются или заменяются ближайшим годом.')}</p>}
    </div>
    <div className="card box dqfiling"><div className="hrow"><div><h3>{t('Ошибки в отчётах эмитента')}</h3><p className="sub">{t('Арифметика самих отчётов НСБУ, как их подал эмитент, и крупные строки «прочие» без расшифровки · цифры на сайте не исправлены')}</p></div></div>
      {filing.length ? <div className="dqd">{(allFiling ? filing : filing.slice(0, 12)).map((x, j) => <div key={j} style={{ '--dc': x.lvl === 'info' ? DQC.info : DQC.warn }}><b>{x.p}</b><span className={x.lvl === 'info' ? 'dq-note' : 'dq-err'}>{x.lvl === 'info' ? t('неполное раскрытие') : t('не сходится в отчёте')}</span><br />{x.txt}</div>)}</div>
        : <p className="smallnote" style={{ marginTop: 10 }}>{t('В загруженных отчётах эмитента итоги совпадают с суммой своих строк.')}</p>}
      {filing.length > 12 && <button type="button" className="btn" style={{ marginTop: 10 }} aria-expanded={allFiling} onClick={() => setAllFiling(v => !v)}>{allFiling ? t('Свернуть') : t('Показать все {n}', { n: filing.length })}</button>}
    </div>
    <Registry ctx={ctx} />
  </>;
}

const CALC_STATE = { ok: ['✓', 'var(--success)', 'в порядке'], error: ['!', '#d6a35e', 'есть расхождение'], mark: ['!', '#d6a35e', 'с пометкой'], na: ['—', 'var(--muted)', 'не проверяется'], pending: ['…', 'var(--muted)', 'ещё не проверено'] };

/** «Проверка расчётов»: the checks of the unified calculation, in words. */
function CalcChecks({ ctx }) {
  const C = ctx.calcChecks, { co } = ctx, bank = co.kind === 'bank';
  const head = <div className="hrow"><div><h3>{t('Проверка расчётов')}</h3><p className="sub">{C?.checked_at ? t('Сверка показателей этой компании · последняя проверка {at}', { at: stampText(C.checked_at) }) : t('Сверка показателей этой компании')}</p></div></div>;
  if (ctx.calcState.error) return <div className="card box err" role="alert"><b>{t('Не удалось загрузить проверку расчётов')}</b> <button type="button" className="btn" onClick={ctx.calcState.retry}>{t('Повторить')}</button></div>;
  if (!C) return <div className="card box" aria-busy="true">{head}<p className="smallnote">{t('Загружаем проверку расчётов…')}</p></div>;
  if (!C.supported) return null;
  const say = ({ check, state, args: a = {} }) => {
    if (state === 'pending') return t('Проверка ещё не запускалась');
    const f = v => v == null ? '—' : ctx.f(v);
    return t((state === 'ok' && a?.deducted && CALC[check][1].deducted) || CALC[check][1][state] || CALC[check][1].ok, { p: periodLabel(C.base, lang()), r: f(a?.reserves), o: f(a?.other_income), u: ctx.UC, d: a?.end ? dfmt(a.end) : '',
      m: (a?.metrics || []).map(k => t(metricName(bank, k))).join(', ') });
  };
  return <div className="card box" data-testid="calc-checks">{head}<ul className="ccl">{C.checks.filter(x => CALC[x.check]).map(x => { const [sign, color, word] = CALC_STATE[x.state] || CALC_STATE.pending;
    return <li key={x.check} data-check={x.check} data-state={x.state}><span className="dqc" style={{ '--dc': color }} role="img" aria-label={t(word)}>{sign}</span><div><b>{t(CALC[x.check][0])}</b><span>{say(x)}</span></div></li>; })}</ul></div>;
}

/** Labels of another issuer's own period keys: '2024', «9 мес. 2026». */
const shortOf = keys => keys.map(k => k.startsWith('asof:') ? t('{m} мес. {y}', { m: +k.slice(10, 12), y: k.slice(5, 9) }) : k);

function Registry({ ctx }) {
  if (!ctx.registry) return <PeersPending ctx={ctx} state={ctx.registryState} failed="Не удалось загрузить реестр расхождений" />;
  const f = ctx.ui.dqf;
  // The registry compares issuers in sums whatever the page's currency.
  const U = unitText(ctx.unit, 'UZS');
  // The table's first ✕ (else !), said with its period as the issuer's own table names it;
  // else what the auditor says of the issuer as a whole (a stale report), as its tab says it.
  const top = r => {
    if (!r.top) return reportsText(r.reports) || (r.issuer || []).map(issuerText).filter(Boolean)[0] || '—';
    const short = shortOf(r.top.keys);
    return t('{p} — {why}', { p: short[r.top.y], why: dqText(r.top, short, ctx.unit, U) });
  };
  const reg = ctx.registry.filter(r => f === 'all' || (f === 'bank' ? r.bank : !r.bank))
    .sort((x, y) => y.blocking - x.blocking || y.block - x.block || y.warnings - x.warnings || y.warn - x.warn);
  return <div className="card box"><div className="hrow"><div><h3>{t('Реестр расхождений')}</h3><p className="sub">{t('Все эмитенты с загруженной отчётностью · сначала с ошибками')}</p></div><span className="sp" />
    <Seg label={t('Тип эмитента')} value={f} onChange={v => ctx.setUi({ dqf: v })} options={[['all', t('Все')], ['ent', t('Предприятия')], ['bank', t('Банки')]]} />
    <ExcelButton name={f === 'all' ? 'registry' : f === 'bank' ? 'registry-banks' : 'registry-companies'} sheet={() => ({ title: t('Реестр расхождений'), subtitle: f === 'all' ? t('Все эмитенты с загруженной отчётностью · сначала с ошибками') : `${f === 'bank' ? t('Банки') : t('Предприятия')} · ${t('сначала с ошибками')}`,
      columns: [{ title: t('Эмитент') }, { title: t('Тикер') }, ...[t('Аудитор: ошибки'), t('Аудитор: предупреждения'), t('Периодов с ✕'), t('Периодов с !')].map(title => ({ title, type: 'number', digits: 0 })), { title: t('Главная причина') }],
      rows: reg.map(r => ({ cells: [ctx.names[r.t] || r.t, r.t, r.blocking, r.warnings, r.block, r.warn, top(r) === '—' ? null : cap(top(r))], tone: r.t === ctx.co.ticker ? 'own' : null })) })} /></div>
    <div className="tbl" style={{ marginTop: 10 }}><table className="rvt dqr" data-own-export><thead><tr><th>{t('Эмитент')}</th><th>{t('Аудитор сайта')}</th><th>{t('Периодов с ✕')}</th><th>{t('Периодов с !')}</th><th>{t('Главная причина')}</th></tr></thead><tbody>
      {reg.map(r => <tr key={r.t} className={r.t === ctx.co.ticker ? 'me' : 'click'} onClick={r.t === ctx.co.ticker ? undefined : () => ctx.openIssuer(r.t)}>
        <td><b>{ctx.names[r.t] || r.t}</b><small>{r.t} · {r.bank ? t('банк') : ctx.sectorOf(r.t)}</small></td>
        <td><span className="dqs" style={{ '--dc': r.blocking ? 'var(--danger)' : r.warnings ? DQC.warn : 'var(--success)' }}>{r.blocking} / {r.warnings}</span></td>
        <td className={`n ${r.block ? 'neg' : ''}`}>{r.block}</td><td className="n">{r.warn}</td><td>{cap(top(r))}</td></tr>)}
    </tbody></table></div>
    <p className="smallnote" style={{ marginTop: 10 }}>{t('«Аудитор сайта» — ошибки / предупреждения аудитора по периодам эмитента, как в карточке его страницы. «Периодов с ✕» и «Периодов с !» — столбцы таблицы «Где именно расходится», в которых есть клетка ✕ или !.')}</p></div>;
}
