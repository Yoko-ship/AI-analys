/** «Обзор», «Прибыль и убыток», «Баланс» and «Аналоги» of a bank. */
import React from 'react';
import { AnalysisText } from './AnalysisText.jsx';
import { ChartCard, barsDrawing, linesDrawing } from './charts.jsx';
import { Bridge, ExcelButton, DebtKpi, EpsKpi, FbNote, KpiTiles, LineKpi, MetricKpi, MissingYears, PastMarket, PeersPending, Seg, ShareBar, StatementTable, balanceDate, cbuDate, labelsFor, periodText } from './common.jsx';
import { safeHref } from '../../../lib/safeHref.js';
import { FlowCard, FlowSwitch, WithheldCard, lineWords } from './IndustryTabs.jsx';
import { bankColumns, groupOf, noUsual } from './coefficients.js';
import { lang, t, tn } from './i18n.js';
import { peerSheet } from './sheets.js';
import { inYear, isTwelve, metricLabels, metricPeriod, peerCell, whyMissing, whyNoLine } from './reasons.js';
import { BANK_ROWS, BANK_RVSETS, MONEY_KEYS, balanceWhy, bankChecked, bankPlOk, bankValue, history, metricName, nearIdx, nf, paramFromKey, plIdx, plShown, share } from './model.js';

export function BankOverview({ ctx }) {
  const { co, grid } = ctx, V = bankChecked(co);
  const i = nearIdx(co, ctx.sel, j => V[j].bal && plShown(co, j));
  const ys = grid.all.filter(j => V[j].bal), np = grid.all.filter(j => co.g('NP', j) != null && bankPlOk(co, j));
  const peers = ctx.peers;
  const S = peers?.entry.overview || [];
  return <>
    <div className="ctx"><span className="per">{t('Данные за')} <b>{periodText(grid, i)}</b> · {co.twelve ? t('NIM — ЧПД к средним процентным активам') : t('ROE и NIM в пересчёте на год · NIM — ЧПД к средним процентным активам')}</span></div>
    <FbNote ctx={ctx} got={i} what={balanceWhy(ctx.co, ctx.sel)} />
    <KpiTiles key={co.ticker}>
      <LineKpi ctx={ctx} label={t('Активы')} code="A" i={i} value={V[i].A} />
      <LineKpi ctx={ctx} label={t('Кредиты')} code="NL" i={i} value={V[i].NL} />
      <LineKpi ctx={ctx} label={t('Депозиты клиентов')} code="DEP" i={i} value={V[i].DEP} />
      <LineKpi ctx={ctx} label={t('Чистая прибыль')} code="NP" i={i} />
      <MetricKpi ctx={ctx} label="ROE" k="roe" i={i} digits={1} />
      <MetricKpi ctx={ctx} label="NIM" k="nim" i={i} digits={1} />
      <EpsKpi ctx={ctx} pl={i} />
      <DebtKpi ctx={ctx} balance={i} />
    </KpiTiles>
    <div className="charts carousel" key={`charts-${co.ticker}`}>
      <ChartCard highlight title={t('Кредиты и депозиты')} sub={ctx.UC} unit={ctx.unit} unitLabel={ctx.U} legend={[[t('Кредиты'), '#a39ae6'], [t('Депозиты клиентов'), '#70b2de']]}
        note={<MissingYears ctx={ctx} shown={ys} why={j => whyMissing(co, 'er', j)} />}
        tips={ys.map(j => ({ l: grid.short[j], rows: [[t('Кредиты'), V[j].NL], [t('Депозиты клиентов'), V[j].DEP]] }))}
        draw={barsDrawing({ labels: labelsFor(grid, ys), cur: ys.indexOf(i), unit: ctx.unit, series: [[t('Кредиты'), '#a39ae6', ys.map(j => V[j].NL)], [t('Депозиты клиентов'), '#70b2de', ys.map(j => V[j].DEP)]], describe: t('Кредиты и депозиты клиентов по годам') })} />
      <ChartCard highlight title={t('Чистая прибыль')} sub={`${ctx.UC}${grid.ytd >= 0 ? ` · ${t('{p} без пересчёта на год', { p: grid.short[grid.ytd] })}` : ''}`} unit={ctx.unit} unitLabel={ctx.U} legend={[[t('Чистая прибыль'), '#52bd92']]}
        note={<MissingYears ctx={ctx} shown={np} why={j => whyNoLine(co, 'NP', j)} />}
        tips={np.map(j => ({ l: grid.short[j], rows: [[t('Чистая прибыль'), co.g('NP', j)]] }))}
        draw={barsDrawing({ labels: labelsFor(grid, np), cur: np.indexOf(i), unit: ctx.unit, series: [[t('Чистая прибыль'), '#52bd92', np.map(j => co.g('NP', j))]], describe: t('Чистая прибыль банка по годам') })} />
    </div>
    {lang() === 'ru' && <AnalysisText ctx={ctx} />}
    {peers && peers.all.length < 2 ? <p className="smallnote" style={{ marginTop: 12 }}>{t('Сравнить с другими банками за {p} пока не с кем: у них нет этой отчётности.', { p: grid.short[peers.year] })}</p> : peers ? <>
      <div className="sw" style={{ marginTop: 12 }}>
        <div className="card" style={{ '--sc': 'var(--success)' }}><h4>{t('Сильнее других банков')}</h4>{S.filter(s => s.peer >= 70).slice(0, 4).map(s => <p key={s.k}><b>{t(metricName(true, s.k))}</b>{s.of != null && <> {inYear(grid, s.of)}</>} — {t('лучше, чем у {n} банков', { n: share(s.peer) })}</p>)}{!S.some(s => s.peer >= 70) && <p>{t('Явных преимуществ нет')}</p>}</div>
        <div className="card" style={{ '--sc': 'var(--danger)' }}><h4>{t('Слабее других банков')}</h4>{S.filter(s => s.peer <= 30).reverse().slice(0, 4).map(s => <p key={s.k}><b>{t(metricName(true, s.k))}</b>{s.of != null && <> {inYear(grid, s.of)}</>} — {t('хуже, чем у {n} банков', { n: share(100 - s.peer) })}</p>)}{!S.some(s => s.peer <= 30) && <p>{t('Явных отставаний нет')}</p>}</div>
      </div>
      <p className="smallnote" style={{ marginTop: 10 }}>{t('Сравнение с {n} {w} по отчётности НСБУ за {p}. Подробно — во вкладке «Коэффициенты».', { n: peers.all.length, w: tn(peers.all.length, 'банком', 'банками', 'банками'), p: grid.short[peers.year] })}</p>
    </> : <PeersPending ctx={ctx} />}
  </>;
}

export function BankTable({ ctx, which }) {
  const { co, grid } = ctx, V = bankChecked(co), rows = BANK_ROWS[which];
  // As filed: a year with a report keeps its column (SQBN 2024 prints its zero P&L), a failing balance is dimmed.
  const cols = grid.all.filter(i => rows.some(([k]) => bankValue(co, k, i) != null || co.filedMark(k, i)));
  const groups = [{ id: which, rows: rows.map(([k, l, tot]) => ({ code: k, label: t(l), total: !!tot, values: grid.all.map(i => bankValue(co, k, i)), ...lineWords(co, k), dim: which === 'bs' ? i => !V[i].bal : undefined })) }];
  return <StatementTable ctx={ctx} cols={cols} groups={groups} highlight={false} search={false} freq={false} unitNote={t('НСБУ, банковская форма')} title={which === 'pl' ? t('Отчёт о прибылях и убытках') : t('Баланс')}
    exportPath={`/api/company/${encodeURIComponent(co.ticker)}/financials/columns.{ext}?form=NSBU&scope=separate&freq=annual&view=template&statement=${which === 'pl' ? 'income' : 'balance'}&layout=table&lang=${lang()}&tab=original&from_year=${grid.keys[0]}`} />;
}

/** The two incomes a bank's total is made of, each as it stands, where «Мост» and «Поток» cannot show them. */
function BankIncome({ ctx, i }) {
  const { co } = ctx;
  return <div className="binc" data-testid="bank-income">{[['II', 'Процентные доходы'], ['NI', 'Непроцентные доходы']].map(([code, name]) => {
    const v = bankValue(co, code, i), filed = v == null ? co.asFiled[code]?.[i]?.v ?? null : null;
    return <div key={code}><span>{t(name)}</span><b>{(v ?? filed) == null ? '—' : `${ctx.f(v ?? filed)} ${ctx.UC}`}</b>{filed != null ? <small>⚠ {t('как в отчёте · не сходится')}</small> : v == null && <small>{whyNoLine(co, code, i)}</small>}</div>; })}</div>;
}

export function BankPL({ ctx }) {
  const { co, grid } = ctx, i = plIdx(co, ctx.sel), pl = co.pl[i];
  const H = history(co), ys = grid.all.filter(j => H[j].nim != null || H[j].yl != null);
  const fx = bankChecked(co)[i]?.FX ?? null;
  const L = [['yiea', 'Доходность проц. активов', '#70b2de'], ['yl', 'Доходность кредитов', '#a39ae6'], ['cof', 'Стоимость фондирования', '#e2807a'], ['nim', 'NIM', '#52bd92']];
  return <div className="tabc">
    <FbNote ctx={ctx} got={i} what="нет отчёта о прибылях" />
    {pl.withheld ? <WithheldCard ctx={ctx} i={i} title={ctx.ui.plv === 'flow' ? t('Доходы и расходы банка') : t('От совокупного дохода к чистой прибыли')} sub={`${grid.short[i]} · ${ctx.UC}`}><BankIncome ctx={ctx} i={i} /></WithheldCard>
      : ctx.ui.plv === 'flow'
      ? <FlowCard ctx={ctx} title={t('Доходы и расходы банка')} sub={`${grid.short[i]} · ${ctx.UC}`} flow={pl.flow}><BankIncome ctx={ctx} i={i} /></FlowCard>
      : <div className="card box"><div className="hrow"><div><h3>{t('От совокупного дохода к чистой прибыли')}</h3><p className="sub">{grid.short[i]} · {ctx.UC} · {t('справа доля от совокупного дохода')}</p></div><span className="sp" /><FlowSwitch ctx={ctx} /></div>
        <Bridge ctx={ctx} bridge={pl.bridge} baseLabel={t('% сов. д.')} /></div>}
    {fx != null && <p className="smallnote" style={{ marginTop: 8 }}>{t('Совокупный доход — процентные и непроцентные доходы, как в отчёте (стр. 1л + 4е). Прибыль по валютным операциям (стр. 4б) входит в него полностью, а убытки по ним (стр. 5б) — в непроцентные расходы; их разница — {v} {u}.', { v: ctx.f(fx), u: ctx.U })}</p>}
    {ys.length > 0 && <ChartCard title={t('Сколько банк зарабатывает на деньгах')} sub={t('в процентах годовых') + (grid.ytd >= 0 && !co.twelve ? ` · ${t('{p} пересчитаны на год', { p: grid.short[grid.ytd] })}` : '')} unit={ctx.unit} unitLabel={ctx.U}
      note={<MissingYears ctx={ctx} shown={ys} why={j => whyMissing(co, 'nim', j)} />}
      tips={ys.map(j => ({ l: metricPeriod(co, j), rows: L.map(([k, n]) => [t(n), H[j][k], 'pct']) }))}
      draw={linesDrawing({ labels: metricLabels(co, ys), cur: ys.indexOf(ctx.sel), coarse: 5, wideRight: 230, height: 230, series: L.map(([k, n, c]) => [t(n), c, ys.map(j => H[j][k])]), describe: t('Доходность процентных активов, кредитов, стоимость фондирования и NIM по годам') })} />}
    <BankTable ctx={ctx} which="pl" />
  </div>;
}

export function BankBS({ ctx }) {
  const { co, grid } = ctx, V = bankChecked(co), i = nearIdx(co, ctx.sel, j => V[j].bal), bs = co.bs.periods[i], from = co.bs.from;
  if (!bs) return <div className="tabc"><div className="card box empty"><b>{t('Баланс банка не сходится ни в одном году')}</b><p>{t('Подробности — во вкладке «Качество данных».')}</p></div><BankTable ctx={ctx} which="bs" /></div>;
  return <div className="tabc">
    <FbNote ctx={ctx} got={i} what={balanceWhy(ctx.co, ctx.sel)} />
    <div className="card box"><h3>{t('Из чего состоит баланс банка')}</h3><p className="sub">{grid.short[i]} · {ctx.UC}{from !== i && <> · {t('справа изменение доли с {y}', { y: grid.short[from] })}</>}</p>
      <ShareBar ctx={ctx} title={t('Активы')} side={bs.assets} fromLabel={grid.short[from]} />
      {bs.iea != null && <p className="smallnote" style={{ marginTop: 8 }}>{t('Процентные активы (оценка, стр. 2+3+4а+5а+6+7+8а):')} <b style={{ color: 'var(--text)' }}>{ctx.f(bs.iea)} {ctx.U}</b> — {t('{p}% активов.', { p: nf(bs.iea_share, 1) })}</p>}
      <ShareBar ctx={ctx} title={t('На чьи деньги')} side={{ ...bs.funding, parts: bs.funding.parts.map(x => x.l === 'Другие банки' ? { ...x, c: '#df9a7e' } : x) }} fromLabel={grid.short[from]} />
    </div>
    <BankTable ctx={ctx} which="bs" />
  </div>;
}

export function BankPeers({ ctx }) {
  const { co, grid } = ctx, peers = ctx.peers;
  if (!peers) return <div className="tabc"><PeersPending ctx={ctx} /></div>;
  const ui = ctx.ui.brv, stats = peers.entry.peers, rows = Object.entries(peers.at).map(([x, r]) => ({ t: x, ...r }));
  const me = rows.find(r => r.t === co.ticker), group = groupOf(peers);
  if (!me || !stats) return <div className="tabc"><EmptyBox title={t('За {p} по банку не хватает данных для сравнения', { p: grid.short[peers.year] })}>{t('Выберите другой год.')}</EmptyBox></div>;
  const cols = [...(BANK_RVSETS[ui.view] || []), ...bankColumns(ui.view)], s = ui.sort;
  const others = rows.filter(r => r.t !== co.ticker).sort((a, b) => { const x = a[s], y = b[s]; if (x == null) return 1; if (y == null) return -1; return (x - y) * ui.dir; });
  const f = (k, v) => v == null ? '—' : MONEY_KEYS.includes(k) || k === 'as' ? ctx.f(v) : (k === 'pe' || k === 'pb') && v >= 100 ? '>100' : nf(v, k === 'pb' || k === 'pe' ? 2 : 1);
  const P = [['roe', 'ROE', '%'], ['nim', 'NIM', '%'], ['cir', 'Расходы к доходам', '%'], ['cor', 'Стоимость риска', '%']];
  const twelve = isTwelve(co, peers.year), missing = t('В отчёте нет нужных строк или баланс не сходится');
  const card = ([k, l, u]) => { const c = stats.cards[k], own = me.marks?.[k] ? peerCell(me, k, v => nf(v, 1) + u) : null;
    // A marked figure stands with its mark and is compared with nobody; the banks' median always stays.
    if (own) return <div key={k} className="card"><span>{t(l)}</span><b>{own.words || own.text}{stats.med[k] != null && <small>{t('медиана')} {nf(stats.med[k], 1)}</small>}</b><p title={own.title}>{own.note || own.title}</p></div>;
    // The bank's own figure stands even when no other bank has it for the year.
    if (!c) return me[k] != null ? <div key={k} className="card"><span>{t(l)}</span><b>{nf(me[k], 1)}{u}</b><p>{noUsual(group)}</p></div>
      : <div key={k} className="card na"><span>{t(l)}</span><b>—</b><p>{t('Нет данных')}</p></div>;
    return <div key={k} className="card"><span>{t(l)}</span><b>{nf(c.v, 1)}{u}<small>{t('медиана')} {nf(c.med, 1)}</small></b><div className="pbar"><u /><i style={{ left: `${Math.max(2, Math.min(98, c.gd))}%` }} /></div><p>{c.gd >= 50 ? t('лучше, чем у {n} банков', { n: share(c.gd) }) : t('хуже, чем у {n} банков', { n: share(100 - c.gd) })}</p></div>; };
  const sort = k => ctx.setUi({ brv: { ...ui, sort: k, dir: ui.sort === k ? -ui.dir : -1 } });
  const tr = (r, cls) => <tr key={r.t} className={cls || 'click'} onClick={cls ? undefined : () => ctx.openIssuer(r.t)}><td><b>{ctx.names[r.t] || r.t}</b><small>{r.t}</small></td>{cols.map(([k]) => <PeerCell key={k} row={r} k={k} format={v => f(k, v)} missing={missing} />)}</tr>;
  const y = peers.year, ytd = y === grid.ytd, pastMarket = ui.view === 'mkt' && peers.live != null && y !== peers.live;
  // The CBU table of a period's end is «на 1 января» of the next year, or the day after the nine months.
  const cbuDay = peers.cbu?.date || (ytd ? new Date(Date.parse(grid.ytdDate) + 864e5).toISOString().slice(0, 10) : `${+grid.keys[y] + 1}-01-01`);
  const cbuLink = kind => peers.cbu?.src?.[kind] ? <a href={safeHref(peers.cbu.src[kind])} target="_blank" rel="noreferrer">cbu.uz</a> : 'cbu.uz';
  const noCbu = ui.view === 'cbu' && !peers.cbu;
  const notes = {
    fin: y > 0 ? <>{t('Рост кредитов — к {d}', { d: balanceDate(grid, y - 1) })}{ytd ? t(', то есть за {p}, без пересчёта на год', { p: periodText(grid, y) }) : ''}. </> : null,
    risk: <>{t('Резервы к кредитам — накопленные резервы банка к кредитам до вычета резервов, из его отчёта НСБУ. NPL — доля проблемных кредитов по данным ЦБ на {d}', { d: cbuDate(cbuDay) })} ({cbuLink('npl')}){peers.cbu?.src?.npl ? '' : t(' — ЦБ эту таблицу ещё не опубликовал')}. {t('Это разные показатели: резервы банк создаёт сам по правилам НСБУ, в том числе под кредиты, которые ещё не стали проблемными, а NPL считает ЦБ, поэтому резервы бывают и выше, и ниже NPL.')} {t('Ликвидные активы — касса, средства в ЦБ и в других банках (стр. 1 + 2 + 3 формы №1) к итогу активов. В средствах в ЦБ сидят и обязательные резервы, которые банк свободно не тратит, поэтому показатель немного завышает свободную ликвидность.')} </>,
    cbu: <>{t('Кредиты и депозиты физических и юридических лиц — из таблицы ЦБ «Сведения о кредитах и депозитах коммерческих банков» на {d}', { d: cbuDate(cbuDay) })} ({cbuLink('structure')}). {t('ЦБ показывает кредиты до вычета резервов, поэтому они больше кредитов из отчёта НСБУ.')} </>,
    mkt: <>{t('P/E, P/B и дивидендная доходность — по сегодняшней цене акции.')} </>,
    growth: <>{t('Рост за 5 лет — в среднем за год, по полным годам. Если отчётов меньше, число лет указано под цифрой.')} </>,
    share: <>{t('Доля среди всех банков страны, а не только тех, что в таблице, по данным ЦБ на {d}', { d: cbuDate(cbuDay) })} ({cbuLink('main')}). </>,
  };
  // The file keeps only what changes how a figure is read; the page explains the terms.
  const fileNotes = [
    ui.view === 'fin' && y > 0 && t('Рост кредитов — к {d}', { d: balanceDate(grid, y - 1) }) + (ytd ? t(', то есть за {p}, без пересчёта на год', { p: periodText(grid, y) }) : ''),
    ytd && ['prof', 'risk', 'mkt'].includes(ui.view) && (twelve ? t('Доходность и стоимость риска — {p}', { p: metricPeriod(co, y) }) : t('За 9 месяцев — в пересчёте на год')),
    ui.view === 'mkt' && t('P/E, P/B и дивидендная доходность — по сегодняшней цене акции.'),
  ].filter(Boolean);
  const views = [['fin', t('Масштаб')], ['prof', t('Доходность')], ['risk', t('Риск и фондирование')], ['cbu', t('Физлица и юрлица')], ['growth', t('Рост')], ['share', t('Доля рынка')], ['mkt', t('Рынок')]];
  const subtitle = `${others.length} ${tn(others.length, 'банк', 'банка', 'банков')} · ${ui.view === 'cbu' || ui.view === 'share' ? t('ЦБ на {d}', { d: cbuDate(cbuDay) }) : `${t('НСБУ')} · ${grid.short[y]}`}${(ui.view === 'fin' || ui.view === 'cbu') && !noCbu ? ` · ${t('суммы в {u}', { u: ctx.UC })}` : ''}`;
  // «Масштаб» holds balances, the nine months' own profit and growth: nothing there is annualised.
  const basis = t('Показатели посчитаны по отчётности НСБУ одинаково для всех банков') + (ytd && ui.view !== 'fin' ? twelve ? t(', доходность и стоимость риска — {p}', { p: metricPeriod(co, y) }) : t(', за 9 месяцев — в пересчёте на год') : '');
  return <div className="tabc"><div className="pos">{P.map(card)}</div>
    <div className="card box"><div className="hrow"><div><h3>{t('Сравнение с банками')}</h3><p className="sub">{subtitle}</p></div><span className="sp" />
      <Seg label={t('Набор показателей')} value={ui.view} onChange={view => ctx.setUi({ brv: { view, sort: (BANK_RVSETS[view]?.[0] || bankColumns(view)[0])[0], dir: -1 } })} options={views} />
      {!pastMarket && !noCbu && <ExcelButton name={`${co.ticker}-banks-${ui.view}-${paramFromKey(grid.keys[y])}`} sheet={() => peerSheet({ ctx, title: t('Сравнение с банками'), view: views.find(([v]) => v === ui.view)[1], subtitle, first: t('Банк'), cols, me, others, median: [t('Медиана банков'), stats.med],
        digits: k => k === 'pb' || k === 'pe' ? 2 : 1, notes: fileNotes })} />}</div>
      {pastMarket ? <PastMarket ctx={ctx} /> : noCbu ? <div className="empty"><b>{t('ЦБ ещё не опубликовал данные на {d}', { d: cbuDate(cbuDay) })}</b><p>{t('Таблица ЦБ о кредитах и депозитах физических и юридических лиц выходит раз в месяц. Выберите другой год.')}</p></div>
        : <div className="tbl"><table className="rvt" data-own-export><thead><tr><th>{t('Банк')}</th>{cols.map(([k, l]) => <th key={k} className={s === k ? 'on' : ''} aria-sort={s === k ? (ui.dir < 0 ? 'descending' : 'ascending') : undefined}><button type="button" className="thb" onClick={() => sort(k)}>{t(l)}{s === k && <span className="ar">{ui.dir < 0 ? '↓' : '↑'}</span>}</button></th>)}</tr></thead>
        <tbody>{tr(me, 'me')}<tr className="med"><td>{t('Медиана банков')}{!group.enough && <small>{noUsual(group)}</small>}</td>{cols.map(([k]) => <td key={k}>{stats.med[k] == null && group.enough ? <small>{noUsual(group)}</small> : f(k, stats.med[k])}</td>)}</tr>{others.map(r => tr(r, ''))}</tbody></table></div>}
      {!pastMarket && !noCbu && <p className="smallnote" style={{ marginTop: 10 }}>{ui.view === 'cbu' || ui.view === 'share' ? notes[ui.view] : <>{basis}. {notes[ui.view]}{t('NIM — чистый процентный доход к средним процентным активам (стр. 2+3+4а+5а+6+7+8а формы №1). «—» значит, что в отчёте нет нужных строк или баланс за год не сходится.')}</>}</p>}</div></div>;
}

/** A peer's figure with its mark under it; what is marked takes no part in the median (server: issuer_compare). */
export function PeerCell({ row, k, format, missing }) {
  const c = peerCell(row, k, format, missing);
  return <td className={c.text === '—' ? 'na' : row[k] < 0 || row.marks?.[k]?.value < 0 ? 'neg' : ''} title={c.title}>{c.words || c.text}{c.note && <small className="mk">{c.note}</small>}</td>;
}

function EmptyBox({ title, children }) { return <div className="card box empty"><b>{title}</b><p>{children}</p></div>; }
