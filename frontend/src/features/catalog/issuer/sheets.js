/** The page's tables as Excel sheets for lib/xlsx.js: the figures as numbers, not as printed text. */
import { t } from './i18n.js';
import { peerCell } from './reasons.js';
import { MONEY_KEYS, amountIn, dfmt } from './model.js';

const nameOf = ctx => ctx.names[ctx.co.ticker] || ctx.co.ticker;
/** The issuer and the table in the sheet's title, the table alone on its tab. */
export const headed = (ctx, title) => ({ title: `${nameOf(ctx)} · ${title}`, tab: title });

/** «Сравнение с банками» and «Сравнение с аналогами»: the issuer, the group's median, the others in the order shown. */
export function peerSheet({ ctx, title, view, subtitle, first, cols, me, median: [medianName, med], others, digits, notes = [] }) {
  const isMoney = k => MONEY_KEYS.includes(k);
  const cell = (k, v) => v == null || !Number.isFinite(v) ? null : isMoney(k) ? amountIn(v, ctx.unit)
    : (k === 'pe' || k === 'pb') && v >= 100 ? '>100' : Number(v.toFixed(digits(k)));
  // A marked figure goes to the file as the page shows it, with its words beside it.
  const own = (r, k) => { const m = r.marks?.[k]; if (!m) return cell(k, r[k]); const c = peerCell(r, k, v => isMoney(k) ? ctx.f(v) : String(cell(k, v))); return c.words || (c.note ? `${c.text} · ${c.note}` : c.text === '—' ? null : c.text); };
  const row = (name, ticker, r, tone) => ({ cells: [name, ticker, ...cols.map(([k]) => own(r, k))], tone });
  return { ...headed(ctx, `${title} · ${view}`), tab: view, subtitle, notes,
    columns: [{ title: first }, { title: t('Тикер') }, ...cols.map(([k, l]) => ({ title: t(l), type: 'number', digits: isMoney(k) ? undefined : digits(k) }))],
    rows: [row(ctx.names[me.t] || me.t, me.t, me, 'own'), row(medianName, null, med, 'median'), ...others.map(r => row(ctx.names[r.t] || r.t, r.t, r))] };
}

/** What a statement row draws in column i: its figure, else the filed amount a check refused. */
export const drawnIn = (r, i) => r.values[i] ?? r.filed?.(i)?.v ?? null;
/** What the report says of a figure of the row that was corrected, else null. */
export const fixedIn = (r, i) => (r.values[i] != null && r.fixed?.(i)) || null;
/** A statement as shown; a period whose balance does not add up is marked, as the page dims it, and so is an amount drawn as filed or corrected. */
export function statementSheet({ ctx, title, unitNote, groups, cols, grid, dimTitle }) {
  const some = test => groups.some(g => g.rows.some(r => cols.some(i => test(r, i))));
  const doubtful = [some((r, i) => r.values[i] != null && r.dim?.(i)) && dimTitle, some((r, i) => r.values[i] == null && drawnIn(r, i) != null) && t('суммы как в отчёте, строки которого не сходятся'), some(fixedIn) && t('сумма исправлена: в отчёте компании указана другая')].filter(Boolean);
  return { ...headed(ctx, title), subtitle: `${ctx.UC} · ${unitNote}`, notes: doubtful.map(why => `${t('Выделено жёлтым:')} ${why}`),
    columns: [{ title: t('Показатель') }, ...cols.map(i => ({ title: grid.short[i], type: 'number' }))],
    rows: groups.flatMap(g => [...(g.title ? [{ cells: [g.title], tone: 'group' }] : []),
      ...g.rows.map(r => ({ tone: r.total ? 'total' : null, cells: [r.label, ...cols.map(i => ({ value: amountIn(drawnIn(r, i), ctx.unit), flag: drawnIn(r, i) != null && (r.values[i] == null || !!r.dim?.(i) || !!fixedIn(r, i)) }))] }))]) };
}

/** A column of sums per share: whole when every one is whole, else with two decimals. */
export function perShareColumn(title, values) {
  return { title, type: 'number', digits: values.every(v => v == null || Number.isInteger(v)) ? 0 : 2 };
}
/** Rounded as the page prints a sum per share: whole from a thousand, else two decimals. */
export const perShareIn = v => v == null || !Number.isFinite(v) ? null : Number(v.toFixed(Math.abs(v) >= 1000 ? 0 : 2));

/** Where and when the file was taken, beside its period: a price or a filing may change the next day. */
export function dated(sheet, today = new Date()) {
  const pad = n => String(n).padStart(2, '0');
  const taken = t('скачано с uzstock.uz {d}', { d: dfmt(`${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`) });
  return { ...sheet, subtitle: sheet.subtitle ? `${sheet.subtitle} · ${taken}` : taken[0].toUpperCase() + taken.slice(1) };
}
