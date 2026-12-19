/** «Коэффициенты» (both kinds) and «Аналоги» of an industrial issuer. */
import { roundedDisplayValue } from '../../../lib/format.js';
import React from 'react';
import { useWidth } from './charts.jsx';
import { CsvButton, EmptyCard, Seg } from './common.jsx';
import { PeersPending } from './BankTabs.jsx';
import { fmtRatio } from './IndustryTabs.jsx';
import { BMX, BSM, MX, RVSETS, SM, axisLabel, history, median, nf, plural, scores } from './model.js';

const kindCfg = bank => bank ? { MX: BMX, SM: BSM, size: 'as', sizeWord: 'активам' } : { MX, SM, size: 'rev', sizeWord: 'выручке' };

/** The comparison pool: the sector when it has at least two other issuers and is chosen; banks compare with every bank. */
export function ratioPool(ctx) {
  const bank = ctx.kind === 'bank', p = ctx.peers, own = (ctx.ui.mx.own || bank) && p.same.length >= 2;
  return { own, pool: own ? p.same : p.all, poolName: bank ? 'других банков' : own ? 'аналогов отрасли' : 'всех предприятий' };
}

export function RatioTab({ ctx }) {
  if (!ctx.peers) return <div className="tabc"><PeersPending ctx={ctx} /></div>;
  const { co, grid, sel, peers } = ctx, bank = ctx.kind === 'bank', cfg = kindCfg(bank), Hs = history(co), me = peers.at[co.ticker] || {};
  const { own, pool, poolName } = ratioPool(ctx);
  const ys = grid.all.filter(i => Object.entries(Hs[i]).some(([k, v]) => v != null && !['A', 'NL', 'DEP', 'E', 'NP', 'as', 'rev', 'np', 'eq'].includes(k)));
  const good = [], bad = [];
  const rows = cfg.MX.map(([gname, list]) => [gname, list.map(([k, l, u, dir, hint]) => {
    const market = ['pe', 'pb', 'dy'].includes(k), hv = ys.map(i => market ? null : Hs[i][k]);
    const vals = hv.filter(v => v != null), med = median(vals), spanV = vals.length ? Math.max(...vals) - Math.min(...vals) || 1 : 1;
    const lastI = [...ys].reverse().find(i => i <= sel && hv[ys.indexOf(i)] != null), lastV = lastI != null ? Hs[lastI][k] : null;
    const prev = ys.filter(i => i < lastI && i !== grid.ytd).slice(-3).map(i => Hs[i][k]).filter(v => v != null);
    let trend = null;
    if (!market && lastV != null && prev.length) { const a = prev.reduce((s, v) => s + v, 0) / prev.length, dlt = (lastV - a) * dir, th = Math.abs(a) * .1 + (u === '%' ? 1 : .05); trend = dlt > th ? 'up' : dlt < -th ? 'dn' : 'eq'; }
    const mv = me[k], pv = pool.map(x => peers.at[x]?.[k]).filter(v => v != null), pmed = median(pv);
    let pp = null;
    if (mv != null && pv.length >= 2) {
      const below = pv.filter(v => v < mv).length / pv.length * 100, gd = dir > 0 ? below : 100 - below;
      const word = market && k !== 'dy' ? (gd >= 50 ? 'дешевле' : 'дороже') : (gd >= 50 ? 'лучше' : 'хуже'), n = roundedDisplayValue(gd >= 50 ? gd : 100 - gd);
      if (gd >= 70) good.push([l, n, word]); if (gd <= 30) bad.push([l, n, word]);
      pp = { gd, word, n, c: gd >= 65 ? 'var(--success)' : gd <= 35 ? 'var(--danger)' : 'var(--text-secondary)' };
    }
    return { k, l, u, dir, hint, market, hv, med, spanV, trend, mv, pmed, pp };
  })]);
  const who = bank ? 'банков' : 'аналогов';
  const swList = (list, none) => list.length ? list.sort((a, b) => b[1] - a[1]).slice(0, 4).map(([l, n, w]) => <p key={l}><b>{l}</b> — {w}, чем у {n}% {who}</p>) : <p>{none}</p>;
  return <div className="tabc">
    <div className="sw"><div className="card" style={{ '--sc': 'var(--success)' }}><h4>{bank ? 'Сильнее других банков' : 'Сильнее отрасли'}</h4>{swList(good, 'Явных преимуществ нет')}</div>
      <div className="card" style={{ '--sc': 'var(--danger)' }}><h4>{bank ? 'Слабее других банков' : 'Слабее отрасли'}</h4>{swList(bad, 'Явных отставаний нет')}</div></div>
    <Quad ctx={ctx} pool={pool} poolName={poolName} cfg={cfg} />
    <Chord ctx={ctx} pool={pool} poolName={poolName} cfg={cfg} />
    <div className="card box"><div className="hrow"><div><h3>Тепловая карта показателей</h3><p className="sub">Слева компания по годам, справа её место среди {pool.length} {bank ? plural(pool.length, 'банка', 'банков', 'банков') : plural(pool.length, 'аналога', 'аналогов', 'аналогов')} по {grid.short[peers.year]} году</p></div><span className="sp" />
      <Seg label="Группа сравнения" value={own} onChange={v => ctx.setUi({ mx: { own: v } })} options={[[true, `${bank ? 'Банки' : ctx.sectorName} · ${peers.same.length}`, { disabled: peers.same.length < 2, title: peers.same.length < 2 ? `В отрасли «${ctx.sectorName}» меньше трёх компаний` : undefined }], ...(bank ? [] : [[false, `Все предприятия · ${peers.all.length}`]])]} /></div>
      {!own && !bank && peers.same.length < 2 && <p className="smallnote" style={{ marginTop: 8 }}>В отрасли «{ctx.sectorName}» на бирже {peers.same.length ? 'всего одна компания' : 'нет других компаний'} с отчётностью, поэтому сравниваем со всеми предприятиями.</p>}
      <div className="tbl"><table className="mx" data-own-export><thead><tr className="g"><th /><th className="sep" colSpan={ys.length + 1}>Относительно себя</th><th className="sep" colSpan={2}>Относительно {bank ? 'других банков' : own ? 'отрасли' : 'всех предприятий'}</th></tr>
        <tr><th>Показатель</th>{ys.map((i, j) => <th key={i} className={j === 0 ? 'sep' : ''}>{axisLabel(grid, i)}</th>)}<th title="Последнее значение против среднего за 3 прошлых года">Тренд</th><th className="sep">Медиана</th><th>Компания</th></tr></thead>
        <tbody>{rows.map(([gname, list]) => <React.Fragment key={gname}><tr className="grp"><td colSpan={ys.length + 4}>{gname}</td></tr>
          {list.map((r, ri) => <tr key={r.k}><td>{r.l}<small>{r.hint}</small></td>
            {r.market ? (r.k === 'pe' && <td className="sep muted" rowSpan={3} colSpan={ys.length + 1} style={{ font: '400 12.5px Inter,sans-serif' }}>Рыночные показатели считаются по сегодняшней цене, поэтому истории по годам нет</td>) : <>
              {ys.map((i, j) => { const v = r.hv[j]; if (v == null) return <td key={i} className={`c na${j === 0 ? ' sep' : ''}`}><div>—</div></td>;
                const z = Math.max(-1, Math.min(1, (v - r.med) / r.spanV * 2 * r.dir)), c = z >= 0 ? 'var(--success)' : 'var(--danger)';
                return <td key={i} className={`c${j === 0 ? ' sep' : ''}${i === sel ? ' last' : ''}`} title={`${grid.short[i]}: ${fmtRatio(v, r.u)}${r.u === '%' ? '%' : ''} · обычно ${fmtRatio(r.med, r.u)}`}><div style={{ '--hb': `color-mix(in srgb,${c} ${roundedDisplayValue(Math.abs(z) * 42)}%,transparent)` }}>{fmtRatio(v, r.u)}</div></td>; })}
              <td className="tr">{r.trend === 'up' ? <span style={{ color: 'var(--success)' }} title="лучше среднего за прошлые 3 года">▲</span> : r.trend === 'dn' ? <span style={{ color: 'var(--danger)' }} title="хуже среднего за прошлые 3 года">▼</span> : r.trend === 'eq' ? <span className="muted" title="примерно как обычно">●</span> : null}</td></>}
            <td className="md sep">{r.pmed == null ? '—' : fmtRatio(r.pmed, r.u, r.k)}</td>
            {r.pp ? <td className="pp" style={{ '--pc': r.pp.c }}><div className="pt"><span>{fmtRatio(r.mv, r.u, r.k)}{r.u === '%' ? '%' : r.u}</span><b>{r.pp.word}, чем у {r.pp.n}%</b></div><div className="pb"><u /><i style={{ left: `${Math.max(3, Math.min(97, r.pp.gd))}%` }} /></div></td>
              : <td className="pp muted">{r.market && r.mv == null && (r.k === 'pe' || r.k === 'pb') ? 'нет свежей цены' : 'нет данных'}</td>}
          </tr>)}</React.Fragment>)}</tbody></table></div>
      <div className="mxleg"><span><i style={{ background: 'linear-gradient(90deg,color-mix(in srgb,var(--danger) 42%,transparent),transparent,color-mix(in srgb,var(--success) 42%,transparent))' }} />по годам: хуже / лучше обычного для самой компании</span><span>▲▼ последнее значение против среднего за 3 года</span>{grid.ytd >= 0 && <span>{axisLabel(grid, grid.ytd)}: {bank ? 'доходности, стоимость риска, ROE и ROA' : 'ROE, ROA и оборачиваемость'} пересчитаны на год</span>}</div>
    </div>
  </div>;
}

const tipOf = p => `${p.l}: ${nf(p.lv, 2)} · лучше, чем в ${roundedDisplayValue(p.self)}% прошлых лет · лучше, чем у ${roundedDisplayValue(p.peer)}% аналогов`;

function Quad({ ctx, pool, poolName, cfg }) {
  const [ref, cw] = useWidth(640);
  const S = scores(ctx.co, ctx.sel, ctx.peers.at, pool, cfg.SM).filter(s => s.self != null && s.peer != null);
  const W = Math.min(700, cw), H = W < 520 ? 380 : 440, P = W < 520 ? 22 : 40, PT = 30, PB = 62, cl = v => Math.max(3, Math.min(97, v));
  const X = v => P + cl(v) / 100 * (W - 2 * P), Y = v => H - PB - cl(v) / 100 * (H - PT - PB);
  const raw = S.map(s => ({ ...s, x: X(s.self), y: Y(s.peer) })), pts = [];
  raw.forEach(p => { const q = pts.find(o => Math.abs(o.x - p.x) < 9 && Math.abs(o.y - p.y) < 9); if (q) { q.l += ', ' + p.l; q.tip += '\n' + tipOf(p); } else pts.push({ ...p, tip: tipOf(p) }); });
  const NAR = W < 520;
  if (NAR) pts.forEach(p => { const parts = p.l.split(', '); if (parts.length > 1) p.l = parts[0] + ' +' + (parts.length - 1); });
  pts.sort((a, b) => a.y - b.y);
  const boxes = pts.map(p => [p.x - 7, p.y - 7, p.x + 7, p.y + 7]);
  const hit = b => boxes.some(q => b[0] < q[2] && b[2] > q[0] && b[1] < q[3] && b[3] > q[1]) || b[0] < P + 2 || b[2] > W - P - 2 || b[1] < PT + 2 || b[3] > H - PB - 2;
  pts.forEach(p => { const w = p.l.length * 6.6 + 4; let best = null;
    for (const dy of [0, 14, -14, 28, -28, 42]) { for (const side of [1, -1]) { const x0 = side > 0 ? p.x + 10 : p.x - 10 - w, b = [x0, p.y + dy - 9, x0 + w, p.y + dy + 6]; if (!hit(b)) { best = { side, dy, b }; break; } } if (best) break; }
    if (!best) best = { side: p.x > W / 2 ? -1 : 1, dy: 0, b: [0, 0, 0, 0] };
    boxes.push(best.b); p.side = best.side; p.ly = p.y + best.dy; });
  const Q = NAR ? [['Выправляется ↘', W - P, H - PB + 18, 'end', '#a39ae6'], ['Сильная сторона ↗', W - P, PT - 10, 'end', 'var(--success)'], ['↖ Лучше отрасли', P, PT - 10, 'start', '#d6a35e'], ['↙ Слабое место', P, H - PB + 18, 'start', 'var(--danger)']]
    : [['Слабее отрасли, но выправляется ↘', W - P, H - PB + 18, 'end', '#a39ae6'], ['Сильная сторона ↗', W - P, PT - 10, 'end', 'var(--success)'], ['↖ Лучше отрасли, но хуже, чем раньше', P, PT - 10, 'start', '#d6a35e'], ['↙ Слабое место', P, H - PB + 18, 'start', 'var(--danger)']];
  const col = p => p.peer >= 50 && p.self >= 50 ? 'var(--success)' : p.peer < 50 && p.self < 50 ? 'var(--danger)' : p.peer >= 50 ? '#d6a35e' : '#a39ae6';
  const groups = [['Сильные стороны', p => p.peer >= 50 && p.self >= 50, 'var(--success)'], ['Лучше отрасли, но слабеет', p => p.peer >= 50 && p.self < 50, '#d6a35e'], ['Отстаёт, но выправляется', p => p.peer < 50 && p.self >= 50, '#a39ae6'], ['Слабые места', p => p.peer < 50 && p.self < 50, 'var(--danger)']];
  return <div className="card box" ref={ref}><div className="hrow"><div><h3>Матрица: к себе × к отрасли</h3><p className="sub">Каждая точка — один показатель. Чем правее, тем он лучше, чем обычно бывал у компании. Чем выше, тем он лучше, чем у {poolName}</p></div></div>
    {!pts.length ? <p className="placeholder">Для матрицы нужно хотя бы три года отчётности и две компании для сравнения.</p> : <div className="qwrap">
      <svg className="quad" width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Матрица показателей: ${raw.filter(groups[0][1]).length} сильных сторон, ${raw.filter(groups[3][1]).length} слабых мест`}>
        <rect x={X(50)} y={PT} width={W - P - X(50)} height={Y(50) - PT} fill="color-mix(in srgb,var(--success) 7%,transparent)" />
        <rect x={P} y={Y(50)} width={X(50) - P} height={H - PB - Y(50)} fill="color-mix(in srgb,var(--danger) 7%,transparent)" />
        <rect x={P} y={PT} width={W - 2 * P} height={H - PT - PB} fill="none" stroke="var(--border)" />
        <line x1={X(50)} x2={X(50)} y1={PT} y2={H - PB} stroke="var(--border-hover)" strokeDasharray="4 4" /><line x1={P} x2={W - P} y1={Y(50)} y2={Y(50)} stroke="var(--border-hover)" strokeDasharray="4 4" />
        {Q.map(([t, x, y, a, c]) => <text key={t} x={x} y={y} textAnchor={a} style={{ font: '600 11.5px Inter,sans-serif', fill: c, opacity: .85 }}>{t}</text>)}
        <text x={W / 2} y={H - 10} textAnchor="middle" className="ax">← хуже своей истории · лучше своей истории →</text>
        <text transform={`translate(14 ${(PT + H - PB) / 2}) rotate(-90)`} textAnchor="middle" className="ax">← хуже отрасли · лучше отрасли →</text>
        {pts.map(p => <g key={p.l} className="qp"><title>{p.tip}</title><circle cx={p.x} cy={p.y} r="6" fill={col(p)} stroke="var(--panel)" strokeWidth="2" />
          {Math.abs(p.ly - p.y) > 1 && <line x1={p.x} y1={p.y} x2={p.x + p.side * 9} y2={p.ly - 3} stroke="var(--border-hover)" />}
          <text x={p.x + p.side * 10} y={p.ly + 4} textAnchor={p.side > 0 ? 'start' : 'end'} style={{ font: '600 12px Inter,sans-serif', fill: 'var(--text)' }}>{p.l}</text></g>)}
      </svg>
      <div className="qsum">{groups.map(([n, f, c]) => <div key={n} style={{ '--qc': c }}><b>{n} · {raw.filter(f).length}</b><span>{raw.filter(f).map(p => p.l).join(', ') || '—'}</span></div>)}</div></div>}
    <p className="smallnote" style={{ marginTop: 8 }}>«К себе»: последнее значение ({ctx.grid.short[pts[0] ? pts[0].last : ctx.sel]}) сравнивается с прошлыми годами компании. «К отрасли»: сравнение по отчётности за {ctx.grid.short[ctx.peers.year]}.</p></div>;
}

const enoughSelf = (ctx, MS) => MS.filter(([k]) => ctx.peers.at[ctx.co.ticker]?.[k] != null).length * 2 >= MS.length;
function Chord({ ctx, pool, poolName, cfg }) {
  const { co, grid, peers } = ctx, mode = ctx.ui.ch, MS = cfg.SM.filter(m => m[0] !== 'er');
  const [hover, setHover] = React.useState(null);
  let C;
  if (mode === 'years') {
    const Hs = history(co), ys = grid.all.filter(i => i <= ctx.sel && MS.filter(([k]) => Hs[i][k] != null).length >= 6);
    C = { names: ys.map(i => axisLabel(grid, i)), self: ys.length - 1, vals: ys.map(i => MS.map(([k, , d]) => Hs[i][k] == null ? null : Hs[i][k] * d)) };
  } else {
    // A side is scored only on a full year: with fewer than half the
    // metrics every match is a 0:0 and the circle collapses to slivers.
    const z = cfg.size, enough = x => MS.filter(([k]) => peers.at[x]?.[k] != null).length * 2 >= MS.length;
    const base = enough(co.ticker) ? peers.at[co.ticker]?.[z] : null;
    const near = !(base > 0) ? [] : pool.filter(x => peers.at[x]?.[z] > 0 && enough(x)).sort((a, b) => Math.abs(Math.log(peers.at[a][z] / base)) - Math.abs(Math.log(peers.at[b][z] / base))).slice(0, 8);
    const ids = near.length ? [co.ticker, ...near] : [];
    C = { names: ids, ids, self: 0, vals: ids.map(x => MS.map(([k, , d]) => peers.at[x]?.[k] != null ? peers.at[x][k] * d : null)) };
  }
  const N = C.names.length, s = C.self;
  const head = <div className="hrow"><div><h3>Круговая матрица: с кем выигрывает, с кем проигрывает</h3><p className="sub">{C.ids ? `${ctx.name} против ${N - 1} ближайших по ${cfg.sizeWord} ${ctx.kind === 'bank' ? 'банков' : poolName === 'аналогов отрасли' ? 'компаний отрасли' : 'предприятий'}` : `${C.names[s] || ''} против прошлых лет компании`} · счёт по {MS.length} показателям</p></div><span className="sp" />
    <Seg label="Режим" value={mode} onChange={ch => ctx.setUi({ ch, chSel: null })} options={[['peers', 'С аналогами'], ['years', 'По годам']]} /></div>;
  if (N < 2 || s < 0) return <div className="card box">{head}<p className="placeholder">Сравнивать не с кем: {mode === 'years' ? 'нужно хотя бы два года с полной отчётностью' : enoughSelf(ctx, MS) ? `нет аналогов с полной отчётностью за ${ctx.grid.short[peers.year]}` : `у компании нет полной годовой отчётности за ${ctx.grid.short[peers.year]}`}.</p></div>;
  const U = {}; cfg.MX.forEach(([, rows]) => rows.forEach(([k, l, u]) => { U[k] = u; }));
  const lab = i => C.ids ? ctx.names[C.ids[i]] || C.ids[i] : C.names[i], short = x => x.length > 18 ? x.slice(0, 17) + '…' : x;
  const fv = (k, v) => { const u = U[k] || '%'; return u === '%' ? nf(v, 1) + '%' : u === 'п.п.' ? nf(v, 1) + ' п.п.' : nf(v, 2) + '×'; };
  const cmpAB = (a, b) => { const w = [], l = [], eq = []; MS.forEach(([k, n, d], m) => { const x = C.vals[a][m], y = C.vals[b][m]; if (x == null || y == null) return; (x > y ? w : x < y ? l : eq).push({ k, n, a: x * d, b: y * d }); }); return { w, l, eq }; };
  const strong = i => { const out = []; MS.forEach(([, n], m) => { const v = C.vals[i][m]; if (v == null) return; const o = C.vals.map((r, j) => j === i ? null : r[m]).filter(x => x != null); if (o.length < 2) return; out.push({ n, sh: o.filter(x => x < v).length / o.length, of: o.length }); });
    return { top: out.filter(x => x.sh >= 0.7).sort((a, b) => b.sh - a.sh), low: out.filter(x => x.sh <= 0.3).sort((a, b) => a.sh - b.sh) }; };
  const R = []; for (let b = 0; b < N; b++) if (b !== s) R.push({ b, ...cmpAB(s, b) });
  R.sort((x, y) => (y.w.length - y.l.length) - (x.w.length - x.l.length));
  if (!R.some(r => r.w.length || r.l.length)) return <div className="card box">{head}<p className="placeholder">Сравнивать не по чему: ни один показатель нельзя сопоставить.</p></div>;
  const chSel = ctx.ui.chSel != null && R.find(r => r.b === ctx.ui.chSel) ? ctx.ui.chSel : R[0]?.b ?? null;
  const M = C.names.map(() => C.names.map(() => 0)); R.forEach(r => { M[s][r.b] = r.w.length; M[r.b][s] = r.l.length; });
  const tot = M.flat().reduce((a, v) => a + v, 0) || 1, pad = 0.05, span = 2 * Math.PI - pad * N, Rr = 150, R2 = 166, cx = 230, cy = 210;
  let ang = -Math.PI / 2;
  const groups = M.map((row, a) => { const g = { a, s: ang, subs: {} }; row.forEach((v, b) => { const w = v / tot * span; g.subs[b] = [ang, ang + w]; ang += w; }); if (g.s === ang) ang += 0.04; g.e = ang; ang += pad; return g; });
  const pt = (r, a) => `${(cx + r * Math.cos(a)).toFixed(1)} ${(cy + r * Math.sin(a)).toFixed(1)}`, arc = (r, a0, a1) => `A ${r} ${r} 0 ${a1 - a0 > Math.PI ? 1 : 0} 1 ${pt(r, a1)}`;
  const oc = r => r.w.length > r.l.length ? 'var(--success)' : r.w.length < r.l.length ? 'var(--danger)' : '#9aa3b5';
  const pick = b => ctx.setUi({ chSel: b });
  const S = R.find(r => r.b === chSel);
  const item = x => <li key={x.k}><span>{x.n}</span><b>{fv(x.k, x.a)}</b><em>vs</em><i>{fv(x.k, x.b)}</i></li>;
  return <div className="card box">{head}
    <div className="chw"><div><svg className="chord" viewBox="-80 -6 620 432" role="img" aria-label={`Круговая матрица: ${lab(s)} против ${N - 1} соперников`} style={{ maxWidth: 560 }}>
      {R.map(r => { const [a0, a1] = groups[s].subs[r.b], [b0, b1] = groups[r.b].subs[s]; if (a0 === a1 && b0 === b1) return null;
        return <path key={r.b} className={`rib ${r.b === chSel ? 'sel' : ''} ${hover != null && hover !== r.b ? 'dim' : ''}`} d={`M ${pt(Rr, a0)} ${arc(Rr, a0, a1)} Q ${cx} ${cy} ${pt(Rr, b0)} ${arc(Rr, b0, b1)} Q ${cx} ${cy} ${pt(Rr, a0)} Z`} fill={oc(r)}><title>{lab(s)} лучше по {r.w.length}, {lab(r.b)} лучше по {r.l.length}</title></path>; })}
      {groups.map(g => { const mid = (g.s + g.e) / 2, lx = cx + (R2 + 12) * Math.cos(mid), ly = cy + (R2 + 12) * Math.sin(mid), me = g.a === s, sel = g.a === chSel;
        return <g key={g.a} className="grpc" onClick={me ? undefined : () => pick(g.a)} onMouseEnter={me ? undefined : () => setHover(g.a)} onMouseLeave={() => setHover(null)} style={me ? undefined : { cursor: 'pointer' }}>
          <path d={`M ${pt(R2, g.s)} ${arc(R2, g.s, g.e)} L ${pt(Rr + 3, g.e)} A ${Rr + 3} ${Rr + 3} 0 ${g.e - g.s > Math.PI ? 1 : 0} 0 ${pt(Rr + 3, g.s)} Z`} fill={me ? 'var(--accent)' : sel ? '#c7cbd6' : '#5c6070'} />
          <text x={lx.toFixed(1)} y={(ly + 4).toFixed(1)} textAnchor={Math.cos(mid) > 0.15 ? 'start' : Math.cos(mid) < -0.15 ? 'end' : 'middle'} style={{ font: `${me || sel ? 700 : 500} 11px Inter,sans-serif`, fill: me || sel ? 'var(--text)' : 'var(--text-secondary)' }}>{short(lab(g.a))}</text></g>; })}
    </svg>
      <div className="mleg" style={{ justifyContent: 'center' }}><span><i style={{ width: 14, height: 10, borderRadius: 3, background: 'var(--success)' }} />{C.ids ? 'компания' : 'этот период'} лучше</span><span><i style={{ width: 14, height: 10, borderRadius: 3, background: 'var(--danger)' }} />{C.ids ? 'соперник' : 'тот год'} лучше</span><span><i style={{ width: 14, height: 10, borderRadius: 3, background: '#9aa3b5' }} />ничья</span></div>
      <p className="smallnote" style={{ textAlign: 'center', marginTop: 6 }}>Чем шире лента у дуги, тем больше показателей, в которых эта сторона лучше.</p></div>
      <div className="chs"><p className="smallnote" style={{ margin: '0 0 8px' }}>Нажмите на {C.ids ? 'соперника' : 'год'}, чтобы увидеть, в чём {C.ids ? 'компания' : C.names[s]} лучше и в чём хуже</p>
        <div className="chr chr-h"><span>{C.ids ? 'Соперник' : 'Год'}</span><em>{short(lab(s))}</em>{chSel != null && <em>{short(lab(chSel))}</em>}</div>
        {R.map(r => { const q = chSel != null && r.b !== chSel ? cmpAB(chSel, r.b) : null, sc = (w, l) => <em className={w > l ? 'up' : w < l ? 'dn' : ''}>{w} : {l}</em>;
          return <button key={r.b} type="button" className={`chr ${r.b === chSel ? 'on' : ''}`} aria-pressed={r.b === chSel} onClick={() => pick(r.b)} onMouseEnter={() => setHover(r.b)} onMouseLeave={() => setHover(null)}>
            <span>{C.ids ? <><b>{lab(r.b)}</b> <small className="mono">{C.ids[r.b]}</small></> : <b>{C.names[r.b]}</b>}</span>{sc(r.w.length, r.l.length)}{chSel != null && (q ? sc(q.w.length, q.l.length) : <em className="muted" title="Это выбранный соперник">выбран</em>)}</button>; })}
        {S && <div className="chd"><div className="chd-h"><b>{lab(s)}</b> против <b>{lab(S.b)}</b><span style={{ color: oc(S) }}>{S.w.length} : {S.l.length}</span></div>
          <p className="smallnote">Сравнили {S.w.length + S.l.length + S.eq.length} из {MS.length} показателей{MS.length - S.w.length - S.l.length - S.eq.length ? ', по остальным у одной из сторон нет данных' : ''}. Слева значение {C.ids ? 'компании' : `за ${C.names[s]}`}, справа — {C.ids ? 'соперника' : `за ${C.names[S.b]}`}.</p>
          <div className="chd-c"><div><h5 style={{ color: 'var(--success)' }}>{short(lab(s))} лучше · {S.w.length}</h5><ul>{S.w.length ? S.w.map(item) : <li className="muted">—</li>}</ul></div><div><h5 style={{ color: 'var(--danger)' }}>{short(lab(S.b))} лучше · {S.l.length}</h5><ul>{S.l.length ? S.l.map(item) : <li className="muted">—</li>}</ul></div></div>
          <div className="chd-s"><h5>В чём каждый сильнее всей группы</h5><div className="chd-c">{[s, S.b].map(i => { const zz = strong(i); return <div key={i}><b className="chd-n">{short(lab(i))}</b>
            {zz.top.length ? zz.top.slice(0, 5).map(x => <span key={x.n} className="chip up">{x.n} <small>лучше {roundedDisplayValue(x.sh * x.of)} из {x.of}</small></span>) : <span className="chip">явных сильных сторон нет</span>}
            {zz.low.slice(0, 3).map(x => <span key={x.n} className="chip dn">{x.n} <small>хуже {roundedDisplayValue((1 - x.sh) * x.of)} из {x.of}</small></span>)}</div>; })}</div></div></div>}
      </div></div></div>;
}

const rvs = (v, k) => v == null ? '—' : (k === 'pe' || k === 'pb') && v >= 100 ? '>100' : Math.abs(v) >= 100 ? roundedDisplayValue(v).toLocaleString('ru-RU') : Number(v.toFixed(2)).toLocaleString('ru-RU', { maximumFractionDigits: 2 }).replace('-', '−');

export function PeersTab({ ctx }) {
  if (!ctx.peers) return <div className="tabc"><PeersPending ctx={ctx} /></div>;
  const { co, grid, peers } = ctx, ui = ctx.ui.rv, PI = peers.year;
  const at = peers.at, rowOf = t => ({ t, ...at[t], ep: ctx.market[t]?.ep ?? null, cagr: ctx.market[t]?.cg5 ?? null });
  if (!at[co.ticker]) return <div className="tabc"><EmptyCard title={`За ${grid.short[PI]} не хватает данных для сравнения`}>Выберите другой год.</EmptyCard></div>;
  const me = rowOf(co.ticker), same = peers.same.map(rowOf), own = ui.own && same.length >= 3, pool = own ? [...same, me] : [me, ...peers.all.map(rowOf)], others = pool.filter(r => r.t !== co.ticker);
  const card = ([k, l, txt, u]) => { const v = me[k]; if (v == null) return <div key={k} className="card na"><span>{l}</span><b>—</b><p>Нет данных: {k === 'pe' || k === 'pb' ? 'у акции нет свежей цены' : 'не хватает отчётности'}</p></div>;
    const a = others.map(r => r[k]).filter(x => x != null); if (!a.length) return <div key={k} className="card na"><span>{l}</span><b>{rvs(v, k)}{u}</b><p>Не с кем сравнить</p></div>;
    const p = a.filter(x => x < v).length / a.length * 100;
    return <div key={k} className="card"><span>{l}</span><b>{rvs(v, k)}{u}<small>медиана {rvs(median(a), k)}</small></b><div className="pbar"><u /><i style={{ left: `${Math.max(2, Math.min(98, p))}%` }} /></div><p>{txt} {roundedDisplayValue(p)}% аналогов</p></div>; };
  const cols = RVSETS[ui.view], s = ui.sort;
  const rows = others.slice().sort((a, b) => { const x = a[s], y = b[s]; if (x == null) return 1; if (y == null) return -1; return (x - y) * ui.dir; });
  const med = Object.fromEntries(cols.map(([k]) => [k, median(pool.map(r => r[k]))]));
  const cellV = (k, v) => v == null ? '—' : ['rev', 'np', 'eq', 'as', 'ebitda'].includes(k) ? ctx.f(v) : rvs(v, k);
  const tr = (r, cls) => <tr key={r.t} className={cls || 'click'} onClick={cls ? undefined : () => ctx.openIssuer(r.t)}><td><b>{ctx.names[r.t] || r.t}</b><small>{r.t} · {ctx.sectorOf(r.t)}</small></td>{cols.map(([k]) => <td key={k} className={r[k] == null ? 'na' : r[k] < 0 ? 'neg' : ''}>{cellV(k, r[k])}</td>)}</tr>;
  const sort = k => ctx.setUi({ rv: { ...ui, sort: k, dir: ui.sort === k ? -ui.dir : -1 } });
  const shown = ui.more ? rows : rows.slice(0, 12);
  return <div className="tabc"><div className="pos">{[['roe', 'ROE', 'рентабельность выше, чем у', '%'], ['pe', 'P/E', 'дороже по прибыли, чем', ''], ['pb', 'P/B', 'дороже по капиталу, чем', ''], ['de', 'Долг / капитал', 'больше долга, чем у', '']].map(card)}</div>
    <div className="card box"><div className="hrow"><div><h3>Сравнение с аналогами</h3><p className="sub">{others.length} {plural(others.length, 'компания', 'компании', 'компаний')} · {own ? ctx.sectorName : 'все предприятия'} · НСБУ · {grid.short[PI]}{PI !== ctx.sel ? ` (за ${grid.short[ctx.sel]} у аналогов нет отчёта о прибылях)` : ''}{ui.view === 'fin' ? ` · суммы в ${ctx.U} сум` : ''}</p></div><span className="sp" />
      <Seg label="Группа" value={own} onChange={v => ctx.setUi({ rv: { ...ui, own: v } })} options={[[false, 'Все предприятия'], [true, `${ctx.sectorName} · ${same.length}`, { disabled: same.length < 3, title: same.length < 3 ? `В отрасли «${ctx.sectorName}» меньше трёх компаний` : undefined }]]} />
      <Seg label="Набор показателей" value={ui.view} onChange={view => ctx.setUi({ rv: { ...ui, view, sort: RVSETS[view][0][0], dir: -1 } })} options={[['fin', 'Финансы'], ['qual', 'Доходность и долг'], ['mkt', 'Рынок']]} />
      <CsvButton name={`${co.ticker}-peers`} rows={() => [['Компания', ...cols.map(c => c[1])], ...[me, ...rows].map(r => [r.t, ...cols.map(([k]) => cellV(k, r[k]))])]} /></div>
      <div className="tbl"><table className="rvt" data-own-export><thead><tr><th>Компания</th>{cols.map(([k, l, h]) => <th key={k} className={s === k ? 'on' : ''} title={h} aria-sort={s === k ? (ui.dir < 0 ? 'descending' : 'ascending') : undefined}><button type="button" className="thb" onClick={() => sort(k)}>{l}{s === k && <span className="ar">{ui.dir < 0 ? '↓' : '↑'}</span>}</button></th>)}</tr></thead>
        <tbody>{tr(me, 'me')}<tr className="med"><td>Медиана группы</td>{cols.map(([k]) => <td key={k}>{cellV(k, med[k])}</td>)}</tr>{shown.map(r => tr(r, ''))}</tbody></table></div>
      {rows.length > 12 && <button type="button" className="btn" style={{ marginTop: 10 }} onClick={() => ctx.setUi({ rv: { ...ui, more: !ui.more } })}>{ui.more ? 'Свернуть' : `Показать все ${rows.length}`}</button>}
      <p className="smallnote" style={{ marginTop: 10 }}>{ui.view === 'fin' ? 'EBITDA посчитана как операционная прибыль плюс прирост накопленного износа и амортизации в балансе, то есть это оценка. Если износ за год посчитать нельзя (например, были списания), стоит «—». ' : '«—» значит, что нет свежей цены или данных, «>100» — что прибыль очень мала относительно цены. '}При наведении на заголовок видно, что значит показатель.</p></div></div>;
}
