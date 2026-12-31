import { listingMatcher } from "../../lib/listingSearch.js";
import { downloadFile } from "../../session/download.js";
import { dataFetch as fetch } from "../../session/dataFetch.js";
import { Fragment, useEffect, useRef, useState } from 'react';
import { CompanyLogo } from '../../shared/CompanyLogo.jsx';
import {ResponsiveDisclosure} from '../../shared/ResponsiveDisclosure.jsx';
import {industrySections, industryLabel} from '../../lib/companyIndustries.js';
import {issuerDisplayName} from '../../lib/issuerDisplayName.js';
import { num } from '../../lib/format.js';
import { saveCsv } from '../../lib/csv.js';
import { comparisonText, translatedLabel } from './copy.js';
import { safeHref } from '../../lib/safeHref.js';
import { useComparisonData } from './useComparisonData.js';
import { useSavedComparisons } from './useSavedComparisons.js';
import { useComparisonUpdates } from './useComparisonUpdates.js';
import { ComparisonUpdates } from './ComparisonUpdates.jsx';
import {
  basisLabel, comparisonCsv, comparisonQuery, comparisonValue, formatComparisonValue,
  MAX_COMPANIES, METRICS, depositDetails, readComparison,
  apiQuery, comparisonMatches, periodLabel, profileMatches, comparisonOwn
} from './model.js';
import './comparison.css';
import {ReturnsComparison} from './ReturnsComparison.jsx';
import {returnsText} from './returnsCopy.js';

function Icon({ name, size = 18 }) {
  const paths = {
    plus: 'M12 5v14M5 12h14',
    close: 'm6 6 12 12M6 18 18 6',
    search: 'M21 21l-5-5M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0',
    save: 'M6 3h12v18l-6-4-6 4z',
    download: 'M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5',
    compare: 'M4 4h6v16H4zM14 4h6v16h-6z',
    info: 'M12 11v6m0-10v.1M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0',
    arrow: 'M4 12h16m-5-5 5 5-5 5',
    trash: 'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7',
  };
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]} /></svg>;
}

// Native dialogs supply keyboard containment, Escape and focus restoration.
function Dialog({ title, language, onClose, children, className = '' }) {
  const ref = useRef(null);
  const opener = useRef(document.activeElement);
  const titleId = 'cc-dialog-title';
  useEffect(() => {
    const dialog = ref.current;
    const trigger = opener.current;
    if (!dialog.open) dialog.showModal();
    // showModal() puts the cursor on ✕, the first control; a dialog with a field starts in it.
    dialog.querySelector('input')?.focus();
    return () => {
      if (dialog.open) dialog.close();
      if (trigger?.isConnected) trigger.focus();
    };
  }, []);
  return <dialog ref={ref} className={'cc-dialog ' + className} aria-labelledby={titleId}
    onCancel={event => { event.preventDefault(); onClose(); }}
    onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); onClose(); } }}
    onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <header className="cc-dialog-head">
      <h2 id={titleId}>{title}</h2>
      <button className="cc-icon-button" type="button" onClick={onClose} aria-label={comparisonText(language, 'close')}><Icon name="close" /></button>
    </header>
    {children}
  </dialog>;
}

function companyGroup(company, language) {
  if (company.industry_comparison && industrySections[company.sector]) {
    return industryLabel(industrySections[company.sector].label, language);
  }
  return comparisonText(language, company.family === 'bank' ? 'banks' : 'corporate');
}

function CompanyPicker({ place = '', selected, replacing, language, onSelect, onClose, availableCompanies, description }) {
  const [query, setQuery] = useState('');
  const tx = key => comparisonText(language, key);
  const groups = new Map();
  const needle = query.trim().toLocaleLowerCase();
  const isFound = listingMatcher(needle, availableCompanies.map(company => ({ ticker: company.ticker, names: [company.name] })));
  for (const company of availableCompanies) {
    const label = companyGroup(company, language);
    if (!label.toLocaleLowerCase().includes(needle) && !isFound(company.ticker)) continue;
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label).push(company);
  }
  return <Dialog title={[tx('choose'), place].filter(Boolean).join(' · ')} language={language} onClose={onClose} className="cc-picker">
    <label className="cc-search cc-picker-search">
      <Icon name="search" />
      <input type="search" autoFocus value={query} onChange={event => setQuery(event.target.value)}
        placeholder={tx('findCompany')} aria-label={tx('findCompany')} />
    </label>
    <div className="cc-picker-list">
      {Array.from(groups, ([label, companies]) =>
        <section key={label}>
          <h3>{label}</h3>
          {companies.map(company => {
            const disabled = selected.includes(company.ticker) && company.ticker !== replacing;
            return <button className="cc-picker-option" type="button" key={company.ticker} disabled={disabled}
              onClick={() => onSelect(company.ticker)}>
              <CompanyLogo logo={company.logo} name={company.name} ticker={company.ticker} />
              <span><strong>{company.name}</strong><small>{company.ticker} · {tx(company.share_type === 'preferred' ? 'preferred' : 'ordinary')}</small></span>
              {disabled ? <small>{tx('alreadyAdded')}</small> : <Icon name="plus" />}
            </button>;
          })}
        </section>)}
      {groups.size === 0 && <p className="cc-picker-empty">{tx('noCompanies')}</p>}
    </div>
    <p className="cc-dialog-foot">{description || tx('reported')}</p>
  </Dialog>;
}

function SaveDialog({ state, language, onSave, onClose, account, busy, error }) {
  const [name, setName] = useState(state.tickers.join(' / ') + ' · ' + state.period);
  const tx = key => comparisonText(language, key);
  return <Dialog title={tx('save')} language={language} onClose={onClose}>
    <form className="cc-save-form" onSubmit={event => { event.preventDefault(); if (name.trim()) onSave(name.trim()); }}>
      <label>{tx('name')}<input autoFocus maxLength={80} value={name} required
        onChange={event => setName(event.target.value)} /></label>
      <p>{tx(account ? 'account' : 'local')}</p>
      {error && <p role="alert">{tx(error === 'limit' ? 'saveLimit' : 'saveError')}</p>}
      <button type="submit" className="cc-button cc-button-primary" disabled={!name.trim() || busy}>{tx(busy ? 'saving' : 'saveAction')}</button>
    </form>
  </Dialog>;
}

function MetricTable({ state, companies, metrics, changes, language, onAdd, onReplace, onRemove, data, searching }) {
  const [detailsOpen, setDetailsOpen] = useState(false);
  const tx = key => comparisonText(language, key);
  const canAdd = companies.length < MAX_COMPANIES;
  const columns = companies.length + (canAdd ? 1 : 0);
  const statements = companies.some(company => company.industry_comparison) ? ['balance', 'income'] : ['income', 'balance'];
  const groups = [...statements, 'multiples', 'ratios', 'growth', 'borrowings', 'insurance', 'leasing', 'banking', 'market', 'technical', 'dividends'].filter(group => metrics.some(metric => metric.group === group));
  return <div className="cc-table-wrap" role="region" aria-label={tx('table')} tabIndex={0}>
    <table className="cc-table" style={{ '--cc-columns': columns }}>
      <caption className="sr-only">{tx('table')} · {periodLabel(data?.period || state.period, language)}</caption>
      <colgroup><col className="cc-metric-col" /><col span={columns} /></colgroup>
      <thead><tr>
        <th scope="col" className="cc-corner">
          <span className="cc-table-eyebrow">{tx('selected')}</span>
          <strong>{companies.length}<span> / {MAX_COMPANIES}</span></strong>
          <small>{tx(state.unit)}</small>
        </th>
        {companies.map(company => <th scope="col" key={company.ticker} className="cc-company-column">
          <div className="cc-company-top">
            <CompanyLogo logo={company.logo} name={company.name} ticker={company.ticker} />
            <span className="cc-ticker">{company.ticker}</span>
            <button type="button" className="cc-icon-button" aria-label={tx('remove') + ' ' + company.ticker}
              onClick={() => onRemove(company.ticker)}><Icon name="close" size={16} /></button>
          </div>
          <button type="button" className="cc-company-name" onClick={() => onReplace(company.ticker)}
            title={company.name} aria-label={tx('change') + ' ' + company.ticker}>{issuerDisplayName(company, company.ticker)}<span aria-hidden="true">⌄</span></button>
          <span className="cc-company-detail">{companyGroup(company, language)} · {tx(company.share_type === 'preferred' ? 'preferred' : 'ordinary')}</span>
        </th>)}
        {canAdd && <th scope="col" className="cc-add-column">
          <button className="cc-add-company" type="button" onClick={onAdd}><Icon name="plus" size={22} /><span>{tx('add')}</span></button>
        </th>}
      </tr></thead>
      <tbody>
        {groups.map(group => <Fragment key={group}>
          <tr className="cc-section"><th colSpan={columns + 1} scope="colgroup">
            <span>{tx(group)}</span>
          </th></tr>
          {metrics.filter(metric => metric.group === group && (detailsOpen || searching || !depositDetails.includes(metric.key))).map(metric => {
            const label = translatedLabel(metric.label, language);
            return <tr key={metric.key} className={metric.key === 'net_profit' ? 'cc-key-row' : undefined}>
              <th scope="row" aria-label={label} title={metric.hint && translatedLabel(metric.hint, language)}>{label}
                <small>{metric.type === 'amount' ? tx(state.unit) : metric.type === 'price' ? tx('uzs') : metric.type === 'percent' ? '%' : metric.type === 'points' ? tx('points') : metric.type === 'shares' ? tx('sharesUnit') : '×'}</small>
                {metric.key === 'cbu_deposits' && !searching && <button type="button" className="cc-bank-details"
                  aria-label={tx('bankDetails')} aria-expanded={detailsOpen} onClick={() => setDetailsOpen(open => !open)}>{tx('bankDetails')}</button>}
              </th>
              {companies.map(company => {
                const cell = profileMatches(metric, company, state) ? comparisonValue(company.ticker, metric.key, state, data)
                  : {value: null, status: 'not_applicable', change: null};
                const own = comparisonOwn(cell, metric, state, language);
                const basis = cell.basis === 'current_assets' && <small className="cc-cell-basis">{tx('allCurrentAssets')}</small>;
                if (own) return <td key={company.ticker}>
                  <span className={own.missing && own.text === '—' ? 'cc-missing' : 'cc-value'} title={own.title}>{own.text}</span>
                  {own.note && <small className="cc-cell-basis">{own.note}</small>}
                  {own.period && <small className="cc-cell-basis">{own.period}</small>}
                  {basis}
                </td>;
                return <td key={company.ticker}>
                  {cell.value === null ? <span className="cc-missing" title={tx(cell.status === 'not_applicable' ? 'notApplicable' : 'notAvailable')}
                    aria-label={tx(cell.status === 'not_applicable' ? 'notApplicable' : 'notAvailable')}>—</span>
                    : <span className="cc-value" title={[cell.formula, cell.as_of, cell.note].filter(Boolean).join(" · ")}>{formatComparisonValue(cell.value, metric, state, language)}</span>}
                  {cell.value !== null && (cell.as_of || (metric.group === 'market' && company.market_as_of && metric.key !== 'shares')) &&
                    <small className="cc-cell-basis">{cell.as_of || company.market_as_of}</small>}
                  {basis}
                  {cell.basis === 'registry' && <small className="cc-cell-basis">{tx('registryShares')}</small>}
                  {cell.estimate &&
                    <small className="cc-cell-basis">{tx(metric.key === 'eps' ? 'currentShares' : 'estimate')}</small>}
                  {metric.key === 'eps' && cell.value !== null && cell.period && <small className="cc-cell-basis">{periodLabel(cell.period, language)}</small>}
                  {cell.value !== null && cell.base_period && <small className="cc-cell-basis">{basisLabel(cell.base_period)}</small>}
                  {changes && cell.change !== null && <span className={'cc-change ' + (cell.change < 0 ? 'is-negative' : 'is-positive')}
                    title={tx('yoy')}><span aria-hidden="true">{cell.change < 0 ? '↘' : '↗'}</span> {cell.change > 0 ? '+' : ''}{num(cell.change, language, 1)}% <small>{language === 'ru' ? 'г/г' : language === 'uz' ? 'y/y' : 'YoY'}</small></span>}
                </td>;
              })}
              {canAdd && <td className="cc-empty-cell" aria-hidden="true" />}
            </tr>;
          })}
        </Fragment>)}
        {metrics.length === 0 && <tr><td colSpan={columns + 1} className="cc-no-metrics">{tx('noMetrics')}</td></tr>}
      </tbody>
    </table>
  </div>;
}

// «Сравнить две бумаги» opens /compare?companies=&choose=2: the picker stays until both are named.
const asked = () => {
  const until = Math.min(Number(new URLSearchParams(window.location.search).get('choose')) || 0, MAX_COMPANIES);
  return until ? { replacing: null, until } : null;
};

function FinancialComparison({ language = 'ru', apiFetch = fetch, user, onSignIn }) {
  const tx = key => comparisonText(language, key);
  const [state, setState] = useState(() => readComparison(window.location.search));
  const [category, setCategory] = useState('all');
  const [query, setQuery] = useState('');
  const [changes, setChanges] = useState(true);
  const [picker, setPicker] = useState(asked);
  const [saveOpen, setSaveOpen] = useState(false);
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const saves = useSavedComparisons(user?.id, apiFetch);
  const { saved } = saves;
  const [message, setMessage] = useState('');
  const [savedMenuOpen, setSavedMenuOpen] = useState(false);
  const savedMenu = useRef(null);
  const financial = useComparisonData(state, apiFetch);
  const { options, loading, error, retry } = financial;
  const updates = useComparisonUpdates({userId:user?.id,apiFetch,saved,selection:state,menuOpen:savedMenuOpen});
  const data = comparisonMatches(updates.detail?.comparison,state) ? updates.detail.comparison : financial.data;
  const ready = comparisonMatches(data, state);
  const periodChoices = [...new Set([state.period, ...options.periods])].filter(p => p !== 'latest');

  useEffect(() => {
    window.history.replaceState(window.history.state, '', window.location.pathname + comparisonQuery(state) + window.location.hash);
  }, [state]);
  useEffect(() => {
    const restore = () => { setPicker(asked()); setState(readComparison(window.location.search)); };
    window.addEventListener('popstate', restore);
    return () => window.removeEventListener('popstate', restore);
  }, []);

  const companies = state.tickers.map(ticker => (ready && data.companies.find(company => company.ticker === ticker))
    || options.companies.find(company => company.ticker === ticker) || { ticker, name: ticker, family: 'corporate' });
  const families = new Set(companies.map(company => company.family));
  const unavailable = ready && data.companies.some(company => company.status === 'unavailable');
  const banking = families.has('bank') && state.standard === 'NSBU' && state.scope === 'separate';
  const industry = companies.some(company => company.industry_comparison);
  const added = group => METRICS.some(metric => metric.coef && metric.group === group && companies.some(company => profileMatches(metric, company, state)));
  const categories = ['all', 'financial', ...(industry || added('multiples') ? ['multiples'] : []), 'ratios', ...['growth', 'borrowings', 'insurance', 'leasing'].filter(added)];
  if (banking) categories.push('banking');
  if (banking || industry) categories.push('technical');
  if (banking) categories.push('dividends');
  const activeCategory = categories.includes(category) ? category : 'all';
  const metrics = METRICS.map(metric => industry && ['pe', 'pb'].includes(metric.key)
    ? {...metric, group: 'multiples'} : metric).filter(metric =>
    companies.some(company => profileMatches(metric, company, state))
    && (metric.group !== 'market' || (banking && metric.key !== 'turnover'))
    && (activeCategory === 'all' || (activeCategory === 'financial' ? ['income', 'balance'].includes(metric.group) : metric.group === activeCategory))
    && translatedLabel(metric.label, language).toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  const update = patch => { setState(current => ({ ...current, ...patch })); setMessage(''); };
  const selectCompany = ticker => {
    const tickers = picker.replacing ? state.tickers.map(item => item === picker.replacing ? ticker : item)
      : [...state.tickers, ticker];
    const next = [...new Set(tickers)].slice(0, MAX_COMPANIES);
    update({ tickers: next });
    if (!(next.length < picker.until)) setPicker(null);
  };
  const save = async name => {
    if (await saves.save(name, state)) { setSaveOpen(false); setMessage(tx(user ? 'accountSaved' : 'savedMessage')); }
  };
  const exportCsv = () => saveCsv('uzstock-comparison-' + (data?.period || state.period), comparisonCsv(state, language, data));

  return <section className="cc-page" data-testid="company-comparison" aria-labelledby="cc-title">
    <header className="cc-page-head">
      <div><p className="cc-eyebrow"><Icon name="compare" size={14} />{tx('eyebrow')}</p>
        <h1 id="cc-title">{tx('title')}</h1><p className="cc-subtitle">{tx('subtitle')}</p></div>
      <ResponsiveDisclosure className="cc-actions-disclosure" label={tx('actions')}>
      <div className="cc-page-actions">
        <details className="cc-saved" ref={savedMenu} onToggle={event => setSavedMenuOpen(event.currentTarget.open)}>
          <summary className="cc-button"><Icon name="save" /><span>{tx('saved')}</span><span className="cc-count">{saved.length}</span></summary>
          <div className="cc-saved-menu"><small>{tx(user ? 'account' : 'local')}</small>
            {saves.loading && <p>{tx('loadingSaved')}</p>}
            {!saves.loading && !saves.loadError && saved.length === 0 && <p>{tx('savedEmpty')}</p>}
            {saved.map(item => <div key={item.id}>
              <button type="button" aria-label={item.name} onClick={() => { setState(readComparison(item.query)); setMessage(''); savedMenu.current.open = false; }}>{item.name}
                {updates.checks[item.id]?.updated && <span className="cc-update-badge">{tx('updatedBadge')}</span>}
                {updates.checks[item.id]?.failed && <small className="cc-update-check-error">{tx('checkUnavailable')}</small>}</button>
              <button type="button" className="cc-icon-button" disabled={saves.busy || saves.loading} aria-label={tx('delete') + ' ' + item.name}
                onClick={() => saves.remove(item.id)}><Icon name="trash" size={16} /></button>
            </div>)}
            {user && saves.browserSaved.length > 0 && <button className="cc-button" type="button" disabled={saves.busy || saves.loading || saves.loadError}
              onClick={saves.importBrowser}>{tx('importBrowser')} ({saves.browserSaved.length})</button>}
            {!user && onSignIn && <button type="button" className="cc-button" onClick={onSignIn}>{tx('signInSave')}</button>}
          </div>
        </details>
        <button className="cc-button" type="button" disabled={!ready} onClick={exportCsv} aria-label={tx('export')}>
          <Icon name="download" />{tx('exportShort')}</button>
        <button className="cc-button" type="button" disabled={!ready}
          onClick={() => downloadFile('/api/company-comparison/export.xlsx' + apiQuery(state), 'uzstock-comparison.xlsx', apiFetch).catch(() => setMessage(tx('error')))}>
          <Icon name="download" />{tx('exportExcel')}</button>
        <button className="cc-button cc-button-primary" type="button" disabled={companies.length < 2 || saves.loading || saves.busy}
          onClick={() => { saves.clearError();setSaveOpen(true); }}>
          <Icon name="plus" />{tx('save')}</button>
      </div>
      </ResponsiveDisclosure>
    </header>

    <div className="cc-preview-note"><span><span className="cc-preview-dot" />{tx('reported')}</span>
      <p>{tx('periodContext')}: {periodLabel(ready ? data.period : state.period, language)} · {state.standard} · {tx(state.scope)}</p><button type="button" onClick={() => setSourcesOpen(true)} aria-label={tx('source')}><Icon name="info" size={16} /></button></div>

    <ResponsiveDisclosure className="cc-settings" label={tx('reportingSettings')}>
    <div className="cc-controls">
      <label><span>{tx('period')}</span><select aria-label={tx('period')} value={state.period} onChange={event => update({ period: event.target.value })}>
        <option value="latest">{tx('latest')}</option>
        {periodChoices.map(period => <option key={period} value={period}>{periodLabel(period, language)}</option>)}
      </select></label>
      <label><span>{tx('standard')}</span><select aria-label={tx('standard')} value={state.standard} onChange={event => update({ standard: event.target.value })}>
        <option value="NSBU">{language === 'ru' ? 'НСБУ' : 'NSBU'}</option><option value="IFRS">{language === 'ru' ? 'МСФО' : 'IFRS'}</option>
      </select></label>
      <label><span>{tx('scope')}</span><select aria-label={tx('scope')} value={state.scope} onChange={event => update({ scope: event.target.value })}>
        <option value="separate">{tx('separate')}</option><option value="consolidated">{tx('consolidated')}</option>
      </select></label>
      <label><span>{tx('unit')}</span><select aria-label={tx('unit')} value={state.unit} onChange={event => update({ unit: event.target.value })}>
        <option value="billion">{tx('billion')}</option><option value="million">{tx('million')}</option>
      </select></label>
    </div>
    </ResponsiveDisclosure>

    {user && <p className="cc-message">{tx('account')}</p>}
    {saves.loadError && <div className="cc-notice" role="alert"><span>{tx('savedLoadError')}</span>
      <button type="button" className="cc-button" onClick={saves.retry}>{tx('retrySaved')}</button></div>}
    {saves.writeError && !saveOpen && <p className="cc-notice" role="alert">{tx(saves.writeError === 'limit' ? 'saveLimit' : saves.writeError === 'delete' ? 'deleteError' : 'saveError')}</p>}
    {message && <p className="cc-message" role="status">{message}</p>}
    {loading && <p className="cc-notice" role="status">{tx("loading")}</p>}
    {error && <div className="cc-notice" role="alert"><span>{tx("error")}</span><button type="button" className="cc-button" onClick={retry}>{tx("retry")}</button></div>}
    <ComparisonUpdates key={updates.id || 'none'} updates={updates} state={state} language={language} />
    {companies.length === 0 ? <div className="cc-empty">
      <span className="cc-empty-icon"><Icon name="compare" size={28} /></span><h2>{tx('emptyTitle')}</h2><p>{tx('emptyText')}</p>
      <button type="button" className="cc-button cc-button-primary" onClick={() => setPicker({ replacing: null })}><Icon name="plus" />{tx('add')}</button>
    </div> : <>
      {unavailable && <p className="cc-notice" role="status"><Icon name="info" />{tx('noStatements')}</p>}
      {families.size > 1 && <p className="cc-notice" role="note"><Icon name="info" />{tx('mixed')}</p>}
      {companies.length === 1 && <p className="cc-notice"><Icon name="info" />{tx('addAnother')}</p>}
      <div className="cc-table-tools">
        <div className="cc-categories" role="group" aria-label={tx('metric')}>
          {categories.map(key => <button key={key} type="button" aria-pressed={activeCategory === key}
            onClick={() => setCategory(key)}>{tx(key)}</button>)}
        </div>
        <div className="cc-table-options">
          <label className="cc-changes"><input type="checkbox" checked={changes} onChange={event => setChanges(event.target.checked)} />{tx('changes')}</label>
          <label className="cc-search"><Icon name="search" size={16} /><input type="search" value={query}
            onChange={event => setQuery(event.target.value)} placeholder={tx('searchMetrics')} aria-label={tx('searchMetrics')} /></label>
        </div>
      </div>
      <p className="cc-scroll-hint"><Icon name="arrow" size={14} />{tx('scroll')}</p>
      <MetricTable searching={Boolean(query.trim())} data={ready ? data : null} state={state} companies={companies} metrics={metrics} language={language} changes={changes}
        onAdd={() => setPicker({ replacing: null })} onReplace={ticker => setPicker({ replacing: ticker })}
        onRemove={ticker => update({ tickers: state.tickers.filter(item => item !== ticker) })} />
      <footer className="cc-table-foot"><p>{tx('tableNote')}{(state.standard !== 'NSBU' || state.scope !== 'separate') && <> {tx('statutoryOnly')}</>}</p>
        <button type="button" onClick={() => setSourcesOpen(true)}><Icon name="info" size={15} />{tx('source')}</button></footer>
    </>}

    {picker && <CompanyPicker key={state.tickers.length} place={picker.until ? `${state.tickers.length + 1} / ${picker.until}` : ''} availableCompanies={options.companies} selected={state.tickers} replacing={picker.replacing} language={language}
      onSelect={selectCompany} onClose={() => setPicker(null)} />}
    {saveOpen && <SaveDialog state={state} language={language} onSave={save} account={Boolean(user)} busy={saves.busy}
      error={saves.writeError} onClose={() => setSaveOpen(false)} />}
    {sourcesOpen && <Dialog title={tx('sourceTitle')} language={language} onClose={() => setSourcesOpen(false)}>
      <div className="cc-source-body"><span className="cc-source-badge">{tx('reported')}</span><p>{tx(data?.companies?.some(c => Object.values(c.metrics || {}).some(cell => cell.mark)) || !data?.companies ? 'sourceText' : 'sourceTextOld')}</p>
        <dl><div><dt>{tx('standard')}</dt><dd>{state.standard}</dd></div>
          <div><dt>{tx('period')}</dt><dd>{periodLabel(ready ? data.period : state.period, language)}</dd></div>
          <div><dt>{tx('scope')}</dt><dd>{tx(state.scope)}</dd></div></dl>
        {(ready ? data.companies : []).map(company => <section className="cc-source-company" key={company.ticker}>
          <h3>{company.ticker} · {company.name}</h3>
          {[...new Map(Object.values(company.metrics).filter(cell => safeHref(cell.source?.url)).map(cell => [cell.source.url, cell.source])).values()].map(source =>
            <p key={source.url}><a href={safeHref(source.url)} target="_blank" rel="noreferrer">{tx('filing')} ↗</a>
              <small>{source.period || ''} {source.publication_date || source.as_of || ''}</small></p>)}
          {!company.source?.url && <p>{tx('notAvailable')}</p>}
        </section>)}
        <button type="button" className="cc-button" onClick={() => setSourcesOpen(false)}>{tx('close')}</button></div>
    </Dialog>}
  </section>;
}

export function CompanyComparison(props) {
  const readView = () => new URLSearchParams(window.location.search).get('view') === 'returns' ? 'returns' : 'fundamentals';
  const [view,setView] = useState(readView);
  const viewQueries = useRef({});
  useEffect(() => {
    const restore = () => setView(readView());
    window.addEventListener('popstate',restore);
    return () => window.removeEventListener('popstate',restore);
  },[]);
  const changeView = next => {
    if(next===view)return;
    viewQueries.current[view] = window.location.search;
    const params = new URLSearchParams(viewQueries.current[next] || window.location.search);
    params.set('view',next);
    window.history.pushState(window.history.state,'',window.location.pathname+'?'+params);
    setView(next);
  };
  if(view==='returns' && !props.isAdmin) return <div className="cc-workspace">
    <p role="status">{returnsText(props.language,'restricted')}</p>
    <button type="button" className="cc-button" onClick={()=>changeView('fundamentals')}>{returnsText(props.language,'fundamentals')}</button>
  </div>;
  return <div className="cc-workspace">
    {props.isAdmin && <div className="cc-view-switch">
      {['fundamentals','returns'].map(key=><button type="button" key={key} aria-pressed={view===key} onClick={()=>changeView(key)}>{returnsText(props.language,key)}</button>)}
    </div>}
    {view==='returns' ? <ReturnsComparison {...props} Picker={CompanyPicker} /> : <FinancialComparison {...props} />}
  </div>;
}
