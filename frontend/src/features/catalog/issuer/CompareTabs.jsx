/** «Коэффициенты» (both kinds) and «Аналоги» of an industrial issuer: the server's ranks, drawn. */
import React from 'react';
import { useWidth } from './charts.jsx';
import { ExcelButton, EmptyCard, PastMarket, PeersPending, Seg, Sign } from './common.jsx';
import { PeerCell } from './BankTabs.jsx';
import { COEF, HOW, OVER_YEARS, PRICES, TYPE, YEAR_HOW, awaited, coefCell, coefPeriod, coefText, coefUnit, groupOf, isPast, isToday, noUsual, ofOneType, peerViews, ratioGroups, todayAt, yearCell } from './coefficients.js';
import { t, tn } from './i18n.js';
import { cellPeriod, cellYear, columnHead, growthSpan, inYear, isFallback, isTwelve, metricAxis, metricCell, metricPeriod, peerCell, spoiledShort, spoiledStory, wholeYear } from './reasons.js';
import { nameWidth, placeNames } from './quadLabels.js';
import { peerSheet } from './sheets.js';
import { MONEY_KEYS, RVSETS, axisLabel, dfmt, fmtRatio, metricName, metricUnit, nf, nfMax, paramFromKey, perShare, share, whole } from './model.js';

const kindCfg = (bank, coef) => ({ MX: ratioGroups(bank ? 'bank' : 'industry', coef), sizeWord: bank ? 'активам' : 'выручке' });
/** One of the page's indicators or a coefficient of the company's type, at period i. */
const cellOf = (ctx, k, i, u) => COEF[k] ? coefCell(ctx, k, i) : HOW[k] ? isPast(ctx, k, i) ? yearCell(ctx, k, i, u) : marketCell(ctx, k) : metricCell(ctx.co, k, i, u);
/** How a figure of period i is struck: a past year's stands on its own end. */
const howOf = (ctx, k, i) => t(isPast(ctx, k, i) ? YEAR_HOW[k] : COEF[k]?.[3] || HOW[k]);
const periodOf = (ctx, k, i) => COEF[k] ? coefPeriod(ctx, k, i, metricPeriod(ctx.co, i), cellPeriod(ctx.co, 'er', i)) : isPast(ctx, k, i) ? ctx.grid.short[i] : k === 'dy' ? t('по сегодняшней цене') : cellPeriod(ctx.co, k === 'pb' ? 'er' : k, i);
const nameOf = (bank, k) => COEF[k]?.[0] || metricName(bank, k);
const unitOf = (bank, k) => COEF[k]?.[1] || metricUnit(bank, k);

/** The comparison group of «Коэффициенты» with the words the matrices call it by. */
export function ratioPool(ctx) {
  const group = groupOf(ctx.peers, ctx.ui.mx.own);
  return { ...group, size: group.list.length, poolName: ctx.kind === 'bank' ? 'других банков' : !group.wide ? 'компаний того же вида' : group.own ? 'аналогов отрасли' : 'всех предприятий' };
}
/** The one group of a type that has no other, or an enterprise's industry, as a button names it. */
const groupName = (ctx, group) => group.wide ? ctx.sectorName : t(TYPE[ctx.peers.coef.family]);
/** The choice of the group: an enterprise's industry or every enterprise; any other company has its own type alone. */
function GroupSeg({ ctx, group, label, onChange }) {
  const { same, all } = ctx.peers, few = same.length < 2;
  return <Seg label={label} value={group.own} onChange={onChange} options={[[true, `${groupName(ctx, group)} · ${same.length}`, group.wide && few ? { disabled: true, title: t('В отрасли «{s}» меньше трёх компаний', { s: ctx.sectorName }) } : undefined], ...(group.wide ? [[false, `${t('Все предприятия')} · ${all.length}`]] : [])]} />;
}
const noToday = k => k === 'dy' ? t('дивидендов или свежей цены нет') : t('нет свежей цены');
/** P/E, P/B or the dividend yield of today: the figure or its words, its marks and why. */
function marketCell(ctx, k) {
  const row = ctx.peers.today || {}, u = unitOf(ctx.kind === 'bank', k), m = row.marks?.[k], c = peerCell(row, k, v => `${fmtRatio(v, u, k)}${after(u)}`);
  if (row[k] == null && !m) return ctx.peers.prices ? awaited(ctx.peers.prices) : { value: null, text: '—', words: null, notes: [], why: noToday(k) };
  return { value: row[k] ?? m?.value ?? null, text: c.text, words: c.words, notes: c.note ? [c.note] : [], why: m ? c.title : null };
}
/** A unit after its figure: «%», «×», « п.п.». */
const after = u => u === 'п.п.' ? ` ${t(u)}` : u;
const WORD = { better: 'лучше', worse: 'хуже', cheaper: 'дешевле', pricier: 'дороже' };

/**
 * «Почему»: the card under the table for the chosen cell, or for a period whose
 * own report is wrong. It says what is wrong, with the figures, and what comes next.
 */
function WhyCard({ ctx, pick, name, unit }) {
  const { co } = ctx, { k, i } = pick, story = co.spoiled[i] ? spoiledStory(co, i, ctx.unit, ctx.ccy) : null;
  const c = k ? cellOf(ctx, k, i, unit) : null, p = k ? periodOf(ctx, k, i) : co.grid.short[i];
  const checked = ctx.badge?.last_run_at;
  const lines = [...(c && c.why && !(story && c.why === spoiledShort(co, i)) ? [sentence(c.why)] : []), ...(k && COEF[k] ? [c.place && `${c.place}.`, t('Как считается: {f}', { f: sentence(howOf(ctx, k, i)) }), k === 'eqg' && beside(ctx, i)].filter(Boolean) : HOW[k] ? [t('Как считается: {f}', { f: sentence(howOf(ctx, k, i)) })] : []), ...(c && c.value != null && isPast(ctx, k, i) ? deals(ctx, k, i) : []), ...(story || [])];
  return <div className="card box whyc" role="status" data-testid="why-card">
    <h3>{c ? c.value == null ? `${t(name)}, ${p}` : t('{name}, {p} — {v}', { name: t(name), p, v: c.words || `${c.text}${COEF[k] ? coefUnit(k, c.value, ctx) : HOW[k] && !isPast(ctx, k, i) ? '' : unit}` }) : spoiledShort(co, i)}</h3>
    {lines.map(x => <p key={x}>{x}</p>)}
    {checked && <p className="smallnote">{t('Проверено {d}', { d: dfmt(checked.slice(0, 10)) })}</p>}</div>;
}

/** The deals a past year is valued at, as they were on the exchange: the figure can be struck again from them. */
const deals = (ctx, k, i) => ['eps', 'bvps', 'payout'].includes(k) ? [] : (ctx.peers.coef.priced[i].price || []).map(x => t('Последняя сделка года по {t}: {v} сум, {d}.', { t: x.ticker, v: perShare(x.close), d: dfmt(x.date) }));
const sentence = s => `${s}${/[.!?]$/.test(s) ? '' : '.'}`;
/** The profit of the same period, beside the growth of equity since January. */
const beside = ({ co, f, UC }, i) => { const v = co.g(co.kind === 'bank' ? 'NP' : 'F2270', i); return v == null ? null : t('Чистая прибыль за {p}: {v}.', { p: co.grid.short[i], v: `${f(v)} ${UC}` }); };

export function RatioTab({ ctx }) {
  const [picked, setPick] = React.useState(null);
  if (!ctx.peers) return <div className="tabc"><PeersPending ctx={ctx} /></div>;
  const { grid, sel, peers } = ctx, bank = ctx.kind === 'bank', cfg = kindCfg(bank, peers.coef), entry = peers.entry;
  const group = ratioPool(ctx), { own, name, size, poolName } = group, pool = entry.pools[name], ys = entry.ys;
  const who = bank ? 'банков' : 'аналогов';
  const { co } = ctx, twelve = isTwelve(co, grid.ytd) && ys.includes(grid.ytd), old = twelve && co.twelve.old;
  const spoiled = ys.filter(i => co.spoiled[i]), all = cfg.MX.flatMap(g => g[1]);
  const pick = picked && picked.t === co.ticker && ys.includes(picked.i) ? picked : spoiled.length ? { k: null, i: spoiled.at(-1) } : null;
  const checked = all.filter(([k]) => ys.some(i => co.hist[i]?.[k] != null || peers.coef?.own?.[i]?.v[k] != null)).length;
  const dirOf = k => all.find(m => m[0] === k)?.[3];
  const me0 = peers.at[co.ticker] || {}, today = peers.today || {};
  // The two lists are the matrix's own points, its upper and its lower half (server: issuer_compare._points).
  const swList = (list, none) => list.length ? list.map(x => <p key={x.k}><b>{t(nameOf(bank, x.k))}</b>{x.of != null && <> {inYear(grid, x.of)}</>} — {t('{w}, чем у {n} {who}', { w: t(WORD[x.word]), n: share(x.n), who: t(who) })}</p>)
    : <p>{!group.enough ? noUsual(group) : t(pool.quad.length ? none : 'Пока нет показателей, которые можно сравнить и с другими компаниями, и с прошлыми годами')}</p>;
  const ofYear = k => { const { of } = pool.rows[k], y = wholeYear(co, k, peers.year); return of != null ? <small> {inYear(grid, of)}</small> : y && <small> {t('за {y}', { y })}</small>; };
  /** The column a figure is compared on. */
  const atOf = (k, market) => market ? todayAt(ctx) : pool.rows[k].of ?? peers.year;
  // P/E, P/B and the dividend yield say how they are struck on a tap, as the coefficients do.
  const marketSign = (k, u, l, c, more) => <Sign className="cellb" text={c.why || t(HOW[k])} label={`${t(l)}: ${c.words || c.text}`} onTap={() => setPick({ t: co.ticker, k, i: todayAt(ctx), name: l, u })}>{c.words || c.text}{c.notes.map(x => <small key={x} className="mk">{x}</small>)}{more}</Sign>;
  // A marked figure is compared with nobody: its words stand where the comparison would, the group's median stays.
  const noRank = (k, u, l, pr, market) => {
    const own = pr.of != null ? peers.base : me0;
    if (COEF[k]) {
      const at = atOf(k, market), c = coefCell(ctx, k, at), text = c.words || `${c.text}${coefUnit(k, c.value, ctx)}`;
      if (c.value == null && market && peers.prices) return t(PRICES[peers.prices]);
      if (c.value == null && !c.words) return <small>{c.why || t('нет данных')}</small>;
      // An amount or a figure per share is the company's own: there is nobody to set it against.
      return <Sign className="cellb" text={c.why || t(COEF[k][3])} label={`${t(COEF[k][0])}: ${text}`} onTap={() => setPick({ t: co.ticker, k, i: at, name: COEF[k][0], u })}>{text}{c.notes.map(x => <small key={x} className={OVER_YEARS.has(k) ? undefined : 'mk'}>{x}</small>)}{c.value != null && c.place && <small>{c.place}</small>}{c.value != null && !market && pr.of != null && ofYear(k)}{c.value != null && !c.notes.length && pr.pmed == null && dirOf(k) !== 0 && <small>{noUsual(group)}</small>}</Sign>;
    }
    if (market) {
      const c = marketCell(ctx, k);
      if (c.value == null && !c.words) return today.marks?.[k] ? <span title={c.why}>—<small>{c.why}</small></span> : c.why;
      return marketSign(k, u, l, c, c.value != null && !c.notes.length && pr.pmed == null && c.text !== '>100×' && <small>{noUsual(group)}</small>);
    }
    if (own.marks?.[k]) { const c = peerCell(own, k, v => `${fmtRatio(v, u, k)}${after(u)}`); return <span title={c.title}>{c.words || c.text}{c.note && <small className="mk">{c.note}</small>}{c.text === '—' && !c.words && <small>{c.title}</small>}</span>; }
    if (pr.mv != null) return <>{fmtRatio(pr.mv, u, k)}{after(u)}{ofYear(k)} <small>{noUsual(group)}</small></>;
    // Growth is compared by whole years: the months' own figure stands in the row, not here.
    const own1 = metricCell(co, k, pr.of ?? (wholeYear(co, k, peers.year) ? peers.year - 1 : peers.year), u);
    if (own1.value != null) return <>{own1.text}{after(u)}{ofYear(k)} <small>{noUsual(group)}</small></>;
    return <small>{own1.why || t('нет данных')}</small>;
  };
  return <div className="tabc">
    <div className="sw"><div className="card" style={{ '--sc': 'var(--success)' }}><h4>{bank ? t('Сильнее других банков') : t('Сильнее отрасли')} · {pool.good.length}</h4>{swList(pool.good, 'Явных преимуществ нет')}</div>
      <div className="card" style={{ '--sc': 'var(--danger)' }}><h4>{bank ? t('Слабее других банков') : t('Слабее отрасли')} · {pool.bad.length}</h4>{swList(pool.bad, 'Явных отставаний нет')}</div></div>
    <Quad ctx={ctx} pool={pool} table={all} group={group} poolName={poolName} who={who} />
    <Chord ctx={ctx} chord={ctx.ui.ch === 'years' ? entry.chordYears : pool.chord} poolName={poolName} cfg={cfg} />
    <div className="card box"><div className="hrow"><div><h3>{t('Тепловая карта показателей')}</h3><p className="sub">{t('Слева компания по годам, справа её место среди {n} {w}: {p}', { n: size, w: bank ? tn(size, 'банка', 'банков', 'банков') : tn(size, 'аналога', 'аналогов', 'аналогов'), p: metricPeriod(co, peers.year) })}</p>
      {co.twelve && <p className="sub" data-testid="ratio-checked">{t('{n} {w} проверено', { n: checked, w: tn(checked, 'показатель', 'показателя', 'показателей') })}{spoiled.length > 0 && <> · <b className="bad">{t('{n} {w}, где отчёт не сходится', { n: spoiled.length, w: tn(spoiled.length, 'период', 'периода', 'периодов') })}</b></>} · <button type="button" className="lnk" onClick={() => ctx.openTab('DQ')}>{t('подробнее')}</button></p>}</div><span className="sp" />
      <GroupSeg ctx={ctx} group={group} label={t('Группа сравнения')} onChange={v => ctx.setUi({ mx: { own: v } })} /></div>
      {!group.enough && <p className="smallnote" style={{ marginTop: 8 }}>{t('Сравнивать не с кем: нужны хотя бы три компании того же вида')}</p>}
      {group.wide && group.enough && !own && peers.same.length < 2 && <p className="smallnote" style={{ marginTop: 8 }}>{peers.same.length ? t('В отрасли «{s}» на бирже всего одна компания с отчётностью, поэтому сравниваем со всеми предприятиями.', { s: ctx.sectorName }) : t('В отрасли «{s}» на бирже нет других компаний с отчётностью, поэтому сравниваем со всеми предприятиями.', { s: ctx.sectorName })}</p>}
      <div className="tbl"><table className="mx" data-own-export><thead><tr className="g"><th /><th className="sep" colSpan={ys.length + 1}>{t('Относительно себя')}</th><th className="sep" colSpan={2}>{bank ? t('Относительно других банков') : !group.wide ? t('Относительно компаний того же вида') : own ? t('Относительно отрасли') : t('Относительно всех предприятий')}</th></tr>
        <tr><th>{t('Показатель')}</th>{ys.map((i, j) => <th key={i} className={`${j === 0 ? 'sep' : ''}${co.spoiled[i] ? ' badcol' : ''}${i === grid.ytd && twelve ? ' tw' : ''}`} title={co.spoiled[i] ? spoiledShort(co, i) : undefined}>{columnHead(co, i)}{co.spoiled[i] && <small className="mk">{t('не сходится')}</small>}{old && i === grid.ytd && <small className="mk">{t('Старый отчёт')}</small>}</th>)}<th title={t('Последнее значение против среднего за 3 прошлых года')}>{t('Тренд')}</th><th className="sep">{t('Медиана')}</th><th>{t('Компания')}</th></tr></thead>
        <tbody>{cfg.MX.map(([gname, list]) => <React.Fragment key={gname}><tr className="grp"><td colSpan={ys.length + 4}>{t(gname)}</td></tr>
          {list.map(([k, l, u, , hint]) => { const me = entry.self[k], pr = pool.rows[k], market = isToday(k), coef = !!COEF[k];
            return <tr key={k}><td>{t(l)}<small>{t(hint)}</small></td>
              {coef || market ? ys.map((i, j) => <CoefCell key={i} ctx={ctx} k={k} i={i} name={l} u={u} first={j === 0} heat={me.heat?.[j]} on={!!pick && pick.k === k && pick.i === i} open={() => setPick({ t: co.ticker, k, i, name: l, u })} />) : ys.map((i, j) => { const mc = metricCell(co, k, i, u), v = mc.value == null ? null : mc.notes.length ? mc.value : me.hv?.[j], on = pick && pick.k === k && pick.i === i, bad = co.spoiled[i] ? ' badcol' : '';
                  const open = () => setPick({ t: co.ticker, k, i, name: l, u });
                  const y = cellYear(co, k, i), year = y && <small className="yr">{y}</small>;
                  if (!co.twelve && (v == null || mc.why)) return <td key={i} className={`c${v == null ? ' na' : ''}${j === 0 ? ' sep' : ''}${v != null && i === sel ? ' last' : ''}`} title={mc.why}><div>{v == null ? '—' : fmtRatio(v, u)}</div></td>;
                  if (v == null) return <td key={i} className={`c na${j === 0 ? ' sep' : ''}${bad}`}><Sign className="cellb" text={mc.why} label={`${t(l)}, ${cellPeriod(co, k, i)}: ${mc.words || '—'}. ${mc.why}`} aria-pressed={!!on} onTap={open}>{mc.words || '—'}{year}</Sign></td>;
                  // No heat: growth of part of a year, not set against whole years.
                  const z = me.heat?.[j], c = z >= 0 ? 'var(--success)' : 'var(--danger)';
                  return <td key={i} className={`c${j === 0 ? ' sep' : ''}${i === sel ? ' last' : ''}${bad}`} title={mc.why || `${growthSpan(co, k, i) || cellPeriod(co, k, i)}: ${fmtRatio(v, u)}${u === '%' ? '%' : ''} · ${z == null ? t('с начала года, с целыми годами не сравнивается') : `${t('обычно')} ${fmtRatio(me.med, u)}`}`}>{mc.why ? <Sign className="cellb" text={mc.why} label={`${t(l)}, ${cellPeriod(co, k, i)}: ${fmtRatio(v, u)}. ${mc.why}`} aria-pressed={!!on} onTap={open}>{fmtRatio(v, u)}{mc.notes.filter(x => !old || !x.endsWith(t('Старый отчёт'))).map(x => <small key={x} className="mk">{x}</small>)}{year}</Sign>
                    : <div style={z == null ? undefined : { '--hb': `color-mix(in srgb,${c} ${whole(Math.abs(z) * 42)}%,transparent)` }}>{fmtRatio(v, u)}{year}</div>}</td>; })}
                <td className="tr">{me.trend === 'up' ? <span style={{ color: 'var(--success)' }} title={t('лучше среднего за прошлые 3 года')}>▲</span> : me.trend === 'dn' ? <span style={{ color: 'var(--danger)' }} title={t('хуже среднего за прошлые 3 года')}>▼</span> : me.trend === 'eq' ? <span className="muted" title={t('примерно как обычно')}>●</span> : null}</td>
              <td className="md sep" title={pr.pmed == null ? t(pr.why === 'other_period' ? 'У других компаний группы этот показатель за другой период' : coef && dirOf(k) === 0 && k !== 'payout' ? COEF[k][3] : group.enough ? 'Показатель есть меньше чем у трёх компаний группы' : 'Сравнивать не с кем: нужны хотя бы три компании того же вида') : undefined}>{pr.pmed == null ? group.enough && !['eps', 'bvps'].includes(k) ? <small>{noUsual(group)}</small> : '—' : coef ? medianText(ctx, k, pr.pmed) : fmtRatio(pr.pmed, u, k)}</td>
              {pr.pp ? <td className="pp" style={{ '--pc': pr.pp.gd >= 65 ? 'var(--success)' : pr.pp.gd <= 35 ? 'var(--danger)' : 'var(--text-secondary)' }}><div className="pt"><span>{coef ? <Sign className="cellb" text={t(COEF[k][3])} label={`${t(l)}: ${medianText(ctx, k, pr.mv)}`} onTap={() => setPick({ t: co.ticker, k, i: atOf(k, market), name: l, u })}>{coefWord(ctx, k, atOf(k, market)) || medianText(ctx, k, pr.mv)}{ofYear(k)}</Sign> : market ? marketSign(k, u, l, marketCell(ctx, k)) : <>{fmtRatio(pr.mv, u, k)}{after(u)}{ofYear(k)}</>}</span><b>{t('{w}, чем у {n}', { w: t(WORD[pr.pp.word]), n: share(pr.pp.n) })}</b></div><div className="pb"><u /><i style={{ left: `${Math.max(3, Math.min(97, pr.pp.gd))}%` }} /></div></td>
                : <td className="pp muted">{noRank(k, u, l, pr, market)}</td>}
            </tr>; })}</React.Fragment>)}</tbody></table></div>
      <div className="mxleg"><span><i style={{ background: 'linear-gradient(90deg,color-mix(in srgb,var(--danger) 42%,transparent),transparent,color-mix(in srgb,var(--success) 42%,transparent))' }} />{t('по годам: хуже / лучше обычного для самой компании')}</span><span>{t('▲▼ последнее значение против среднего за 3 года')}</span><span>{t('«Оценка рынком» и «На акцию»: прошлые годы — по цене и числу акций на конец года, последний столбец — по сегодняшним')}</span>{twelve ? <span>{columnHead(co, grid.ytd)}: {isFallback(co, grid.ytd) && !co.twelve.base ? t('балансовые показатели — на эту дату; маржу, доходность и оборачиваемость посчитать не по чему: нет цифр свежего годового отчёта') : isFallback(co, grid.ytd) ? t('балансовые показатели — на эту дату, маржа, доходность и оборачиваемость — {p}: за 12 месяцев их не посчитать', { p: metricPeriod(co, grid.ytd) }) : t('маржа, доходность и оборачиваемость — за последние 12 месяцев, рост и балансовые показатели — за {p}', { p: grid.short[grid.ytd] })}</span> : grid.ytd >= 0 && <span>{axisLabel(grid, grid.ytd)}: {bank ? t('доходности, стоимость риска, ROE и ROA пересчитаны на год; рост кредитов и депозитов — с начала года, с целыми годами не сравнивается') : t('ROE, ROA и оборачиваемость пересчитаны на год')}</span>}</div>
      {pick && <WhyCard ctx={ctx} pick={pick} name={pick.name} unit={after(pick.u || '')} />}
    </div>
  </div>;
}

/** An amount or a ratio in the last two columns. */
const medianText = (ctx, k, v) => `${coefText(k, v, ctx.unit)}${COEF[k][1] === 'sum' ? '' : coefUnit(k, v, ctx)}`;
const coefWord = (ctx, k, i) => coefCell(ctx, k, i).words;
/** One coefficient of one period: every one tells how it is struck, on a tap. */
function CoefCell({ ctx, k, i, name, u, first, heat, on, open }) {
  const { co } = ctx, c = cellOf(ctx, k, i, u), p = periodOf(ctx, k, i), bad = co.spoiled[i] ? ' badcol' : '', color = heat >= 0 ? 'var(--success)' : 'var(--danger)', unit = COEF[k] ? coefUnit(k, c.value, ctx) : after(u);
  // The row has its unit in its name; only the last two columns repeat it.
  const shown = c.words || (HOW[k] ? c.text.replace(unit, '') : c.text), words = `${p}. ${c.why || howOf(ctx, k, i)}`;
  return <td className={`c${c.value == null ? ' na' : ''}${first ? ' sep' : ''}${i === ctx.sel && c.value != null ? ' last' : ''}${bad}`}>
    <div style={heat == null || c.value == null ? undefined : { '--hb': `color-mix(in srgb,${color} ${whole(Math.abs(heat) * 42)}%,transparent)` }}>
      <Sign className="cellb" text={words} label={`${t(name)}, ${p}: ${shown}${c.value == null || c.words ? '' : unit}. ${c.why || ''}`} aria-pressed={on} onTap={open}>{shown}{c.notes.map(x => <small key={x} className={OVER_YEARS.has(k) ? 'yr' : 'mk'}>{x}</small>)}</Sign></div></td>;
}

/** Growth since January: part of a year, never set against whole ones (server: issuer_compare.PART_YEAR). */
const SINCE_JANUARY = new Set(['lg', 'dg', 'npg', 'eqg', 'pgr']);

/** A sentence after a colon; an abbreviation keeps its capitals. */
const lowered = s => /^\p{Lu}\p{Ll}/u.test(s) ? s[0].toLowerCase() + s.slice(1) : s;

/** The ratios of the table the matrix has no point for, by why: [[reason, [{k, name, place}]]]; `place` is among the other companies, where there is one. */
function missingPoints(ctx, { quad, rows }, table, group, who) {
  const { peers, grid, sel } = ctx, bank = ctx.kind === 'bank', there = new Set(quad.map(p => p.k)), out = new Map();
  for (const [k, , , direction] of table) {
    if (!direction || there.has(k)) continue;
    const r = rows[k] || {}, today = isToday(k), cellAt = i => cellOf(ctx, k, i, unitOf(bank, k)), whyAt = i => cellAt(i).why;
    // Growth of revenue is compared by whole years: it is the last of them that lacks the figure, not the months beside it (AGMKP).
    const column = today ? todayAt(ctx) : wholeYear(ctx.co, k, peers.year) ? peers.year - 1 : peers.year;
    // Today's valuation has its place among the companies of today, whoever filed for the year chosen.
    const why = !group.enough && !r.pp ? t('сравнивать не с кем, нужны хотя бы три компании того же вида')
      : r.mv == null ? (r.of != null && whyAt(r.of)) || whyAt(column) || t('нет данных')
      : !r.pp ? t('Показатель есть меньше чем у трёх компаний группы')
      : OVER_YEARS.has(k) ? t('рост за несколько лет не с чем сравнить в прошлом компании')
      : today ? t('нет хотя бы двух прошлых лет, за которые известна эта оценка, чтобы сравнить с сегодняшней')
      : SINCE_JANUARY.has(k) && sel === grid.ytd && cellAt(sel).value != null ? t('с начала года, с целыми годами не сравнивается')
      : t('нет хотя бы двух прошлых лет с этим показателем, чтобы сравнить компанию с самой собой');
    const place = r.pp ? t('{w}, чем у {n} {who}', { w: t(WORD[r.pp.word]), n: share(r.pp.n), who: t(who) }) : null;
    out.set(why, [...(out.get(why) || []), { k, name: t(nameOf(bank, k)), place }]);
  }
  return [...out];
}

const tipOf = p => t('{l}: {v} · лучше, чем в {s} прошлых лет · лучше, чем у {q} аналогов', { l: p.l, v: nf(p.lv, 2), s: share(p.self), q: share(p.peer) }) + (p.today ? ` · ${t('по сегодняшней цене')}` : '');

const NAME_FONT = '600 12px Inter,sans-serif';

function Quad({ ctx, pool, table, group, poolName, who }) {
  const [ref, cw] = useWidth(640), [, fontIn] = React.useState(false);
  // The names are measured: once more when their font has come.
  React.useEffect(() => { let on = true; document.fonts?.load(NAME_FONT, 'Жa').then(() => on && fontIn(true), () => {}); return () => { on = false; }; }, []);
  const bank = ctx.kind === 'bank', { grid, co, peers } = ctx, points = pool.quad, off = missingPoints(ctx, pool, table, group, who);
  // Today's valuation has no period of a report: the notes of dates are of the others.
  const dated = points.find(p => !p.today), valued = points.some(p => p.today) && t('Показатели оценки рынком — по сегодняшней цене, их прошлое — по ценам на конец прошлых лет.');
  const ofOther = points.find(p => p.of != null)?.of, latest = peers.year === grid.ytd ? columnHead(co, peers.year) : t('за {y} год', { y: grid.short[peers.year] });
  const S = points.map(p => ({ ...p, l: t(nameOf(bank, p.k)) }));
  const W = Math.min(640, cw), H = W < 520 ? 380 : 440, P = W < 520 ? 22 : 40, PT = 30, PB = 62, cl = v => Math.max(3, Math.min(97, v));
  const X = v => P + cl(v) / 100 * (W - 2 * P), Y = v => H - PB - cl(v) / 100 * (H - PT - PB);
  const raw = S.map(s => ({ ...s, x: X(s.self), y: Y(s.peer) })), pts = [];
  raw.forEach(p => { const q = pts.find(o => Math.abs(o.x - p.x) < 9 && Math.abs(o.y - p.y) < 9); if (q) { q.l += ', ' + p.l; q.keep ||= p.k === 'yiea'; if (q.of !== p.of) q.of = null; q.tip += '\n' + tipOf(p); } else pts.push({ ...p, keep: p.k === 'yiea', tip: tipOf(p) }); });
  const NAR = W < 520, first = l => { const parts = l.split(', '); return parts.length > 1 ? [`${parts[0]} +${parts.length - 1}`] : []; };
  // On a phone points that share a place are named by the first of them; elsewhere only where all the names have no room.
  const texts = l => NAR && first(l).length ? first(l) : [l, ...first(l)];
  placeNames(pts.map(p => ({ x: p.x, y: p.y, texts: texts(p.l), keep: p.keep })), [P + 2, PT + 2, W - P - 2, H - PB - 2], x => nameWidth(x, NAME_FONT)).forEach((at, i) => { pts[i].at = at; });
  const Q = NAR ? [[t('Выправляется ↘'), W - P, H - PB + 18, 'end', '#a39ae6'], [t('Сильная сторона ↗'), W - P, PT - 10, 'end', 'var(--success)'], [t('↖ Лучше отрасли'), P, PT - 10, 'start', '#d6a35e'], [t('↙ Слабое место'), P, H - PB + 18, 'start', 'var(--danger)']]
    : [[t('Слабее отрасли, но выправляется ↘'), W - P, H - PB + 18, 'end', '#a39ae6'], [t('Сильная сторона ↗'), W - P, PT - 10, 'end', 'var(--success)'], [t('↖ Лучше отрасли, но хуже, чем раньше'), P, PT - 10, 'start', '#d6a35e'], [t('↙ Слабое место'), P, H - PB + 18, 'start', 'var(--danger)']];
  const col = p => p.peer >= 50 && p.self >= 50 ? 'var(--success)' : p.peer < 50 && p.self < 50 ? 'var(--danger)' : p.peer >= 50 ? '#d6a35e' : '#a39ae6';
  const groups = [['Сильные стороны', p => p.peer >= 50 && p.self >= 50, 'var(--success)'], ['Лучше отрасли, но слабеет', p => p.peer >= 50 && p.self < 50, '#d6a35e'], ['Отстаёт, но выправляется', p => p.peer < 50 && p.self >= 50, '#a39ae6'], ['Слабые места', p => p.peer < 50 && p.self < 50, 'var(--danger)']];
  return <div className="card box" ref={ref} data-testid="quad-card"><div className="hrow"><div><h3>{t('Матрица: к себе × к отрасли')}</h3><p className="sub">{t('Каждая точка — один показатель. Чем правее, тем он лучше, чем обычно бывал у компании. Чем выше, тем он лучше, чем у {who}', { who: t(poolName) })}</p>
    {points.length > 0 && <p className="sub" data-testid="quad-count">{t('Здесь те же показатели, что и в списках выше: всего {n}, сильнее — {a}, слабее — {b}', { n: points.length, a: pool.good.length, b: pool.bad.length })}</p>}</div></div>
    {!pts.length ? <p className="placeholder">{t('Для матрицы нужно хотя бы три года отчётности и две компании для сравнения.')}</p> : <div className="qwrap">
      <svg className="quad" width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={t('Матрица показателей: {a} сильных сторон, {b} слабых мест', { a: raw.filter(groups[0][1]).length, b: raw.filter(groups[3][1]).length })}>
        <rect x={X(50)} y={PT} width={W - P - X(50)} height={Y(50) - PT} fill="color-mix(in srgb,var(--success) 7%,transparent)" />
        <rect x={P} y={Y(50)} width={X(50) - P} height={H - PB - Y(50)} fill="color-mix(in srgb,var(--danger) 7%,transparent)" />
        <rect x={P} y={PT} width={W - 2 * P} height={H - PT - PB} fill="none" stroke="var(--border)" />
        <line x1={X(50)} x2={X(50)} y1={PT} y2={H - PB} stroke="var(--border-hover)" strokeDasharray="4 4" /><line x1={P} x2={W - P} y1={Y(50)} y2={Y(50)} stroke="var(--border-hover)" strokeDasharray="4 4" />
        {Q.map(([q, x, y, a, c]) => <text key={q} x={x} y={y} textAnchor={a} style={{ font: '600 12px Inter,sans-serif', fill: c, opacity: .85 }}>{q}</text>)}
        <text x={W / 2} y={H - 10} textAnchor="middle" className="ax">{t('← хуже своей истории · лучше своей истории →')}</text>
        <text transform={`translate(14 ${(PT + H - PB) / 2}) rotate(-90)`} textAnchor="middle" className="ax">{t('← хуже отрасли · лучше отрасли →')}</text>
        {pts.map(p => <g key={p.k} className="qp" data-of={p.of != null ? grid.short[p.of] : undefined}><title>{p.of != null ? `${p.tip} · ${inYear(grid, p.of)}` : p.tip}</title><circle cx={p.x} cy={p.y} r={p.of != null ? 5 : 6} fill={p.of != null ? 'var(--panel)' : col(p)} stroke={p.of != null ? col(p) : 'var(--panel)'} strokeWidth={p.of != null ? 3 : 2} />
          {p.at && p.at.dy !== 0 && <line x1={p.x} y1={p.y} x2={p.x + p.at.side * 9} y2={p.y + p.at.dy - 3} stroke="var(--border-hover)" />}
          {p.at && <text x={p.x + p.at.side * 10} y={p.y + p.at.dy + 4} textAnchor={p.at.side > 0 ? 'start' : 'end'} style={{ font: NAME_FONT, fill: 'var(--text)' }}>{p.at.text}</text>}</g>)}
      </svg>
      <div className="qsum">{groups.map(([n, f, c]) => <div key={n} style={{ '--qc': c }}><b>{t(n)} · {raw.filter(f).length}</b><span>{raw.filter(f).map(p => p.of != null ? `${p.l} (${grid.short[p.of]})` : p.l).join(', ') || '—'}</span></div>)}</div></div>}
    {points.some(p => p.k === 'yiea') && <p className="smallnote" style={{ marginTop: 8 }} data-testid="quad-income">{t('«Процентные доходы» — сколько банк получил с каждых 100 сум процентных активов за год, «Непроц. доходы» — доля остальных доходов в операционном доходе.')}</p>}
    {off.length > 0 && <div className="qoff" data-testid="quad-off"><b>{t('Нет в матрице: {n}', { n: off.reduce((n, [, names]) => n + names.length, 0) })}</b><ul>{off.map(([why, names]) => <li key={why}>{names.map(({ k, name, place }, i) => <React.Fragment key={k}>{i > 0 && ', '}<b>{name}</b>{place && ` (${place})`}</React.Fragment>)}: {lowered(why)}</li>)}</ul></div>}
    {peers.entry.of != null ? points.length > 0 && <p className="smallnote" style={{ marginTop: 8 }} data-testid="quad-note">{[ofOther != null && t('Точки-кольца — за {y} год: и у компании, и у тех, с кем её сравнивают, потому что за 12 месяцев их не посчитать.', { y: grid.short[ofOther] }), points.some(p => p.of == null && !p.today) && t('Остальные точки — {d}.', { d: latest }), valued].filter(Boolean).join(' ')}</p>
      : <p className="smallnote" style={{ marginTop: 8 }}>{[(dated || !points.length) && t('«К себе»: последнее значение ({a}) сравнивается с прошлыми годами компании. «К отрасли»: сравнение по отчётности за {b}.', { a: isFallback(co, dated?.last) ? columnHead(co, dated.last) : metricPeriod(co, dated ? dated.last : ctx.sel), b: metricPeriod(co, peers.year) }), valued].filter(Boolean).join(' ')}</p>}</div>;
}

function Chord({ ctx, chord, poolName, cfg }) {
  const { grid, peers } = ctx, mode = ctx.ui.ch, bank = ctx.kind === 'bank';
  const [hover, setHover] = React.useState(null);
  const byPeers = mode !== 'years', N = chord.members.length, s = chord.self ?? -1, metrics = peers.coef?.chord ?? (bank ? 14 : 10);
  const lab = i => byPeers ? ctx.names[chord.members[i]] || chord.members[i] : metricAxis(ctx.co, chord.members[i]), short = x => x.length > 18 ? x.slice(0, 17) + '…' : x;
  const head = <div className="hrow"><div><h3>{t('Круговая матрица: с кем выигрывает, с кем проигрывает')}</h3><p className="sub">{byPeers
    ? t('{name} против {n} ближайших по {size} {who}', { name: ctx.name, n: Math.max(0, N - 1), size: t(cfg.sizeWord), who: t(bank ? 'банков' : poolName === 'аналогов отрасли' ? 'компаний отрасли' : poolName === 'всех предприятий' ? 'предприятий' : poolName) })
    : t('{p} против прошлых лет компании', { p: N ? lab(s) : '' })} · {t('счёт по {n} показателям', { n: metrics })}</p></div><span className="sp" />
    <Seg label={t('Режим')} value={mode} onChange={ch => ctx.setUi({ ch, chSel: null })} options={[['peers', t('С аналогами')], ['years', t('По годам')]]} /></div>;
  // «за {p}» takes the year alone: the period of a company without twelve months reads «за 2025 год» by itself.
  const during = isFallback(ctx.co, peers.year) && ctx.co.twelve.base ? String(ctx.co.twelve.base.year) : metricPeriod(ctx.co, peers.year);
  if (N < 2 || s < 0) return <div className="card box">{head}<p className="placeholder">{t('Сравнивать не с кем:')} {chord.reason === 'years' ? t('нужно хотя бы два года с полной отчётностью') : chord.reason === 'no_peers' ? t('нет аналогов с полной отчётностью за {p}', { p: during }) : t(isTwelve(ctx.co, peers.year) ? 'у компании не хватает отчётности за {p}' : 'у компании нет полной годовой отчётности за {p}', { p: during })}.</p></div>;
  if (!chord.matched) return <div className="card box">{head}<p className="placeholder">{t('Сравнивать не по чему: ни один показатель нельзя сопоставить.')}</p></div>;
  const R = chord.rivals, W = chord.wins;
  const chSel = ctx.ui.chSel != null && R.find(r => r.b === ctx.ui.chSel) ? ctx.ui.chSel : R[0]?.b ?? null;
  const M = chord.members.map(() => chord.members.map(() => 0)); R.forEach(r => { M[s][r.b] = r.w.length; M[r.b][s] = r.l.length; });
  const tot = M.flat().reduce((a, v) => a + v, 0) || 1, pad = 0.05, span = 2 * Math.PI - pad * N, Rr = 150, R2 = 166, cx = 230, cy = 210;
  let ang = -Math.PI / 2;
  const groups = M.map((row, a) => { const g = { a, s: ang, subs: {} }; row.forEach((v, b) => { const w = v / tot * span; g.subs[b] = [ang, ang + w]; ang += w; }); if (g.s === ang) ang += 0.04; g.e = ang; ang += pad; return g; });
  const pt = (r, a) => `${(cx + r * Math.cos(a)).toFixed(1)} ${(cy + r * Math.sin(a)).toFixed(1)}`, arc = (r, a0, a1) => `A ${r} ${r} 0 ${a1 - a0 > Math.PI ? 1 : 0} 1 ${pt(r, a1)}`;
  const oc = r => r.w.length > r.l.length ? 'var(--success)' : r.w.length < r.l.length ? 'var(--danger)' : '#9aa3b5';
  const pick = b => ctx.setUi({ chSel: b });
  const S = R.find(r => r.b === chSel);
  const fv = (k, v) => { const u = unitOf(bank, k); return u === '%' ? nf(v, 1) + '%' : u === 'п.п.' ? `${nf(v, 1)} ${t('п.п.')}` : nf(v, 2) + '×'; };
  const item = x => <li key={x.k}><span>{t(nameOf(bank, x.k))}</span><b>{fv(x.k, x.a)}</b><em>vs</em><i>{fv(x.k, x.b)}</i></li>;
  const compared = S ? S.w.length + S.l.length + S.eq.length : 0;
  return <div className="card box">{head}
    <div className="chw"><div><svg className="chord" viewBox="-80 -6 620 432" role="img" aria-label={t('Круговая матрица: {a} против {n} соперников', { a: lab(s), n: N - 1 })} style={{ maxWidth: 560 }}>
      {R.map(r => { const [a0, a1] = groups[s].subs[r.b], [b0, b1] = groups[r.b].subs[s]; if (a0 === a1 && b0 === b1) return null;
        return <path key={r.b} className={`rib ${r.b === chSel ? 'sel' : ''} ${hover != null && hover !== r.b ? 'dim' : ''}`} d={`M ${pt(Rr, a0)} ${arc(Rr, a0, a1)} Q ${cx} ${cy} ${pt(Rr, b0)} ${arc(Rr, b0, b1)} Q ${cx} ${cy} ${pt(Rr, a0)} Z`} fill={oc(r)}><title>{t('{a} лучше по {x}, {b} лучше по {y}', { a: lab(s), x: r.w.length, b: lab(r.b), y: r.l.length })}</title></path>; })}
      {groups.map(g => { const mid = (g.s + g.e) / 2, lx = cx + (R2 + 12) * Math.cos(mid), ly = cy + (R2 + 12) * Math.sin(mid), me = g.a === s, sel = g.a === chSel;
        return <g key={g.a} className="grpc" onClick={me ? undefined : () => pick(g.a)} onMouseEnter={me ? undefined : () => setHover(g.a)} onMouseLeave={() => setHover(null)} style={me ? undefined : { cursor: 'pointer' }}>
          <path d={`M ${pt(R2, g.s)} ${arc(R2, g.s, g.e)} L ${pt(Rr + 3, g.e)} A ${Rr + 3} ${Rr + 3} 0 ${g.e - g.s > Math.PI ? 1 : 0} 0 ${pt(Rr + 3, g.s)} Z`} fill={me ? 'var(--accent)' : sel ? '#c7cbd6' : '#5c6070'} />
          <text x={lx.toFixed(1)} y={(ly + 4).toFixed(1)} textAnchor={Math.cos(mid) > 0.15 ? 'start' : Math.cos(mid) < -0.15 ? 'end' : 'middle'} style={{ font: `${me || sel ? 700 : 500} 11px Inter,sans-serif`, fill: me || sel ? 'var(--text)' : 'var(--text-secondary)' }}>{short(lab(g.a))}</text></g>; })}
    </svg>
      <div className="mleg" style={{ justifyContent: 'center' }}><span><i style={{ width: 14, height: 10, borderRadius: 3, background: 'var(--success)' }} />{byPeers ? t('компания лучше') : t('этот период лучше')}</span><span><i style={{ width: 14, height: 10, borderRadius: 3, background: 'var(--danger)' }} />{byPeers ? t('соперник лучше') : t('тот год лучше')}</span><span><i style={{ width: 14, height: 10, borderRadius: 3, background: '#9aa3b5' }} />{t('ничья')}</span></div>
      <p className="smallnote" style={{ textAlign: 'center', marginTop: 6 }}>{t('Чем шире лента у дуги, тем больше показателей, в которых эта сторона лучше.')}{byPeers && peers.entry.of != null && ` ${t('Показатели прибыли здесь у всех за {y} год.', { y: grid.short[peers.entry.of] })}`}</p></div>
      <div className="chs"><p className="smallnote" style={{ margin: '0 0 8px' }}>{byPeers ? t('Нажмите на соперника, чтобы увидеть, в чём компания лучше и в чём хуже') : t('Нажмите на год, чтобы увидеть, в чём {p} лучше и в чём хуже', { p: lab(s) })}</p>
        <div className="chr chr-h"><span>{byPeers ? t('Соперник') : t('Год')}</span><em>{short(lab(s))}</em>{chSel != null && <em>{short(lab(chSel))}</em>}</div>
        {R.map(r => { const sc = (w, l) => <em className={w > l ? 'up' : w < l ? 'dn' : ''}>{w} : {l}</em>;
          return <button key={r.b} type="button" className={`chr ${r.b === chSel ? 'on' : ''}`} aria-pressed={r.b === chSel} onClick={() => pick(r.b)} onMouseEnter={() => setHover(r.b)} onMouseLeave={() => setHover(null)}>
            <span>{byPeers ? <><b>{lab(r.b)}</b> <small className="mono">{chord.members[r.b]}</small></> : <b>{lab(r.b)}</b>}</span>{sc(r.w.length, r.l.length)}{chSel != null && (r.b !== chSel ? sc(W[chSel][r.b], W[r.b][chSel]) : <em className="muted" title={t('Это выбранный соперник')}>{t('выбран')}</em>)}</button>; })}
        {S && <div className="chd"><div className="chd-h"><b>{lab(s)}</b> {t('против')} <b>{lab(S.b)}</b><span style={{ color: oc(S) }}>{S.w.length} : {S.l.length}</span></div>
          <p className="smallnote">{t('Сравнили {a} из {b} показателей', { a: compared, b: metrics })}{metrics - compared ? t(', по остальным у одной из сторон нет данных') : ''}. {byPeers ? t('Слева значение компании, справа — соперника.') : t('Слева значение за {a}, справа — за {b}.', { a: lab(s), b: lab(S.b) })}</p>
          <div className="chd-c"><div><h5 style={{ color: 'var(--success)' }}>{t('{a} лучше', { a: short(lab(s)) })} · {S.w.length}</h5><ul>{S.w.length ? S.w.map(item) : <li className="muted">—</li>}</ul></div><div><h5 style={{ color: 'var(--danger)' }}>{t('{a} лучше', { a: short(lab(S.b)) })} · {S.l.length}</h5><ul>{S.l.length ? S.l.map(item) : <li className="muted">—</li>}</ul></div></div>
          <div className="chd-s"><h5>{t('В чём каждый сильнее всей группы')}</h5><div className="chd-c">{[s, S.b].map(i => { const zz = chord.strong[i]; return <div key={i}><b className="chd-n">{short(lab(i))}</b>
            {zz.top.length ? zz.top.slice(0, 5).map(x => <span key={x.k} className="chip up">{t(nameOf(bank, x.k))} <small>{t('лучше {a} из {b}', { a: x.better, b: x.of })}</small></span>) : <span className="chip">{t('явных сильных сторон нет')}</span>}
            {zz.low.slice(0, 3).map(x => <span key={x.k} className="chip dn">{t(nameOf(bank, x.k))} <small>{t('хуже {a} из {b}', { a: x.worse, b: x.of })}</small></span>)}</div>; })}</div></div></div>}
      </div></div></div>;
}

const rvs = (v, k) => v == null ? '—' : (k === 'pe' || k === 'pb') && v >= 100 ? '>100' : nfMax(v, 2);

export function PeersTab({ ctx }) {
  if (!ctx.peers) return <div className="tabc"><PeersPending ctx={ctx} /></div>;
  const { co, grid, peers } = ctx, ui = ctx.ui.rv, PI = peers.year, at = peers.at;
  const rowOf = x => ({ t: x, ...at[x] });
  if (!at[co.ticker] || !peers.entry.peers) return <div className="tabc"><EmptyCard title={t('За {p} не хватает данных для сравнения', { p: grid.short[PI] })}>{t('Выберите другой год.')}</EmptyCard></div>;
  const [sets, views] = peerViews(RVSETS, peers.coef), view = sets[ui.view] ? ui.view : 'fin';
  const group = groupOf(peers, ui.own), { own } = group, stats = peers.entry.peers[group.name] || peers.entry.peers.all;
  const me = rowOf(co.ticker), others = group.list.map(rowOf);
  const missing = t('В отчёте нет нужных строк или баланс не сходится');
  const card = ([k, l, txt, u]) => { const c = stats.cards[k], own = me.marks?.[k] ? peerCell(me, k, v => rvs(v, k) + u) : null;
    if (own) return <div key={k} className="card"><span>{l}</span><b>{own.words || own.text}{stats.med[k] != null && <small>{t('медиана')} {rvs(stats.med[k], k)}</small>}</b><p title={own.title}>{own.note || own.title}</p></div>;
    if (!c) return <div key={k} className="card na"><span>{l}</span><b>—</b><p>{t('Нет данных:')} {k === 'pe' || k === 'pb' ? (peers.live != null && PI !== peers.live ? t('цена есть только за {p}', { p: grid.short[peers.live] }) : t(PRICES[peers.prices] || 'у акции нет свежей цены')) : metricCell(co, k, PI, u).why || t('не хватает отчётности')}</p></div>;
    if (c.p == null) return <div key={k} className="card na"><span>{l}</span><b>{rvs(c.v, k)}{u}</b><p>{noUsual(group)}</p></div>;
    return <div key={k} className="card"><span>{l}</span><b>{rvs(c.v, k)}{u}<small>{t('медиана')} {rvs(c.med, k)}</small></b><div className="pbar"><u /><i style={{ left: `${Math.max(2, Math.min(98, c.p))}%` }} /></div><p>{t(txt, { n: share(c.p) })}</p></div>; };
  // Beside twelve months: the sums and EBITDA are of these, growth of the last full year.
  const HINT = { rev: 'Выручка за 12 месяцев, в выбранных единицах', np: 'Чистая прибыль за 12 месяцев, в выбранных единицах', ebitda: 'Операционная прибыль плюс износ и амортизация за 12 месяцев, в выбранных единицах. Износ взят как прирост накопленного износа в балансе за эти месяцы — это оценка', em: 'EBITDA к выручке за 12 месяцев', eq: 'Собственный капитал на дату отчёта, в выбранных единицах', as: 'Всего активов на дату отчёта, в выбранных единицах' };
  const cols = sets[view].map(([k, l, h]) => { const y = wholeYear(co, k, PI); return isTwelve(co, PI) ? [k, y ? `${t(l)} · ${y}` : l, HINT[k] || h] : [k, l, h]; }), s = ui.sort;
  const rows = others.slice().sort((a, b) => { const x = a[s], y = b[s]; if (x == null) return 1; if (y == null) return -1; return (x - y) * ui.dir; });
  const cellV = (k, v) => v == null ? '—' : MONEY_KEYS.includes(k) ? ctx.f(v) : COEF[k] ? coefText(k, v, ctx.unit) : rvs(v, k);
  const tr = (r, cls) => <tr key={r.t} className={cls || 'click'} onClick={cls ? undefined : () => ctx.openIssuer(r.t)}><td><b>{ctx.names[r.t] || r.t}</b><small>{r.t} · {ctx.sectorOf(r.t)}</small></td>{cols.map(([k]) => <PeerCell key={k} row={r} k={k} format={v => cellV(k, v)} missing={['pe', 'pb', 'dy', 'ps', 'eve'].includes(k) ? t('Нет свежей цены или данных') : missing} />)}</tr>;
  const sort = k => ctx.setUi({ rv: { ...ui, sort: k, dir: ui.sort === k ? -ui.dir : -1 } });
  const shown = ui.more ? rows : rows.slice(0, 12);
  // The full year whose EBITDA stands, named, where the twelve months give none.
  const older = [me, ...rows].map(r => r.marks?.ebitda?.year || r.marks?.em?.year).find(Boolean);
  const subtitle = `${others.length} ${tn(others.length, 'компания', 'компании', 'компаний')} · ${own ? groupName(ctx, group) : t('все предприятия')} · ${t('НСБУ')} · ${metricPeriod(co, PI)}${PI !== ctx.sel ? ` (${t(isTwelve(co, ctx.sel) ? '12 месяцев по отчёту за {p} собрать нельзя' : 'за {p} у аналогов нет отчёта о прибылях', { p: grid.short[ctx.sel] })})` : ''}${cols.some(([k]) => MONEY_KEYS.includes(k)) ? ` · ${t('суммы в {u}', { u: ctx.UC })}` : ''}`;
  return <div className="tabc"><div className="pos">{[['roe', 'ROE', 'рентабельность выше, чем у {n} аналогов', '%'], ['pe', 'P/E', 'дороже по прибыли, чем {n} аналогов', ''], ['pb', 'P/B', 'дороже по капиталу, чем {n} аналогов', ''], ['de', t('Долг / капитал'), 'больше долга, чем у {n} аналогов', '']].filter(([k]) => k in stats.cards).map(card)}</div>
    <div className="card box"><div className="hrow"><div><h3>{t('Сравнение с аналогами')}</h3><p className="sub">{subtitle}</p></div><span className="sp" />
      <GroupSeg ctx={ctx} group={group} label={t('Группа')} onChange={v => ctx.setUi({ rv: { ...ui, own: v } })} />
      <Seg label={t('Набор показателей')} value={view} onChange={to => ctx.setUi({ rv: { ...ui, view: to, sort: sets[to][0][0], dir: -1 } })} options={views} />
      {!(view === 'mkt' && peers.live != null && PI !== peers.live) && <ExcelButton name={`${co.ticker}-peers-${view}-${paramFromKey(grid.keys[PI])}`} sheet={() => peerSheet({ ctx, title: t('Сравнение с аналогами'), view: views.find(([v]) => v === view)[1], subtitle, first: t('Компания'), cols, me, others: rows, median: [t('Медиана группы'), stats.med],
        digits: () => 2, notes: view === 'fin' ? [t('EBITDA — оценка: операционная прибыль плюс прирост накопленного износа и амортизации в балансе.'), ...(older ? [t('«за {y} год» — EBITDA за 12 месяцев посчитать нельзя, взята цифра за {y} год; в медиане она не участвует.', { y: older })] : [])] : view === 'mkt' ? [t('P/E, P/B, дивидендная доходность и другие рыночные показатели считаются по сегодняшней цене акции.')] : [] })} />}</div>
      {view === 'mkt' && peers.live != null && PI !== peers.live ? <PastMarket ctx={ctx} /> : <><div className="tbl"><table className="rvt" data-own-export><thead><tr><th>{t('Компания')}</th>{cols.map(([k, l, h]) => <th key={k} className={s === k ? 'on' : ''} title={t(h)} aria-sort={s === k ? (ui.dir < 0 ? 'descending' : 'ascending') : undefined}><button type="button" className="thb" onClick={() => sort(k)}>{t(l)}{s === k && <span className="ar">{ui.dir < 0 ? '↓' : '↑'}</span>}</button></th>)}</tr></thead>
        <tbody>{tr(me, 'me')}<tr className="med"><td>{t('Медиана группы')}{!group.enough && <small>{noUsual(group)}</small>}</td>{cols.map(([k]) => <td key={k}>{stats.med[k] == null && group.enough ? <small>{noUsual(group)}</small> : cellV(k, stats.med[k])}</td>)}</tr>{shown.map(r => tr(r, ''))}</tbody></table></div>
      {rows.length > 12 && <button type="button" className="btn" style={{ marginTop: 10 }} onClick={() => ctx.setUi({ rv: { ...ui, more: !ui.more } })}>{ui.more ? t('Свернуть') : t('Показать все {n}', { n: rows.length })}</button>}
      <p className="smallnote" style={{ marginTop: 10 }}>{view === 'fin' ? isTwelve(co, PI) ? `${t('EBITDA посчитана за те же 12 месяцев, что и выручка: операционная прибыль плюс прирост накопленного износа и амортизации в балансе, то есть это оценка.')} ${older ? t('Если за 12 месяцев её посчитать нельзя (например, были списания), показана цифра за {y} год с пометкой, в медиане она не участвует.', { y: older }) : t('Если за 12 месяцев её посчитать нельзя (например, были списания), стоит «—».')} ` : t('EBITDA посчитана как операционная прибыль плюс прирост накопленного износа и амортизации в балансе, то есть это оценка. Если износ за год посчитать нельзя (например, были списания), стоит «—».') + ' ' : (view === 'mkt' ? t('«—» значит, что нет свежей цены или данных, «>100» — что прибыль очень мала относительно цены.') : ofOneType(view) ? t('Здесь только компании того же вида: у остальных эти показатели считаются по другим строкам. Медиана — от трёх компаний.') : t('«—» значит, что в отчёте нет нужных строк или для этого вида компаний показатель не считается.')) + ' '}{t('При наведении на заголовок видно, что значит показатель.')}</p></>}</div></div>;
}
