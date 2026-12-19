/** «Оценка», «Дивиденды», «Отчёты», «Новости» and «Качество данных». */
import { roundedDisplayValue } from '../../../lib/format.js';
import React from 'react';
import { CsvButton, EmptyCard, Menu, Seg } from './common.jsx';
import { PeersPending } from './BankTabs.jsx';
import { DQROWS, axisLabel, dfmt, dqSummary, nf, perShare, plural } from './model.js';

const MNAME = { peers_pb: ['По аналогам — капитал', 'P/B'], peers_pe: ['По аналогам — прибыль', 'P/E'], gordon: ['По дивидендам', 'модель Гордона'], justified_pb: ['Обоснованный P/B', 'для банков'] };
const WHY = { MARKET_BASIS_UNAVAILABLE: 'нет проверенной цены или капитализации', NOT_A_BANK: 'метод только для банков', ORDINARY_SHARES_ONLY: 'считается только для обычных акций', RECENT_DIVIDEND_UNAVAILABLE: 'не было дивиденда по обычной акции за последний год' };
const pctOf = v => v == null ? null : Math.abs(v) < 1 ? v * 100 : v;
const num = v => v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v);
const daysAgo = s => (Date.now() - new Date(String(s).slice(0, 10))) / 864e5;

/** /api/admin/terminal/valuation/{T} → the prototype's VAL and MOD. */
export function valuationModel(data, dividends) {
  if (!data) return null;
  const sm = data.summary || {};
  const models = Object.entries(data.models || {}).filter(([k]) => MNAME[k]).map(([k, m]) => {
    const ps = m?.per_share || m || {};
    return { k, v: num(ps.value), lo: num(ps.low), hi: num(ps.high), why: ps.reason || m?.reason || '', mult: num(m?.multiple), peers: num(m?.peer_count) };
  });
  const lastDiv = (dividends || []).find(d => d.o > 0);
  return { price: num(data.current_price), date: data.market_date, v: num(sm.value), lo: num(sm.low), hi: num(sm.high), p2v: num(sm.price_to_value_pct),
    wide: !!sm.wide_spread, r: pctOf(num(data.required_return)), g: pctOf(num(data.parameters?.growth)), per: data.period, models, lastDiv };
}

export function ValuationTab({ ctx }) {
  const st = ctx.valuation;
  if (!ctx.user?.is_admin) return <div className="tabc"><EmptyCard title="Оценка пока доступна администраторам">Модели проверяются на десяти эмитентах, после этого оценка откроется всем.</EmptyCard></div>;
  if (!st || st.loading) return <div className="tabc"><div className="card box"><b>Считаем оценку…</b><div className="progress" role="progressbar" aria-label="Считаем оценку"><i /></div><p className="smallnote">Расчёт занимает до 40 секунд. Другие вкладки можно открывать.</p></div></div>;
  if (st.error) return <div className="tabc"><div className="card box err" role="alert"><b>Не удалось загрузить данные</b> <button type="button" className="btn" onClick={st.retry}>Повторить</button></div></div>;
  const V = valuationModel(st.data, ctx.dividends), M = V.models;
  const ok = M.filter(m => m.v != null), off = M.filter(m => m.v == null);
  if (!ok.length) return <div className="tabc"><div className="card box empty"><b>Оценку сейчас не посчитать</b><p>Ни один метод не подходит, причины ниже. Чаще всего мешает то, что у акции нет свежей цены.{!V.price && V.date ? ` Последняя сделка по акции была ${dfmt(V.date)}.` : ''}</p>
    <ul>{M.map(m => <li key={m.k}><b>{MNAME[m.k][0]} · {MNAME[m.k][1]}</b><span>{WHY[m.why] || m.why}</span></li>)}</ul></div></div>;
  const above = V.p2v >= 100, ratio = V.p2v / 100;
  const verdict = V.p2v == null ? 'не сравнить с оценкой' : above ? (ratio >= 1.5 ? `выше оценки в ${nf(ratio, 1)} раза` : `выше оценки на ${roundedDisplayValue(V.p2v - 100)}%`) : `ниже оценки на ${roundedDisplayValue(100 - V.p2v)}%`;
  const vals = [V.price, ...ok.flatMap(m => [m.lo, m.hi, m.v])].filter(x => x > 0);
  const L0 = Math.log10(Math.min(...vals) / 1.35), L1 = Math.log10(Math.max(...vals) * 1.35), X = v => (Math.log10(v) - L0) / (L1 - L0) * 100;
  const ticks = []; for (let e = Math.floor(L0); e <= Math.ceil(L1); e++) [1, 2, 5].forEach(k => { const v = k * 10 ** e; if (X(v) > 3 && X(v) < 97) ticks.push(v); });
  const tk = ticks.length > 7 ? ticks.filter((_, i) => i % 2 === 0) : ticks;
  const basis = m => m.k === 'gordon' ? `Последний дивиденд ${perShare(V.lastDiv?.o)} сум, рост ${V.g == null ? '—' : nf(V.g, 1)}% в год, требуемая доходность ${V.r == null ? '—' : nf(V.r, 2)}%` : `${m.k === 'peers_pb' || m.k === 'justified_pb' ? 'Капитал' : 'Прибыль'} на акцию × ${m.k === 'justified_pb' ? 'обоснованный P/B' : `медиана ${MNAME[m.k][1]} у ${m.peers ?? '—'} аналогов`} (${m.mult == null ? '—' : nf(m.mult, 2)})`;
  const csv = () => [['Метод', 'Оценка, сум', 'От', 'До'], ...ok.map(m => [MNAME[m.k][0], m.v, m.lo, m.hi])];
  return <div className="tabc">
    <div className="fvtop">
      <div className="card kpi"><span>Цена акции</span><b>{perShare(V.price)}<small>сум</small></b><em>на {dfmt(V.date)}</em></div>
      <div className="card kpi"><span>Расчётная оценка</span><b>{perShare(V.v)}<small>сум</small></b><em>середина {ok.length} {plural(ok.length, 'метода', 'методов', 'методов')} · от {perShare(V.lo)} до {perShare(V.hi)}</em></div>
      <div className="card kpi fvv"><span className="pill" style={{ '--pc': above ? 'var(--danger)' : 'var(--success)' }}>Цена {verdict}</span><p>Посчитано по отчётности за {V.per} год. Оценка не прогнозирует цену акции.</p></div>
    </div>
    {V.wide && <div className="warn">Методы расходятся больше чем в 3 раза, поэтому одной итоговой цифре верить трудно. Ниже каждый метод отдельно.</div>}
    <div className="card box"><div className="hrow"><div><h3>Как считали</h3><p className="sub">Сум на одну акцию · шкала логарифмическая</p></div><span className="sp" /><CsvButton name={`${ctx.co.ticker}-valuation`} rows={csv} /></div>
      <div className="meth">{ok.map((m, i) => <div key={m.k} className="mrow"><div className="ml"><b>{MNAME[m.k][0]} <span className="muted">· {MNAME[m.k][1]}</span></b><small>{basis(m)}</small></div>
        <div className="trk">{m.lo > 0 && m.hi > 0 && <s className="rg" style={{ left: `${X(m.lo)}%`, width: `${X(m.hi) - X(m.lo)}%` }} title={`Разброс: ${perShare(m.lo)} – ${perShare(m.hi)} сум`} />}
          {V.v > 0 && <span className="md" style={{ left: `${X(V.v)}%` }} />}{V.price > 0 && <span className="pl" style={{ left: `${X(V.price)}%` }} />}{i === 0 && V.price > 0 && <span className="lab" style={{ left: `${X(V.price)}%` }}>цена</span>}
          <i className="dot" style={{ left: `${X(m.v)}%` }} /></div>
        <div className="mv">{perShare(m.v)}<small>{perShare(m.lo)} – {perShare(m.hi)}</small></div></div>)}
        <div className="mrow axis"><div className="ml" /><div className="trk">{tk.map(v => <span key={v} style={{ left: `${X(v)}%` }}>{perShare(v)}</span>)}</div><div className="mv" /></div></div>
      <div className="mleg"><span><i style={{ width: 12, height: 12, borderRadius: '50%', background: '#a39ae6' }} />оценка метода</span><span><i style={{ width: 22, height: 8, borderRadius: 999, background: 'color-mix(in srgb,#a39ae6 35%,transparent)' }} />разброс</span><span><i style={{ width: 2, height: 14, background: 'var(--accent)' }} />цена акции</span><span><i style={{ height: 14, borderLeft: '2px dashed var(--muted)' }} />итоговая оценка</span></div>
      {off.length > 0 && <p className="smallnote" style={{ marginTop: 12 }}>Не применялись: {off.map(m => `${MNAME[m.k][0]} — ${WHY[m.why] || m.why}`).join('; ')}.</p>}
      <details style={{ marginTop: 12 }}><summary>Допущения расчёта</summary><p>Требуемая доходность — {V.r == null ? '—' : nf(V.r, 2)}% в год, долгосрочный рост — {V.g == null ? '—' : nf(V.g, 1)}%. Аналоги берутся того же типа, стандарта и года отчётности. Разброс по аналогам считается от первой до третьей четверти выборки, для дивидендной модели — при доходности ±1 п.п.</p></details>
    </div></div>;
}

/** /api/dividends/{T} items as decision rows, newest first. */
export const dividendRows = data => (data?.items || []).filter(d => d.decision_date).map(d => ({ d: String(d.decision_date).slice(0, 10), o: num(d.ordinary_amount), op: num(d.ordinary_percent), p: num(d.preferred_amount), pp: num(d.preferred_percent), s: d.ordinary_start, e: d.ordinary_end }))
  .sort((a, b) => b.d.localeCompare(a.d));

export function DividendsTab({ ctx }) {
  if (ctx.dividendsState === 'loading') return <div className="tabc"><div className="card box skel" aria-busy="true"><span className="sk-line" /><span className="sk-line short" /></div></div>;
  if (ctx.dividendsState === 'error') return <div className="tabc"><div className="card box err" role="alert"><b>Не удалось загрузить данные</b></div></div>;
  const D = ctx.dividends || [], mk = ctx.market[ctx.co.ticker] || {}, price = num(mk.price), DEPO = ctx.depositRate;
  if (!D.length) return <div className="tabc"><EmptyCard title="Компания не объявляла дивиденды">В базе нет решений о выплате за последние 10 лет.</EmptyCard></div>;
  const lastO = D.find(d => d.o > 0), recent = lastO && daysAgo(lastO.d) <= 366 ? lastO : null, yld = recent && price ? recent.o / price * 100 : null;
  const ep = num(mk.ep), paid = D.filter(d => d.o > 0).length, since = D[D.length - 1].d.slice(0, 4);
  const yldNote = !recent ? 'не было выплаты за последний год' : !price ? 'нет свежей цены акции' : 'последний дивиденд к цене акции';
  const bars = [['Дивидендная доходность', yld, '#52bd92'], ['Прибыль к цене (E/P)', ep > 0 ? ep : null, '#a39ae6'], ['Депозит в сумах, ЦБ', DEPO, 'var(--muted)']];
  const bmax = Math.max(1e-9, ...bars.map(b => b[1] || 0));
  const years = {}; D.forEach(d => { const y = +d.d.slice(0, 4); years[y] = (years[y] || 0) + (d.o || 0); });
  const ys = []; for (let y = +since; y <= new Date().getFullYear(); y++) ys.push(y);
  const ymax = Math.max(...ys.map(y => years[y] || 0));
  return <div className="tabc">
    <div className="dkp">
      <div className="card kpi"><span>Последний дивиденд</span><b>{lastO ? perShare(lastO.o) : '—'}<small>сум на акцию</small></b><em>{lastO ? 'решение ' + dfmt(lastO.d) : 'по обычным акциям не платили'}</em></div>
      <div className="card kpi"><span>Дивидендная доходность</span><b>{yld == null ? '—' : nf(yld, 2) + '%'}</b><em>{yldNote}</em></div>
      <div className="card kpi"><span>Выплат по обычной акции</span><b>{paid} <small>из {D.length}</small></b><em>{D.length - paid ? `решений с ${since} года; в ${D.length - paid} ${plural(D.length - paid, 'случае', 'случаях', 'случаях')} не платили` : `решений с ${since} года, платили каждый раз`}</em></div>
    </div>
    <div className="card box"><h3>Дивиденды и депозит</h3><p className="sub">{yld == null || DEPO == null ? 'Доходность сейчас не посчитать, поэтому на полосах только то, что есть.' : yld < DEPO ? `Депозит в сумах сейчас даёт на ${nf(DEPO - yld, 1)} п.п. больше, чем дивиденды.` : `Дивиденды дают на ${nf(yld - DEPO, 1)} п.п. больше депозита.`}</p>
      <div className="cmp">{bars.map(([l, v, c]) => <div key={l}><span>{l}</span><s style={{ '--bc': c, width: `${v == null ? 0 : v / bmax * 100}%` }} /><em>{v == null ? '—' : nf(v, 2) + '%'}</em></div>)}</div>
      <p className="smallnote" style={{ marginTop: 10 }}>Ставка по депозитам — средняя по данным ЦБ. Доходность посчитана по последней цене без учёта даты закрытия реестра.</p></div>
    {ymax > 0 && <div className="card box"><h3>Дивиденд на обычную акцию по годам</h3><p className="sub">Сум на акцию, по году решения</p>
      <div className="dbars">{ys.map(y => { const v = years[y] || 0; return <div key={y} title={`${y}: ${v ? perShare(v) + ' сум' : 'не платили'}`}>{v ? <em>{perShare(v)}</em> : null}<s className={v ? '' : 'z'} style={{ height: `${v / ymax * 100}%` }} /><span>{String(y).slice(2)}</span></div>; })}</div></div>}
    <div className="card box"><div className="hrow"><h3>История выплат</h3><span className="sp" /><CsvButton name={`${ctx.co.ticker}-dividends`} rows={() => [['Решение', 'Обычная, сум', 'Привилег., сум', 'Реестр', 'Выплата до'], ...D.map(d => [d.d, d.o, d.p, d.s, d.e])]} /></div>
      <div className="tbl"><table className="dvt" data-own-export><thead><tr><th>Решение</th><th>Обычная акция, сум</th><th>Привилег., сум</th><th>Реестр → выплата до</th></tr></thead><tbody>
        {D.map(d => <tr key={d.d + d.o} className={d.o > 0 || d.p > 0 ? '' : 'zero'}><td>{dfmt(d.d)}</td><td title={d.op ? nf(d.op, 2) + '% от номинала' : ''}>{d.o > 0 ? perShare(d.o) : <span className="muted">не платили</span>}</td><td title={d.pp ? nf(d.pp, 2) + '% от номинала' : ''}>{d.p > 0 ? perShare(d.p) : <span className="muted">—</span>}</td><td>{d.s ? `${dfmt(d.s)} → ${dfmt(d.e)}` : '—'}</td></tr>)}
      </tbody></table></div><p className="smallnote" style={{ marginTop: 10 }}>При наведении на сумму видно, сколько это процентов от номинала.</p></div>
  </div>;
}

const AN = [['financial', 'Финансовый анализ'], ['ratio', 'Коэффициенты'], ['dynamics', 'Динамика показателей'], ['quarter_compare', 'Сравнение кварталов'], ['annual_compare', 'Сравнение годовых отчётов'], ['swot', 'SWOT-анализ'], ['recommendation', 'Аналитический вывод'], ['multi_company', 'Сравнение компаний']];
const safe = u => /^(https?:)?\/\//.test(u || '') || String(u || '').startsWith('/') ? u : null;
/** /api/catalog/index/{T} availability as report rows of one form. */
export const reportRows = (index, form) => {
  const a = index?.availability?.[form] || {};
  return [...(a.annual || []).map(r => ({ ...r, quarter: 0 })), ...(a.quarter || [])].map(r => ({
    form, y: r.year, q: Number(r.quarter || 0), d: r.published_at ? String(r.published_at).slice(0, 10) : '', guess: r.period_source === 'publication_date',
    pdf: r.has_pdf !== false && safe(r.pdf_url) && !String(r.pdf_url).includes('/reports/to_pdf') ? r.pdf_url : null, xls: safe(r.excel_url), raw: r }));
};

export function ReportsTab({ ctx }) {
  const N = reportRows(ctx.index, 'NSBU'), MS = reportRows(ctx.index, 'MSFO'), AU = reportRows(ctx.index, 'Audition');
  const cf = ctx.ui.cf;
  if (!ctx.index) return <div className="tabc"><div className="card box skel" aria-busy="true"><span className="sk-line" /><span className="sk-line short" /></div></div>;
  const last = N.filter(r => r.d && r.y).sort((a, b) => (b.y * 10 + (b.q || 5)) - (a.y * 10 + (a.q || 5)))[0];
  const qn = q => ({ 1: '3 мес.', 2: '6 мес.', 3: '9 мес.', 4: '12 мес.' })[q];
  const ft = r => [r.xls ? 'XLSX' : '', r.pdf ? 'PDF' : ''].filter(Boolean).join(' · ');
  const chip = r => { const href = r.xls || r.pdf; const body = <><b>{r.d ? dfmt(r.d, false) : 'файл'}</b><small>{ft(r) || 'нет файла'}</small></>;
    return href ? <a className={`fchip ${r === last ? 'last' : ''}`} href={href} target="_blank" rel="noreferrer" title={`Опубликован ${dfmt(r.d)}${r.guess ? ' · год определён по дате публикации' : ''}`}>{body}</a> : <span className={`fchip ${r === last ? 'last' : ''}`}>{body}</span>; };
  let body;
  if (cf === 'NSBU') {
    const ys = [...new Set(N.map(r => r.y).filter(Boolean))].sort((a, b) => b - a);
    body = <table className="cfg" data-own-export><thead><tr><th>Год</th><th>3 мес.</th><th>6 мес.</th><th>9 мес.</th><th title="Годовой отчёт">12 мес.</th></tr></thead>
      <tbody>{ys.map(y => <tr key={y}><td><b>{y}</b></td>{[1, 2, 3, 0].map(q => { const r = N.find(x => x.y === y && x.q === q); return r ? <td key={q}>{chip(r)}</td> : <td key={q} className="no">—</td>; })}</tr>)}</tbody></table>;
  } else {
    const L = (cf === 'MSFO' ? MS : AU).slice().sort((a, b) => (b.d || '').localeCompare(a.d || ''));
    body = L.length ? <table className="cfg" data-own-export><thead><tr><th>За год</th><th>Опубликован</th><th>Файл</th></tr></thead><tbody>{L.map(r => <tr key={`${r.y}-${r.q}-${r.d}`}><td><b>{r.y || '—'}</b>{r.guess && <> <span className="muted tip" title="Год в источнике не указан, определён по дате публикации">≈</span></>}</td><td>{dfmt(r.d)}</td><td>{chip(r)}</td></tr>)}</tbody></table> : <p className="placeholder">Отчётов этого типа нет</p>;
  }
  return <div className="tabc">
    <div className="card box cfbar"><div className="lt"><span>Последний отчёт</span><b>НСБУ · {last ? (last.q ? `${qn(last.q)} ${last.y}` : `${last.y} год`) : '—'}</b> <span style={{ display: 'inline' }} className="muted">· опубликован {last ? dfmt(last.d) : '—'}</span></div><span className="sp" />
      {last?.xls && <a className="btn" href={last.xls} target="_blank" rel="noreferrer">Скачать XLSX</a>}
      {last && <Menu primary label="Разобрать отчёт" items={AN.map(([k, l]) => [l, () => ctx.onAnalyze?.(last.raw, k)])} />}</div>
    <div className="card box"><div className="hrow"><h3>Все отчёты</h3><span className="sp" />
      <Seg label="Тип отчёта" value={cf} onChange={v => ctx.setUi({ cf: v })} options={[['NSBU', 'НСБУ', { count: N.length, disabled: !N.length }], ['MSFO', 'МСФО', { count: MS.length, disabled: !MS.length }], ['Audition', 'Аудит', { count: AU.length, disabled: !AU.length }]]} /></div>
      <div className="tbl" role="region" aria-label="Финансовые отчёты" tabIndex={0}>{body}</div>
      <p className="smallnote" style={{ marginTop: 10 }}>Файлы взяты с openinfo.uz. Нажмите на дату, чтобы скачать отчёт. Последний обведён рамкой.</p></div>
    {ctx.reportsExtra}
  </div>;
}

const TONE = { positive: ['var(--success)', 'позитивная'], neutral: ['var(--muted)', 'нейтральная'], negative: ['var(--danger)', 'негативная'] };
const srcName = s => String(s || '').replace(' — material facts', ' · существенный факт').replace(/ — .*$/, '');
export function NewsTab({ ctx }) {
  const st = ctx.news;
  if (!st || (!st.data && !st.error)) return <div className="tabc"><div className="card box skel" aria-busy="true"><span className="sk-line" /><span className="sk-line short" /></div></div>;
  if (st.error) return <div className="tabc"><div className="card box err" role="alert"><b>Не удалось загрузить данные</b></div></div>;
  const A = (st.data.items || []).map(n => ({ d: String(n.published_at || '').slice(0, 10), src: n.source || '', tone: n.tone, type: n.type, imp: n.impact, title: n.title_ru || n.title || '', url: safe(n.url) }));
  if (!A.length) return <div className="tabc"><EmptyCard title="За последние 90 дней новостей нет">Здесь будут статьи СМИ о компании и её существенные факты.</EmptyCard></div>;
  const S = { pos: A.filter(n => n.tone === 'positive').length, neu: A.filter(n => n.tone !== 'positive' && n.tone !== 'negative').length, neg: A.filter(n => n.tone === 'negative').length };
  const nCo = A.filter(n => n.type === 'corporate_event').length, nMk = A.length - nCo, cn = ctx.ui.cn;
  const L = A.filter(n => cn === 'all' || (cn === 'co' ? n.type === 'corporate_event' : n.type !== 'corporate_event'));
  const groups = [], byKey = {};
  L.forEach(n => { const fact = /openinfo/i.test(n.src), clean = fact ? n.title.replace(/^.*?AJ:\s*/, '').replace(/\s*\(\d+\)$/, '') : n.title, key = fact ? 'f:' + clean : 'n:' + n.title + n.d;
    if (byKey[key]) { byKey[key].dates.push(n.d); return; } byKey[key] = { ...n, clean, fact, dates: [n.d] }; groups.push(byKey[key]); });
  const tot = S.pos + S.neu + S.neg || 1;
  return <div className="tabc">
    <div className="card box"><div className="hrow"><div><h3>Новости за 90 дней</h3><p className="sub">{A.length} {plural(A.length, 'материал', 'материала', 'материалов')}: {S.pos} {plural(S.pos, 'позитивный', 'позитивных', 'позитивных')}, {S.neu} {plural(S.neu, 'нейтральный', 'нейтральных', 'нейтральных')}, {S.neg} {plural(S.neg, 'негативный', 'негативных', 'негативных')}</p></div><span className="sp" />
      <Seg label="Тип новостей" value={cn} onChange={v => ctx.setUi({ cn: v })} options={[['all', 'Все', { count: A.length }], ['co', 'О компании', { count: nCo, disabled: !nCo }], ['mk', 'Рынок и отрасль', { count: nMk, disabled: !nMk }]]} /></div>
      <div className="tone" title="Тональность новостей">{[['pos', 'var(--success)'], ['neu', 'var(--border-hover)'], ['neg', 'var(--danger)']].map(([k, c]) => <i key={k} style={{ width: `${S[k] / tot * 100}%`, background: c }} />)}</div></div>
    <div className="card box"><ul className="nl">{groups.map(g => <li key={g.fact ? g.clean : g.title + g.d} style={{ '--tc': TONE[g.tone] ? TONE[g.tone][0] : 'var(--muted)' }}>
      <span className="td" title={TONE[g.tone] ? TONE[g.tone][1] : ''} />
      {g.url ? <a href={g.url} target="_blank" rel="noreferrer">{g.fact ? g.clean : g.title}{g.dates.length > 1 && <span className="cnt">×{g.dates.length}</span>}</a> : <span>{g.fact ? g.clean : g.title}</span>}
      {g.imp === 'high' ? <span className="imp">важно</span> : <span />}
      <small>{g.dates.length > 1 ? 'последний ' : ''}{dfmt(g.d)} · {srcName(g.src)}</small>
      {g.dates.length > 1 && <details><summary>Все даты ↓</summary><div>{g.dates.map(d => <span key={d}>{dfmt(d, false)}</span>)}</div></details>}</li>)}</ul>
      {groups.some(g => g.dates.length > 1) && <p className="smallnote" style={{ marginTop: 8 }}>Одинаковые раскрытия (например, сделки с аффилированными лицами) собраны в одну строку.</p>}</div>
  </div>;
}

const MW = { balance: 'баланс и всё, что из него считается', market_cap: 'капитализация', report_id: 'ссылка на исходный отчёт', revenue: 'выручка', total_assets: 'активы', share_class: 'класс бумаги', day_count_basis: 'базис расчёта дней', change_pct: 'дневное изменение цены', sector: 'сектор' };
const DQC = { block: 'var(--danger)', warn: '#d6a35e', ok: 'var(--success)', info: 'var(--muted)' };
const rank = { block: 3, warn: 2, info: 1 };
const cap = s => s ? s[0].toUpperCase() + s.slice(1) : s;
export const badgeCount = b => b ? (b.blocking || 0) + (b.warnings || 0) : 0;

function DqCell({ hits, have, row }) {
  const [open, setOpen] = React.useState(false);
  if (row === 'have') return hits.length ? <span className="dqc na" title={hits[0].txt}>—</span> : <span className="dqc" style={{ '--dc': 'var(--success)' }} aria-label="есть">✓</span>;
  if (have) return <span className="dqc na">·</span>;
  if (!hits.length) return <span className="dqc" style={{ '--dc': 'var(--success)' }} aria-label="нет расхождений">✓</span>;
  const top = hits.slice().sort((x, y) => rank[y.lvl] - rank[x.lvl])[0], text = hits.map(x => x.txt).join('\n');
  return <button type="button" className="dqc" style={{ '--dc': DQC[top.lvl] }} title={text} aria-label={text} aria-expanded={open} onClick={() => setOpen(o => !o)}>{top.lvl === 'block' ? '✕' : '!'}{open && <span className="dqpop" role="tooltip">{text}</span>}</button>;
}

export function QualityTab({ ctx }) {
  const { co, grid } = ctx, a = ctx.badge, S = dqSummary(co, ctx.unit);
  const stTxt = !a ? ['Проверки не было', 'info'] : a.blocking ? ['Есть блокирующие ошибки', 'block'] : a.warnings ? ['Есть предупреждения', 'warn'] : ['Ошибок нет', 'ok'];
  const at = a?.last_run_at ? `${dfmt(a.last_run_at.slice(0, 10))}, ${a.last_run_at.slice(11, 16)}` : '—';
  const list = S.c.filter(x => x.lvl !== 'info').sort((x, y) => rank[y.lvl] - rank[x.lvl] || x.y - y.y);
  const withheld = a?.metrics_withheld || [], reasons = a?.reasons || [];
  return <div className="tabc">
    <div className="card box"><div className="hrow"><div><h3>Аудитор сайта</h3><p className="sub">Автоматическая сверка данных эмитента · последняя проверка {at}</p></div><span className="sp" /><span className="dqs" style={{ '--dc': DQC[stTxt[1]] }}>{stTxt[1] === 'block' ? '✕ ' : stTxt[1] === 'warn' ? '! ' : stTxt[1] === 'ok' ? '✓ ' : ''}{stTxt[0]}</span></div>
      {a ? <><div className="pos" style={{ marginTop: 12 }}>
        <div className="card"><span>Блокирующих ошибок</span><b style={{ color: a.blocking ? 'var(--danger)' : 'inherit' }}>{a.blocking || 0}</b><p>из-за них показатели скрываются с карточки</p></div>
        <div className="card"><span>Предупреждений</span><b style={{ color: a.warnings ? '#d6a35e' : 'inherit' }}>{a.warnings || 0}</b><p>показатели видны, но требуют проверки</p></div>
        <div className="card"><span>Скрыто до исправления</span><b style={{ fontSize: 15, lineHeight: 1.35 }}>{withheld.length ? withheld.map(m => MW[m] || m).join(', ') : 'ничего'}</b></div></div>
        {reasons.length > 0 && <ul className="dql">{reasons.map(r => <li key={r} style={{ '--dc': 'var(--danger)' }}><b>Причина</b><span>{cap(r)}</span></li>)}</ul>}</>
        : <p className="smallnote">{ctx.badgeState === 'error' ? 'Не удалось загрузить итог аудитора.' : 'По этому эмитенту аудитор ещё не запускался.'}</p>}
    </div>
    <div className="card box"><div className="hrow"><div><h3>Где именно расходится</h3><p className="sub">Проверка строк отчётности НСБУ по годам · наведите на значок (на телефоне — нажмите), чтобы увидеть цифры</p></div></div>
      <div className="tbl" style={{ marginTop: 10 }}><table className="dqg" data-own-export><thead><tr><th>Проверка</th>{grid.all.map(i => <th key={i} className={i === ctx.sel ? 'cur' : ''}>{axisLabel(grid, i)}</th>)}</tr></thead><tbody>
        {DQROWS.map(([k, l, h]) => <tr key={k}><td>{l}<small>{h}</small></td>{grid.all.map(i => <td key={i}><DqCell row={k} hits={S.c.filter(x => x.row === k && x.y === i)} have={S.c.some(x => x.row === 'have' && x.y === i)} /></td>)}</tr>)}</tbody></table></div>
      {list.length ? <div className="dqd">{list.slice(0, 12).map((x, j) => <div key={j} style={{ '--dc': DQC[x.lvl] }}><b>{grid.short[x.y]}</b><span>{x.lvl === 'block' ? 'ошибка' : 'предупреждение'}</span><br />{x.txt}</div>)}</div> : <p className="smallnote" style={{ marginTop: 10 }}>По строкам отчётности расхождений не найдено.</p>}
      <p className="smallnote" style={{ marginTop: 10 }}>Годы с ошибкой в балансе не участвуют в расчёте коэффициентов и графиков — на вкладках они пропускаются или заменяются ближайшим годом.</p>
    </div>
    <Registry ctx={ctx} />
  </div>;
}

function Registry({ ctx }) {
  if (!ctx.group) return <PeersPending ctx={ctx} />;
  const f = ctx.ui.dqf;
  const reg = Object.values(ctx.group).map(c => ({ t: c.ticker, au: c.audit || null, q: dqSummary(c, ctx.unit), bank: c.kind === 'bank' }))
    .filter(r => f === 'all' || (f === 'bank' ? r.bank : !r.bank))
    .sort((x, y) => ((y.au?.blocking || 0) + y.q.block) - ((x.au?.blocking || 0) + x.q.block) || ((y.au?.warnings || 0) + y.q.warn) - ((x.au?.warnings || 0) + x.q.warn));
  const top = r => r.au?.reasons?.[0] || (r.q.c.find(x => x.lvl === 'block') || r.q.c.find(x => x.lvl === 'warn') || {}).txt || '—';
  return <div className="card box"><div className="hrow"><div><h3>Реестр расхождений</h3><p className="sub">Все эмитенты с загруженной отчётностью · сначала с ошибками</p></div><span className="sp" />
    <Seg label="Тип эмитента" value={f} onChange={v => ctx.setUi({ dqf: v })} options={[['all', 'Все'], ['ent', 'Предприятия'], ['bank', 'Банки']]} />
    <CsvButton name="registry" rows={() => [['Эмитент', 'Аудитор: ошибки', 'Аудитор: предупреждения', 'Ошибок в строках', 'Предупреждений', 'Главная причина'], ...reg.map(r => [r.t, r.au?.blocking ?? '', r.au?.warnings ?? '', r.q.block, r.q.warn, top(r)])]} /></div>
    <div className="tbl" style={{ marginTop: 10 }}><table className="rvt dqr" data-own-export><thead><tr><th>Эмитент</th><th>Аудитор сайта</th><th>Ошибок в строках</th><th>Предупр.</th><th>Главная причина</th></tr></thead><tbody>
      {reg.map(r => <tr key={r.t} className={r.t === ctx.co.ticker ? 'me' : 'click'} onClick={r.t === ctx.co.ticker ? undefined : () => ctx.openIssuer(r.t)}>
        <td><b>{ctx.names[r.t] || r.t}</b><small>{r.t} · {r.bank ? 'банк' : ctx.sectorOf(r.t)}</small></td>
        <td>{r.au ? <span className="dqs" style={{ '--dc': r.au.blocking ? 'var(--danger)' : r.au.warnings ? '#d6a35e' : 'var(--success)' }}>{r.au.blocking || 0} / {r.au.warnings || 0}</span> : <span className="muted">—</span>}</td>
        <td className={`n ${r.q.block ? 'neg' : ''}`}>{r.q.block}</td><td className="n">{r.q.warn}</td><td>{cap(top(r))}</td></tr>)}
    </tbody></table></div>
    <p className="smallnote" style={{ marginTop: 10 }}>«Аудитор сайта» — ошибки / предупреждения из проверки uzstock.uz. «Ошибок в строках» — проверки отчётности, которые страница делает сама по тем же данным.</p></div>;
}
