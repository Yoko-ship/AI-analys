/** «Прибыль на каждом шаге» and «Долг и ликвидность»: an enterprise's own coefficients beside its statements. */
import React from 'react';
import { COEF, coefCell, coefUnit } from './coefficients.js';
import { PeersPending, Why } from './common.jsx';
import { t } from './i18n.js';
import { growthSpan, isTwelve, metricCell, whyNoLine } from './reasons.js';

// A margin stands under the amount it is the share of: [the line, its name in the comparison's row, title, how it is struck].
const MARGIN = {
  gm: ['F2030', 'gp', 'Валовая прибыль', 'Валовая прибыль ÷ выручка'],
  om: ['F2100', 'op', 'Операционная прибыль', 'Операционная прибыль ÷ выручка'],
};

/** {label, value, text, notes, why} of one row at period i. */
function rowOf(ctx, k, i) {
  const { co } = ctx;
  if (!MARGIN[k]) {
    const c = coefCell(ctx, k, i), sum = COEF[k][1] === 'sum' ? ` ${ctx.U}` : null;
    const span = k === 'npg' && c.value != null && isTwelve(co, i) ? growthSpan(co, 'rg', i) : null;
    return { label: t(COEF[k][0]), value: c.value, text: c.words || (c.value == null ? '—' : c.text + (sum ?? coefUnit(k, c.value, ctx))), notes: [span, ...c.notes].filter(Boolean), why: c.why || t(COEF[k][3]) };
  }
  // Beside the twelve months of the unfinished year stands the amount of the same twelve months.
  const [code, name, title, how] = MARGIN[k], amount = isTwelve(co, i) ? ctx.latest?.[name] ?? null : co.g(code, i), m = metricCell(co, k, i, '%');
  return { label: t(title), value: amount, text: amount == null ? '—' : `${ctx.f(amount)} ${ctx.U}`, why: amount == null ? whyNoLine(co, code, i) : null,
    margin: m.value == null && amount == null ? null : t('маржа {v}', { v: m.words || (m.value == null ? '—' : `${m.text}%`) }), notes: m.notes, how: m.why || t(how) };
}

/** The card of `keys` at period i. Only an enterprise has it (`coef.family`, server: catalog/coefficients.py). */
export function RatioCard({ ctx, i, id, title, sub, keys }) {
  const { coef, co } = ctx;
  if (!coef) return co.template === 'industry' ? <PeersPending ctx={ctx} failed="Не удалось загрузить коэффициенты" /> : null;
  if (coef.family !== 'enterprise') return null;
  return <div className="card box ratc" data-testid={id}><h3>{title}</h3><p className="sub">{sub}</p>
    <dl>{keys.map(k => { const r = rowOf(ctx, k, i);
      return <div key={k} data-ratio={k}><dt>{r.label}</dt><dd className={r.value < 0 ? 'neg' : ''}><Why text={r.why}>{r.text}</Why>
        {r.margin && <small><Why text={r.how}>{r.margin}</Why></small>}{r.notes.map(x => <small key={x}>{x}</small>)}</dd></div>; })}</dl>
    <p className="smallnote">{t('Нажмите на цифру, чтобы увидеть, как она считается.')}</p></div>;
}
