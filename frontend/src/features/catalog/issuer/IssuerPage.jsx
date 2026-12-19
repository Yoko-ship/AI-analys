/**
 * The catalogue issuer page of the ТЗ «каталог эмитентов UZStock — общее»:
 * industrial issuers and banks, one «Год / Суммы / Валюта» bar for every
 * tab, and on a phone an app shell with a bottom bar and sheets.
 *
 * Statements are read once per issuer; peers (/api/catalog/peer-pack and
 * the screener) only when a comparing tab first opens. Changing the year
 * or the units recomputes on the client and asks the server nothing.
 */
import React from 'react';
import { useCatalogRequests } from '../../../shared/CatalogData.jsx';
import { sectorLabel } from '../../../shared/marketCopy.jsx';
import { useScreenData } from '../terminal/TerminalPanels.jsx';
import { BankBS, BankOverview, BankPL, BankPeers } from './BankTabs.jsx';
import { PeersTab, RatioTab } from './CompareTabs.jsx';
import { DividendsTab, NewsTab, QualityTab, ReportsTab, ValuationTab, badgeCount, dividendRows } from './ExtraTabs.jsx';
import { IndustryBS, IndustryOverview, IndustryPL } from './IndustryTabs.jsx';
import { BottomNav, IssuerSheet, MoreSheet, PeriodSheet, SECTIONS, sectionOf } from './MobileShell.jsx';
import { UNIT_LABEL, availYears, buildGrid, company, mergeSeries, money, packRows, peerAt, peerYear, plural, selYear, seriesFromRows, tableRows } from './model.js';
import './issuer.css';

export const TABS = [['SUM', 'Обзор'], ['PL', 'Прибыль и убыток'], ['BS', 'Баланс'], ['RAT', 'Коэффициенты'], ['FV', 'Оценка'], ['RV', 'Аналоги'], ['DVD', 'Дивиденды'], ['CF', 'Отчёты'], ['CN', 'Новости']];
const WITH_YEAR = new Set(['SUM', 'PL', 'BS', 'RAT', 'RV']);
const NEEDS_PEERS = new Set(['RAT', 'RV', 'DQ']);
const YEAR_KEY = 'uz_catalog_period', UNIT_KEY = 'uz_catalog_unit';
const SUPPORTED = new Set(['industry', 'bank']);
const PHONE = '(max-width: 620px)';
const SCREENER = '/api/terminal/screener?form=NSBU&scope=separate';
/** Screener rows by every ticker of the issuer. */
const marketMap = screener => { const m = {}; (screener?.rows || []).forEach(r => { for (const t of [r.ticker, ...(r.tickers || [])]) if (t && !m[t]) m[t] = r; }); return m; };

const columnsUrl = (ticker, view) => `/api/company/${encodeURIComponent(ticker)}/financials/columns?${new URLSearchParams({ form: 'NSBU', scope: 'separate', freq: 'annual', view, from_year: '2020', include_sources: 'false', include_ratios: 'false' })}`;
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
const paramFromKey = k => k ? k.replace(/^asof:/, '') : null;

export function useMedia(query) {
  const [match, setMatch] = React.useState(() => window.matchMedia(query).matches);
  React.useEffect(() => { const m = window.matchMedia(query), on = () => setMatch(m.matches); m.addEventListener('change', on); return () => m.removeEventListener('change', on); }, [query]);
  return match;
}

/** Both statement views of one issuer; a missing NSBU filing is «no reports», not a failure. */
function useStatements(ticker) {
  const { read, version } = useCatalogRequests();
  const [attempt, setAttempt] = React.useState(0);
  const [state, setState] = React.useState({});
  React.useEffect(() => {
    if (!ticker) return undefined;
    let alive = true;
    setState(s => ({ key: `${ticker}:${version}:${attempt}`, loading: true, prev: s.data && s.ticker === ticker ? s.data : null }));
    Promise.all([read(columnsUrl(ticker, 'template')), read(columnsUrl(ticker, 'full'))])
      .then(([tpl, full]) => { if (alive) setState({ ticker, data: { tpl, full } }); })
      .catch(error => { if (alive) setState({ ticker, error: /HTTP 4(04|22)/.test(error.message) ? 'missing' : 'network' }); });
    return () => { alive = false; };
  }, [ticker, read, version, attempt]);
  return { ...state, retry: () => setAttempt(n => n + 1) };
}

/**
 * Peer pack and screener, read on first need and kept for the visit by the
 * catalog cache. The pack (statement lines) is cheap and drives every
 * comparison; the screener only adds market multiples, so it arrives on its
 * own and never holds the comparison back.
 */
function usePeers(enabled) {
  const { read, version } = useCatalogRequests();
  const [attempt, setAttempt] = React.useState(0);
  const [state, setState] = React.useState({});
  React.useEffect(() => {
    if (!enabled) return undefined;
    let alive = true;
    setState(s => (s.pack ? s : { loading: true, screener: s.screener }));
    read('/api/catalog/peer-pack')
      .then(pack => { if (alive) setState(s => ({ ...s, loading: false, error: false, pack })); })
      .catch(() => { if (alive) setState(s => ({ ...s, loading: false, error: true })); });
    read(SCREENER)
      .then(screener => { if (alive) setState(s => ({ ...s, screener })); })
      .catch(() => { if (alive) setState(s => ({ ...s, screener: { rows: [] } })); });
    return () => { alive = false; };
  }, [enabled, read, version, attempt]);
  return { ...state, retry: () => setAttempt(n => n + 1) };
}

/** The valuation takes up to ~45 s: read once per issuer through the catalog
 * cache, so returning to «Оценка» is instant and a sync recalculates it. */
function useValuation(ticker, enabled) {
  const { read, peek, version } = useCatalogRequests();
  const [state, setState] = React.useState(null);
  const [attempt, setAttempt] = React.useState(0);
  const url = ticker ? `/api/admin/terminal/valuation/${encodeURIComponent(ticker)}?form=NSBU&scope=separate` : null;
  React.useEffect(() => {
    if (!enabled || !url) return undefined;
    let alive = true;
    const cached = peek(url);
    setState(cached ? { url, data: cached } : { url, loading: true });
    read(url).then(data => { if (alive) setState({ url, data }); }, () => { if (alive) setState({ url, error: true }); });
    return () => { alive = false; };
  }, [url, enabled, read, peek, version, attempt]);
  return state && state.url === url ? { ...state, retry: () => setAttempt(n => n + 1) } : (enabled ? { loading: true } : null);
}

const INITIAL_UI = phone => ({ plv: phone ? 'bridge' : 'flow', rv: { sort: 'rev', dir: -1, own: false, more: false, view: 'fin' }, brv: { view: 'fin', sort: 'as', dir: -1 }, mx: { own: true }, ch: 'peers', chSel: null, cf: 'NSBU', cn: 'all', dqf: 'all' });

export function IssuerPage({ ticker, companies = [], func, onFunc, onOpenIssuer, index, user, apiFetch, form, onForm, onSync, syncing, theme, onToggleTheme, onAnalyze, reportsExtra, children }) {
  const phone = useMedia(PHONE);
  const tab = func;
  const st = useStatements(form === 'MSFO' || func === 'REC' ? null : ticker);
  const [unit, setUnitState] = React.useState(() => ['bn', 'mn', 'th'].includes(urlParam('u')) ? urlParam('u') : ['bn', 'mn', 'th'].includes(stored(UNIT_KEY)) ? stored(UNIT_KEY) : 'bn');
  const [periodKey, setPeriodKey] = React.useState(() => keyFromParam(urlParam('y')) || keyFromParam(stored(YEAR_KEY)));
  const [ui, setUiState] = React.useState(() => INITIAL_UI(window.matchMedia(PHONE).matches));
  const setUi = React.useCallback(patch => setUiState(s => ({ ...s, ...patch })), []);
  const [sheet, setSheet] = React.useState(null);
  const [sectionTabs, setSectionTabs] = React.useState({ fin: 'PL', cmp: 'RAT', val: 'FV' });
  React.useEffect(() => { setUi({ chSel: null, cf: 'NSBU', cn: 'all' }); }, [ticker, setUi]);

  const data = st.data || st.prev;
  const kind = data?.tpl?.template;
  const built = React.useMemo(() => {
    if (!data || !SUPPORTED.has(data.tpl?.template)) return null;
    const keys = [...(data.tpl.columns || []), ...(data.full?.columns || [])].map(c => c.key);
    const grid = buildGrid(keys);
    if (!grid.n) return null;
    const k = data.tpl.template;
    const d = mergeSeries(seriesFromRows(k, grid, tableRows(data.tpl)), seriesFromRows(k, grid, tableRows(data.full)));
    return { grid, co: company(ticker, k, d, grid) };
  }, [data, ticker]);
  const co = built?.co, grid = built?.grid;
  const hasData = co && availYears(co).length > 0;
  const sel = co ? selYear(co, periodKey != null ? grid.index[periodKey] : null) : 0;

  const choosePeriod = i => { const key = grid.keys[i]; setPeriodKey(key); store(YEAR_KEY, key); writeParams({ y: paramFromKey(key) }); };
  const setUnit = u => { setUnitState(u); store(UNIT_KEY, u); writeParams({ u: u === 'bn' ? null : u }); };
  React.useEffect(() => { if (periodKey) writeParams({ y: paramFromKey(periodKey) }); if (unit !== 'bn') writeParams({ u: unit }); }, [ticker]); // eslint-disable-line react-hooks/exhaustive-deps

  const needPeers = !!co && (NEEDS_PEERS.has(tab) || (co.kind === 'bank' && tab === 'SUM'));
  const pk = usePeers(needPeers);
  const market = React.useMemo(() => marketMap(pk.screener), [pk.screener]);
  const badgeState = useScreenData(co ? `/api/audit/badge/${encodeURIComponent(ticker)}` : null, { ticker, func: 'DQ', form: 'NSBU' });
  const badge = badgeState.data || null;
  const group = React.useMemo(() => {
    if (!pk.pack || !grid) return null;
    const out = {};
    for (const [t, iss] of Object.entries(pk.pack.issuers || {})) {
      if (!SUPPORTED.has(iss.kind)) continue;
      out[t] = company(t, iss.kind, seriesFromRows(iss.kind, grid, packRows(iss)), grid, { audit: iss.audit, sector: iss.sector, name: iss.name });
    }
    if (co) out[co.ticker] = { ...co, audit: out[co.ticker]?.audit || badge || null, sector: out[co.ticker]?.sector ?? co.sector, name: out[co.ticker]?.name };
    return out;
  }, [pk.pack, grid, co, badge]);

  const meta = companies.find(c => c.ticker === ticker || (c.tickers || []).includes(ticker)) || {};
  const sector = index?.sector || meta.sector || group?.[ticker]?.sector || 'other';
  const names = React.useMemo(() => { const n = {}; companies.forEach(c => { n[c.ticker] = c.company_name || c.ticker; }); Object.entries(pk.pack?.issuers || {}).forEach(([t, i]) => { n[t] = n[t] || i.name || t; }); return n; }, [companies, pk.pack]);
  const sectorOf = t => sectorLabel('ru', group?.[t]?.sector || companies.find(c => c.ticker === t)?.sector || 'other');
  const peers = React.useMemo(() => {
    if (!group || !co) return null;
    const year = peerYear(co, sel), at = peerAt(group, co.kind, year, market);
    const all = Object.keys(at).filter(t => t !== co.ticker), same = all.filter(t => group[t].sector === sector);
    return { year, at, all, same, pool: all };
  }, [group, co, sel, market, sector]);

  const aiReport = useScreenData(co && tab === 'SUM' && co.kind !== 'bank' ? `/api/v1/issuers/${encodeURIComponent(ticker)}/ai-report?standard=nsbu&scope=separate&lang=ru` : null, { ticker, func: 'SUM', form: 'NSBU' });
  const divState = useScreenData(co && (tab === 'DVD' || tab === 'FV') ? `/api/dividends/${encodeURIComponent(ticker)}` : null, { ticker, func: 'DVD', form: 'NSBU' });
  const news = useScreenData(co && tab === 'CN' ? `/api/news/ticker/${encodeURIComponent(ticker)}?limit=30&days=90` : null, { ticker, func: 'CN', form: 'NSBU' });
  // Every read below waits for the page to be known as industrial or bank:
  // the old screens that other templates keep make their own requests.
  const valuation = useValuation(ticker, !!co && tab === 'FV' && !!user?.is_admin);
  const mk = useScreenData(co && tab === 'DVD' && !needPeers ? SCREENER : null, { ticker, func: 'DVD', form: 'NSBU' });
  const screener = pk.screener || mk.data;
  const marketAll = React.useMemo(() => { if (Object.keys(market).length) return market; return marketMap(mk.data); }, [market, mk.data]);

  const go = code => { if (code !== tab) onFunc(code); const s = sectionOf(code); if (SECTIONS[s]?.tabs) setSectionTabs(t => ({ ...t, [s]: code })); };
  const openIssuer = t => { onOpenIssuer(t); window.scrollTo({ top: 0, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); };

  // Only industrial issuers and banks have the new page; every other filing
  // template (insurers, leasing, a table without one) keeps the old screens.
  if (form === 'MSFO' || func === 'REC' || (st.data && !SUPPORTED.has(kind))) return children;

  const name = index?.company_name || meta.company_name || names[ticker] || ticker;
  const tickers = (index?.tickers?.length ? index.tickers : meta.tickers?.length ? meta.tickers : [ticker]);
  const reports = (meta.nsbu_count || 0) + (meta.msfo_count || 0) + (meta.audit_count || 0) || meta.total_count || 0;
  const last = co ? (co.kind === 'bank' ? co.g('NP', grid.n - 1) : co.g('F2010', grid.n - 1)) != null ? grid.short[grid.n - 1] : grid.short[Math.max(0, grid.n - 2)] : '—';
  const f = v => money(v, unit);
  const ctx = co && { co, kind: co.kind, grid, sel, unit, U: UNIT_LABEL[unit], f, ui, setUi, peers, peerState: pk, group, market: marketAll, names, sectorOf,
    sectorName: sectorLabel('ru', sector), name, openIssuer, aiReport: aiReport.data?.status === 'unavailable' ? null : aiReport.data, aiReportError: aiReport.error, user, apiFetch, index, badge, badgeState: badgeState.error ? 'error' : 'ok',
    dividends: divState.data ? dividendRows(divState.data) : null, dividendsState: divState.error ? 'error' : divState.data ? 'ok' : 'loading', depositRate: screener?.deposit_rate ?? null,
    news, valuation, onAnalyze, reportsExtra };
  const count = badgeCount(badge);
  const dqColor = badge?.blocking ? 'var(--danger)' : '#d6a35e';
  const tabs = <nav className="tabs" role="tablist" aria-label="Разделы эмитента">
    {TABS.map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={tab === k} className={`tab ${tab === k ? 'on' : ''}`} onClick={() => go(k)}>{l}</button>)}
    <button type="button" role="tab" aria-selected={tab === 'DQ'} className={`dq ${tab === 'DQ' ? 'on' : ''}`} onClick={() => go('DQ')} title="Качество данных">Качество данных{count > 0 && <i className="dqn" style={{ '--dc': dqColor }} aria-label={`${count} ${plural(count, 'замечание', 'замечания', 'замечаний')}`}>{count}</i>}</button>
  </nav>;
  const years = co ? availYears(co) : [];
  const gbar = co && hasData && WITH_YEAR.has(tab) && <div className="gbar">
    <span className="gl2">Год</span><span className="seg" role="group" aria-label="Год">{years.map(i => <button key={i} type="button" className={i === sel ? 'on' : ''} aria-pressed={i === sel} onClick={() => choosePeriod(i)}>{grid.short[i]}</button>)}</span><span className="sp" />
    <span className="gl2">Суммы</span><span className="seg" role="group" aria-label="Суммы">{['bn', 'mn', 'th'].map(u => <button key={u} type="button" className={unit === u ? 'on' : ''} aria-pressed={unit === u} onClick={() => setUnit(u)}>{UNIT_LABEL[u]} сум</button>)}</span>
    <span className="seg ccy" role="group" aria-label="Валюта"><button type="button" className="on" aria-pressed="true">UZS</button><button type="button" disabled title="Скоро">USD</button></span>
  </div>;

  let body;
  if (st.error === 'missing' || (st.data && (!built || !hasData))) body = <div className="card placeholder" style={{ marginTop: 14 }}>Отчётность ещё не загружена. Выберите другого эмитента{phone ? ' в списке сверху' : ' в списке слева'}.</div>;
  else if (st.error) body = <div className="card box err" role="alert" style={{ marginTop: 14 }}><b>Не удалось загрузить данные</b> <button type="button" className="btn" onClick={st.retry}>Повторить</button></div>;
  else if (!co) body = <Skeleton />;
  else {
    const bank = co.kind === 'bank';
    const T = { SUM: bank ? BankOverview : IndustryOverview, PL: bank ? BankPL : IndustryPL, BS: bank ? BankBS : IndustryBS, RAT: RatioTab, FV: ValuationTab, RV: bank ? BankPeers : PeersTab, DVD: DividendsTab, CF: ReportsTab, CN: NewsTab, DQ: QualityTab }[tab] || (bank ? BankOverview : IndustryOverview);
    body = <div className={`tabc-root${st.loading ? ' stale' : ''}`} aria-busy={!!st.loading}><T ctx={ctx} /></div>;
  }

  const section = sectionOf(tab);
  const sub = SECTIONS[section]?.tabs;
  return <div className={`uzc${phone && built ? ' is-phone' : ''}`} data-testid="issuer-page" data-kind={co?.kind || ''}>
    {phone ? <>
      <button type="button" className="card mhead" onClick={() => setSheet('issuers')} aria-haspopup="dialog">
        <span className="mtk mono">{ticker.slice(0, 5)}</span>
        <span className="mname"><b>{name}</b><small>{co?.kind === 'bank' ? 'Банк' : sectorLabel('ru', sector)} · {reports} {plural(reports, 'отчёт', 'отчёта', 'отчётов')}</small></span>
        <span className="mchev" aria-hidden="true">▾</span>
      </button>
      {(co && hasData && WITH_YEAR.has(tab) || sub) && <div className="mbar">
        {co && hasData && WITH_YEAR.has(tab) && <button type="button" className="btn mper" onClick={() => setSheet('period')} aria-haspopup="dialog">{grid.short[sel]} · {UNIT_LABEL[unit]} сум ▾</button>}
        {sub && <span className="seg msub" role="tablist" aria-label={SECTIONS[section].label}>{sub.map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => go(k)}>{l}</button>)}</span>}
      </div>}
    </> : <>
      <div className="card"><div className="chead"><div><h2>{name}</h2><div className="meta">{tickers.slice(0, 3).map(x => <span key={x} className="tkc">{x}</span>)}<span>{co?.kind === 'bank' ? 'Банк' : sectorLabel('ru', sector)}</span><span>последний отчёт: {last}</span><span>{reports} {plural(reports, 'отчёт', 'отчёта', 'отчётов')} в базе</span></div></div><span className="sp" />
        <span className="seg" role="group" aria-label="Стандарт"><button type="button" className="on" aria-pressed="true">НСБУ</button><button type="button" aria-pressed="false" disabled={!meta.msfo_count} title={meta.msfo_count ? `МСФО — ${meta.msfo_count} ${plural(meta.msfo_count, 'отчёт', 'отчёта', 'отчётов')}` : 'Отчётов МСФО нет'} onClick={() => onForm('MSFO')}>МСФО</button></span>
        {onSync && <button type="button" className="btn icon" title="Обновить данные компании" aria-label={syncing ? 'Синхронизация...' : 'Обновить данные компании'} disabled={syncing} onClick={onSync}>↻</button>}</div></div>
      {tabs}
      {gbar}
    </>}
    {body}
    {phone && <>
      <BottomNav tab={tab} sectionTabs={sectionTabs} onGo={code => { go(code); window.scrollTo({ top: 0, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); }} onMore={() => setSheet('more')} alert={!!badge?.blocking || count > 0} />
      {sheet === 'period' && co && <PeriodSheet onClose={() => setSheet(null)} grid={grid} years={years} sel={sel} onPeriod={choosePeriod} unit={unit} onUnit={setUnit} msfo={!!meta.msfo_count} onForm={onForm} />}
      {sheet === 'issuers' && <IssuerSheet onClose={() => setSheet(null)} companies={companies} ticker={ticker} onPick={t => { setSheet(null); openIssuer(t); }} />}
      {sheet === 'more' && <MoreSheet onClose={() => setSheet(null)} tab={tab} onGo={code => { setSheet(null); go(code); }} count={count} dqColor={dqColor} theme={theme} onToggleTheme={onToggleTheme} />}
    </>}
  </div>;
}

function Skeleton() {
  return <div className="skel-wrap" aria-busy="true" aria-label="Загрузка">
    <div className="kpis">{Array.from({ length: 6 }, (_, i) => <div key={i} className="card kpi skel"><span className="sk-line short" /><span className="sk-line big" /></div>)}</div>
    <div className="charts"><div className="card chart skel"><span className="sk-block" /></div><div className="card chart skel"><span className="sk-block" /></div></div>
    <div className="card stm skel"><span className="sk-line" /><span className="sk-line" /><span className="sk-line short" /></div>
  </div>;
}
