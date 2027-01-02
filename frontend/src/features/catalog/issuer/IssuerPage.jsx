/**
 * The catalogue issuer page of the ТЗ «каталог эмитентов UZStock — общее»:
 * industrial issuers and banks, one «Год / Суммы / Валюта» bar for every
 * tab, and on a phone an app shell with a bottom bar and sheets.
 *
 * Every figure is computed by the server (server/catalog/issuer_*.py) for
 * every period at once: /view for the issuer's own tabs, /compare for its
 * peers, /dividends for «Дивиденды», /api/admin/catalog/issuer-registry for the list under
 * «Качество данных». What the other tabs need is read ahead (useReadAhead).
 * Changing the year or the scale asks the server nothing; changing the
 * currency reads the dollar version once.
 */
import React from 'react';
import { PinnedCard } from './PinnedCard.jsx';
import { useCatalogRequests } from '../../../shared/CatalogData.jsx';
import { issuerDisplayName } from '../../../lib/issuerDisplayName.js';
import { sectorLabel } from '../../../shared/marketCopy.jsx';
import { useScreenData } from '../terminal/TerminalPanels.jsx';
import { offered, useCatalogFunctions } from '../../../lib/siteSwitches.js';
import { reportScreenLoad } from '../../../lib/terminalJournal.js';
import { canPreload, preloadWhenIdle } from '../../../lib/preloadViews.js';
import { BankBS, BankOverview, BankPL, BankPeers } from './BankTabs.jsx';
import { PeersTab, RatioTab } from './CompareTabs.jsx';
import { DividendsTab, NewsTab, QualityTab, ReportsTab, ValuationTab } from './ExtraTabs.jsx';
import { IndustryBS, IndustryOverview, IndustryPL } from './IndustryTabs.jsx';
import { StandardSwitch } from './common.jsx';
import { BottomNav, IssuerSheet, MoreSheet, PeriodSheet, sectionOf, sections } from './MobileShell.jsx';
import { lang, setLang, t, tn } from './i18n.js';
import { UNIT_LABEL, availYears, company, defaultScale, dfmt, money, nf, paramFromKey, plReported, scaleForCurrency, selYear, unitText } from './model.js';
import './issuer.css';

export const TABS = [['SUM', 'Обзор'], ['PL', 'Прибыль и убыток'], ['BS', 'Баланс'], ['RAT', 'Коэффициенты'], ['FV', 'Оценка'], ['RV', 'Аналоги'], ['DVD', 'Дивиденды'], ['CF', 'Отчёты'], ['CN', 'Новости']];
const WITH_YEAR = new Set(['SUM', 'PL', 'BS', 'RAT', 'RV']);
const NEEDS_PEERS = new Set(['RAT', 'RV']);
// Their cards repeat an enterprise's own coefficients, which come with the comparison; today's prices are not needed.
const NEEDS_COEF = new Set(['PL', 'BS']);
const YEAR_KEY = 'uz_catalog_period', UNIT_KEY = 'uz_catalog_unit', CCY_KEY = 'uz_catalog_ccy';
const PHONE = '(max-width: 620px)';

const issuerUrl = (ticker, what, params = {}) => `/api/catalog/issuer/${encodeURIComponent(ticker)}/${what}${Object.keys(params).length ? `?${new URLSearchParams(params)}` : ''}`;
const newsUrl = ticker => `/api/news/ticker/${encodeURIComponent(ticker)}?limit=30&days=90`;
const status = error => Number(/HTTP (\d{3})/.exec(error?.message || '')?.[1]) || 0;
const urlParam = name => new URL(window.location.href).searchParams.get(name);
function writeParams(values) {
  const url = new URL(window.location.href);
  for (const [k, v] of Object.entries(values)) { if (v) url.searchParams.set(k, v); else url.searchParams.delete(k); }
  const next = url.pathname + url.search + url.hash;
  if (next !== window.location.pathname + window.location.search + window.location.hash) window.history.replaceState(window.history.state, '', next);
}
const stored = key => { try { return localStorage.getItem(key); } catch { return null; } };
const store = (key, value) => { try { localStorage.setItem(key, value); } catch { /* private mode */ } };
/** URL ?y=2025 | ?y=2026-09-30 ↔ grid key '2025' | 'asof:2026-09-30'. */
const keyFromParam = v => !v ? null : /^\d{4}$/.test(v) ? v : /^\d{4}-\d{2}-\d{2}$/.test(v) ? `asof:${v}` : null;
const initialCcy = () => (urlParam('c') || stored(CCY_KEY) || '').toUpperCase() === 'USD' ? 'USD' : 'UZS';
const SCALES = ['bn', 'mn', 'th'];
// A link names its scale only when it differs from its currency's default; a
// link that names the currency takes the scale from itself, not from storage.
const initialUnit = ccy => SCALES.includes(urlParam('u')) ? urlParam('u')
  : !urlParam('c') && SCALES.includes(stored(UNIT_KEY)) ? stored(UNIT_KEY) : defaultScale(ccy);

export function useMedia(query) {
  const [match, setMatch] = React.useState(() => window.matchMedia(query).matches);
  React.useEffect(() => { const m = window.matchMedia(query), on = () => setMatch(m.matches); m.addEventListener('change', on); return () => m.removeEventListener('change', on); }, [query]);
  return match;
}

/**
 * One server payload read through the catalog cache. The previous payload
 * stays on screen while the next one (another currency) loads. `ticker` and
 * `func` name the tab that waits for it: a slow or failed read is reported
 * under them, as every read of this page must be.
 */
function useServerRead(url, { ticker, func }) {
  const { read, peek, version } = useCatalogRequests();
  const [attempt, setAttempt] = React.useState(0);
  const [state, setState] = React.useState({});
  React.useEffect(() => {
    if (!url) return undefined;
    let alive = true;
    const startedAt = performance.now();
    const report = failure => reportScreenLoad({ ticker, func, form: 'NSBU', startedAt, ...failure });
    const kept = peek(url);
    setState(s => kept ? { url, data: kept } : ({ url, loading: true, prev: s.data ? { url: s.url, data: s.data } : s.prev || null }));
    read(url)
      .then(data => { if (alive) { setState({ url, data }); report(); } })
      .catch(error => {
        if (!alive) return;
        setState(s => ({ url, error: status(error) || 'network', prev: s.prev }));
        // 404 is an issuer without NSBU statements, which the page says itself.
        if (![401, 403, 404].includes(status(error))) report({ error: error.message, errorId: error.errorId });
      });
    return () => { alive = false; };
  }, [url, read, peek, version, attempt, ticker, func]);
  // An answer already here is drawn at once, not after a placeholder.
  const kept = url && state.url !== url ? peek(url) : null;
  return { ...(state.url === url ? state : kept ? { url, data: kept } : { loading: !!url }), retry: () => setAttempt(n => n + 1) };
}

// How long a reader stays on a settled page before the other tabs are read.
const SETTLED_MS = 1000;

/**
 * What the tabs nobody has opened yet will ask for, read one after another
 * while the browser is idle, so that their first click finds the answer. It
 * waits for the open tab's own reads (`settled`), stops when the addresses
 * change, and says nothing of a failure: opening the tab asks again.
 */
function useReadAhead(urls, settled) {
  const { read, peek, version } = useCatalogRequests();
  const wanted = urls.join(' ');
  React.useEffect(() => {
    if (!settled) return undefined;
    let stop = () => {};
    const timer = setTimeout(() => {
      stop = preloadWhenIdle(wanted.split(' ').map(url => ({ preload: async () => { if (!peek(url)) await read(url); } })));
    }, SETTLED_MS);
    return () => { clearTimeout(timer); stop(); };
  }, [wanted, settled, read, peek, version]);
}

/**
 * The comparison is read twice in parallel: without today's prices (fast,
 * statements only) and with them; the priced version wins when it arrives,
 * so the market multiples never hold the comparison back. A tab that shows no
 * price asks for the first alone (`own`).
 */
function useCompare(ticker, ccy, enabled, own) {
  const plain = useServerRead(enabled || own ? issuerUrl(ticker, 'compare', { ccy }) : null, { ticker, func: 'RV' });
  const priced = useServerRead(enabled ? issuerUrl(ticker, 'compare', { ccy, market: 'true' }) : null, { ticker, func: 'RV' });
  const data = priced.data || plain.data || null;
  // Until today's prices are here nobody can say a share has none.
  const prices = priced.data ? null : priced.error ? 'failed' : 'loading';
  return { data, prices, error: !data && plain.error ? plain.error : null, retry: () => { plain.retry(); priced.retry(); } };
}

/** The valuation, calculated by the server from the market table it keeps ready for every issuer. */
function useValuation(ticker, enabled) {
  const { read, peek, version } = useCatalogRequests();
  const [state, setState] = React.useState(null);
  const [attempt, setAttempt] = React.useState(0);
  const url = ticker ? `/api/admin/terminal/valuation/${encodeURIComponent(ticker)}?form=NSBU&scope=separate` : null;
  React.useEffect(() => {
    if (!enabled || !url) return undefined;
    let alive = true;
    const startedAt = performance.now();
    const report = failure => reportScreenLoad({ ticker, func: 'FV', form: 'NSBU', startedAt, ...failure });
    const cached = peek(url);
    setState(cached ? { url, data: cached } : { url, loading: true });
    read(url).then(data => { if (alive) { setState({ url, data }); report(); } }, error => {
      if (!alive) return;
      const forbidden = [401, 403].includes(status(error));
      setState(forbidden ? { url, forbidden } : { url, error: true });
      if (!forbidden) report({ error: error.message, errorId: error.errorId });
    });
    return () => { alive = false; };
  }, [url, ticker, enabled, read, peek, version, attempt]);
  return state && state.url === url ? { ...state, retry: () => setAttempt(n => n + 1) } : (enabled ? { loading: true } : null);
}

const INITIAL_UI = phone => ({ plv: phone ? 'bridge' : 'flow', rv: { sort: 'rev', dir: -1, own: true, more: false, view: 'fin' }, brv: { view: 'fin', sort: 'as', dir: -1 }, mx: { own: true }, ch: 'peers', chSel: null, cf: 'NSBU', cn: 'all', dqf: 'all', freq: 'y' });

/** «1 $ = 12 650 сум»: the CBU rates the chosen period was converted at. */
function UsdNote({ co, sel }) {
  const r = co.rates?.[sel];
  if (!r) return null;
  const rate = v => v == null ? '—' : nf(v, 0);
  return <p className="gnote ccy-note">{t('Суммы в долларах США. Баланс пересчитан по курсу ЦБ на дату баланса ({d}: 1 $ = {s} сум), отчёт о прибылях — по среднему курсу ЦБ за период (1 $ = {f} сум). Коэффициенты считаются в сумах.', { d: dfmt(r.date), s: rate(r.stock), f: rate(r.flow) })}</p>;
}

export function IssuerPage({ ticker, companies = [], func, onFunc, onOpenIssuer, index, user, apiFetch, form, onForm, onSync, syncing, theme, onToggleTheme, onAnalyze, reportsExtra, language = 'ru', children }) {
  setLang(language);
  const phone = useMedia(PHONE);
  const access = useCatalogFunctions(), SECTIONS = sections(access);
  const tab = func;
  const [ccy, setCcyState] = React.useState(initialCcy);
  const [ccyNotice, setCcyNotice] = React.useState(false);
  const view = useServerRead(form === 'MSFO' || func === 'REC' || !ticker ? null : issuerUrl(ticker, 'view', { ccy }), { ticker, func: 'SUM' });
  const [unit, setUnitState] = React.useState(() => initialUnit(ccy));
  const [periodKey, setPeriodKey] = React.useState(() => keyFromParam(urlParam('y')) || keyFromParam(stored(YEAR_KEY)));
  const [ui, setUiState] = React.useState(() => INITIAL_UI(window.matchMedia(PHONE).matches));
  const setUi = React.useCallback(patch => setUiState(s => ({ ...s, ...patch })), []);
  const [sheet, setSheet] = React.useState(null);
  // A section remembers the tab it was opened on, also when the page was opened by link.
  const [sectionTabs, setSectionTabs] = React.useState(() => ({ fin: func === 'BS' ? 'BS' : 'PL', cmp: func === 'RV' ? 'RV' : 'RAT', val: func === 'DVD' ? 'DVD' : 'FV' }));
  React.useEffect(() => { setUi({ chSel: null, cf: 'NSBU', cn: 'all' }); }, [ticker, setUi]);

  const writeUnit = React.useCallback((u, c) => { setUnitState(u); store(UNIT_KEY, u); writeParams({ u: u === defaultScale(c) ? null : u }); }, []);
  const setUnit = u => writeUnit(u, ccy);
  const setCcy = React.useCallback(c => {
    if (c === ccy) return;
    writeUnit(scaleForCurrency(unit, ccy, c), c);
    setCcyState(c); store(CCY_KEY, c); writeParams({ c: c === 'USD' ? 'usd' : null });
  }, [ccy, unit, writeUnit]);
  // Without the CBU dollar rates the page says so and goes back to sums.
  React.useEffect(() => { if (view.error === 503 && ccy === 'USD') { setCcyNotice(true); setCcy('UZS'); } }, [view.error, ccy, setCcy]);
  React.useEffect(() => { if (ccy === 'USD') setCcyNotice(false); }, [ccy]);

  // While another currency loads, the same issuer's figures stay on screen.
  const ownPrefix = ticker ? issuerUrl(ticker, 'view') : '';
  const shown = view.data || (view.prev?.url.startsWith(`${ownPrefix}?`) ? view.prev.data : null);
  const co = React.useMemo(() => shown?.supported ? company(ticker, shown) : null, [shown, ticker]);
  const grid = co?.grid;
  const hasData = co && availYears(co).length > 0;
  const sel = co ? selYear(co, periodKey != null ? grid.index[periodKey] : null) : 0;
  const shownCcy = shown?.ccy || 'UZS';

  const choosePeriod = i => { const key = grid.keys[i]; setPeriodKey(key); store(YEAR_KEY, key); writeParams({ y: paramFromKey(key) }); };
  React.useEffect(() => { if (periodKey) writeParams({ y: paramFromKey(periodKey) }); if (unit !== 'bn') writeParams({ u: unit }); if (ccy === 'USD') writeParams({ c: 'usd' }); }, [ticker]); // eslint-disable-line react-hooks/exhaustive-deps

  const needPeers = !!co && (NEEDS_PEERS.has(tab) || (co.kind === 'bank' && tab === 'SUM'));
  const needCoef = co?.template === 'industry' && NEEDS_COEF.has(tab);
  const cmp = useCompare(ticker, shownCcy, needPeers, needCoef);
  const compare = cmp.data?.supported ? cmp.data : null;
  // «Кварталы» are read when first asked for, in the currency on screen; every quarter comes at once.
  const qRead = useServerRead(co?.kind === 'industry' && ui.freq === 'q' ? issuerUrl(ticker, 'quarters', { ccy: shownCcy }) : null, { ticker, func: 'PL' });
  // The auditor's tables are the administrator's: their addresses answer nobody else.
  const isAdmin = Boolean(user?.is_admin || user?.admin_role === 'administrator'), audited = co && tab === 'DQ' && isAdmin;
  const registry = useServerRead(audited ? '/api/admin/catalog/issuer-registry' : null, { ticker, func: 'DQ' });
  const quality = useServerRead(audited ? `/api/admin/catalog/issuer/${encodeURIComponent(ticker)}/quality?ccy=${shownCcy}` : null, { ticker, func: 'DQ' });
  const adminBadge = useServerRead(audited ? `/api/admin/audit/badge/${encodeURIComponent(ticker)}` : null, { ticker, func: 'DQ' });
  const calcChecks = useServerRead(co && tab === 'DQ' ? issuerUrl(ticker, 'calculation-checks') : null, { ticker, func: 'DQ' });
  const quarters = { data: qRead.data?.supported ? qRead.data : null, error: qRead.error || (qRead.data && !qRead.data.supported ? 'unsupported' : null), retry: qRead.retry };
  const badgeState = useScreenData(co ? `/api/audit/badge/${encodeURIComponent(ticker)}` : null, { ticker, func: 'DQ', form: 'NSBU' });
  const badge = badgeState.data || null;

  const meta = companies.find(c => c.ticker === ticker || (c.tickers || []).includes(ticker)) || {};
  const issuers = React.useMemo(() => compare?.issuers || {}, [compare]);
  const sector = index?.display_sector || index?.sector || meta.sector || compare?.sector || 'other';
  const names = React.useMemo(() => { const n = {}; companies.forEach(c => { n[c.ticker] = issuerDisplayName(c, c.ticker); }); Object.entries(issuers).forEach(([x, i]) => { n[x] = n[x] || issuerDisplayName(i, x); }); return n; }, [companies, issuers]);
  const sectorOf = x => sectorLabel(lang(), issuers[x]?.sector || companies.find(c => c.ticker === x)?.sector || 'other');
  const peers = React.useMemo(() => {
    const entry = compare?.sel?.[sel];
    if (!entry) return null;
    const year = compare.years[entry.year];
    return { year: entry.year, at: year.at, all: year.all, same: year.same, cbu: year.cbu || null, prices: cmp.prices, live: compare.live ?? null, today: compare.years[compare.live]?.at[co?.ticker] || null, coef: compare.coef || null, issuers: compare.issuers || {}, entry,
      // The company's row of the full year its profit is compared on, where it has no twelve months (server: issuer_compare.on_year).
      base: entry.of == null ? null : compare.years[entry.of]?.at[co?.ticker] || {} };
  }, [compare, sel, co?.ticker, cmp.prices]);

  // «Анализ» is written in Russian; the other languages keep the report's conclusion.
  const inRussian = lang() === 'ru', wantsReport = co && tab === 'SUM' && co.kind !== 'bank' && !inRussian;
  const analysis = useServerRead(co && tab === 'SUM' && inRussian ? issuerUrl(ticker, 'analysis', { ccy: shownCcy }) : null, { ticker, func: 'SUM' });
  const aiReport = useScreenData(wantsReport ? `/api/v1/issuers/${encodeURIComponent(ticker)}/ai-report?standard=nsbu&scope=separate&lang=${lang()}` : null, { ticker, func: 'SUM', form: 'NSBU' });
  const divState = useScreenData(co && (tab === 'DVD' || tab === 'FV') ? issuerUrl(ticker, 'dividends') : null, { ticker, func: 'DVD', form: 'NSBU' });
  const news = useScreenData(co && tab === 'CN' ? newsUrl(ticker) : null, { ticker, func: 'CN', form: 'NSBU' });
  // Every read below waits for the page to be known as industrial or bank:
  // the old screens that other templates keep make their own requests.
  const valuation = useValuation(ticker, !!co && tab === 'FV');

  const { read } = useCatalogRequests();
  const comparison = issuerUrl(ticker, 'compare', { ccy: shownCcy }), pricedComparison = issuerUrl(ticker, 'compare', { ccy: shownCcy, market: 'true' });
  const waits = [[needPeers || needCoef, cmp.data || cmp.error], [wantsReport, aiReport.data || aiReport.error],
    [tab === 'SUM' && inRussian, analysis.data || analysis.error],
    [tab === 'DVD' || tab === 'FV', divState.data || divState.error], [tab === 'CN', news.data || news.error], [tab === 'FV', valuation && !valuation.loading]];
  useReadAhead([issuerUrl(ticker, 'dividends'), newsUrl(ticker), comparison], hasData && !view.loading && waits.every(([asked, came]) => !asked || !!came));
  /** The reader is heading for a tab: ask for what it needs before the click lands. */
  const approach = code => {
    if (!co || !canPreload(navigator.connection)) return;
    const needs = NEEDS_PEERS.has(code) ? [comparison, pricedComparison] : code === 'DVD' ? [issuerUrl(ticker, 'dividends')] : code === 'CN' ? [newsUrl(ticker)] : [];
    needs.forEach(url => read(url).catch(() => {}));
  };

  const go = code => { if (code !== tab) onFunc(code); const s = sectionOf(code); if (SECTIONS[s]?.tabs) setSectionTabs(x => ({ ...x, [s]: code })); };
  const openIssuer = x => { onOpenIssuer(x); window.scrollTo({ top: 0, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); };

  // Only industrial issuers and banks have the new page; every other filing
  // template (insurers, leasing, a table without one) keeps the old screens.
  if (form === 'MSFO' || func === 'REC' || (view.data && !view.data.supported)) return children;

  const name = index?.company_name || meta.company_name ? issuerDisplayName(index?.company_name ? index : meta, ticker) : names[ticker] || ticker;
  const tickers = (index?.tickers?.length ? index.tickers : meta.tickers?.length ? meta.tickers : [ticker]);
  const reports = (meta.nsbu_count || 0) + (meta.msfo_count || 0) + (meta.audit_count || 0) || meta.total_count || 0;
  const last = co ? plReported(co, grid.n - 1) ? grid.short[grid.n - 1] : grid.short[Math.max(0, grid.n - 2)] : '—';
  const kindName = co?.kind === 'bank' ? t('Банк') : sectorLabel(lang(), sector);
  const reportsText = `${reports} ${tn(reports, 'отчёт', 'отчёта', 'отчётов')}`;
  const U = shownCcy === 'USD' ? `${t(UNIT_LABEL[unit])} $` : t(UNIT_LABEL[unit]);
  const years = co ? availYears(co) : [];
  const ctx = co && { co, kind: co.kind, grid, sel, years, choosePeriod, unit, ccy: shownCcy, U, UC: unitText(unit, shownCcy), f: v => money(v, unit), ui, setUi, peers, coef: compare?.coef || null, latest: compare?.years?.[compare.live]?.at[ticker] || null,
    peerState: { error: !!cmp.error, retry: cmp.retry }, registry: registry.data?.rows || null, registryState: { error: !!registry.error, retry: registry.retry }, names, sectorOf,
    sectorName: sectorLabel(lang(), sector), name, openIssuer, aiReport: aiReport.data?.status === 'unavailable' ? null : aiReport.data, aiReportError: aiReport.error, analysis, user, apiFetch, index, badge, badgeState: badgeState.error ? 'error' : badgeState.data ? 'ok' : 'loading',
    dividends: divState.data || null, dividendsState: divState.error ? 'error' : divState.data ? 'ok' : 'loading',
    isAdmin, quality: quality.data || null, qualityState: { error: !!quality.error, retry: quality.retry }, adminBadge: adminBadge.data || null,
    news, valuation, onAnalyze, reportsExtra, quarters, openTab: go, calcChecks: calcChecks.data || null, calcState: { error: !!calcChecks.error, retry: calcChecks.retry } };
  const warned = badge?.status === 'warning';
  const tabs = <nav className="tabs" role="tablist" aria-label={t('Разделы эмитента')}>
    {offered(TABS.map(([code, l]) => ({ code, l })), access).map(({ code: k, l }) => <button key={k} type="button" role="tab" aria-selected={tab === k} className={`tab ${tab === k ? 'on' : ''}`} onPointerEnter={() => approach(k)} onPointerDown={() => approach(k)} onFocus={() => approach(k)} onClick={() => go(k)}>{t(l)}</button>)}
    <button type="button" role="tab" aria-selected={tab === 'DQ'} className={`dq ${tab === 'DQ' ? 'on' : ''}`} onClick={() => go('DQ')} title={t('Качество данных')}>{t('Качество данных')}{warned && <i className="dqn" aria-label={t('Есть предупреждение')}>⚠</i>}</button>
  </nav>;
  const ccySwitch = <span className="seg ccy" role="group" aria-label={t('Валюта')}>{['UZS', 'USD'].map(c => <button key={c} type="button" className={ccy === c ? 'on' : ''} aria-pressed={ccy === c} aria-busy={ccy === c && ccy !== shownCcy ? true : undefined} onClick={() => setCcy(c)}>{c}</button>)}</span>;
  const gbar = co && hasData && WITH_YEAR.has(tab) && <div className="gbar">
    <span className="gl2">{t('Год')}</span><span className="seg" role="group" aria-label={t('Год')}>{years.map(i => <button key={i} type="button" className={i === sel ? 'on' : ''} aria-pressed={i === sel} onClick={() => choosePeriod(i)}>{grid.short[i]}</button>)}</span><span className="sp" />
    <span className="gl2">{t('Суммы')}</span><span className="seg" role="group" aria-label={t('Суммы')}>{['bn', 'mn', 'th'].map(u => <button key={u} type="button" className={unit === u ? 'on' : ''} aria-pressed={unit === u} onClick={() => setUnit(u)}>{unitText(u, shownCcy)}</button>)}</span>
    {ccySwitch}
  </div>;
  const notes = co && <>
    {ccyNotice && <p className="gnote" role="status">{t('Курсы ЦБ сейчас недоступны, поэтому суммы показаны в сумах. Попробуйте доллары позже.')}</p>}
    {shownCcy === 'USD' && WITH_YEAR.has(tab) && <UsdNote co={co} sel={sel} />}
  </>;

  let body;
  if (view.error === 404 || (shown && co && !hasData)) body = <div className="card placeholder" style={{ marginTop: 14 }}>{phone ? t('Отчётность ещё не загружена. Выберите другого эмитента в списке сверху.') : t('Отчётность ещё не загружена. Выберите другого эмитента в списке слева.')}</div>;
  else if (view.error && !co) body = <div className="card box err" role="alert" style={{ marginTop: 14 }}><b>{t('Не удалось загрузить данные')}</b> <button type="button" className="btn" onClick={view.retry}>{t('Повторить')}</button></div>;
  else if (!co) body = <Skeleton />;
  else {
    const bank = co.kind === 'bank';
    const T = { SUM: bank ? BankOverview : IndustryOverview, PL: bank ? BankPL : IndustryPL, BS: bank ? BankBS : IndustryBS, RAT: RatioTab, FV: ValuationTab, RV: bank ? BankPeers : PeersTab, DVD: DividendsTab, CF: ReportsTab, CN: NewsTab, DQ: QualityTab }[tab] || (bank ? BankOverview : IndustryOverview);
    body = <div className={`tabc-root${view.loading ? ' stale' : ''}`} aria-busy={!!view.loading}>{notes}<T ctx={ctx} /></div>;
  }

  const section = sectionOf(tab);
  const sub = SECTIONS[section]?.tabs;
  return <div className={`uzc${phone && co ? ' is-phone' : ''}`} data-uzt-skip="" data-testid="issuer-page" data-kind={co?.kind || ''} data-ccy={shownCcy} lang={lang()}>
    {phone ? <>
      <button type="button" className="card mhead" onClick={() => setSheet('issuers')} aria-haspopup="dialog">
        <span className="mtk mono">{ticker.slice(0, 5)}</span>
        <span className="mname"><b>{name}</b><small>{kindName} · {reportsText}</small></span>
        <span className="mchev" aria-hidden="true">▾</span>
      </button>
      {(co && hasData && WITH_YEAR.has(tab) || sub) && <div className="mbar">
        {co && hasData && WITH_YEAR.has(tab) && <button type="button" className="btn mper" onClick={() => setSheet('period')} aria-haspopup="dialog">{grid.short[sel]} · {unitText(unit, shownCcy)} ▾</button>}
        {sub && <span className="seg msub" role="tablist" aria-label={t(SECTIONS[section].label)}>{sub.map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => go(k)}>{t(l)}</button>)}</span>}
      </div>}
    </> : <>
      <PinnedCard><div className="chead"><div><h2>{name}</h2><div className="meta">{tickers.slice(0, 3).map(x => <span key={x} className="tkc">{x}</span>)}<span>{kindName}</span><span>{t('последний отчёт: {p}', { p: last })}</span><span>{t('{n} в базе', { n: reportsText })}</span></div></div><span className="sp" />
        <StandardSwitch msfoCount={meta.msfo_count} onForm={onForm} />
        {onSync && <button type="button" className="btn icon" title={t('Обновить данные компании')} aria-label={syncing ? t('Синхронизация...') : t('Обновить данные компании')} disabled={syncing} onClick={onSync}>↻</button>}</div></PinnedCard>
      {tabs}
      {gbar}
    </>}
    {body}
    {phone && <>
      <BottomNav tab={tab} sectionTabs={sectionTabs} onGo={code => { go(code); window.scrollTo({ top: 0, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); }} onMore={() => setSheet('more')} alert={warned} />
      {sheet === 'period' && co && <PeriodSheet onClose={() => setSheet(null)} grid={grid} years={years} sel={sel} onPeriod={choosePeriod} unit={unit} onUnit={setUnit} ccy={ccy} shownCcy={shownCcy} onCcy={setCcy} msfoCount={meta.msfo_count} onForm={onForm} />}
      {sheet === 'issuers' && <IssuerSheet onClose={() => setSheet(null)} companies={companies} ticker={ticker} onPick={x => { setSheet(null); openIssuer(x); }} />}
      {sheet === 'more' && <MoreSheet onClose={() => setSheet(null)} tab={tab} onGo={code => { setSheet(null); go(code); }} warned={warned} theme={theme} onToggleTheme={onToggleTheme} />}
    </>}
  </div>;
}

function Skeleton() {
  return <div className="skel-wrap" aria-busy="true" aria-label={t('Загрузка')}>
    <div className="kpis kpis-8">{Array.from({ length: 8 }, (_, i) => <div key={i} className="card kpi skel"><span className="sk-line short" /><span className="sk-line big" /></div>)}</div>
    <div className="charts"><div className="card chart skel"><span className="sk-block" /></div><div className="card chart skel"><span className="sk-block" /></div></div>
    <div className="card stm skel"><span className="sk-line" /><span className="sk-line" /><span className="sk-line short" /></div>
  </div>;
}
