/** The page's tables as Excel sheets for lib/xlsx.js: the figures as numbers, not as printed text. */
import { t } from './i18n.js';
import { MONEY_KEYS, amountIn, dfmt } from './model.js';

const nameOf = ctx => ctx.names[ctx.co.ticker] || ctx.co.ticker;
/** The issuer and the table in the sheet's title, the table alone on its tab. */
export const headed = (ctx, title) => ({ title: `${nameOf(ctx)} · ${title}`, tab: title });

/** «Сравнение с банками» and «Сравнение с аналогами»: the issuer, the group's median, the others in the order shown. */
export function peerSheet({ ctx, title, view, subtitle, first, cols, me, median: [medianName, med], others, digits, notes = [] }) {
  const isMoney = k => MONEY_KEYS.includes(k);
  const cell = (k, v) => v == null || !Number.isFinite(v) ? null : isMoney(k) ? amountIn(v, ctx.unit)
    : (k === 'pe' || k === 'pb') && v >= 100 ? '>100' : Number(v.toFixed(digits(k)));
  const row = (name, ticker, r, tone) => ({ cells: [name, ticker, ...cols.map(([k]) => cell(k, r[k]))], tone });
  return { ...headed(ctx, `${title} · ${view}`), tab: view, subtitle, notes,
    columns: [{ title: first }, { title: t('Тикер') }, ...cols.map(([k, l]) => ({ title: t(l), type: 'number', digits: isMoney(k) ? undefined : digits(k) }))],
    rows: [row(ctx.names[me.t] || me.t, me.t, me, 'own'), row(medianName, null, med, 'median'), ...others.map(r => row(ctx.names[r.t] || r.t, r.t, r))] };
}

/** A statement as shown; a period whose balance does not add up is marked, as the page dims it. */
export function statementSheet({ ctx, title, unitNote, groups, cols, grid, dimTitle }) {
  const doubtful = groups.some(g => g.rows.some(r => cols.some(i => r.values[i] != null && r.dim?.(i))));
  return { ...headed(ctx, title), subtitle: `${ctx.UC} · ${unitNote}`, notes: doubtful ? [`${t('Выделено жёлтым:')} ${dimTitle}`] : [],
    columns: [{ title: t('Показатель') }, ...cols.map(i => ({ title: grid.short[i], type: 'number' }))],
    rows: groups.flatMap(g => [...(g.title ? [{ cells: [g.title], tone: 'group' }] : []),
      ...g.rows.map(r => ({ tone: r.total ? 'total' : null, cells: [r.label, ...cols.map(i => ({ value: amountIn(r.values[i], ctx.unit), flag: r.values[i] != null && !!r.dim?.(i) }))] }))]) };
}

/** A column of sums per share: whole when every one is whole, else with two decimals. */
export function perShareColumn(title, values) {
  return { title, type: 'number', digits: values.every(v => v == null || Number.isInteger(v)) ? 0 : 2 };
}
/** Rounded as the page prints a sum per share: whole from a thousand, else two decimals. */
export const perShareIn = v => v == null || !Number.isFinite(v) ? null : Number(v.toFixed(Math.abs(v) >= 1000 ? 0 : 2));

/** Says what the sheet's own signs mean and when it was taken. */
export function withNotes(sheet, today = new Date()) {
  const cells = sheet.rows.filter(r => r.tone !== 'group').flatMap(r => r.cells.map((c, i) => [c !== null && typeof c === 'object' ? c.value : c, sheet.columns[i].type]));
  const pad = n => String(n).padStart(2, '0');
  return { ...sheet, notes: [...(sheet.notes || []),
    ...(cells.some(([v]) => v === '>100') ? [t('«>100» — прибыль или капитал очень малы относительно цены.')] : []),
    ...(cells.some(([v, type]) => v == null && type && type !== 'text') ? [t('Нет данных — пустая ячейка.')] : []),
    t('Скачано с uzstock.uz {d}', { d: dfmt(`${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`) })] };
}
