/** «Обзор», «Прибыль и убыток», «Баланс» and «Аналоги» of a bank. */
import { roundedDisplayValue } from '../../../lib/format.js';
import React from 'react';
import { ChartCard, barsDrawing, linesDrawing } from './charts.jsx';
import { Bridge, CsvButton, FbNote, Kpi, Seg, ShareBar, StatementTable, labelsFor, periodText } from './common.jsx';
import { FlowCard, FlowSwitch } from './IndustryTabs.jsx';
import { BANK_ROWS, BANK_RVSETS, BSM, MONEY_KEYS, bankChecked, bankPlOk, bankValue, history, median, nearIdx, nf, plural, scores } from './model.js';

export function BankOverview({ ctx }) {
  const { co, grid } = ctx, V = bankChecked(co), H = history(co);
  const i = nearIdx(co, ctx.sel, j => V[j].bal && co.g('NP', j) != null && bankPlOk(co, j)), h = H[i];
  const ys = grid.all.filter(j => V[j].bal), np = grid.all.filter(j => co.g('NP', j) != null && bankPlOk(co, j));
  const peers = ctx.peers;
  const S = peers ? scores(co, i, peers.at, peers.pool, BSM).filter(s => s.peer != null).sort((a, b) => b.peer - a.peer) : [];
  return <>
    <div className="ctx"><span className="per">Данные за <b>{periodText(grid, i)}</b> · ROE и NIM в пересчёте на год · NIM — ЧПД к средним процентным активам</span></div>
    <FbNote ctx={ctx} got={i} what="баланса нет или он не сходится" />
    <div className="kpis">
      <Kpi label="Активы" value={ctx.f(V[i].A)} unit={ctx.U} />
      <Kpi label="Кредиты" value={ctx.f(V[i].NL)} unit={ctx.U} />
      <Kpi label="Депозиты клиентов" value={ctx.f(V[i].DEP)} unit={ctx.U} />
      <Kpi label="Чистая прибыль" value={ctx.f(co.g('NP', i))} unit={ctx.U} negative={co.g('NP', i) < 0} />
      <div className="card kpi"><span>ROE</span><b className={h.roe < 0 ? 'neg' : ''}>{h.roe == null ? '—' : nf(h.roe, 1) + '%'}</b></div>
      <div className="card kpi"><span>NIM</span><b>{h.nim == null ? '—' : nf(h.nim, 1) + '%'}</b></div>
    </div>
    <div className="charts carousel">
      <ChartCard highlight title="Кредиты и депозиты" sub={`${ctx.U} сум`} unit={ctx.unit} legend={[['Кредиты', '#a39ae6'], ['Депозиты клиентов', '#70b2de']]}
        tips={ys.map(j => ({ l: grid.short[j], rows: [['Кредиты', V[j].NL], ['Депозиты клиентов', V[j].DEP]] }))}
        draw={barsDrawing({ labels: labelsFor(grid, ys), cur: ys.indexOf(i), unit: ctx.unit, series: [['Кредиты', '#a39ae6', ys.map(j => V[j].NL)], ['Депозиты клиентов', '#70b2de', ys.map(j => V[j].DEP)]], describe: 'Кредиты и депозиты клиентов по годам' })} />
      <ChartCard highlight title="Чистая прибыль" sub={`${ctx.U} сум${grid.ytd >= 0 ? ` · ${grid.short[grid.ytd]} без пересчёта на год` : ''}`} unit={ctx.unit} legend={[['Чистая прибыль', '#52bd92']]}
        tips={np.map(j => ({ l: grid.short[j], rows: [['Чистая прибыль', co.g('NP', j)]] }))}
        draw={barsDrawing({ labels: labelsFor(grid, np), cur: np.indexOf(i), unit: ctx.unit, series: [['Чистая прибыль', '#52bd92', np.map(j => co.g('NP', j))]], describe: 'Чистая прибыль банка по годам' })} />
    </div>
    {peers && peers.pool.length < 2 ? <p className="smallnote" style={{ marginTop: 12 }}>Сравнить с другими банками за {grid.short[peers.year]} пока не с кем: у них нет этой отчётности.</p> : peers ? <>
      <div className="sw" style={{ marginTop: 12 }}>
        <div className="card" style={{ '--sc': 'var(--success)' }}><h4>Сильнее других банков</h4>{S.filter(s => s.peer >= 70).slice(0, 4).map(s => <p key={s.k}><b>{s.l}</b> — лучше, чем у {roundedDisplayValue(s.peer)}% банков</p>)}{!S.some(s => s.peer >= 70) && <p>Явных преимуществ нет</p>}</div>
        <div className="card" style={{ '--sc': 'var(--danger)' }}><h4>Слабее других банков</h4>{S.filter(s => s.peer <= 30).reverse().slice(0, 4).map(s => <p key={s.k}><b>{s.l}</b> — хуже, чем у {roundedDisplayValue(100 - s.peer)}% банков</p>)}{!S.some(s => s.peer <= 30) && <p>Явных отставаний нет</p>}</div>
      </div>
      <p className="smallnote" style={{ marginTop: 10 }}>Сравнение с {peers.pool.length} {plural(peers.pool.length, 'банком', 'банками', 'банками')} по отчётности НСБУ за {grid.short[peers.year]}. Подробно — во вкладке «Коэффициенты».</p>
    </> : <PeersPending ctx={ctx} />}
  </>;
}

export function PeersPending({ ctx }) {
  if (ctx.peerState?.error) return <div className="card box err" role="alert"><b>Не удалось загрузить данные аналогов</b> <button type="button" className="btn" onClick={ctx.peerState.retry}>Повторить</button></div>;
  return <div className="card box skel" aria-busy="true"><span className="sk-line" /><span className="sk-line short" /></div>;
}

export function BankTable({ ctx, which }) {
  const { co, grid } = ctx, V = bankChecked(co), rows = BANK_ROWS[which];
  const cols = grid.all.filter(i => rows.some(([k]) => bankValue(co, k, i) != null) && (which !== 'pl' || bankPlOk(co, i)));
  const groups = [{ id: which, rows: rows.map(([k, l, tot]) => ({ code: k, label: l, total: !!tot, values: grid.all.map(i => which === 'pl' && !bankPlOk(co, i) ? null : bankValue(co, k, i)), dim: which === 'bs' ? i => !V[i].bal : undefined })) }];
  return <StatementTable ctx={ctx} cols={cols} groups={groups} highlight={false} unitNote="НСБУ, банковская форма" title={which === 'pl' ? 'Отчёт о прибылях и убытках' : 'Баланс'}
    exportPath={`/api/company/${encodeURIComponent(co.ticker)}/financials/columns.{ext}?form=NSBU&scope=separate&freq=annual&view=template&statement=${which === 'pl' ? 'income' : 'balance'}&layout=table&lang=ru&tab=original&from_year=${grid.keys[0]}`} />;
}

export function BankPL({ ctx }) {
  const { co, grid } = ctx, V = bankChecked(co), i = nearIdx(co, ctx.sel, j => co.g('NP', j) != null && bankPlOk(co, j));
  const g = k => k === 'NII' ? V[i].NII : co.g(k, i);
  const II = g('II'), NII = g('NII'), PBT = g('PBT'), NP = g('NP');
  const core = NII != null ? NII - (g('PR') || 0) + (g('NI') || 0) - (g('NE') || 0) - (g('OPX') || 0) : null;
  const neg = v => v != null ? -v : null;
  const steps = [['Процентные доходы', II, 'tot'], ['Процентные расходы', neg(g('IE')), 'd'], ['Чистый процентный доход', NII, 'tot'], ['Резервы на возможные потери', neg(g('PR')), 'd'],
    ['Непроцентные доходы', g('NI'), 'd'], ['Непроцентные расходы', neg(g('NE')), 'd'], ['Операционные расходы', neg(g('OPX')), 'd'],
    ['Прочее', PBT != null && core != null && Math.abs(PBT - core) > Math.abs(PBT) * 0.02 ? PBT - core : null, 'd'], ['Прибыль до налога', PBT, 'tot'],
    ['Налог на прибыль', PBT != null && NP != null ? NP - PBT : null, 'd'], ['Чистая прибыль', NP, 'tot']];
  const H = history(co), ys = grid.all.filter(j => H[j].nim != null || H[j].yl != null);
  const L = [['yiea', 'Доходность проц. активов', '#70b2de'], ['yl', 'Доходность кредитов', '#a39ae6'], ['cof', 'Стоимость фондирования', '#e2807a'], ['nim', 'NIM', '#52bd92']];
  return <div className="tabc">
    <FbNote ctx={ctx} got={i} what="нет отчёта о прибылях" />
    {ctx.ui.plv === 'flow'
      ? <FlowCard ctx={ctx} title="Доходы и расходы банка" sub={`${grid.short[i]} · ${ctx.U} сум`}
        chain={[['Процентные доходы', II], ['Чистый процентный доход', NII], ['Все доходы банка', NII != null && g('NI') != null ? NII + g('NI') : null], ['Прибыль до налога', PBT], ['Чистая прибыль', NP]]}
        steps={[{ ins: [], outs: [['Процентные расходы', g('IE')]] }, { ins: [['Непроцентные доходы', g('NI')]], outs: [] },
          { ins: [], outs: [['Непроцентные расходы', g('NE')], ['Резервы', g('PR')], ['Операционные расходы', g('OPX')]] }, { ins: [], outs: [['Налог на прибыль', PBT != null && NP != null ? PBT - NP : null]] }]} />
      : <div className="card box"><div className="hrow"><div><h3>От процентных доходов к чистой прибыли</h3><p className="sub">{grid.short[i]} · {ctx.U} сум · справа доля от процентных доходов</p></div><span className="sp" /><FlowSwitch ctx={ctx} /></div>
        <Bridge ctx={ctx} steps={steps} base={II || 1} baseLabel="% п.д." /></div>}
    {ys.length > 0 && <ChartCard title="Сколько банк зарабатывает на деньгах" sub={`в процентах годовых${grid.ytd >= 0 ? ` · ${grid.short[grid.ytd]} пересчитаны на год` : ''}`} unit={ctx.unit}
      tips={ys.map(j => ({ l: grid.short[j], rows: L.map(([k, n]) => [n, H[j][k], 'pct']) }))}
      draw={linesDrawing({ labels: labelsFor(grid, ys), cur: ys.indexOf(ctx.sel), coarse: 5, wideRight: 230, series: L.map(([k, n, c]) => [n, c, ys.map(j => H[j][k])]), describe: 'Доходность процентных активов, кредитов, стоимость фондирования и NIM по годам' })} />}
    <BankTable ctx={ctx} which="pl" />
  </div>;
}

export function BankBS({ ctx }) {
  const { co, grid } = ctx, V = bankChecked(co), oks = grid.all.filter(j => V[j].bal), i = nearIdx(co, ctx.sel, j => V[j].bal), i0 = oks[0], g = (k, j) => co.g(k, j) || 0;
  if (!V[i]?.bal) return <div className="tabc"><div className="card box empty"><b>Баланс банка не сходится ни в одном году</b><p>Подробности — во вкладке «Качество данных».</p></div><BankTable ctx={ctx} which="bs" /></div>;
  const parts = j => { const A = V[j].A, p = [['Кредиты', V[j].NL || 0, '#a39ae6'], ['Касса', g('CASH', j), '#52bd92'], ['Средства в ЦБ', g('CBU', j), '#66c4a0'], ['Другие банки', g('IB', j), '#70b2de'], ['Инвестиции', g('INV', j), '#7f9cdc']]; p.push(['Прочее', Math.max(0, A - p.reduce((s, x) => s + x[1], 0)), '#5c6070']); return { A, p }; };
  const liab = j => { const dz = V[j].DD, p = [...(dz ? [['Депозиты до востребования', dz.d, '#70b2de'], ['Сберегательные депозиты', dz.s, '#95c0dd'], ['Срочные депозиты', dz.t, '#539dcc']] : [['Депозиты клиентов', V[j].DEP || 0, '#70b2de']]), ['Привлечённые кредиты', g('BOR', j), '#d6a35e'], ['Другие банки', g('DUE', j), '#df9a7e'], ['Субординированный долг', g('SUB', j), '#c98dc0']];
    p.push(['Прочие обязательства', Math.max(0, V[j].L - p.reduce((s, x) => s + x[1], 0)), '#5c6070'], ['Собственный капитал', V[j].E, '#52bd92']); return { A: p.reduce((s, x) => s + x[1], 0), p }; };
  const a = parts(i), l = liab(i), a0 = i0 !== i ? parts(i0) : null, l0 = i0 !== i ? liab(i0) : null;
  return <div className="tabc">
    <FbNote ctx={ctx} got={i} what="баланса нет или он не сходится" />
    <div className="card box"><h3>Из чего состоит баланс банка</h3><p className="sub">{grid.short[i]} · {ctx.U} сум · справа изменение доли с {grid.short[i0]}</p>
      <ShareBar ctx={ctx} title="Активы" total={a.A} parts={a.p} before={a0} />
      {V[i].IEA && <p className="smallnote" style={{ marginTop: 8 }}>Процентные активы (оценка, стр. 2+3+4а+5а+6+7+8а): <b style={{ color: 'var(--text)' }}>{ctx.f(V[i].IEA)} {ctx.U}</b> — {nf(V[i].IEA / V[i].A * 100, 1)}% активов.</p>}
      <ShareBar ctx={ctx} title="На чьи деньги" total={l.A} parts={l.p} before={l0} />
    </div>
    <BankTable ctx={ctx} which="bs" />
  </div>;
}

export function BankPeers({ ctx }) {
  const { co, grid } = ctx, peers = ctx.peers;
  if (!peers) return <div className="tabc"><PeersPending ctx={ctx} /></div>;
  const ui = ctx.ui.brv, PAb = peers.at, rows = Object.keys(PAb).map(x => ({ t: x, ...PAb[x], as: PAb[x].A }));
  const me = rows.find(r => r.t === co.ticker);
  if (!me) return <div className="tabc"><EmptyBox title={`За ${grid.short[peers.year]} по банку не хватает данных для сравнения`}>Выберите другой год.</EmptyBox></div>;
  const cols = BANK_RVSETS[ui.view], s = ui.sort;
  const others = rows.filter(r => r.t !== co.ticker).sort((a, b) => { const x = a[s], y = b[s]; if (x == null) return 1; if (y == null) return -1; return (x - y) * ui.dir; });
  const med = Object.fromEntries(cols.map(([k]) => [k, median(rows.map(r => r[k]))]));
  const f = (k, v) => v == null ? '—' : MONEY_KEYS.includes(k) || k === 'as' ? ctx.f(v) : (k === 'pe' || k === 'pb') && v >= 100 ? '>100' : nf(v, k === 'pb' || k === 'pe' ? 2 : 1);
  const P = [['roe', 'ROE', 1, '%'], ['nim', 'NIM', 1, '%'], ['cir', 'Расходы к доходам', -1, '%'], ['cor', 'Стоимость риска', -1, '%']];
  const card = ([k, l, dir, u]) => { const v = me[k], a = others.map(r => r[k]).filter(x => x != null);
    if (v == null || !a.length) return <div key={k} className="card na"><span>{l}</span><b>—</b><p>Нет данных</p></div>;
    const below = a.filter(x => x < v).length / a.length * 100, gd = dir > 0 ? below : 100 - below;
    return <div key={k} className="card"><span>{l}</span><b>{nf(v, 1)}{u}<small>медиана {nf(median(a), 1)}</small></b><div className="pbar"><u /><i style={{ left: `${Math.max(2, Math.min(98, gd))}%` }} /></div><p>{gd >= 50 ? 'лучше' : 'хуже'}, чем у {roundedDisplayValue(gd >= 50 ? gd : 100 - gd)}% банков</p></div>; };
  const sort = k => ctx.setUi({ brv: { ...ui, sort: k, dir: ui.sort === k ? -ui.dir : -1 } });
  const tr = (r, cls) => <tr key={r.t} className={cls || 'click'} onClick={cls ? undefined : () => ctx.openIssuer(r.t)}><td><b>{ctx.names[r.t] || r.t}</b><small>{r.t}</small></td>{cols.map(([k]) => <td key={k} className={r[k] == null ? 'na' : r[k] < 0 ? 'neg' : ''}>{f(k, r[k])}</td>)}</tr>;
  return <div className="tabc"><div className="pos">{P.map(card)}</div>
    <div className="card box"><div className="hrow"><div><h3>Сравнение с банками</h3><p className="sub">{others.length} {plural(others.length, 'банк', 'банка', 'банков')} · НСБУ · {grid.short[peers.year]}{ui.view === 'fin' ? ` · суммы в ${ctx.U} сум` : ''}</p></div><span className="sp" />
      <Seg label="Набор показателей" value={ui.view} onChange={view => ctx.setUi({ brv: { view, sort: BANK_RVSETS[view][0][0], dir: -1 } })} options={[['fin', 'Масштаб'], ['prof', 'Доходность'], ['risk', 'Риск и фондирование'], ['mkt', 'Рынок']]} />
      <CsvButton name={`${co.ticker}-banks`} rows={() => [['Банк', ...cols.map(c => c[1])], ...[me, ...others].map(r => [r.t, ...cols.map(([k]) => f(k, r[k]))])]} /></div>
      <div className="tbl"><table className="rvt" data-own-export><thead><tr><th>Банк</th>{cols.map(([k, l]) => <th key={k} className={s === k ? 'on' : ''} aria-sort={s === k ? (ui.dir < 0 ? 'descending' : 'ascending') : undefined}><button type="button" className="thb" onClick={() => sort(k)}>{l}{s === k && <span className="ar">{ui.dir < 0 ? '↓' : '↑'}</span>}</button></th>)}</tr></thead>
        <tbody>{tr(me, 'me')}<tr className="med"><td>Медиана банков</td>{cols.map(([k]) => <td key={k}>{f(k, med[k])}</td>)}</tr>{others.map(r => tr(r, ''))}</tbody></table></div>
      <p className="smallnote" style={{ marginTop: 10 }}>Показатели посчитаны по отчётности НСБУ одинаково для всех банков{peers.year === grid.ytd ? ', за 9 месяцев — в пересчёте на год' : ''}.{ui.view === 'risk' ? ' Ликвидные активы — касса, средства в ЦБ и в других банках (стр. 1 + 2 + 3 формы №1) к итогу активов. В средствах в ЦБ сидят и обязательные резервы, которые банк свободно не тратит, поэтому показатель немного завышает свободную ликвидность.' : ''} NIM — чистый процентный доход к средним процентным активам (стр. 2+3+4а+5а+6+7+8а формы №1). «—» значит, что в отчёте нет нужных строк или баланс за год не сходится.</p></div></div>;
}

function EmptyBox({ title, children }) { return <div className="card box empty"><b>{title}</b><p>{children}</p></div>; }
