/** «Обзор», «Прибыль и убыток» and «Баланс» of an industrial issuer. */
import React from 'react';
import { AnalysisText } from './AnalysisText.jsx';
import { ChartCard, Sankey, barsDrawing, linesDrawing } from './charts.jsx';
import { Bridge, DebtKpi, EpsKpi, FbNote, KpiTiles, LineKpi, MetricKpi, MissingYears, Seg, ShareBar, StatementTable, Why, balanceDate, labelsFor, periodText } from './common.jsx';
import { RatioCard } from './RatioCard.jsx';
import { lang, t } from './i18n.js';
import { metricLabels, metricPeriod, refusedLine, whyMissing, whyNoLine } from './reasons.js';
import { LABEL, PL_ROWS, BS_ROWS, TOTALS, autoYear, balanceWhy, badBal, history, money, perIdx, plIdx, quarterGrid, withheldNote, withheldText } from './model.js';

const SEV = { high: ['высокий', 'var(--danger)'], medium: ['средний', '#d6a35e'], low: ['низкий', 'var(--muted)'] };
const VC = { negative: 'var(--danger)', mixed: '#d6a35e', attention: '#d6a35e', positive: 'var(--success)' };
const point = p => typeof p === 'string' ? p : p?.title || p?.text || p?.point || '';

/** «Вывод» and «Риски» from the issuer's AI report (the latest filing), where «Анализ» is not written yet: in Uzbek and English. */
export function Conclusion({ ctx, shown }) {
  const r = ctx.aiReport;
  const auto = autoYear(ctx.co);
  // No report yet is one quiet line, not an empty «Риски» card beside it.
  // The prototype's two cards stay in place while the conclusion is missing or loading.
  if (!r) return <div className="two">
    <div className="card concl"><h3>{t('Вывод')}</h3><p className="smallnote">{ctx.aiReportError ? t('Вывод по последнему отчёту ещё не подготовлен. Цифры выше и ниже — из самой отчётности.') : t('Загружаем вывод…')}</p></div>
    <div className="card risks"><h3>{t('Риски')}</h3><p className="smallnote">{ctx.aiReportError ? t('Риски появятся вместе с выводом.') : t('Загружаем вывод…')}</p></div>
  </div>;
  const sec = id => (r.sections || []).find(s => s.id === id)?.text;
  const main = sec('key_points') || (r.sections || [])[0]?.text, res = sec('results'), stab = sec('strength');
  const risks = r.risks || [], named = (r.monitoring_points || []).map(point).filter(Boolean);
  // As in the prototype: without named control points the first two risks are what to check next time.
  const points = named.length ? named : risks.slice(0, 2).map(k => k.title).filter(Boolean);
  const src = (r.sources || []).find(s => s.url)?.url;
  const srcLink = src && <a className="src" href={src} target="_blank" rel="noreferrer">{t('Источник отчёта ↗')}</a>;
  return <div className="two">
    <div className="card concl"><h3>{t('Вывод')}</h3>
      {shown !== auto && <p className="gnote" style={{ margin: '4px 0 8px' }}>{t('Вывод и риски написаны по последнему отчёту ({p}).', { p: ctx.grid.short[auto] })}</p>}
      {r.headline && <p className="hl">{r.headline}</p>}
      {r.verdict_line && <div className="vline" style={{ '--vc': VC[r.verdict?.code] || 'var(--muted)' }}>{r.verdict_line}</div>}
      {main && <p><b>{t('Главное.')}</b> {main}</p>}
      {res || stab ? <details><summary>{t('Читать полностью ↓')}</summary>{res && <p><b>{t('Результаты.')}</b> {res}</p>}{stab && <p><b>{t('Устойчивость.')}</b> {stab}</p>}{srcLink}</details> : srcLink}
    </div>
    <div className="card risks"><h3>{t('Риски')}</h3>
      {risks.length ? risks.map(k => { const q = SEV[k.severity] || SEV.medium; return <div key={k.title} className="rk" style={{ '--rc': q[1] }}><span className="sev">{t(q[0])}</span><b>{k.title}</b><small>{k.consequence}</small></div>; }) : <p className="smallnote">{t('Существенных рисков в отчёте не названо.')}</p>}
      {points.length > 0 && <details><summary>{t('Контрольные точки')} · {points.length}</summary>{points.map(p => <p key={p}><b>{p.replace(/ — .*/, '')}</b> — {t('проверить в следующем отчёте.')}</p>)}</details>}
    </div>
  </div>;
}

/** What a statement row of the year grid says of a line the checks refused, of a corrected one, and of a dash. */
export const lineWords = (co, k) => ({ filed: i => refusedLine(co.asFiled[k]?.[i], co.grid.short[i]), fixed: i => co.corrected[k]?.[i], why: i => whyNoLine(co, k, i) });

function RevenueChart({ ctx }) {
  const { co, grid } = ctx, H = history(co), idx = grid.all.filter(i => co.shown('F2010', i) != null);
  const cur = plIdx(co, ctx.sel), R = idx.map(i => co.shown('F2010', i)), NP = idx.map(i => co.shown('F2270', i));
  // The peak in words is taken from the sound years: a filed amount that does not add up may itself be a slip.
  const sound = idx.filter(i => co.g('F2010', i) != null), peak = sound.length ? sound.reduce((a, i) => (co.g('F2010', i) > co.g('F2010', a) ? i : a), sound[0]) : null;
  const why = i => [...new Set(['F2010', 'F2270'].map(k => co.filedMark(k, i)).filter(Boolean))].join('\n');
  const marks = idx.map(why).filter(Boolean), span = idx.length ? { a: grid.short[idx[0]], b: grid.short[idx.at(-1)] } : null;
  return <ChartCard highlight title={t('Выручка и прибыль по годам')} sub={ctx.UC} unit={ctx.unit} unitLabel={ctx.U}
    legend={[[t('Выручка'), '#a39ae6'], [t('Чистая прибыль'), '#52bd92']]}
    tips={idx.map((i, k) => ({ l: grid.short[i], rows: [[t('Выручка'), R[k]], [t('Чистая прибыль'), NP[k]], [t('Маржа'), H[i]?.nm, 'pct']], note: why(i) }))}
    note={<>{marks.length > 0 && <p className="miss"><Why text={marks.join('\n')}>{t('Пунктир — сумма как в отчёте, строки не сходятся · почему')}</Why></p>}
      <MissingYears ctx={ctx} shown={idx} why={i => whyNoLine(co, 'F2010', i)} /></>}
    draw={barsDrawing({ labels: labelsFor(grid, idx), cur: idx.indexOf(cur), unit: ctx.unit, series: [[t('Выручка'), '#a39ae6', R, k => !!co.filedMark('F2010', idx[k])], [t('Чистая прибыль'), '#52bd92', NP, k => !!co.filedMark('F2270', idx[k])]],
      describe: !span ? t('Нет данных') : peak == null ? t('Выручка {a}–{b}, суммы как в отчёте', span) : t('Выручка {a}–{b}, максимум {m} {u} в {p}', { ...span, m: money(co.g('F2010', peak), ctx.unit), u: ctx.UC, p: grid.short[peak] }) })} />;
}

function BalanceChart({ ctx }) {
  const { co, grid } = ctx, H = history(co), idx = grid.all.filter(i => !badBal(co, i) && co.g('F1770', i) != null);
  const cur = perIdx(co, ctx.sel, ['F1400', 'F1480']), E = idx.map(i => co.g('F1480', i)), L = idx.map(i => co.g('F1770', i));
  return <ChartCard highlight title={t('Структура баланса по годам')} sub={ctx.UC} unit={ctx.unit} unitLabel={ctx.U}
    legend={[[t('Обязательства'), '#a39ae6'], [t('Капитал'), '#52bd92']]}
    tips={idx.map((i, k) => ({ l: grid.short[i], rows: [[t('Капитал'), E[k]], [t('Обязательства'), L[k]], [t('Капитал / активы'), H[i]?.er, 'pct']] }))}
    note={<MissingYears ctx={ctx} shown={idx} why={i => whyMissing(co, 'er', i)} />}
    draw={barsDrawing({ labels: labelsFor(grid, idx), cur: idx.indexOf(cur), unit: ctx.unit, stacked: true, series: [[t('Обязательства'), '#a39ae6', L], [t('Капитал'), '#52bd92', E]],
      describe: t('Капитал и обязательства {span}; годы с несошедшимся балансом пропущены', { span: idx.length ? `${grid.short[idx[0]]}–${grid.short[idx.at(-1)]}` : '' }) })} />;
}

const exportUrl = (co, grid, statement) => `/api/company/${encodeURIComponent(co.ticker)}/financials/columns.{ext}?form=NSBU&scope=separate&freq=annual&view=template&statement=${statement}&layout=table&lang=${lang()}&tab=original&from_year=${grid.keys[0]}`;

export function Statements({ ctx, which }) {
  const { co, grid } = ctx;
  const codes = which === 'pl' ? PL_ROWS : which === 'bs' ? BS_ROWS : [...PL_ROWS, ...BS_ROWS];
  const statement = which === 'pl' ? 'income' : which === 'bs' ? 'balance' : 'all';
  const title = which === 'pl' ? t('Отчёт о прибылях и убытках') : which === 'bs' ? t('Баланс') : t('Отчётность');
  const build = (period, read, failing, words) => {
    // Every line of the form is listed, «—» where the filing has none (prototype statements()).
    // A period whose balance does not balance keeps its figures, dimmed, as on the bank form.
    const none = period.keys.map(() => null);
    const rows = list => list.map(k => ({ code: k, label: t(LABEL[k]), small: k.slice(2), total: TOTALS.has(k), values: read(k) || none, ...words(k), dim: k.startsWith('F1') ? failing : undefined }));
    const groups = [];
    if (which !== 'bs') groups.push({ id: 'pl', title: t('Отчёт о прибылях и убытках · форма №2'), rows: rows(PL_ROWS) });
    if (which !== 'pl') groups.push({ id: 'bs', title: t('Баланс · форма №1'), rows: rows(BS_ROWS) });
    return groups;
  };
  if (ctx.ui.freq === 'q') {
    const Q = ctx.quarters, qd = Q.data;
    if (!qd) {
      const status = Q.error ? <>{t('Не удалось загрузить кварталы.')} <button type="button" className="btn" onClick={Q.retry}>{t('Повторить')}</button></> : t('Загружаем кварталы…');
      return <StatementTable ctx={ctx} cols={[]} groups={[]} unitNote={t('НСБУ')} title={title} status={status} />;
    }
    const qgrid = quarterGrid(qd.keys), filed = qd.asFiled || {};
    // A quarter whose income was withdrawn keeps its column on the income statement, empty, with the reason above.
    const withdrawn = which !== 'bs' ? new Set(qd.withdrawn) : new Set();
    const cols = qgrid.all.filter(i => withdrawn.has(qd.keys[i]) || codes.some(k => qd.lines[k]?.[i] != null || filed[k]?.[i]?.v != null));
    // The chosen year («9 мес. 2026» included) is lit in its quarters.
    const year = grid.keys[ctx.sel].replace(/^asof:/, '').slice(0, 4);
    const gone = [...withdrawn];
    const words = k => ({ filed: i => refusedLine(filed[k]?.[i], qgrid.short[i]), fixed: i => qd.corrected?.[k]?.[i], why: i => {
      const p = qgrid.short[i];
      if (k.startsWith('F1')) return t('В отчёте за {p} нет строки «{line}»', { p, line: t(LABEL[k]).replace(/^— /, '') });
      return withdrawn.has(qd.keys[i]) ? t('Суммы с начала года в отчётах противоречат друг другу, поэтому квартал не посчитать') : t('Квартал не посчитан: строки нет в отчёте или нет прошлого отчёта этого года');
    } });
    const note = gone.length > 0 && <p className="gnote">{t('Доходы и расходы за {q} не показаны: суммы с начала года в отчётах противоречат друг другу, один из отчётов неверен.', { q: gone.map(k => qgrid.short[qd.keys.indexOf(k)]).join(', ') })}</p>;
    return <StatementTable ctx={ctx} cols={cols} grid={qgrid} groups={build(qgrid, k => qd.lines[k], i => qd.badBal[i] === true, words)} unitNote={t('НСБУ, за квартал')} title={title}
      cur={i => qd.keys[i].startsWith(year)} dimTitle={t('Баланс на эту дату не сходится — цифры под вопросом')} note={note} scrollEnd
      status={cols.length ? null : t('Квартальных отчётов нет.')} fileName={`${co.ticker}-${statement}-quarters`} />;
  }
  const cols = grid.all.filter(i => codes.some(k => co.shown(k, i) != null));
  return <StatementTable ctx={ctx} cols={cols} groups={build(grid, k => co.d[k], i => co.bad[i] === true, k => lineWords(co, k))} unitNote={t('НСБУ')} title={title}
    exportPath={exportUrl(co, grid, statement)} />;
}

export function IndustryOverview({ ctx }) {
  const { co, grid } = ctx, p = plIdx(co, ctx.sel), pB = perIdx(co, ctx.sel, ['F1400', 'F1480']);
  return <>
    <div className="ctx"><span className="per">{t('Данные за')} <b>{periodText(grid, p)}</b> · {t('баланс на {d}', { d: balanceDate(grid, pB) })}</span></div>
    <FbNote ctx={ctx} got={p} what="нет отчёта о прибылях" />
    <KpiTiles key={co.ticker}>
      <LineKpi ctx={ctx} label={t('Выручка')} code="F2010" i={p} />
      <LineKpi ctx={ctx} label={t('Чистая прибыль')} code="F2270" i={p} />
      <MetricKpi ctx={ctx} label={t('Валовая маржа')} k="gm" i={p} />
      <MetricKpi ctx={ctx} label={t('Чистая маржа')} k="nm" i={p} />
      <MetricKpi ctx={ctx} label={co.twelve ? 'ROE' : t('ROE, годовая')} k="roe" i={p} />
      <MetricKpi ctx={ctx} label={t('Капитал / активы')} k="er" i={pB} />
      <EpsKpi ctx={ctx} pl={p} />
      <DebtKpi ctx={ctx} balance={pB} />
    </KpiTiles>
    {co.pl[p]?.withheld && <p className="smallnote" data-testid="kpi-withheld">{withheldText(co, p, ctx.unit, ctx.UC).join(' ')}</p>}
    <div className="charts carousel" key={`charts-${co.ticker}`}><RevenueChart ctx={ctx} /><BalanceChart ctx={ctx} /></div>
    {lang() === 'ru' ? <AnalysisText ctx={ctx} /> : <Conclusion ctx={ctx} shown={p} />}
    <Statements ctx={ctx} which="all" />
  </>;
}

export function FlowSwitch({ ctx }) {
  return <Seg label={t('Вид')} value={ctx.ui.plv} onChange={plv => ctx.setUi({ plv })} options={[['flow', t('Поток')], ['bridge', t('Мост')]]} />;
}

/** A period without the total «Мост» and «Поток» start from: the line that is withheld and why, instead of a chart that does not add up. */
export function WithheldCard({ ctx, title, sub, i, children }) {
  return <div className="card box" data-testid="pl-withheld"><div className="hrow"><div><h3>{title}</h3><p className="sub">{sub}</p></div><span className="sp" /><FlowSwitch ctx={ctx} /></div>{children}
    <div className="placeholder" role="status">{withheldText(ctx.co, i, ctx.unit, ctx.UC).map((line, k) => <p key={k}><b>{line}</b></p>)}<p>{withheldNote(ctx.co, i)}</p></div></div>;
}

const quoted = names => names.map(n => `«${n}»`).join(', ');
/** Why «Поток» is not drawn; a line without an amount is not a loss. */
const flowWhy = flow => flow.error === 'missing' ? (flow.refuted ? t('Поток не строится: в отчёте не сходятся строки {lines}.', { lines: quoted(flow.lines.map(l => t(l))) })
  : t('Поток не строится: в отчёте нет суммы {lines}.', { lines: quoted(flow.lines.map(l => t(l))) }))
  : flow.error === 'loss' ? t('В этом периоде есть убыток на одном из шагов — поток не строится.') : t('В этом периоде разовые доходы больше итоговой прибыли — поток читается плохо.');

/** «Поток» card of the server's flow, or the reason it cannot be drawn and a way to «Мост»; `children` stand in place of the drawing. */
export function FlowCard({ ctx, title, sub, flow, children }) {
  const head = <div className="hrow"><div><h3>{title}</h3><p className="sub">{sub}</p></div><span className="sp" /><FlowSwitch ctx={ctx} /></div>;
  if (flow.error) return <div className="card box">{head}{children}<p className="placeholder">{flowWhy(flow)} <button type="button" className="btn" onClick={() => ctx.setUi({ plv: 'bridge' })}>{t('Посмотреть «Мост»')}</button></p></div>;
  const rest = flow.steps.some(x => [...x.ins, ...x.outs].some(y => y.rest));
  return <div className="card box">{head}<Sankey flow={flow} fmt={ctx.f} />
    <p className="smallnote">{flow.src?.length ? t('Ширина потока пропорциональна сумме. Зелёным — то, что остаётся и приходит, красным — расходы. Проценты — доля от узла «{first}».', { first: t(flow.chain[0].l) }) : t('Ширина потока пропорциональна сумме. Зелёным — то, что остаётся и приходит, красным — расходы. Процент у узла — доля от первой суммы ({first}).', { first: t(flow.chain[0].l).toLowerCase() })}{rest ? ' ' + t('Серым — разница, которую строки отчёта не объясняют.') : ''}</p></div>;
}

function MarginChart({ ctx }) {
  const { co, grid } = ctx, H = history(co), idx = grid.all.filter(i => H[i].nm != null);
  const S = [['gm', 'Валовая', '#a39ae6'], ['om', 'Операционная', '#d6a35e'], ['nm', 'Чистая', '#52bd92']];
  const cur = plIdx(co, ctx.sel);
  return <ChartCard title={t('Маржа по годам')} sub={t('доля выручки, которая остаётся на каждом шаге') + (grid.ytd >= 0 && !co.twelve ? ` · ${t('{p} не пересчитаны на год', { p: grid.short[grid.ytd] })}` : '')} unit={ctx.unit} unitLabel={ctx.U}
    note={<MissingYears ctx={ctx} shown={idx} why={i => whyMissing(co, 'nm', i)} />}
    tips={idx.map(i => ({ l: metricPeriod(co, i), rows: S.map(([k, n]) => [t('{n} маржа', { n: t(n) }), H[i][k], 'pct']) }))}
    draw={linesDrawing({ labels: metricLabels(co, idx), cur: idx.indexOf(cur), series: S.map(([k, n, c]) => [t(n), c, idx.map(i => H[i][k])]), describe: t('Валовая, операционная и чистая маржа по годам') })} />;
}

export function IndustryPL({ ctx }) {
  const { co, grid } = ctx, i = plIdx(co, ctx.sel), pl = co.pl[i];
  return <div className="tabc">
    <FbNote ctx={ctx} got={i} what="нет отчёта о прибылях" />
    {pl.withheld ? <WithheldCard ctx={ctx} i={i} title={ctx.ui.plv === 'flow' ? t('Выручка и расходы') : t('От выручки к чистой прибыли')} sub={`${grid.short[i]} · ${ctx.UC}`} />
      : ctx.ui.plv === 'flow'
      ? <FlowCard ctx={ctx} title={t('Выручка и расходы')} sub={`${grid.short[i]} · ${ctx.UC}`} flow={pl.flow} />
      : <div className="card box"><div className="hrow"><div><h3>{t('От выручки к чистой прибыли')}</h3><p className="sub">{grid.short[i]} · {ctx.UC} · {t('справа доля от выручки')}</p></div><span className="sp" /><FlowSwitch ctx={ctx} /></div>
        <Bridge ctx={ctx} bridge={pl.bridge} baseLabel={t('% выр.')} />
        {pl.flow.refuted && <p className="smallnote">{t('В «Мост» не вошли строки, которые в отчёте не сходятся: {lines}.', { lines: quoted(pl.flow.lines.map(l => t(l))) })}</p>}</div>}
    <RatioCard ctx={ctx} i={i} id="profit-ratios" title={t('Прибыль на каждом шаге')} sub={`${metricPeriod(co, i)} · ${ctx.UC}`} keys={['gm', 'om', 'pfx', 'npg']} />
    <MarginChart ctx={ctx} />
    <Statements ctx={ctx} which="pl" />
  </div>;
}

export function IndustryBS({ ctx }) {
  const { co, grid } = ctx, i = perIdx(co, ctx.sel, ['F1400', 'F1480']), bs = co.bs.periods[i], from = co.bs.from;
  if (!bs) return <div className="tabc"><div className="card box empty"><b>{t('Баланса нет или он не сходится ни в одном году')}</b><p>{t('Подробности — во вкладке «Качество данных».')}</p></div><Statements ctx={ctx} which="bs" /></div>;
  return <div className="tabc">
    <FbNote ctx={ctx} got={i} what={balanceWhy(ctx.co, ctx.sel)} />
    <div className="card box"><h3>{t('Из чего состоит баланс')}</h3><p className="sub">{grid.short[i]} · {ctx.UC}{from !== i && <> · {t('справа изменение доли с {y}', { y: grid.short[from] })}</>}</p>
      <ShareBar ctx={ctx} title={t('Активы')} side={bs.assets} fromLabel={grid.short[from]} />
      <ShareBar ctx={ctx} title={t('Капитал и обязательства')} side={bs.funding} fromLabel={grid.short[from]} />
    </div>
    <RatioCard ctx={ctx} i={i} id="debt-ratios" title={t('Долг и ликвидность')} sub={`${t('на {d}', { d: balanceDate(grid, i) })} · ${ctx.UC}`} keys={['debt', 'ndebt', 'dte', 'nde', 'clq', 'qlq', 'alq', 'ret']} />
    <Statements ctx={ctx} which="bs" />
  </div>;
}
