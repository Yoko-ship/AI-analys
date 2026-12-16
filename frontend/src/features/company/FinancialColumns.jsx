import { dataFetch as fetch } from "../../session/dataFetch.js";
import {isBankRatio,RATIO_GROUP_LABELS} from '../../lib/ratioGroups.js';
import { trackFeature } from "../../lib/track.js";
import { downloadFile } from "../../session/download.js";
import React from 'react';
import { words } from '../../shared/TerminalTables.jsx';
import { safeHref } from '../../lib/safeHref.js';
import { qualityReason, reconciliationIssues } from './financialColumnQuality.js';
import { financialGroup } from './financialColumnGroups.js';
import { FinancialHistoryChart } from './FinancialHistoryChart.jsx';
import { BalancePieCharts } from './BalancePieCharts.jsx';
import { IncomeSankey } from './IncomeSankey.jsx';
import { incomeFlowPeriod } from './incomeFlow.js';
import { StatementChartRows } from './StatementChartRows.jsx';
import { IncomeDashboard } from './IncomeDashboard.jsx';
import { RatioInfo } from '../../shared/RatioInfo.jsx';
import { PublishedRatios } from './PublishedRatios.jsx';
import { CompanyShareholders } from './CompanyShareholders.jsx';
import './financialColumns.css';
import { useCatalogRequests } from '../../shared/CatalogData.jsx';
const validFinancialColumns = data => data?.ok === true;
// A new build must not reuse a previously cached export of the old table.
const exportVersion = import.meta.url.split('/').pop();

const FORM_ORDER = ['F2', 'BANK_PL', 'MFI_PL', 'INSURANCE_PL', 'PL', 'ASSETS', 'EQUITY', 'CF', 'DEBT', 'F1', 'BANK_BS', 'MFI_BS', 'INSURANCE_BS', 'BS', 'Equity', 'Notes', 'DERIVED', 'RAT', 'BANK_RAT'];
const QUALITY = {
  valid: ['Проверено', 'Tekshirilgan', 'Verified'], warn: ['Проверить', 'Tekshirish kerak', 'Review'],
  blocked: ['Расчёт заблокирован', 'Hisoblash bloklangan', 'Calculation blocked'],
  missing: ['Нет данных', 'Ma’lumot yo‘q', 'Missing'], not_applicable: ['Неприменимо', 'Qo‘llanilmaydi', 'Not applicable'],
};
const VIEWS = [['summary', 'Обзор по стандарту', 'Standart bo‘yicha', 'Overview'],
  ['original', 'Исходные строки форм', 'Asl shakllar', 'Original forms'],
  ['ratios', 'Коэффициенты', 'Koeffitsiyentlar', 'Ratios'], ['owners', 'Акционеры', 'Aksiyadorlar', 'Shareholders']];
const GROUPS = {
  BANK_RAT: RATIO_GROUP_LABELS.bank,
  ASSETS: ['Активы', 'Aktivlar', 'Assets'], EQUITY: ['Капитал', 'Kapital', 'Equity'],
  DEBT: ['Обязательства и долговая нагрузка', 'Majburiyatlar va qarz', 'Liabilities and debt'],
  DERIVED: ['Расчётные показатели', 'Hisoblangan ko‘rsatkichlar', 'Calculated indicators'],
  F2: ['Финансовые результаты · НСБУ', 'Moliyaviy natijalar · NSBU', 'Income · NSBU'],
  MFI_PL: ['Финансовые результаты микрофинансовой организации', 'Mikromoliya tashkilotining moliyaviy natijalari', 'Microfinance income statement'],
  MFI_BS: ['Баланс микрофинансовой организации', 'Mikromoliya tashkilotining balansi', 'Microfinance balance sheet'],
  BANK_PL: ['Финансовые результаты · банковская форма', 'Bank daromadlari', 'Income · bank form'],
  INSURANCE_PL: ['Финансовые результаты · страхование', 'Sug‘urta daromadlari', 'Income · insurance'],
  PL: ['Прибыль и совокупный доход · МСФО', 'Foyda va umumiy daromad · IFRS', 'Profit and comprehensive income · IFRS'],
  F1: ['Активы, обязательства и капитал · НСБУ', 'Aktivlar va kapital · NSBU', 'Assets, liabilities and equity · NSBU'],
  BANK_BS: ['Баланс банка', 'Bank balansi', 'Bank balance sheet'],
  INSURANCE_BS: ['Баланс страховщика', 'Sug‘urta balansi', 'Insurance balance sheet'],
  BS: ['Финансовое положение · МСФО', 'Moliyaviy holat · IFRS', 'Financial position · IFRS'],
  CF: ['Денежные потоки', 'Pul oqimlari', 'Cash flows'], Equity: ['Изменения капитала', 'Kapital o‘zgarishi', 'Changes in equity'],
  Notes: ['Примечания', 'Izohlar', 'Notes'], RAT: ['Расчёт UZStock', 'UZStock hisobi', 'UZStock calculations'],
};

function Status({ value, t }) {
  return <span className={`fc-status fc-status-${value || 'missing'}`}>{t(...(QUALITY[value] || QUALITY.missing))}</span>;
}

function FinancialValue({ cell, open, format, t, explainQuality = false }) {
  const parts = cell.display_parts || [cell];
  return <div className={cell.display_parts ? 'fc-value-parts' : undefined}>{parts.map((part, i) => <button key={i} type="button" className={`fc-value fc-value-${part.quality}`} title={t(...(QUALITY[part.quality] || QUALITY.missing))} onClick={() => open(part)}>
    {cell.display_parts && <small>{part.source_code || part.raw_label || part.metric_id}: </small>}{format(part.value)}{['warn','blocked'].includes(part.quality) && <span aria-hidden="true"> ⚑</span>}
    {part.annualized && part.value != null && <small>{t('в годовом выражении', 'yillik hisobda', 'annualized')}</small>}
    {explainQuality && part.quality !== 'valid' && <small className="fc-value-reason">{part.reason ? qualityReason(part.reason, t) : t(...(QUALITY[part.quality] || QUALITY.missing))}</small>}
  </button>)}</div>;
}

export function SourcePassport({ item, close, t, format }) {
  const dialog = React.useRef(null);
  React.useEffect(() => { dialog.current?.showModal(); }, []);
  const cell = item.cell;
  const reconciliations = reconciliationIssues(cell);
  const details = [
    [t('Стандарт / периметр', 'Standart / qamrov', 'Standard / scope'), `${cell.standard || item.standard} · ${cell.scope || item.scope}`],
    [t('Период', 'Davr', 'Period'), `${cell.period_start || item.end} — ${cell.period_end || item.end}`],
    [t('Форма / код', 'Shakl / kod', 'Form / code'), `${cell.source_form || item.row.source_form} · ${cell.source_code || item.row.source_code || '—'}`],
    [t('Исходное название', 'Asl nomi', 'Original label'), cell.raw_label || item.row.source_label || item.row.label],
    [t('Исходное значение', 'Asl qiymat', 'Original amount'), cell.raw_value == null ? '—' : String(cell.raw_value)],
    [t('Валюта / масштаб', 'Valyuta / miqyos', 'Currency / source scale'), `${cell.currency || '—'} · ${cell.unit_scale || '—'}`],
    ...(cell.fx ? [[t('Курс / дата', 'Kurs / sana', 'Exchange rate / date'), `${cell.fx.rate ?? '—'} · ${cell.fx.as_of || '—'} · ${cell.fx.effective_date || '—'}`]] : []),
    [t('Страница / лист / строка', 'Sahifa / varaq / qator', 'Page / sheet / row'), [cell.page, cell.sheet, cell.row].filter(v => v != null).join(' · ') || '—'],
    [t('Публикация', 'E’lon qilingan', 'Published'), cell.published_at || '—'],
    [t('Версия источника', 'Manba versiyasi', 'Source version'), cell.source_version || '—'],
  ];
  return <dialog className="fc-passport" ref={dialog} onCancel={close} onClose={close} aria-label={t('Паспорт источника', 'Manba pasporti', 'Source passport')}>
    <header><h3>{t('Паспорт источника', 'Manba pasporti', 'Source passport')}</h3><button type="button" onClick={close}>{t('Закрыть', 'Yopish', 'Close')}</button></header>
    <h4>{item.row.label}</h4><Status value={cell.quality} t={t}/>
    <dl>{details.map(([name, value]) => <React.Fragment key={name}><dt>{name}</dt><dd>{value}</dd></React.Fragment>)}</dl>
    {cell.formula && <p><strong>{t('Формула', 'Formula', 'Formula')}:</strong> {cell.formula}</p>}
    {cell.normalization && <p>{cell.normalization}</p>}
    {cell.reason && <p className="fc-notice">{qualityReason(cell.reason, t)}</p>}
    {reconciliations.map((issue, i) => <section className="fc-reconciliation" key={i}>
      <h4>{t('Сверка исходных сумм', 'Manba summalarini tekshirish', 'Source reconciliation')}</h4>
      <p>{qualityReason(issue.code, t)} {issue.period_end}</p>
      <Status value={issue.severity} t={t}/>
      <dl>
        <dt>{t('Итог в отчёте', 'Hisobotdagi jami', 'Reported total')}</dt><dd>{format(issue.reported_total)}</dd>
        <dt>{t('Итог по составляющим', 'Tarkibiy qismlar jami', 'Total from components')}</dt><dd>{format(issue.reconciled_total)}</dd>
        <dt>{t('Расхождение', 'Tafovut', 'Difference')}</dt><dd>{format(issue.difference)} {t('тыс. сум', 'ming so‘m', 'thousand UZS')}</dd>
      </dl>
    </section>)}
    {cell.components?.length > 0 && <><h4>{t('Входные данные', 'Kirish ma’lumotlari', 'Calculation inputs')}</h4><div className="fc-scroll"><table data-own-export><thead><tr><th>{t('Показатель', 'Ko‘rsatkich', 'Metric')}</th><th>{t('Период', 'Davr', 'Period')}</th><th>{t('Значение', 'Qiymat', 'Amount')}</th></tr></thead><tbody>{cell.components.map((part, i) => <tr key={i}><td>{part.raw_label || part.metric_id || '—'}</td><td>{part.period_start} — {part.period_end}</td><td>{format(part.value)}</td></tr>)}</tbody></table></div></>}
    {cell.raw_line && <pre>{cell.raw_line}</pre>}
    {cell.components?.length > 0 && <ul>{[...new Set(cell.components.flatMap(part => [part.source_url, ...(part.components || []).map(p => p.source_url)]).filter(Boolean))].map(url => <li key={url}><a href={safeHref(url)} target="_blank" rel="noreferrer">{t('Источник расчёта', 'Hisoblash manbasi', 'Calculation source')}</a></li>)}</ul>}
    {cell.source_url && <a href={safeHref(cell.source_url)} target="_blank" rel="noreferrer">{t('Открыть источник', 'Manbani ochish', 'Open source')}</a>}
  </dialog>;
}

function OriginalDocuments({ forms, t }) {
  const [selected, setSelected] = React.useState(0);
  const choices = forms.flatMap(f => (f.documents || []).flatMap(d => d.sheets ? d.sheets.map(sheet => ({ ...sheet, period: f.period_end, url: d.source_url })) : [{ ...d, period: f.period_end, url: f.source_url }]));
  const chosen = choices[selected] || choices[0];
  if (!chosen) return null;
  return <details className="fc-documents"><summary>{t('Полная исходная форма', 'To‘liq asl shakl', 'Complete original form')}</summary>
    <select aria-label={t('Исходный документ', 'Asl hujjat', 'Source document')} value={selected} onChange={e => setSelected(Number(e.target.value))}>{choices.map((choice, i) => <option key={i} value={i}>{choice.period} · {choice.sheet || choice.form} {choice.page || ''}</option>)}</select>
    {chosen.url && <a href={safeHref(chosen.url)} target="_blank" rel="noreferrer">{t('Открыть источник', 'Manbani ochish', 'Open source')}</a>}
    {chosen.text ? <pre>{chosen.text}</pre> : <div className="fc-scroll"><table data-own-export><tbody>{(chosen.source_rows || []).map(row => <tr key={row.row}><th>{row.row}</th>{row.cells.map((v, i) => <td key={i}>{v == null ? '' : String(v)}</td>)}</tr>)}</tbody></table></div>}
  </details>;
}

export function FinancialColumns({ ticker, lang = 'ru', standard = 'NSBU', scope = 'separate', onStandardChange, onScopeChange, fromYear = 2020, onLoad, fallback, showContextControls = true, statement = 'all', showIncomeFlow = false, initialRepresentation = 'table', compactControls = false, isAdmin = false, apiFetch = fetch }) {
  const {read, peek, version} = useCatalogRequests();
  const t = (...labels) => words(lang, ...labels);
  const [freq, setFreq] = React.useState('annual'), [selectedView, setView] = React.useState('summary'), [representation, setRepresentation] = React.useState(initialRepresentation);
  const view = selectedView === 'owners' && !isAdmin ? 'summary' : selectedView;
  const showBalancePie = representation === 'chart' && statement === 'balance' && view === 'summary' && standard === 'NSBU';
  const [query, setQuery] = React.useState(''), [loaded, setLoaded] = React.useState(null), [retry, setRetry] = React.useState(0), [passport, setPassport] = React.useState(null);
  const [downloadError, setDownloadError] = React.useState('');
  const [collapsed, setCollapsed] = React.useState({});
  const [balanceSelection, setBalanceSelection] = React.useState(null), [flowSelection, setFlowSelection] = React.useState(null);
  React.useEffect(() => { setPassport(null); }, [statement]);
  const historyStart = fromYear ?? 2015;
  const params = new URLSearchParams({ form: standard, scope, freq, view: 'template',
    include_sources: 'false', include_ratios: String(view === 'ratios'), from_year: String(historyStart) });
  const exportParams = new URLSearchParams({ form: standard, scope, freq, view: view === 'summary' ? 'overview' : 'template',
    statement: ['summary', 'original'].includes(view) ? statement : 'all',
    layout: 'table', lang, tab: view, from_year: String(historyStart), query: showBalancePie ? '' : query, v: exportVersion });
  const columnsUrl = query => `/api/company/${encodeURIComponent(ticker)}/financials/columns?${query}`;
  const url = columnsUrl(params);
  // Year-to-date figures compare with the interim feed, which holds last year's interval.
  const interimParams = new URLSearchParams(params);
  interimParams.set('freq', 'interim');
  interimParams.set('include_ratios', 'false');
  const loadRef = React.useRef(onLoad); loadRef.current = onLoad;
  React.useEffect(() => {
    let alive = true;
    const controller = new AbortController();
    const startedAt = performance.now();
    setPassport(null);
    read(url, {signal:controller.signal, validate:validFinancialColumns}).then(data => {
      if (alive) { setLoaded({ url, version, data }); loadRef.current?.({ startedAt }); }
    }).catch(error => {
      if (alive) { setLoaded({ url, version, error: error.message }); loadRef.current?.({ startedAt, error: error.message }); }
    });
    // Uncached pages cancel their request; the catalog retains shared reads.
    return () => {alive = false; controller.abort();};
  }, [url, retry, read, version]);
  const cached = peek(url);
  const current = loaded?.url === url && loaded.version === version ? loaded : cached ? {data:cached} : null, data = current?.data;
  const locale = lang === 'en' ? 'en-US' : lang === 'uz' ? 'uz-UZ' : 'ru-RU';
  const formatter = React.useMemo(() => new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }), [locale]);
  const format = (value, maximumFractionDigits = 2) => {
    if (value == null) return '—';
    const number = Number(value);
    if (maximumFractionDigits === 2) return formatter.format(number);
    const notation = maximumFractionDigits > 20 && number !== 0 && Math.abs(number) < 1e-20 ? 'scientific' : 'standard';
    return number.toLocaleString(locale, { notation, maximumFractionDigits: Math.min(20, maximumFractionDigits) });
  };
  const sinceStart = payload => (payload?.columns || []).filter(c => Number(c.end.slice(0,4)) >= historyStart);
  const columns = sinceStart(data);
  const balancePeriods = showBalancePie ? columns.filter(column => column.basis !== 'ttm') : [];
  const balancePeriod = balancePeriods.find(column => balanceSelection?.url === url && column.key === balanceSelection.key) ?? balancePeriods.at(-1);
  const visibleRows = view === 'ratios' ? data?.ratios?.map(row =>
    (data.display_template||data.template)==='bank' && isBankRatio(row.metric_id) ? {...row,display_group:'BANK_RAT'} : row
  ) : view === 'summary' ? data?.overview_rows ?? data?.rows : data?.rows;
  const statementContext = {ticker, issuer_id: data?.issuer_id, scope, standard};
  const renderStatementValue = (row, cell, period) => <FinancialValue cell={cell} format={format} t={t}
    open={part => setPassport({cell:part,row,end:period.end,standard,scope})}/>;
  const matchesQuery = r => `${r.label} ${r.display_ref || ''} ${r.source_code || ''} ${r.metric_id || ''}`.toLocaleLowerCase().includes(query.toLocaleLowerCase());
  const rows = (visibleRows || []).filter(r => (['ratios','owners'].includes(view) || statement === 'all' || (r.kind === 'stock') === (statement === 'balance')) && (view !== 'original' || r.source_form !== 'DERIVED') && matchesQuery(r));
  const groups = [...new Set(rows.map(r => financialGroup(r, view)))];
  if (data?.presentation !== 'template') groups.sort((a,b) => FORM_ORDER.indexOf(a)-FORM_ORDER.indexOf(b));
  const stat = metric => {
    const row = (data?.rows || []).find(r => r.metric_id === metric);
    const hasValue = key => row?.cells[key]?.value != null && ['valid','warn'].includes(row.cells[key].quality);
    const column = balancePeriod ?? columns.findLast(c => hasValue(c.key));
    return { value: format(hasValue(column?.key) ? row.cells[column.key].value : null), period: column?.label || '—' };
  };
  // PL opens on its dashboard. Keep the loaded one while the tabs below it read other rows.
  const hasDashboard = showIncomeFlow && statement === 'income';
  // «График» on the full screen puts the flow diagram where the bridge stands in
  // «Таблица». A panel is too narrow for that and keeps the diagram below its bridge.
  const showsFlow = showIncomeFlow && representation === 'chart';
  const flowLeads = hasDashboard && showsFlow && !compactControls;
  const dashboardContext = [ticker, standard, scope, freq, historyStart, version].join('|');
  const dashboardData = React.useRef(null);
  if (data) dashboardData.current = {context: dashboardContext, data};
  const shownData = dashboardData.current?.context === dashboardContext ? dashboardData.current.data : null;
  const flowData = flowLeads ? shownData : data;
  const flowRows = [...(flowData?.rows || []), ...(flowData?.income_flow_rows || [])];
  const flowPeriod = showsFlow ? incomeFlowPeriod(flowRows, sinceStart(flowData), flowSelection?.context === dashboardContext ? flowSelection.key : null) : null;
  const flowDiagram = showsFlow && flowData && <IncomeSankey key={`flow:${dashboardContext}`} rows={flowData.rows || []} details={flowData.income_flow_rows} columns={sinceStart(flowData)}
    period={flowPeriod?.key} onPeriodChange={key => setFlowSelection({context: dashboardContext, key})} format={format} lang={lang} t={t} showDifference={isAdmin}/>;
  const Controls = compactControls ? 'details' : React.Fragment;
  const subnav = <div className="fc-subnav"><div role="tablist" aria-label={t('Финансовые данные', 'Moliyaviy ma’lumotlar', 'Financial data')}>{VIEWS.filter(([id]) => id !== 'owners' || isAdmin).map(([id,...labels]) => <button key={id} type="button" role="tab" data-track-control="finance_view" data-track-value={id} data-track-ticker={ticker} aria-selected={view === id} onClick={() => { if (view !== id) trackFeature(id === "ratios" ? "ratios" : "financials", ticker); setView(id); }}>{t(...labels)}</button>)}</div>{!showBalancePie && <><input type="search" aria-label={t('Поиск показателя', 'Ko‘rsatkich qidirish', 'Search metrics')} placeholder={t('Поиск показателя…', 'Ko‘rsatkich qidirish…', 'Search metrics…')} value={query} onChange={e => setQuery(e.target.value)}/><button type="button" onClick={() => {setQuery('');setCollapsed({});}}>{t('Сбросить', 'Tiklash', 'Reset')}</button></>}</div>;
  return <section className={`financial-columns${hasDashboard ? ' fc-has-dashboard' : ''}`} data-testid="financial-columns" aria-busy={view !== 'owners' && !current}>
    <Controls>
    {compactControls && <summary>{t('Параметры отчёта','Hisobot sozlamalari','Report settings')}</summary>}
    <div className="fc-toolbar">
      {showContextControls && <><div><span className="fc-label">{t('Стандарт', 'Standart', 'Standard')}</span><div className="fc-segment">{[['NSBU','NSBU'],['MSFO','IFRS']].map(([id,label]) => <button key={id} type="button" data-track-control="finance_standard" data-track-value={id} data-track-ticker={ticker} aria-pressed={standard === id} onClick={() => onStandardChange?.(id)}>{label}</button>)}</div></div>
      <label><span className="fc-label">{t('Периметр', 'Qamrov', 'Scope')}</span><select data-track-control="finance_scope" data-track-ticker={ticker} aria-label={t('Периметр отчётности', 'Hisobot qamrovi', 'Reporting scope')} value={scope} onChange={e => onScopeChange?.(e.target.value)}>{[['separate','Отдельная','Alohida','Separate'],['consolidated','Консолидированная','Konsolidatsiyalangan','Consolidated'],['unknown','Не подтверждён','Tasdiqlanmagan','Unconfirmed']].map(([id,...labels]) => <option key={id} value={id}>{t(...labels)}</option>)}</select></label></>}
      <div><span className="fc-label">{t('Период', 'Davr', 'Period')}</span><div className="fc-segment">{[['annual','Годовые','Yillik','Annual'],['quarter','Кварталы','Choraklar','Quarters'],['interim','6M / 9M','6M / 9M','6M / 9M']].map(([id,...labels]) => <button key={id} type="button" data-track-control="finance_period" data-track-value={id} data-track-ticker={ticker} aria-pressed={freq === id} onClick={() => setFreq(id)}>{t(...labels)}</button>)}</div></div>
      <div><span className="fc-label">{t('Представление', 'Ko‘rinish', 'View')}</span><div className="fc-segment">{[['table','Таблица','Jadval','Table'],['chart','График','Grafik','Chart']].map(([id,...labels]) => <button key={id} type="button" data-track-control="finance_display" data-track-value={id} data-track-ticker={ticker} aria-pressed={representation === id} onClick={() => { if (representation !== id && id === "chart") trackFeature("chart", ticker); setRepresentation(id); }}>{t(...labels)}</button>)}</div></div>
      {downloadError && <p role="alert">{downloadError}</p>}
      {view !== 'owners' && <div className="fc-exports">{['xlsx','csv'].map(ext => <a key={ext} href={`/api/company/${encodeURIComponent(ticker)}/financials/columns.${ext}?${exportParams}`} download onClick={event => {
        event.preventDefault(); setDownloadError('');
        downloadFile(event.currentTarget.href, `${ticker}.${ext}`, apiFetch)
          .catch(() => setDownloadError(t('Не удалось скачать файл', 'Faylni yuklab bo‘lmadi', 'Could not download file')));
      }}>{ext.toUpperCase()}</a>)}</div>}
    </div>
    {!hasDashboard && <div className={`fc-stats${showContextControls ? '' : ' fc-stats-embedded'}`}>{showContextControls && <div><span>{t('Эмитент', 'Emitent', 'Issuer')}</span><strong>{ticker}</strong><small>{data?.issuer_name || ticker} · {standard === 'MSFO' ? 'IFRS' : 'NSBU'}</small></div>}{[['total_assets','Активы','Aktivlar','Assets'],['total_equity','Капитал','Kapital','Equity'],['net_income','Чистая прибыль','Sof foyda','Net profit']].map(([id,...labels]) => <div key={id}><span>{t(...labels)}</span><strong>{stat(id).value}</strong><small>{stat(id).period} · {t('тыс. UZS', 'ming UZS', 'thousands UZS')}</small></div>)}</div>}
    {(compactControls || !hasDashboard) && subnav}
    </Controls>
    {hasDashboard && (shownData ? shownData.rows?.length > 0 && <>
      {flowLeads && flowDiagram}
      <IncomeDashboard key={`dashboard:${dashboardContext}`} data={shownData} interimUrl={columnsUrl(interimParams)} lang={lang} t={t} showDifference={isAdmin}
        period={flowLeads ? flowPeriod?.key ?? '' : undefined}/></> :
      !current?.error && <div className="idb-placeholder"/>)}
    {!compactControls && hasDashboard && subnav}
    {view === 'owners' ? <CompanyShareholders key={ticker} ticker={ticker} lang={lang} apiFetch={apiFetch}/> : <>
    {!current && <p className="fc-empty" role="status">{t('Загрузка отчётности…', 'Hisobot yuklanmoqda…', 'Loading statements…')}</p>}
    {current?.error && <div role="alert" className="fc-empty">{t('Не удалось загрузить отчётность.', 'Hisobotni yuklab bo‘lmadi.', 'Could not load financial statements.')} <button type="button" onClick={() => setRetry(n => n+1)}>{t('Повторить', 'Qayta urinish', 'Retry')}</button></div>}
    {data && <>
      {columns.filter(column => column.notice && statement !== 'balance').map(column => <p key={column.key} className="fc-notice fc-period-notice"><strong>{column.label}:</strong> {qualityReason(column.notice, t)} {column.balance_source === 'comparative' && t('Баланс взят из сравнительной колонки более позднего отчёта.', 'Balans keyingi hisobotning taqqoslash ustunidan olingan.', 'Balance figures come from a comparative column in a later filing.')}</p>)}
      {standard === 'MSFO' && data.coverage?.notes !== 'present' && <p className="fc-notice">{t('Примечания отсутствуют или не проверены.', 'Izohlar yo‘q yoki tekshirilmagan.', 'Notes are missing or have not been verified.')}</p>}
      {!data.rows?.length && <p className="fc-empty">{t('Нет проверенных строк источника в этом периметре.', 'Ushbu qamrovda tekshirilgan manba qatorlari yo‘q.', 'No verified source rows in this accounting scope.')}</p>}
      {view === 'original' && data.presentation !== 'template' && <OriginalDocuments forms={data.source_forms || []} t={t}/>}
      {representation === 'chart' ? (showsFlow && view === 'summary' ?
        <>{!flowLeads && flowDiagram}<div className="fc-income-rows"><StatementChartRows rows={data.chart_rows ?? data.rows ?? []} period={flowPeriod} kind="flow" context={statementContext}
          matches={matchesQuery} renderValue={renderStatementValue} t={t}/></div></> : <>
        {showBalancePie ? <BalancePieCharts key={url} rows={data.chart_rows ?? data.rows ?? []} periods={balancePeriods} period={balancePeriod}
          onPeriodChange={key => setBalanceSelection({url, key})}
          statementContext={statementContext} renderStatementValue={renderStatementValue} reportContext={
          data.ticker === ticker && data.scope === scope && data.standard === standard ? {ticker, issuerId: data.issuer_id, scope, standard} : null
        } format={format} t={t}/> :
        <FinancialHistoryChart rows={rows} columns={columns} view={view} groupLabel={group => t(...(GROUPS[group] || [group,group,group]))} format={format} lang={lang} t={t}/>}</>) : <div className="fc-scroll"><table className="fc-table" data-own-export><thead><tr><th>{t('Показатель', 'Ko‘rsatkich', 'Metric')}</th>{columns.map(column => <th key={column.key}>{column.label}<small>{column.basis === 'as_of' ? t('на дату', 'sana bo‘yicha', 'as of') : column.basis === 'ytd' ? 'YTD' : column.basis === 'quarter' ? t('отдельный квартал', 'alohida chorak', 'standalone quarter') : ''}</small></th>)}</tr></thead><tbody>{groups.map(group => <React.Fragment key={group}><tr className="fc-group"><th colSpan={columns.length+1}><button type="button" aria-expanded={!collapsed[group]} onClick={() => setCollapsed({...collapsed,[group]:!collapsed[group]})}>{collapsed[group] ? '▸' : '▾'} {t(...(GROUPS[group] || [group,group,group]))}</button></th></tr>{!collapsed[group] && rows.filter(r => financialGroup(r, view) === group).map(row => <tr key={row.id} data-metric={row.metric_id || ''}><th scope="row">{row.label}{view === 'ratios' && <RatioInfo metric={row.metric_id} label={row.label} lang={lang} meaning={row[`meaning_${lang}`] || row.meaning_ru} formula={[...new Set(Object.values(row.cells).map(cell => cell.formula).filter(Boolean))].join('\n')}/>}<small>{view === 'summary' && row.display_ref ? row.display_ref : `${row.source_form} ${row.source_code || ''}`}{row.unit === 'UZS_thousand' ? t(' · тыс.', ' · ming', ' · thous.') : row.unit === 'percent' ? ' · %' : row.unit === 'ratio' ? ' · ×' : row.unit === 'UZS_per_share' ? ' · UZS / share' : ''}</small></th>{columns.map(column => {const cell = row.cells[column.key] || {quality:'missing'};return <td key={column.key}><FinancialValue cell={cell} explainQuality={view === 'ratios'} open={part => setPassport({cell:part,row,end:column.end,standard,scope})} format={format} t={t}/></td>;})}</tr>)}</React.Fragment>)}</tbody></table></div>}
      {view === 'ratios' && data.published_ratios?.length > 0 && <PublishedRatios ratios={data.published_ratios} lang={lang} format={format} query={query} onClearSearch={() => setQuery('')}/>}
      {!data.rows?.length && data.presentation !== 'template' && fallback && <details className="fc-legacy"><summary>{t('Ранее опубликованные показатели', 'Oldin e’lon qilingan ko‘rsatkichlar', 'Previously published indicators')}</summary>{fallback}</details>}
    </>}
    {representation === 'table' && <footer>{t('Нажмите на значение, чтобы открыть источник.', 'Manba uchun qiymatni bosing.', 'Select an amount to inspect its source.')}</footer>}
    </>}
    {passport && <SourcePassport key={`${url}:${passport.row.id}:${passport.end}`} item={passport} close={() => setPassport(null)} t={t} format={format}/>}
  </section>;
}
