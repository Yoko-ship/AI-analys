import {useEffect, useState} from 'react';
import {groupMarketIndustries} from '../../lib/marketIndustries.js';
import {localizedPath} from '../../lib/languagePath.js';
import {marketIndustryLabel} from '../../shared/industryCopy.js';
import {changePeriodLabel} from '../../shared/marketPeriods.jsx';
import {formatChangePercent, formatMarketNumber, formatCatalogDate, formatCompactNumber} from '../../shared/format.jsx';
import {marketDisplayPrice} from '../../shared/marketModel.jsx';
import {dataFetch} from '../../session/dataFetch.js';
import {isoDay} from '../../charts/lwCore.js';
import {normalizeMarketDay, marketRowDay} from '../../lib/valuation.js';
import {SectorPricePlot, chartStyles, chartIntervals} from './SectorPricePlot.jsx';
import {sectorReturn} from './sectorPerformance.js';
import './sectorPerformance.css';

export const performanceTitle = lang => lang === 'en' ? 'Performance Chart' : lang === 'uz' ? 'Sektorlar dinamikasi' : 'Динамика секторов';

export function showMarketScreen(lang, params = {}, replace = false) {
  const search = new URLSearchParams(params).toString();
  const url = localizedPath('/market' + (search ? '?' + search : ''), lang);
  if (location.pathname + location.search === url) return;
  if (replace) history.replaceState({view:'market'}, '', url);
  else history.pushState({view:'market'}, '', url);
  window.dispatchEvent(new PopStateEvent('popstate'));
}

function IssuerGrid({rows, page, navigate, onOpen, endDay, lang, t, params}) {
  const selectedStyle = params.get('style');
  const style = Object.hasOwn(chartStyles, selectedStyle) ? selectedStyle : 'candle';
  const selectedInterval = params.get('interval');
  const interval = Object.hasOwn(chartIntervals, selectedInterval) ? selectedInterval : 'D';
  const technical = params.get('ta') === '1';
  const selectedDate = params.get('as_of') || '';
  const validDate = /^\d{4}-\d{2}-\d{2}$/.test(selectedDate) && Number.isFinite(Date.parse(selectedDate)) &&
    new Date(selectedDate).toISOString().slice(0,10) === selectedDate && selectedDate <= endDay;
  const chartDay = validDate ? selectedDate : endDay;
  const update = (key,value) => {
    const query = new URLSearchParams(params);
    if (value) query.set(key,value);
    else query.delete(key);
    showMarketScreen(lang,query,true);
  };
  const pageCount = Math.ceil(rows.length / 12);
  const current = Math.max(1, Math.min(page, pageCount));
  const visible = rows.slice((current-1)*12, current*12);
  const tickers = visible.map(row => row.ticker).join(',');
  const hourly = interval === 'hour';
  // Warm up the longest SMA before the first visible daily close or hourly bar.
  const days = hourly ? (technical ? 60 : 1) : (technical ? 385 : 185);
  const query = new URLSearchParams({tickers, days, candles:true, interval:hourly ? 'hour' : 'day'});
  if (chartDay) query.set('as_of',chartDay);
  const seriesUrl = '/api/quotes/series?' + query;
  const [result, setResult] = useState(null);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!tickers) return;
    const controller = new AbortController();
    dataFetch(seriesUrl, {signal:controller.signal})
      .then(async response => {
        if (!response.ok) throw new Error();
        const body = await response.json();
        if (!body.ok || !body.series) throw new Error();
        if (!controller.signal.aborted) setResult({seriesUrl, series:body.series});
      }).catch(() => { if (!controller.signal.aborted) setResult({seriesUrl, error:true}); });
    return () => controller.abort();
  }, [tickers,retry,seriesUrl]);
  const loaded = result?.seriesUrl === seriesUrl;
  return <>
    <div className="sector-chart-controls" role="group" aria-label={t('Настройки графиков','Grafik sozlamalari','Chart settings')}>
      <label>{t('Тип графика','Grafik turi','Chart type')}
        <select value={style} onChange={e => update('style',e.target.value)}>
          {Object.entries(chartStyles).map(([id,names]) => <option key={id} value={id}>{t(...names)}</option>)}
        </select>
      </label>
      <label className="sector-ta"><input type="checkbox" checked={technical} onChange={e => update('ta',e.target.checked ? '1' : '')}/>
        {t('Теханализ','Texnik tahlil','Technical analysis')}</label>
      <div className="sector-intervals" role="group" aria-label={t('Интервал','Interval','Interval')}>
        {Object.entries(chartIntervals).map(([id,names]) => <button type="button" key={id} aria-pressed={interval===id}
          onClick={() => update('interval',id)}>{t(...names)}</button>)}
      </div>
      <label>{t('По дату','Oxirgi sana','End date')}
        <input type="date" max={endDay || undefined} value={chartDay} onChange={e => {
          if (e.target.validity.valid) update('as_of',e.target.value);
        }}/></label>
    </div>
    <p className="sector-chart-context">{hourly ? t('Часовые бары','Soatlik barlar','Hourly bars') : t('Цены за 6 месяцев','6 oylik narxlar','6-month prices')} · UZS · {formatCatalogDate(chartDay,lang)}
      {chartDay !== endDay && <> · {t('Показатели рынка на','Bozor ko‘rsatkichlari sanasi','Market figures as of')} {formatCatalogDate(endDay,lang)}</>}
    </p>
    {loaded && result.error && <p role="status">{t('История недоступна','Tarixni yuklab bo‘lmadi','History unavailable')} <button className="ghost-btn" onClick={() => {setResult(null); setRetry(retry+1);}}>{t('Повторить','Qayta urinish','Retry')}</button></p>}
    <div className="sector-chart-grid">{visible.map(row => <button type="button" key={row.ticker} className="sector-chart-card" onClick={() => onOpen(row.ticker)}>
      <span className="sector-chart-top"><strong>{row.ticker}</strong><b>{formatChangePercent(row.changePercent,lang)}</b></span>
      <span className="sector-chart-name">{row.name || row.ticker}{row.preferred && ' · '+t('Прив.','Imtiyozli','Pref.')}</span>
      {loaded && !result.error ? <SectorPricePlot points={result.series[row.ticker]} endDay={chartDay} interval={interval} style={style} technical={technical} lang={lang} t={t}/> :
        <span className="sector-chart-empty">{loaded ? '—' : t('Загрузка…','Yuklanmoqda…','Loading…')}</span>}
      <span className="sector-chart-foot"><strong>{formatMarketNumber(row.displayPrice,lang)} UZS</strong><time>{formatCatalogDate(isoDay(normalizeMarketDay(row.last_trade_date)),lang)}</time></span>
      <small className="sector-turnover">{t('Оборот','Aylanma','Turnover')} · {formatCompactNumber(row.stockVolume,lang)} UZS</small>
    </button>)}</div>
    {pageCount > 1 && <div className="sector-pages">
      <button className="ghost-btn" disabled={current === 1} onClick={() => navigate(current-1)}>{t('Назад','Oldingi','Previous')}</button>
      <span>{current} / {pageCount}</span>
      <button className="ghost-btn" disabled={current === pageCount} onClick={() => navigate(current+1)}>{t('Далее','Keyingi','Next')}</button>
    </div>}
  </>;
}

export function SectorPerformance({rows, companies, securitiesMap, changes, changesStatus, loading, boardDay, params, lang, onOpen}) {
  const t = (ru,uz,en) => lang === 'uz' ? uz : lang === 'en' ? en : ru;
  const companyMap = Object.fromEntries((companies || []).map(c => [c.ticker,c]));
  const stocks = rows.filter(row => row.type !== 'bond' && securitiesMap[row.ticker]?.type !== 'bond');
  const sectors = groupMarketIndustries(stocks, securitiesMap, companyMap);
  const selected = params.get('sector');
  const period = params.get('period') === '1w' ? '1w' : '1d';
  const open = (sector, period, page = 1) => {
    const query = selected === sector ? new URLSearchParams(params) : new URLSearchParams({view:'performance',sector,period});
    if (page > 1) query.set('page',page);
    else query.delete('page');
    showMarketScreen(lang,query);
  };
  const sectorRows = (section, code) => section.groups.flatMap(group => group.rows).map(row => {
    const weekly = changes[row.ticker];
    const sec = securitiesMap[row.ticker];
    return {...row, displayPrice:marketDisplayPrice(row), name:row.name || companyMap[row.ticker]?.company_name,
      preferred:sec?.is_preferred || (sec?.share_type || row.share_type) === 'preferred',
      changePercent:code === '1w' ? weekly?.['1w']?.pct : (!row.tradedToday && row.changePercent === 0 ? null : row.changePercent),
      stockVolume:code === '1w' ? weekly?.stats?.['1w']?.value : row.stockVolume};
  });
  const endDay = stocks.reduce((latest, row) => {
    const day = isoDay(marketRowDay(row));
    return day > latest ? day : latest;
  }, isoDay(normalizeMarketDay(boardDay)));
  const sector = sectors.find(s => s.sector === selected);
  if (loading && !stocks.length) return <p role="status">{t('Загрузка…','Yuklanmoqda…','Loading…')}</p>;
  if (selected) return <section className="sector-performance">
    <button className="ghost-btn" onClick={() => showMarketScreen(lang,{view:'performance'})}>← {t('Все секторы','Barcha sektorlar','All sectors')}</button>
    <h2>{marketIndustryLabel(lang,selected)} · {changePeriodLabel(period,lang,'performance')}</h2>
    {sector ? <IssuerGrid params={params} rows={sectorRows(sector,period).sort((a,b) => (b.stockVolume || 0)-(a.stockVolume || 0) || a.ticker.localeCompare(b.ticker))}
      page={Math.floor(Number(params.get('page'))) || 1} navigate={page => open(selected,period,page)} endDay={endDay} lang={lang} t={t} onOpen={onOpen}/> :
      <p>{t('Нет бумаг в секторе','Sektorda qimmatli qog‘ozlar yo‘q','No securities in this sector')}</p>}
  </section>;
  return <div className="sector-performance">
    <p className="sector-chart-context">{t('Изменение цены взвешено по обороту. При отсутствии оборота у бумаг равный вес.','Narx o‘zgarishi aylanma bo‘yicha hisoblanadi. Aylanma bo‘lmasa, qog‘ozlar teng vaznga ega.','Returns are weighted by turnover. When turnover is unavailable or zero, each security has equal weight.')} {endDay && formatCatalogDate(endDay,lang)}</p>
    <div className="sector-rankings">{['1d','1w'].map(code => {
      const title = changePeriodLabel(code,lang,'performance');
      const ranking = sectors.map(section => {
        const members = sectorRows(section,code);
        const eligible = members.filter(row => Number.isFinite(row.changePercent));
        return {sector:section.sector, value:sectorReturn(eligible), count:eligible.length, total:members.length};
      }).sort((a,b) => (b.value ?? -Infinity) - (a.value ?? -Infinity));
      const max = Math.max(0, ...ranking.map(item => Math.abs(item.value || 0))) || 1;
      const waiting = code === '1w' && changesStatus !== 'ready';
      return <section key={code} aria-label={title}><h2>{title}</h2>
        {waiting && <p role="status">{changesStatus === 'error' ? t('Недельные данные недоступны','Haftalik ma’lumotlar mavjud emas','Weekly data unavailable') : t('Загрузка…','Yuklanmoqda…','Loading…')}</p>}
        {!waiting && ranking.map(item => <button type="button" key={item.sector} className="sector-rank" onClick={() => open(item.sector,code)}>
          <span>{marketIndustryLabel(lang,item.sector)} <small title={t('Бумаги с данными / всего','Ma’lumotli qog‘ozlar / jami','Securities with data / total')}>{item.count}/{item.total}</small></span>
          <span className="sector-bar" aria-hidden="true"><i className={item.value < 0 ? 'negative' : ''} style={{width:Math.abs(item.value || 0)/max*50+'%'}}/></span>
          <b>{formatChangePercent(item.value,lang)}</b>
        </button>)}
        {!waiting && !ranking.length && <p>{t('Нет данных','Ma’lumot yo‘q','No market data')}</p>}
      </section>;
    })}</div>
  </div>;
}
