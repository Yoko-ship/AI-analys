/**
 * issuer/model.js — the catalogue issuer page's data model and formulas.
 *
 * ТЗ «каталог эмитентов UZStock — общее» (16.12.2026): statement lines come
 * from /api/company/{T}/financials/columns (template + full) and, for peers,
 * from /api/catalog/peer-pack; every indicator is computed here, on the
 * client, so that changing the year or the units never asks the server.
 *
 * Money is kept in millions of sum for every issuer (API values are thousands).
 * A period grid holds the annual years and, last, the latest year-to-date
 * report («9 мес. 2026»). Pure functions only: no React, no fetch.
 */
import { roundedDisplayValue } from '../../../lib/format.js';

export const FIRST_YEAR = 2020;
const THOUSAND_TO_BASE = 1e-3;

// ---------------------------------------------------------------- formatting
const NBSP = '\u00a0';
const minus = s => s.replace(/^-/, '−').replace(/\s/g, NBSP);
export const nf = (v, d = 1) => minus(Number(v).toLocaleString('ru-RU', { minimumFractionDigits: d, maximumFractionDigits: d }));
export const pct = v => v == null || !Number.isFinite(v) ? '—' : nf(v, 2) + '%';
export const UNIT_FACTOR = { bn: 1e-3, mn: 1, th: 1e3 };
export const UNIT_LABEL = { bn: 'млрд', mn: 'млн', th: 'тыс.' };
/** ТЗ: от 100 — целое, от 10 — один знак, меньше 10 — до двух знаков; «−» минус. */
export function money(v, unit = 'bn') {
  if (v == null || !Number.isFinite(v)) return '—';
  const x = v * UNIT_FACTOR[unit], a = Math.abs(x), s = x < 0 ? '−' : '';
  const body = a >= 100 ? roundedDisplayValue(a).toLocaleString('ru-RU')
    : a.toLocaleString('ru-RU', { minimumFractionDigits: a >= 10 ? 1 : 0, maximumFractionDigits: a >= 10 ? 1 : 2 });
  return s + body.replace(/\s/g, NBSP);
}
/** KPI digit size by length (20 / 16.5 / 14 px). */
export const kpiSize = text => text.length > 12 ? 'xl' : text.length > 8 ? 'lng' : '';
export const plural = (k, a, b, c) => { k = Math.abs(k) % 100; const m = k % 10; return k > 10 && k < 20 ? c : m > 1 && m < 5 ? b : m === 1 ? a : c; };
const MON = ['янв.', 'февр.', 'мар.', 'апр.', 'мая', 'июн.', 'июл.', 'авг.', 'сент.', 'окт.', 'нояб.', 'дек.'];
export const dfmt = (s, y = true) => { if (!s) return '—'; const [Y, M, D] = String(s).slice(0, 10).split('-'); return `${+D} ${MON[+M - 1]}${y ? ' ' + Y : ''}`; };
export const perShare = v => v == null ? '—' : Math.abs(v) >= 1000 ? roundedDisplayValue(v).toLocaleString('ru-RU').replace(/\s/g, NBSP) : minus(v.toLocaleString('ru-RU', { maximumFractionDigits: 2 }));
export const median = a => { const s = a.filter(x => x != null && Number.isFinite(x)).sort((x, y) => x - y); if (!s.length) return null; const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

// --------------------------------------------------------------- period grid
/** A column key as a grid slot: '2024', 'asof:2026-09-30'; TTM columns are not periods. */
export function slotKey(key) {
  const k = String(key || '');
  if (/^\d{4}$/.test(k)) return k;
  if (k.startsWith('ttm:')) return null;
  const date = k.replace(/^asof:/, '');
  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? `asof:${date}` : null;
}

/**
 * Years FIRST_YEAR…last, then the latest year-to-date report if it is later
 * than every annual one. Columns are matched by label, never by position.
 */
export function buildGrid(columnKeys) {
  const slots = columnKeys.map(slotKey).filter(Boolean);
  const years = slots.filter(k => /^\d{4}$/.test(k)).map(Number).filter(y => y >= FIRST_YEAR);
  const dates = slots.filter(k => k.startsWith('asof:')).map(k => k.slice(5)).sort();
  const lastYear = years.length ? Math.max(...years) : null;
  const ytdDate = dates.filter(d => lastYear == null || +d.slice(0, 4) > lastYear).pop() || null;
  const end = Math.max(lastYear ?? FIRST_YEAR - 1, ytdDate ? +ytdDate.slice(0, 4) - 1 : FIRST_YEAR - 1);
  const keys = [], short = [];
  for (let y = years.length ? Math.min(FIRST_YEAR, ...years) : FIRST_YEAR; y <= end; y++) { keys.push(String(y)); short.push(String(y)); }
  let ytd = -1, months = 12;
  if (ytdDate) {
    months = +ytdDate.slice(5, 7);
    ytd = keys.length;
    keys.push(`asof:${ytdDate}`);
    short.push(`${months} мес. ${ytdDate.slice(0, 4)}`);
  }
  const index = Object.fromEntries(keys.map((k, i) => [k, i]));
  return { keys, short, ytd, months, ytdDate, index, n: keys.length, all: keys.map((_, i) => i) };
}
/** «9 мес. 2026» → «9м 2026» (axis), «9м» when a year has less than 56 px. */
export const axisLabel = (grid, i, narrow = false) => i === grid.ytd ? (narrow ? `${grid.months}м` : `${grid.months}м ${grid.keys[i].slice(5, 9)}`) : grid.short[i];
/** Annualising factor: 1 for a year, 12/months for a year-to-date report. */
export const annualK = (grid, i) => i === grid.ytd ? 12 / grid.months : 1;
/** The period whose closing balance opens period i. */
export const prevIdx = (grid, i) => i - 1;

// ------------------------------------------------------------------- lines
export const BANK_LINES = {
  II: 'BANK_PL:1л', IL: 'BANK_PL:1з', IE: 'BANK_PL:2л', PR: 'BANK_PL:3а', NI: 'BANK_PL:4е', NE: 'BANK_PL:5е',
  OPX: 'BANK_PL:7з', PBT: 'BANK_PL:9', NP: 'BANK_PL:11',
  CASH: 'BANK_BS:1', CBU: 'BANK_BS:2', IB: 'BANK_BS:3', TS: 'BANK_BS:4а', INVG: 'BANK_BS:5а', INV: 'BANK_BS:5в',
  REPO: 'BANK_BS:6', L7: 'BANK_BS:7', L7A: 'BANK_BS:7а', L7B: 'BANK_BS:7б', RES: 'BANK_BS:7в', NL: 'BANK_BS:7г',
  BILL: 'BANK_BS:8а', A: 'BANK_BS:14', DD: 'BANK_BS:15', SD: 'BANK_BS:16', TD: 'BANK_BS:17',
  DEP: 'DERIVED:customer_funds', DUE: 'BANK_BS:19', BOR: 'BANK_BS:21', SUB: 'BANK_BS:22', L: 'BANK_BS:25', E: 'BANK_BS:30',
};
const BANK_CODE = Object.fromEntries(Object.entries(BANK_LINES).map(([code, id]) => [id, code]));
/** 'F2:010' → 'F2010'; bank line ids → II, NL, …; anything else is not used. */
export function lineCode(kind, id) {
  if (kind === 'bank') return BANK_CODE[id] || null;
  const m = /^(F[12]):(\d{3})$/.exec(id || '');
  return m ? m[1] + m[2] : null;
}

/** Lines of one issuer on the grid: { code: [value per period | null] } in millions. */
export function seriesFromRows(kind, grid, rows) {
  const out = {};
  for (const { id, cells } of rows) {
    const code = lineCode(kind, id);
    if (!code) continue;
    const values = new Array(grid.n).fill(null);
    for (const [key, raw] of cells) {
      const slot = grid.index[slotKey(key)];
      if (slot == null || raw == null || !Number.isFinite(Number(raw))) continue;
      values[slot] = Number(raw) * THOUSAND_TO_BASE;
    }
    if (values.some(v => v != null) || !out[code]) out[code] = values;
  }
  return out;
}
/** A /financials/columns table as seriesFromRows input. */
export const tableRows = table => (table?.rows || []).map(row => ({
  id: row.id, label: row.label,
  cells: Object.entries(row.cells || {}).map(([key, cell]) => [key, cell?.value]),
}));
/** A peer-pack issuer as seriesFromRows input. */
export const packRows = issuer => Object.entries(issuer?.lines || {}).map(([id, values]) => ({
  id, cells: (issuer.columns || []).map((key, i) => [key, values[i]]),
}));
/** The template wins; the full view adds lines the template lacks (F1:011/021, bank 4а…8а). */
export function mergeSeries(template, full) {
  const out = { ...full };
  for (const [code, values] of Object.entries(template)) out[code] = values;
  return out;
}

/** One issuer: kind, lines and memoised indicator history. */
export function company(ticker, kind, d, grid, meta = {}) {
  const co = { ticker, kind, d, grid, ...meta };
  co.g = (k, i) => (d[k] ? d[k][i] : null) ?? null;
  return co;
}

// -------------------------------------------------------------- industrials
/**
 * A balance is unusable when it is missing, the assets are not positive,
 * assets − equity − liabilities exceeds 3% of assets, or non-current assets
 * exceed the total (ТЗ «Балансовые показатели за год не считаются…»).
 */
export function badBal(co, i) {
  if (i < 0 || i >= co.grid.n) return true;
  const A = co.g('F1400', i), E = co.g('F1480', i), L = co.g('F1770', i), NC = co.g('F1130', i);
  if (!A || A <= 0 || E == null) return true;
  if (NC != null && NC > A * 1.01) return true;
  return L != null && Math.abs(A - E - L) / A > 0.03;
}

export function industryHistory(co) {
  if (co._hist) return co._hist;
  const { grid } = co, g = co.g, bad = i => badBal(co, i), out = [];
  const avg = (a, b) => a == null ? null : (b == null ? a : (a + b) / 2);
  const q = (a, b) => a == null || b == null || b === 0 ? null : a / b;
  const dp = j => g('F1011', j) == null ? null : g('F1011', j) + (g('F1021', j) || 0);
  for (let i = 0; i < grid.n; i++) {
    const R = g('F2010', i), k = annualK(grid, i), bal = !bad(i), annual = i !== grid.ytd;
    const E = bal ? g('F1480', i) : null, A = bal ? g('F1400', i) : null;
    const pi = prevIdx(grid, i), E0 = pi >= 0 && !bad(pi) ? g('F1480', pi) : null, A0 = pi >= 0 && !bad(pi) ? g('F1400', pi) : null;
    const NP = g('F2270', i), OP = g('F2100', i), IE = g('F2180', i), L = bal ? g('F1770', i) : null, CA = bal ? g('F1390', i) : null, CL = bal ? g('F1600', i) : null;
    const gm = R ? q(g('F2030', i), R) : null;
    const h = {
      rg: annual && i >= 1 && R != null && g('F2010', i - 1) ? (R / g('F2010', i - 1) - 1) * 100 : null,
      gm: gm == null || !Number.isFinite(gm) ? null : gm * 100, om: R && OP != null ? OP / R * 100 : null, nm: R && NP != null ? NP / R * 100 : null,
      roe: NP != null && avg(E, E0) > 0 ? NP * k / avg(E, E0) * 100 : null, roa: NP != null && avg(A, A0) ? NP * k / avg(A, A0) * 100 : null,
      de: q(L, E), er: q(E, A) != null ? q(E, A) * 100 : null, cr: q(CA, CL), ic: IE ? q(OP, Math.abs(IE)) : null,
      at: R != null && avg(A, A0) ? R * k / avg(A, A0) : null,
      rev: R, np: NP, eq: E, as: A, ebitda: null, em: null,
    };
    // EBITDA (оценка): operating profit + growth of accumulated depreciation and amortisation.
    if (annual && i >= 1 && OP != null && dp(i) != null && dp(i - 1) != null && !bad(i) && !bad(i - 1) && dp(i) - dp(i - 1) >= 0) {
      h.ebitda = OP + dp(i) - dp(i - 1);
      h.em = R > 0 ? h.ebitda / R * 100 : null;
    }
    out.push(h);
  }
  return (co._hist = out);
}

// --------------------------------------------------------------------- banks
/** Validated balance lines per period (ТЗ «Проверки перед расчётом»). */
export function bankChecked(co) {
  if (co._ok) return co._ok;
  const g = co.g, out = [];
  for (let i = 0; i < co.grid.n; i++) {
    const A = g('A', i), L = g('L', i), E = g('E', i);
    const bal = A > 0 && E > 0 && L > 0 && Math.abs(A - L - E) / A < 0.08;
    const NL = bal && g('NL', i) > 0.1 * A ? g('NL', i) : null;
    const II = g('II', i), IE = g('IE', i);
    const ab = (g('L7A', i) || 0) + (g('L7B', i) || 0);
    const GL = bal ? (ab > 0.1 * A ? ab : g('L7', i) > 0.1 * A ? g('L7', i) : NL != null && g('RES', i) >= 0 ? NL + g('RES', i) : null) : null;
    const IEA = GL != null ? (g('CBU', i) || 0) + (g('IB', i) || 0) + (g('TS', i) || 0) + (g('INVG', i) || 0) + (g('REPO', i) || 0) + GL + (g('BILL', i) || 0) : null;
    const dsum = (g('DD', i) || 0) + (g('SD', i) || 0) + (g('TD', i) || 0), DEP = bal && g('DEP', i) > 0 ? g('DEP', i) : null;
    out.push({
      bal, A: bal ? A : null, L: bal ? L : null, E: bal ? E : null, NL, GL,
      IEA: IEA != null && IEA > 0.3 * A && IEA < 1.05 * A ? IEA : null, DEP,
      DD: DEP && Math.abs(dsum - DEP) / DEP < 0.05 ? { d: g('DD', i) || 0, s: g('SD', i) || 0, t: g('TD', i) || 0 } : null,
      RES: NL != null && g('RES', i) != null && g('RES', i) >= 0 ? g('RES', i) : null,
      NII: II > 0 && IE != null ? II - IE : null,
    });
  }
  return (co._ok = out);
}

/**
 * A bank's P&L for a period is usable when its interest income is positive and
 * not a units slip: more than 8× below every neighbouring period, annualised
 * (SQBN 2024 was filed as single sums against trillions around it).
 */
export function bankPlOk(co, i) {
  const II = co.g('II', i);
  if (!(II > 0)) return false;
  const yearly = j => { const v = j >= 0 && j < co.grid.n ? co.g('II', j) : null; return v > 0 ? v * annualK(co.grid, j) : null; };
  const near = [yearly(i - 1), yearly(i + 1)].filter(v => v != null);
  return !(near.length && near.every(v => II * annualK(co.grid, i) < v / 8));
}

export function bankHistory(co) {
  if (co._hist) return co._hist;
  const { grid } = co, V = bankChecked(co), out = [];
  const avg = (a, b) => a == null ? null : b == null ? a : (a + b) / 2, q = (a, b) => a == null || b == null || !b ? null : a / b;
  for (let i = 0; i < grid.n; i++) {
    const pl = bankPlOk(co, i), BS = new Set(['CASH', 'CBU', 'IB']);
    const g = (key, j) => pl || BS.has(key) ? co.g(key, j) : null;
    const v = { ...V[i], NII: pl ? V[i].NII : null }, pi = prevIdx(grid, i), p = pi >= 0 ? V[pi] : {}, k = annualK(grid, i), annual = i !== grid.ytd;
    const aA = avg(v.A, p.A), aE = avg(v.E, p.E), aNL = avg(v.NL, p.NL), aL = avg(v.L, p.L);
    const gl = v.GL != null ? v.GL : v.NL != null && v.RES != null ? v.NL + v.RES : null;
    const gl0 = p.GL != null ? p.GL : p.NL != null && p.RES != null ? p.NL + p.RES : null;
    const NII = v.NII, NNI = g('NI', i) != null && g('NE', i) != null ? g('NI', i) - g('NE', i) : null, OI = NII != null && NNI != null ? NII + NNI : null, NP = g('NP', i);
    let cir = OI > 0 && g('OPX', i) != null ? g('OPX', i) / OI * 100 : null;
    if (cir != null && (cir < 5 || cir > 150)) cir = null;
    const yl = q(g('IL', i) > 0 ? g('IL', i) * k : null, aNL), cof = q(g('IE', i) != null ? g('IE', i) * k : null, aL);
    const aIEA = avg(v.IEA, p.IEA);
    const h = {
      lg: annual && i >= 1 && v.NL && p.NL ? (v.NL / p.NL - 1) * 100 : null, dg: annual && i >= 1 && v.DEP && p.DEP ? (v.DEP / p.DEP - 1) * 100 : null,
      nim: NII != null && aIEA ? NII * k / aIEA * 100 : null, yiea: g('II', i) > 0 && aIEA ? g('II', i) * k / aIEA * 100 : null,
      iea: v.IEA && v.A ? v.IEA / v.A * 100 : null, tdsh: v.DD ? v.DD.t / (v.DD.d + v.DD.s + v.DD.t) * 100 : null,
      yl: yl != null ? yl * 100 : null, cof: cof != null ? cof * 100 : null,
      cor: g('PR', i) != null && avg(gl, gl0) ? g('PR', i) * k / avg(gl, gl0) * 100 : null, cir, nis: OI > 0 && NNI != null ? NNI / OI * 100 : null,
      roe: NP != null && aE ? NP * k / aE * 100 : null, roa: NP != null && aA ? NP * k / aA * 100 : null,
      ldr: v.NL && v.DEP ? v.NL / v.DEP * 100 : null, dsh: v.DEP && v.L ? v.DEP / v.L * 100 : null, er: v.E && v.A ? v.E / v.A * 100 : null,
      res: v.RES != null && gl ? v.RES / gl * 100 : null, liq: v.A ? ((g('CASH', i) || 0) + (g('CBU', i) || 0) + (g('IB', i) || 0)) / v.A * 100 : null,
      A: v.A, NL: v.NL, DEP: v.DEP, E: v.E, NP: g('NP', i), as: v.A,
    };
    h.spr = h.yl != null && h.cof != null ? h.yl - h.cof : null;
    if (h.yl != null && h.yl > 60) h.yl = h.spr = null;
    out.push(h);
  }
  return (co._hist = out);
}

export const history = co => co.kind === 'bank' ? bankHistory(co) : industryHistory(co);

// ---------------------------------------------------------- period choice
export function availYears(co) {
  if (co.kind === 'bank') { const V = bankChecked(co); return co.grid.all.filter(i => V[i].bal || (co.g('NP', i) != null && bankPlOk(co, i))); }
  return co.grid.all.filter(i => co.g('F2010', i) != null || co.g('F1400', i) != null);
}
/** Default: the latest period with a profit and loss statement. */
export function autoYear(co) {
  const last = co.grid.n - 1;
  if (co.kind === 'bank') { const V = bankChecked(co); for (let i = last; i >= 0; i--) if (V[i].bal && co.g('NP', i) != null && bankPlOk(co, i)) return i; return Math.max(0, last); }
  for (let i = last; i >= 0; i--) if (co.g('F2270', i) != null) return i;
  return Math.max(0, last);
}
export function selYear(co, wanted) {
  const ys = availYears(co);
  return wanted != null && ys.includes(wanted) ? wanted : autoYear(co);
}
/** The wanted period if it has the data, else the nearest one (the later on a tie). */
export function nearIdx(co, want, ok) {
  if (ok(want)) return want;
  let best = null;
  for (let i = 0; i < co.grid.n; i++) if (ok(i) && (best == null || Math.abs(i - want) < Math.abs(best - want) || (Math.abs(i - want) === Math.abs(best - want) && i > best))) best = i;
  return best == null ? want : best;
}
export function perIdx(co, want, need) {
  return nearIdx(co, want, i => need.every(k => co.g(k, i) != null) && !(need.includes('F1400') && badBal(co, i)));
}
/** Industrial peers have no nine-month P&L, so a YTD choice compares on the last annual period. */
export const peerYear = (co, sel) => co.kind !== 'bank' && sel === co.grid.ytd ? sel - 1 : sel;

// ------------------------------------------------------------ metric sets
export const MX = [
  ['Рост', [['rg', 'Рост выручки', '%', 1, 'к прошлому году']]],
  ['Рентабельность', [['gm', 'Валовая маржа', '%', 1, 'выручка минус себестоимость'], ['om', 'Операционная маржа', '%', 1, 'прибыль от основной деятельности'], ['nm', 'Чистая маржа', '%', 1, 'чистая прибыль к выручке'], ['roe', 'ROE', '%', 1, 'прибыль на капитал, годовая'], ['roa', 'ROA', '%', 1, 'прибыль на активы, годовая']]],
  ['Устойчивость', [['de', 'Долг / капитал', '×', -1, 'обязательства на 1 сум капитала'], ['er', 'Капитал / активы', '%', 1, 'доля своих денег'], ['cr', 'Текущая ликвидность', '×', 1, 'оборотные активы к краткосрочным долгам'], ['ic', 'Покрытие процентов', '×', 1, 'операционная прибыль к процентам']]],
  ['Эффективность', [['at', 'Оборачиваемость активов', '×', 1, 'выручка на 1 сум активов, годовая']]],
  ['Оценка рынком', [['pe', 'P/E', '×', -1, 'цена к прибыли'], ['pb', 'P/B', '×', -1, 'цена к капиталу'], ['dy', 'Див. доходность', '%', 1, 'последний дивиденд к цене']]],
];
export const SM = [['rg', 'Рост выручки', 1], ['gm', 'Валовая маржа', 1], ['om', 'Опер. маржа', 1], ['nm', 'Чистая маржа', 1], ['roe', 'ROE', 1], ['roa', 'ROA', 1], ['de', 'Долг/капитал', -1], ['er', 'Капитал/активы', 1], ['cr', 'Ликвидность', 1], ['ic', 'Покрытие %', 1], ['at', 'Оборачиваемость', 1]];
export const BMX = [
  ['Рост', [['lg', 'Рост кредитов', '%', 1, 'кредитный портфель к прошлому году'], ['dg', 'Рост депозитов', '%', 1, 'депозиты клиентов к прошлому году']]],
  ['Доходность', [['nim', 'NIM — чистая процентная маржа', '%', 1, 'ЧПД к средним процентным активам (стр. 2+3+4а+5а+6+7+8а формы №1)'], ['yiea', 'Доходность процентных активов', '%', 1, 'процентные доходы к средним процентным активам'], ['yl', 'Доходность кредитов', '%', 1, 'процентный доход по кредитам к портфелю'], ['cof', 'Стоимость фондирования', '%', -1, 'процентные расходы к обязательствам'], ['spr', 'Процентный спред', 'п.п.', 1, 'доходность кредитов минус стоимость фондирования'], ['nis', 'Доля непроцентных доходов', '%', 1, 'комиссии, валюта и прочее в операционном доходе']]],
  ['Эффективность', [['cir', 'Расходы к доходам', '%', -1, 'операционные расходы к операционному доходу'], ['roe', 'ROE', '%', 1, 'прибыль на капитал, годовая'], ['roa', 'ROA', '%', 1, 'прибыль на активы, годовая']]],
  ['Качество кредитов', [['cor', 'Стоимость риска', '%', -1, 'новые резервы к кредитному портфелю'], ['res', 'Резервы к кредитам', '%', -1, 'накопленные резервы к портфелю']]],
  ['Структура активов', [['iea', 'Процентные активы', '%', 1, 'доля активов, которые приносят процентный доход']]],
  ['Фондирование и капитал', [['ldr', 'Кредиты к депозитам', '%', -1, 'кредиты на 100 сум депозитов клиентов'], ['dsh', 'Депозиты в фондировании', '%', 1, 'доля депозитов клиентов в обязательствах'], ['tdsh', 'Срочные депозиты', '%', 1, 'доля срочных в депозитах клиентов — чем больше, тем стабильнее'], ['er', 'Капитал к активам', '%', 1, 'доля собственного капитала'], ['liq', 'Ликвидные активы', '%', 1, 'касса, ЦБ и банки к активам']]],
  ['Оценка рынком', [['pe', 'P/E', '×', -1, 'цена к прибыли'], ['pb', 'P/B', '×', -1, 'цена к капиталу'], ['dy', 'Див. доходность', '%', 1, 'последний дивиденд к цене']]],
];
export const BSM = [['lg', 'Рост кредитов', 1], ['dg', 'Рост депозитов', 1], ['nim', 'NIM', 1], ['iea', 'Процентные активы', 1], ['spr', 'Спред', 1], ['nis', 'Непроц. доходы', 1], ['cir', 'Расходы/доходы', -1], ['roe', 'ROE', 1], ['roa', 'ROA', 1], ['cor', 'Стоимость риска', -1], ['res', 'Резервы', -1], ['ldr', 'Кредиты/депозиты', -1], ['er', 'Капитал/активы', 1], ['liq', 'Ликвидность', 1]];

// ------------------------------------------------------------------ peers
/**
 * The comparison group at period i: every issuer of the same kind whose
 * indicators exist then, with today's market multiples.
 */
export function peerAt(group, kind, i, market = {}) {
  const out = {};
  for (const [t, co] of Object.entries(group)) {
    if (co.kind !== kind) continue;
    const h = history(co)[i];
    if (!h) continue;
    if (kind === 'bank' ? h.roe == null && h.nim == null : h.nm == null && h.roe == null) continue;
    const m = market[t] || {};
    out[t] = { ...h, y: i, pe: m.pe ?? null, pb: m.pb ?? null, dy: m.dy ?? null };
  }
  return out;
}

/** Self and peer percentiles of each metric (ТЗ «Процентили для „Коэффициентов“»). */
export function scores(co, sel, peers, pool, metrics) {
  const H = history(co), me = peers[co.ticker] || {};
  return metrics.map(([k, l, dir]) => {
    const ys = co.grid.all.filter(i => i <= sel && H[i][k] != null);
    if (!ys.length) return null;
    const last = ys[ys.length - 1], lv = H[last][k];
    const prev = ys.filter(i => i !== last && i !== co.grid.ytd).map(i => H[i][k]);
    const self = prev.length >= 2 ? (prev.filter(v => (v - lv) * dir < 0).length + prev.filter(v => v === lv).length / 2) / prev.length * 100 : null;
    const mv = me[k], pv = pool.map(x => peers[x]?.[k]).filter(v => v != null);
    const below = mv != null && pv.length >= 2 ? pv.filter(v => v < mv).length / pv.length * 100 : null;
    return { k, l, dir, self, peer: below == null ? null : (dir > 0 ? below : 100 - below), lv, last };
  }).filter(Boolean);
}

// ------------------------------------------------------------ data quality
export const DQROWS = [['have', 'Отчёт есть', 'годовой или за 9 месяцев'], ['bal', 'Баланс сходится', 'активы = капитал + обязательства'], ['part', 'Итоги = сумма частей', 'строки внутри разделов'], ['pl', 'Арифметика ОПУ', 'выручка → прибыль'], ['zero', 'Нет нулей вместо пропусков', 'пустое значение записано как 0'], ['jump', 'Нет скачков в разы', 'ошибка в тысячах / миллионах']];
const pctd = (a, b) => b ? Math.abs(a - b) / Math.abs(b) * 100 : null;

/** Statement checks per period (ТЗ «Где именно расходится»). */
export function dqChecks(co, unit = 'bn') {
  const out = [], Y = co.grid.short, U = UNIT_LABEL[unit], f = v => money(v, unit), g = co.g;
  const add = (lvl, row, y, txt) => out.push({ lvl, row, y, txt });
  if (co.kind === 'bank') {
    const V = bankChecked(co);
    for (let i = 0; i < co.grid.n; i++) {
      const A = g('A', i), L = g('L', i), E = g('E', i);
      if (A == null && g('NP', i) == null) { if (i !== co.grid.ytd) add('info', 'have', i, `Нет отчёта за ${Y[i]}`); continue; }
      if (A != null && L != null && E != null) { const pc = Math.abs(A - L - E) / A * 100; if (pc > 8) add('block', 'bal', i, `Активы ${f(A)}, обязательства + капитал ${f(L + E)} ${U} — разница ${nf(pc, 1)}%`); else if (pc > 0.5) add('warn', 'bal', i, `Активы и пассивы расходятся на ${nf(pc, 1)}%`); }
      else if (A != null) add('block', 'bal', i, 'В балансе нет итога обязательств или капитала');
      if (V[i].bal && (g('NL', i) == null || g('NL', i) <= 0.1 * A)) add('warn', 'part', i, 'Кредиты меньше 10% активов — строка, похоже, не заполнена');
      const ds = (g('DD', i) || 0) + (g('SD', i) || 0) + (g('TD', i) || 0), DEP = g('DEP', i);
      if (DEP > 0 && ds > 0 && pctd(ds, DEP) > 5) add('warn', 'part', i, `Депозиты по видам (${f(ds)}) не сходятся с итогом депозитов (${f(DEP)} ${U})`);
      if (V[i].bal && V[i].GL != null && V[i].IEA == null) add('warn', 'part', i, 'Процентные активы вне 30–105% активов — строки 2–8а, похоже, заполнены с ошибкой');
      const II = g('II', i), NP = g('NP', i), PBT = g('PBT', i);
      if (II != null && II <= 0) add('block', 'pl', i, 'Процентные доходы нулевые или отрицательные');
      else if (II != null && !bankPlOk(co, i)) add('block', 'jump', i, 'Процентные доходы в разы меньше соседних лет — похоже на ошибку в единицах; отчёт о прибылях за этот период не используется');
      if (NP != null && PBT != null && NP > PBT * 1.02 && PBT > 0) add('warn', 'pl', i, 'Чистая прибыль больше прибыли до налога');
      if (II === 0 || NP === 0) add('warn', 'zero', i, 'Ноль вместо пустого значения');
      const A0 = i > 0 ? g('A', i - 1) : null;
      if (A && A0 && (A / A0 > 8 || A / A0 < 1 / 8)) add('block', 'jump', i, `Активы изменились в ${nf(Math.max(A / A0, A0 / A), 0)} раз за год — похоже на ошибку в единицах`);
    }
    return out;
  }
  for (let i = 0; i < co.grid.n; i++) {
    const A = g('F1400', i), E = g('F1480', i), L = g('F1770', i), R = g('F2010', i);
    if (A == null && R == null) { if (i !== co.grid.ytd) add('info', 'have', i, `Нет годового отчёта за ${Y[i]}`); continue; }
    if (A != null && E != null && L != null) { const pc = Math.abs(A - E - L) / A * 100; if (pc > 3) add('block', 'bal', i, `Активы ${f(A)}, капитал + обязательства ${f(E + L)} ${U} — разница ${nf(pc, 1)}%`); else if (pc > 0.5) add('warn', 'bal', i, `Активы и пассивы расходятся на ${nf(pc, 1)}%`); }
    else if (A != null) add('block', 'bal', i, 'В балансе нет итога капитала или обязательств');
    const NC = g('F1130', i), CA = g('F1390', i);
    if (A && NC != null && NC > A * 1.01) add('block', 'bal', i, `Внеоборотные активы (${f(NC)}) больше итога баланса (${f(A)} ${U})`);
    if (A && NC != null && CA != null && pctd(NC + CA, A) > 1) add('warn', 'part', i, `Внеоборотные + оборотные (${f(NC + CA)}) не равны итогу активов (${f(A)} ${U})`);
    const C = g('F2020', i), GP = g('F2030', i);
    if (R && C != null && GP != null && Math.abs(R + C - GP) > Math.abs(R) * 0.01) add('warn', 'pl', i, `Выручка − себестоимость = ${f(R + C)}, а валовая прибыль в отчёте ${f(GP)} ${U}`);
    const PBT = g('F2240', i), TX = g('F2250', i), NP = g('F2270', i);
    if (R && PBT != null && TX != null && NP != null && Math.abs(PBT + TX - NP) > Math.abs(R) * 0.01) add('warn', 'pl', i, `Прибыль до налога − налог = ${f(PBT + TX)}, а чистая прибыль ${f(NP)} ${U}`);
    for (const k of ['F2010', 'F1400']) {
      const v = g(k, i), nb = [i > 0 ? g(k, i - 1) : null, g(k, i + 1)].filter(x => x > 0);
      if (v === 0 && nb.length) add('warn', 'zero', i, `${k === 'F2010' ? 'Выручка' : 'Активы'} = 0 при ненулевых соседних годах — вероятно, ноль вместо пропуска`);
    }
    const A0 = i > 0 ? g('F1400', i - 1) : null;
    if (A && A0) { const r = A / A0; if (r > 8 || r < 1 / 8) add('block', 'jump', i, `Активы изменились в ${nf(Math.max(r, 1 / r), 0)} раз за год — похоже на ошибку в единицах`); }
    const R0 = i > 0 && i !== co.grid.ytd ? g('F2010', i - 1) : null;
    if (R && R0 > 0) { const r = R / R0; if (r > 8 || r < 1 / 8) add('warn', 'jump', i, `Выручка изменилась в ${nf(Math.max(r, 1 / r), 0)} раз за год`); }
  }
  return out;
}
export const dqSummary = (co, unit) => { const c = dqChecks(co, unit); return { block: c.filter(x => x.lvl === 'block').length, warn: c.filter(x => x.lvl === 'warn').length, c }; };

// ------------------------------------------------------------ statement rows
export const LABEL = {
  F2010: 'Чистая выручка от реализации', F2020: 'Себестоимость реализованной продукции', F2030: 'Валовая прибыль', F2040: 'Расходы периода',
  F2050: '— расходы по реализации', F2060: '— административные расходы', F2070: '— прочие операционные расходы', F2090: 'Прочие доходы основной деятельности',
  F2100: 'Прибыль от основной деятельности', F2110: 'Доходы от финансовой деятельности', F2130: '— в т.ч. проценты', F2180: 'Расходы в виде процентов',
  F2240: 'Прибыль до налогообложения', F2250: 'Налог на прибыль', F2270: 'Чистая прибыль',
  F1012: 'Основные средства', F1022: 'Нематериальные активы', F1030: 'Долгосрочные инвестиции', F1100: 'Капитальные вложения', F1130: 'Итого внеоборотные активы',
  F1140: 'Запасы', F1210: 'Дебиторская задолженность', F1320: 'Денежные средства', F1370: 'Краткосрочные инвестиции', F1390: 'Итого оборотные активы',
  F1400: 'Всего активов', F1410: 'Уставный капитал', F1420: 'Добавочный капитал', F1430: 'Резервный капитал', F1450: 'Нераспределённая прибыль',
  F1480: 'Всего собственный капитал', F1490: 'Долгосрочные обязательства', F1570: '— долгосрочные кредиты банков', F1580: '— прочие долгосрочные займы',
  F1600: 'Краткосрочные обязательства', F1730: '— краткосрочные кредиты банков', F1740: '— прочие краткосрочные займы', F1770: 'Всего обязательств',
};
export const PL_ROWS = ['F2010', 'F2020', 'F2030', 'F2040', 'F2050', 'F2060', 'F2070', 'F2090', 'F2100', 'F2110', 'F2130', 'F2180', 'F2240', 'F2250', 'F2270'];
export const BS_ROWS = ['F1012', 'F1022', 'F1030', 'F1100', 'F1130', 'F1140', 'F1210', 'F1320', 'F1370', 'F1390', 'F1400', 'F1410', 'F1420', 'F1430', 'F1450', 'F1480', 'F1490', 'F1570', 'F1580', 'F1600', 'F1730', 'F1740', 'F1770'];
export const TOTALS = new Set(['F2030', 'F2100', 'F2240', 'F2270', 'F1130', 'F1390', 'F1400', 'F1480', 'F1770']);
export const ASSET_PARTS = [['Основные средства', ['F1012'], '#a39ae6'], ['Нематериальные', ['F1022'], '#8e86d6'], ['Инвестиции', ['F1030', 'F1370'], '#70b2de'], ['Капвложения', ['F1100'], '#7f9cdc'], ['Запасы', ['F1140'], '#d6a35e'], ['Дебиторка', ['F1210'], '#df9a7e'], ['Деньги', ['F1320'], '#52bd92']];
export const LIAB_PARTS = [['Собственный капитал', 'F1480', '#52bd92'], ['Долгосрочные обязательства', 'F1490', '#7f9cdc'], ['Краткосрочные обязательства', 'F1600', '#e2807a']];
export const BANK_ROWS = {
  pl: [['II', 'Процентные доходы'], ['IL', '— по кредитам'], ['IE', 'Процентные расходы'], ['NII', 'Чистый процентный доход', 1], ['PR', 'Резервы на возможные потери'], ['NI', 'Непроцентные доходы'], ['NE', 'Непроцентные расходы'], ['OPX', 'Операционные расходы'], ['PBT', 'Прибыль до налога', 1], ['NP', 'Чистая прибыль', 1]],
  bs: [['CASH', 'Касса'], ['CBU', 'Средства в ЦБ (стр. 2)'], ['IB', 'Средства в других банках (стр. 3)'], ['TS', 'Ценные бумаги (стр. 4а)'], ['INVG', 'Инвестиции до резервов (стр. 5а)'], ['REPO', 'Обратное РЕПО (стр. 6)'], ['GL', 'Кредиты и лизинг, брутто (стр. 7)'], ['RES', '— резервы по кредитам'], ['NL', 'Кредиты, чистые', 1], ['IEA', 'Процентные активы, оценка', 1], ['A', 'Всего активов', 1], ['DD', 'Депозиты до востребования'], ['SD', 'Сберегательные депозиты'], ['TD', 'Срочные депозиты'], ['DEP', 'Депозиты клиентов, всего', 1], ['DUE', 'Средства других банков'], ['BOR', 'Привлечённые кредиты'], ['SUB', 'Субординированный долг'], ['L', 'Всего обязательств', 1], ['E', 'Собственный капитал', 1]],
};
/** A bank statement cell: derived lines come from the checked balance. */
export const bankValue = (co, k, i) => ['NII', 'GL', 'IEA'].includes(k) ? bankChecked(co)[i][k] : co.g(k, i);
export const RVSETS = {
  fin: [['rev', 'Выручка', 'Выручка за последний годовой отчёт, в выбранных единицах'], ['ebitda', 'EBITDA', 'Операционная прибыль плюс износ и амортизация за год, в выбранных единицах. Износ взят как прирост накопленного износа в балансе — это оценка'], ['np', 'Чистая прибыль', 'Чистая прибыль за год, в выбранных единицах'], ['gm', 'Валовая маржа, %', 'Выручка минус себестоимость, к выручке'], ['om', 'Опер. маржа, %', 'Прибыль от основной деятельности к выручке'], ['em', 'EBITDA-маржа, %', 'EBITDA к выручке'], ['nm', 'Чистая маржа, %', 'Чистая прибыль к выручке'], ['rg', 'Рост выручки, %', 'Выручка к прошлому году'], ['eq', 'Капитал', 'Собственный капитал на конец года, в выбранных единицах'], ['as', 'Активы', 'Всего активов на конец года, в выбранных единицах']],
  qual: [['roe', 'ROE, %', 'Прибыль на капитал'], ['roa', 'ROA, %', 'Прибыль на активы'], ['gm', 'Валовая маржа, %', 'Выручка минус себестоимость, к выручке'], ['om', 'Опер. маржа, %', 'Прибыль от основной деятельности к выручке'], ['de', 'Долг / капитал', 'Обязательства на 1 сум капитала'], ['cr', 'Ликвидность', 'Оборотные активы к краткосрочным долгам']],
  mkt: [['pe', 'P/E', 'Цена к прибыли'], ['pb', 'P/B', 'Цена к капиталу'], ['ep', 'E/P, %', 'Прибыль к цене'], ['dy', 'Див. доходность, %', 'Последний дивиденд к цене'], ['cagr', 'Рост за 5 лет, %', 'Среднегодовой рост выручки за 5 лет']],
};
export const MONEY_KEYS = ['rev', 'np', 'eq', 'as', 'ebitda', 'NL', 'DEP', 'E', 'NP'];
export const BANK_RVSETS = {
  fin: [['as', 'Активы'], ['NL', 'Кредиты'], ['DEP', 'Депозиты'], ['E', 'Капитал'], ['NP', 'Прибыль'], ['lg', 'Рост кредитов, %']],
  prof: [['roe', 'ROE, %'], ['roa', 'ROA, %'], ['nim', 'NIM, %'], ['yiea', 'Доходность проц. активов, %'], ['spr', 'Спред, п.п.'], ['cir', 'Расходы к доходам, %'], ['nis', 'Непроц. доходы, %']],
  risk: [['cor', 'Стоимость риска, %'], ['res', 'Резервы к кредитам, %'], ['ldr', 'Кредиты к депозитам, %'], ['dsh', 'Депозиты в фондировании, %'], ['tdsh', 'Срочные депозиты, %'], ['iea', 'Процентные активы, %'], ['er', 'Капитал к активам, %'], ['liq', 'Ликвидные активы, %']],
  mkt: [['pe', 'P/E'], ['pb', 'P/B'], ['dy', 'Див. доходность, %']],
};
export const CHORD_COLORS = ['#7f9cdc', '#d6a35e', '#70b2de', '#df9a7e', '#66c4a0', '#c98dc0', '#b9be78', '#e2807a', '#9aa3b5', '#8dbdb3', '#b9a2df'];
/** Waterfall segments: totals restart from zero, steps add to the running sum. */
export function bridge(steps) {
  let cum = 0;
  const segs = steps.map(([l, v, k, sub]) => {
    if (v == null) return null;
    let a, b;
    if (k === 'tot') { a = 0; b = v; cum = v; } else { a = cum; b = cum + v; cum = b; }
    return { l, v, k, sub, a: Math.min(a, b), b: Math.max(a, b) };
  }).filter(Boolean);
  const lo = Math.min(0, ...segs.map(s => s.a)), hi = Math.max(1e-9, ...segs.map(s => s.b));
  return { segs, lo, X: v => (v - lo) / (hi - lo) * 100 };
}
