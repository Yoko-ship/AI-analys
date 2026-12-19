/** «Обзор», «Прибыль и убыток» and «Баланс» of an industrial issuer. */
import { roundedDisplayValue } from '../../../lib/format.js';
import React from 'react';
import { ChartCard, Sankey, barsDrawing, linesDrawing, sankeyLayout } from './charts.jsx';
import { Bridge, FbNote, Kpi, KpiPct, Seg, ShareBar, StatementTable, balanceDate, labelsFor, periodText } from './common.jsx';
import { ASSET_PARTS, LABEL, LIAB_PARTS, PL_ROWS, BS_ROWS, TOTALS, autoYear, badBal, history, money, nf, perIdx } from './model.js';

const SEV = { high: ['высокий', 'var(--danger)'], medium: ['средний', '#d6a35e'], low: ['низкий', 'var(--muted)'] };
const VC = { negative: 'var(--danger)', mixed: '#d6a35e', attention: '#d6a35e', positive: 'var(--success)' };
const point = p => typeof p === 'string' ? p : p?.title || p?.text || p?.point || '';

/** «Вывод» and «Риски» from the issuer's AI report (the latest filing). */
export function Conclusion({ ctx, shown }) {
  const r = ctx.aiReport;
  const auto = autoYear(ctx.co);
  // No report yet is one quiet line, not an empty «Риски» card beside it.
  if (!r) return <div className="card concl solo"><h3>Вывод и риски</h3><p className="smallnote">{ctx.aiReportError ? 'Вывод по последнему отчёту ещё не подготовлен. Цифры выше и ниже — из самой отчётности.' : 'Загружаем вывод…'}</p></div>;
  const sec = id => (r.sections || []).find(s => s.id === id)?.text;
  const main = sec('key_points') || (r.sections || [])[0]?.text, res = sec('results'), stab = sec('strength');
  const risks = r.risks || [], points = (r.monitoring_points || []).map(point).filter(Boolean);
  const src = (r.sources || []).find(s => s.url)?.url;
  const srcLink = src && <a className="src" href={src} target="_blank" rel="noreferrer">Источник отчёта ↗</a>;
  return <div className="two">
    <div className="card concl"><h3>Вывод</h3>
      {shown !== auto && <p className="gnote" style={{ margin: '4px 0 8px' }}>Вывод и риски написаны по последнему отчёту ({ctx.grid.short[auto]}).</p>}
      {r.headline && <p className="hl">{r.headline}</p>}
      {r.verdict_line && <div className="vline" style={{ '--vc': VC[r.verdict?.code] || 'var(--muted)' }}>{r.verdict_line}</div>}
      {main && <p><b>Главное.</b> {main}</p>}
      {res || stab ? <details><summary>Читать полностью ↓</summary>{res && <p><b>Результаты.</b> {res}</p>}{stab && <p><b>Устойчивость.</b> {stab}</p>}{srcLink}</details> : srcLink}
    </div>
    <div className="card risks"><h3>Риски</h3>
      {risks.length ? risks.map(k => { const q = SEV[k.severity] || SEV.medium; return <div key={k.title} className="rk" style={{ '--rc': q[1] }}><span className="sev">{q[0]}</span><b>{k.title}</b><small>{k.consequence}</small></div>; }) : <p className="smallnote">Существенных рисков в отчёте не названо.</p>}
      {points.length > 0 && <details><summary>Контрольные точки · {points.length}</summary>{points.map(p => <p key={p}><b>{p.replace(/ — .*/, '')}</b> — проверить в следующем отчёте.</p>)}</details>}
    </div>
  </div>;
}

function RevenueChart({ ctx }) {
  const { co, grid } = ctx, idx = grid.all.filter(i => co.g('F2010', i) != null);
  const cur = perIdx(co, ctx.sel, ['F2010', 'F2270']), R = idx.map(i => co.g('F2010', i)), NP = idx.map(i => co.g('F2270', i));
  const peak = Math.max(...R), at = idx[R.indexOf(peak)];
  return <ChartCard highlight title="Выручка и прибыль по годам" sub={`${ctx.U} сум`} unit={ctx.unit}
    legend={[['Выручка', '#a39ae6'], ['Чистая прибыль', '#52bd92']]}
    tips={idx.map((i, k) => ({ l: grid.short[i], rows: [['Выручка', R[k]], ['Чистая прибыль', NP[k]], ['Маржа', R[k] ? NP[k] / R[k] * 100 : null, 'pct']] }))}
    draw={barsDrawing({ labels: labelsFor(grid, idx), cur: idx.indexOf(cur), unit: ctx.unit, series: [['Выручка', '#a39ae6', R], ['Чистая прибыль', '#52bd92', NP]],
      describe: idx.length ? `Выручка ${grid.short[idx[0]]}–${grid.short[idx.at(-1)]}, максимум ${money(peak, ctx.unit)} ${ctx.U} сум в ${grid.short[at]}` : 'Нет данных' })} />;
}

function BalanceChart({ ctx }) {
  const { co, grid } = ctx, idx = grid.all.filter(i => !badBal(co, i) && co.g('F1770', i) != null);
  const cur = perIdx(co, ctx.sel, ['F1400', 'F1480']), E = idx.map(i => co.g('F1480', i)), L = idx.map(i => co.g('F1770', i));
  return <ChartCard highlight title="Структура баланса по годам" sub={`${ctx.U} сум`} unit={ctx.unit}
    legend={[['Обязательства', '#a39ae6'], ['Капитал', '#52bd92']]}
    tips={idx.map((i, k) => ({ l: grid.short[i], rows: [['Капитал', E[k]], ['Обязательства', L[k]], ['Капитал / активы', E[k] / (E[k] + L[k]) * 100, 'pct']] }))}
    draw={barsDrawing({ labels: labelsFor(grid, idx), cur: idx.indexOf(cur), unit: ctx.unit, stacked: true, series: [['Обязательства', '#a39ae6', L], ['Капитал', '#52bd92', E]],
      describe: `Капитал и обязательства ${idx.length ? `${grid.short[idx[0]]}–${grid.short[idx.at(-1)]}` : ''}; годы с несошедшимся балансом пропущены` })} />;
}

export function Statements({ ctx, which }) {
  const { co, grid } = ctx;
  const codes = which === 'pl' ? PL_ROWS : which === 'bs' ? BS_ROWS : [...PL_ROWS, ...BS_ROWS];
  const cols = grid.all.filter(i => codes.some(k => co.g(k, i) != null));
  const rows = list => list.filter(k => co.d[k]).map(k => ({ code: k, label: LABEL[k], small: k.slice(2), total: TOTALS.has(k), values: co.d[k] }));
  const groups = [];
  if (which !== 'bs') groups.push({ id: 'pl', title: 'Отчёт о прибылях и убытках · форма №2', rows: rows(PL_ROWS) });
  if (which !== 'pl') groups.push({ id: 'bs', title: 'Баланс · форма №1', rows: rows(BS_ROWS) });
  return <StatementTable ctx={ctx} cols={cols} groups={groups} unitNote="НСБУ"
    title={which === 'pl' ? 'Отчёт о прибылях и убытках' : which === 'bs' ? 'Баланс' : 'Отчётность'}
    exportPath={`/api/company/${encodeURIComponent(co.ticker)}/financials/columns.{ext}?form=NSBU&scope=separate&freq=annual&view=template&statement=${which === 'pl' ? 'income' : which === 'bs' ? 'balance' : 'all'}&layout=table&lang=ru&tab=original&from_year=${grid.keys[0]}`} />;
}

export function IndustryOverview({ ctx }) {
  const { co, grid } = ctx, p = perIdx(co, ctx.sel, ['F2010', 'F2270']), pB = perIdx(co, ctx.sel, ['F1400', 'F1480']);
  const R = co.g('F2010', p), NP = co.g('F2270', p), GP = co.g('F2030', p), EQ = badBal(co, pB) ? null : co.g('F1480', pB), A = badBal(co, pB) ? null : co.g('F1400', pB);
  return <>
    <div className="ctx"><span className="per">Данные за <b>{periodText(grid, p)}</b> · баланс на {balanceDate(grid, pB)}</span></div>
    <FbNote ctx={ctx} got={p} what="нет отчёта о прибылях" />
    <div className="kpis">
      <Kpi label="Выручка" value={ctx.f(R)} unit={ctx.U} />
      <Kpi label="Чистая прибыль" value={ctx.f(NP)} unit={ctx.U} negative={NP < 0} />
      <KpiPct label="Валовая маржа" value={R ? GP / R * 100 : null} />
      <KpiPct label="Чистая маржа" value={R ? NP / R * 100 : null} />
      <KpiPct label="ROE, годовая" value={history(co)[p]?.roe} />
      <KpiPct label="Капитал / активы" value={A ? EQ / A * 100 : null} />
    </div>
    <div className="charts carousel"><RevenueChart ctx={ctx} /><BalanceChart ctx={ctx} /></div>
    <Conclusion ctx={ctx} shown={p} />
    <Statements ctx={ctx} which="all" />
  </>;
}

export function FlowSwitch({ ctx }) {
  return <Seg label="Вид" value={ctx.ui.plv} onChange={plv => ctx.setUi({ plv })} options={[['flow', 'Поток'], ['bridge', 'Мост']]} />;
}

/** «Поток» card, or the reason it cannot be drawn and a way to «Мост». */
export function FlowCard({ ctx, title, sub, chain, steps }) {
  const layout = sankeyLayout(chain, steps);
  const head = <div className="hrow"><div><h3>{title}</h3><p className="sub">{sub}</p></div><span className="sp" /><FlowSwitch ctx={ctx} /></div>;
  if (layout.error) return <div className="card box">{head}<p className="placeholder">{layout.error === 'loss' ? 'В этом периоде есть убыток на одном из шагов — поток не строится.' : 'В этом периоде разовые доходы больше итоговой прибыли — поток читается плохо.'} <button type="button" className="btn" onClick={() => ctx.setUi({ plv: 'bridge' })}>Посмотреть «Мост»</button></p></div>;
  const rest = layout.steps.some(x => [...x.ins, ...x.outs].some(y => y[2]));
  return <div className="card box">{head}<Sankey chain={chain} steps={layout.steps} fmt={ctx.f} />
    <p className="smallnote">Ширина потока пропорциональна сумме. Зелёным — то, что остаётся и приходит, красным — расходы. Процент у узла — доля от первой суммы ({chain[0][0].toLowerCase()}).{rest ? ' Серым — разница, которую строки отчёта не объясняют.' : ''}</p></div>;
}

function MarginChart({ ctx }) {
  const { co, grid } = ctx, H = history(co), idx = grid.all.filter(i => H[i].nm != null);
  const S = [['gm', 'Валовая', '#a39ae6'], ['om', 'Операционная', '#d6a35e'], ['nm', 'Чистая', '#52bd92']];
  const cur = perIdx(co, ctx.sel, ['F2010', 'F2270']);
  return <ChartCard title="Маржа по годам" sub={`доля выручки, которая остаётся на каждом шаге${grid.ytd >= 0 ? ` · ${grid.short[grid.ytd]} не пересчитаны на год` : ''}`} unit={ctx.unit}
    tips={idx.map(i => ({ l: grid.short[i], rows: S.map(([k, n]) => [`${n} маржа`, H[i][k], 'pct']) }))}
    draw={linesDrawing({ labels: labelsFor(grid, idx), cur: idx.indexOf(cur), series: S.map(([k, n, c]) => [n, c, idx.map(i => H[i][k])]), describe: 'Валовая, операционная и чистая маржа по годам' })} />;
}

export function IndustryPL({ ctx }) {
  const { co, grid } = ctx, i = perIdx(co, ctx.sel, ['F2010', 'F2270']), g = k => co.g(k, i), A = v => v == null ? 0 : Math.abs(v);
  const R = g('F2010'), GP = g('F2030'), OP = g('F2100'), PBT = g('F2240'), NP = g('F2270');
  const steps = [['Выручка', R, 'tot'], ['Себестоимость', g('F2020'), 'd'], ['Валовая прибыль', GP, 'tot'],
    ['Расходы периода', g('F2040'), 'd', [['сбыт', g('F2050')], ['управление', g('F2060')], ['прочие', g('F2070')]]], ['Прочие доходы', g('F2090'), 'd'],
    ['Операционная прибыль', OP, 'tot'], ['Финансовые доходы и расходы', PBT != null && OP != null ? PBT - OP : null, 'd', [['доходы', g('F2110')], ['проценты к уплате', g('F2180')]]],
    ['Прибыль до налога', PBT, 'tot'], ['Налог на прибыль', g('F2250'), 'd'], ['Чистая прибыль', NP, 'tot']];
  return <div className="tabc">
    <FbNote ctx={ctx} got={i} what="нет отчёта о прибылях" />
    {ctx.ui.plv === 'flow'
      ? <FlowCard ctx={ctx} title="Выручка и расходы" sub={`${grid.short[i]} · ${ctx.U} сум`}
        chain={[['Выручка', R], ['Валовая прибыль', GP], ['Операционная прибыль', OP], ['Прибыль до налога', PBT], ['Чистая прибыль', NP]]}
        steps={[{ ins: [], outs: [['Себестоимость', A(g('F2020'))]] }, { ins: [['Прочие опер. доходы', g('F2090')]], outs: [['Расходы периода', A(g('F2040'))]] },
          { ins: [['Финансовые доходы', g('F2110')]], outs: [['Финансовые расходы', A(g('F2180'))]] }, { ins: [], outs: [['Налог на прибыль', A(g('F2250'))]] }]} />
      : <div className="card box"><div className="hrow"><div><h3>От выручки к чистой прибыли</h3><p className="sub">{grid.short[i]} · {ctx.U} сум · справа доля от выручки</p></div><span className="sp" /><FlowSwitch ctx={ctx} /></div>
        <Bridge ctx={ctx} steps={steps} base={R} baseLabel="% выр." /></div>}
    <MarginChart ctx={ctx} />
    <Statements ctx={ctx} which="pl" />
  </div>;
}

export function IndustryBS({ ctx }) {
  const { co, grid } = ctx, i = perIdx(co, ctx.sel, ['F1400', 'F1480']), g = (k, j = i) => co.g(k, j);
  const firstOk = grid.all.find(j => g('F1400', j) && !badBal(co, j));
  const parts = j => { const A = g('F1400', j), p = ASSET_PARTS.map(([n, ks, c]) => [n, ks.reduce((s, k) => s + (g(k, j) || 0), 0), c]); p.push(['Прочее', Math.max(0, A - p.reduce((s, x) => s + x[1], 0)), '#5c6070']); return { A, p }; };
  const liab = j => { const p = LIAB_PARTS.map(([n, k, c]) => [n, g(k, j) || 0, c]); return { A: p.reduce((s, x) => s + x[1], 0), p }; };
  if (badBal(co, i)) return <div className="tabc"><div className="card box empty"><b>Баланса нет или он не сходится ни в одном году</b><p>Подробности — во вкладке «Качество данных».</p></div><Statements ctx={ctx} which="bs" /></div>;
  const a = parts(i), l = liab(i), a0 = firstOk !== i ? parts(firstOk) : null, l0 = firstOk !== i ? liab(firstOk) : null;
  return <div className="tabc">
    <FbNote ctx={ctx} got={i} what="баланса нет или он не сходится" />
    <div className="card box"><h3>Из чего состоит баланс</h3><p className="sub">{grid.short[i]} · {ctx.U} сум · справа изменение доли с {grid.short[firstOk]}</p>
      <ShareBar ctx={ctx} title="Активы" total={a.A} parts={a.p} before={a0} fromLabel={grid.short[firstOk]} />
      <ShareBar ctx={ctx} title="Капитал и обязательства" total={l.A} parts={l.p} before={l0} fromLabel={grid.short[firstOk]} />
    </div>
    <Statements ctx={ctx} which="bs" />
  </div>;
}

export const fmtRatio = (v, u, k) => v == null ? '—' : (k === 'pe' || k === 'pb') && v >= 100 ? '>100' : Math.abs(v) >= 100 ? roundedDisplayValue(v).toLocaleString('ru-RU') : nf(v, u === '×' ? 2 : 1);
