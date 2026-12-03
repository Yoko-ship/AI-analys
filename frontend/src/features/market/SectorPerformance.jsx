import {useEffect, useState} from 'react';
import {groupMarketIndustries} from '../../lib/marketIndustries.js';
import {localizedPath} from '../../lib/languagePath.js';
import {marketIndustryLabel} from '../../shared/industryCopy.js';
import {changePeriodLabel} from '../../shared/marketPeriods.jsx';
import {formatChangePercent, formatMarketNumber, formatCatalogDate, formatCompactNumber} from '../../shared/format.jsx';
import {marketDisplayPrice} from '../../shared/marketModel.jsx';
import {dataFetch} from '../../session/dataFetch.js';
import {isoDay, ohlcOk} from '../../charts/lwCore.js';
import {normalizeMarketDay, marketRowDay} from '../../lib/valuation.js';
import {sectorReturn} from './sectorPerformance.js';
import './sectorPerformance.css';

export const performanceTitle = lang => lang === 'en' ? 'Performance Chart' : lang === 'uz' ? 'Sektorlar dinamikasi' : 'Динамика секторов';

export function showMarketScreen(lang, params = {}) {
  const search = new URLSearchParams(params).toString();
  const url = localizedPath('/market' + (search ? '?' + search : ''), lang);
  if (location.pathname + location.search === url) return;
  history.pushState({view:'market'}, '', url);
  window.dispatchEvent(new PopStateEvent('popstate'));
}

function PricePlot({points, endDay, lang, t}) {
  const end = Date.parse(isoDay(endDay));
  const startDate = new Date(end);
  startDate.setUTCMonth(startDate.getUTCMonth() - 6);
  const start = startDate.getTime();
  const data = (points || []).map(([date, close, turnover, open, high, low, volume]) => ({
    time: Date.parse(isoDay(date)), open, high, low, close, volume, turnover,
  })).filter(p => p.time >= start && p.time <= end && p.close > 0);
  if (data.length < 2) return <span className="sector-chart-empty">{t('Недостаточно истории','Tarix yetarli emas','Insufficient history')}</span>;
  const trades = data.filter(p => p.turnover > 0 || p.volume > 0);
  const candles = trades.length >= 2 && trades.every(ohlcOk);
  const plot = candles ? trades : data;
  const min = Math.min(...plot.map(p => candles ? p.low : p.close));
  const max = Math.max(...plot.map(p => candles ? p.high : p.close));
  const x = time => 3 + (time - start) / (end - start) * 294;
  const y = price => max === min ? 47 : 85 - (price - min) / (max - min) * 76;
  const maxVolume = Math.max(0, ...data.map(p => p.volume || 0));
  const label = candles ? t('Свечи','Shamlar','Candles') : t('Цены закрытия','Yopilish narxlari','Closing prices');
  const month = time => new Intl.DateTimeFormat(lang, {month:'short', timeZone:'UTC'}).format(time);
  return <span className="sector-chart-history"><span className="sector-chart-plot">
    <svg role="img" aria-label={label} viewBox="0 0 300 110" preserveAspectRatio="none">
      {[9,47,85].map(h => <line key={h} className="plot-grid" x1="0" x2="300" y1={h} y2={h}/>)}
      {candles ? plot.map(p => <g key={p.time} className={p.close >= p.open ? 'plot-up' : 'plot-down'}>
        <line x1={x(p.time)} x2={x(p.time)} y1={y(p.high)} y2={y(p.low)}/>
        <rect x={x(p.time)-0.8} y={Math.min(y(p.open),y(p.close))} width="1.6" height={Math.max(1, Math.abs(y(p.open)-y(p.close)))}/>
      </g>) : <polyline className="plot-close" points={plot.map(p => x(p.time)+','+y(p.close)).join(' ')}/>}
      {maxVolume > 0 && data.filter(p => p.volume > 0).map(p => <line className="plot-volume" key={p.time} x1={x(p.time)} x2={x(p.time)} y1={109 - 16*p.volume/maxVolume} y2="109"/>)}
    </svg>
    <small><span>{formatMarketNumber(max,lang)}</span><span>{formatMarketNumber(min,lang)}</span></small>
  </span><span className="sector-chart-months" aria-hidden="true"><span>{month(start)}</span><span>{month((start+end)/2)}</span><span>{month(end)}</span></span></span>;
}

function IssuerGrid({rows, page, navigate, onOpen, endDay, lang, t}) {
  const pageCount = Math.ceil(rows.length / 12);
  const current = Math.max(1, Math.min(page, pageCount));
  const visible = rows.slice((current-1)*12, current*12);
  const tickers = visible.map(row => row.ticker).join(',');
  const [result, setResult] = useState(null);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!tickers) return;
    const controller = new AbortController();
    dataFetch('/api/quotes/series?' + new URLSearchParams({tickers, days:185, candles:true}), {signal:controller.signal})
      .then(async response => {
        if (!response.ok) throw new Error();
        const body = await response.json();
        if (!body.ok || !body.series) throw new Error();
        if (!controller.signal.aborted) setResult({tickers, series:body.series});
      }).catch(() => { if (!controller.signal.aborted) setResult({tickers, error:true}); });
    return () => controller.abort();
  }, [tickers,retry,endDay]);
  const loaded = result?.tickers === tickers;
  return <>
    <p className="sector-chart-context">{t('Цены за 6 месяцев','6 oylik narxlar','6-month prices')} · UZS · {formatCatalogDate(isoDay(endDay),lang)}</p>
    {loaded && result.error && <p role="status">{t('История недоступна','Tarixni yuklab bo‘lmadi','History unavailable')} <button className="ghost-btn" onClick={() => {setResult(null); setRetry(retry+1);}}>{t('Повторить','Qayta urinish','Retry')}</button></p>}
    <div className="sector-chart-grid">{visible.map(row => <button type="button" key={row.ticker} className="sector-chart-card" onClick={() => onOpen(row.ticker)}>
      <span className="sector-chart-top"><strong>{row.ticker}</strong><b>{formatChangePercent(row.changePercent,lang)}</b></span>
      <span className="sector-chart-name">{row.name || row.ticker}{row.preferred && ' · '+t('Прив.','Imtiyozli','Pref.')}</span>
      {loaded && !result.error ? <PricePlot points={result.series[row.ticker]} endDay={endDay} lang={lang} t={t}/> :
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
  const open = (sector, period, page = 1) => showMarketScreen(lang, {view:'performance', sector, period, ...(page > 1 ? {page} : {})});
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
    {sector ? <IssuerGrid rows={sectorRows(sector,period).sort((a,b) => (b.stockVolume || 0)-(a.stockVolume || 0) || a.ticker.localeCompare(b.ticker))}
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
