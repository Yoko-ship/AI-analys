import React from 'react';
import { reportRatioSections } from '../../../lib/reportRatioSections.js';
import { cbuComparison, nplCard, latestQuoteDate, dottedDate, splitRatioName, peerComparison, ratioSentence } from '../../../lib/reportRatioCards.js';
import { reportRatioUnit, reportRatioReason, reportRatioNote } from '../../../lib/reportRatioDisplay.js';
import { periodShort } from '../../../lib/metricMarks.js';
import { safeHref } from '../../../lib/safeHref.js';
import { words } from '../../../shared/TerminalTables.jsx';
import { RatioFigure, RatioHelp, prepareRatio, ratioName, ratioMeaning, ratioMissing, ratioNumber, ratioDetails } from './RatioValue.jsx';

const CHIP = {
  above: ['выше сектора', 'sektordan yuqori', 'above sector'],
  below: ['ниже сектора', 'sektordan past', 'below sector'],
  equal: ['на уровне сектора', 'sektor darajasida', 'in line with sector'],
};
// Against listed peers: price multiples read cheaper / pricier, the rest better / worse.
const PEER_CHIP = {
  cheaper: ['дешевле аналогов', 'analoglardan arzon', 'cheaper than peers'],
  pricier: ['дороже аналогов', 'analoglardan qimmat', 'pricier than peers'],
  better: ['лучше аналогов', 'analoglardan yaxshi', 'better than peers'],
  worse: ['хуже аналогов', 'analoglardan yomon', 'worse than peers'],
  equal: ['на уровне аналогов', 'analoglar darajasida', 'in line with peers'],
};
const peerChip = p => p.direction === 'equal' ? 'equal' : p.cheap ? (p.better ? 'cheaper' : 'pricier') : (p.better ? 'better' : 'worse');
const NPL_ROW = {metric_code: 'npl_cbu', cbuNpl: true};

// Title on top, its short code (ROE, EPS, D/E) on a small muted line below.
function CardTitle({name, children}) {
  const {title, code} = splitRatioName(name);
  return <div className="report-ratio-card-title">
    <span className="report-ratio-card-name">{title}{children}</span>
    {code && <span className="report-ratio-card-code">{code}</span>}
  </div>;
}

function Chip({comparison, label, lang}) {
  if (!comparison?.direction) return null;
  return <span className={`report-ratio-chip is-${comparison.tone}`}>{words(lang, ...(label || CHIP[comparison.direction]))}</span>;
}

// Bank value against a sector marker, on a scale a quarter above the larger of the two.
function Bar({bank, sector, tone}) {
  const scale = Math.max(bank, sector) * 1.25;
  if (!(scale > 0)) return null;
  const pct = value => `${Math.max(0, Math.min(100, value / scale * 100)).toFixed(1)}%`;
  return <div className="report-ratio-bar" aria-hidden="true"><i className={`is-${tone}`} style={{width: pct(bank)}}/><u style={{left: pct(sector)}}/></div>;
}

function CbuSource({date, sourceUrl, lang, children}) {
  const label = `${words(lang, 'ЦБ на', 'MB,', 'CBU,')} ${dottedDate(date)}`;
  return <p className="report-ratio-ref">
    {safeHref(sourceUrl) ? <a href={safeHref(sourceUrl)} target="_blank" rel="noreferrer">{label}</a> : label}{children}
  </p>;
}

function NplCard({npl, lang}) {
  const unit = reportRatioUnit('percent', lang);
  const comparison = npl.direction ? npl : null;
  return <article className={`report-ratio-card${npl.tone === 'bad' ? ' is-alert' : ''}`}>
    <div className="report-ratio-card-top">
      <CardTitle name={words(lang, 'Проблемные кредиты (NPL)', 'Muammoli kreditlar (NPL)', 'Non-performing loans (NPL)')}/>
      <Chip comparison={comparison} lang={lang}/>
    </div>
    <div className="report-ratio-card-value">{ratioNumber(npl.value, lang)}{unit}</div>
    {comparison && <Bar bank={npl.value} sector={npl.sector} tone={npl.tone}/>}
    <CbuSource date={npl.date} sourceUrl={npl.sourceUrl} lang={lang}>
      {npl.sector != null && <> · {words(lang, 'сектор', 'sektor', 'sector')} {ratioNumber(npl.sector, lang)}{unit}</>}
    </CbuSource>
    <p className="report-ratio-card-meaning">
      {npl.amountBn != null && words(lang,
        `${ratioNumber(npl.amountBn, lang)} млрд сум кредитов не обслуживаются.`,
        `${ratioNumber(npl.amountBn, lang)} mlrd so‘m kreditlar to‘lanmayapti.`,
        `UZS ${ratioNumber(npl.amountBn, lang)} bn of loans are non-performing.`)}
      {npl.rank != null && npl.population != null && <> {words(lang,
        `${npl.rank}-е место из ${npl.population} банков по доле NPL (1-е — самая низкая).`,
        `NPL ulushi bo‘yicha ${npl.population} bank ichida ${npl.rank}-o‘rin (1-o‘rin — eng past).`,
        `Ranked ${npl.rank} of ${npl.population} banks by NPL share (1 = lowest).`)}</>}
    </p>
  </article>;
}

// A card's face: title, verdict chip, the figure, a bar against a sourced
// benchmark and one plain sentence. Notes, dates and provenance move into the
// "!"; the table view still prints them in full.
function RatioCard({row, bank, peers, ticker, lang}) {
  const r = prepareRatio(row, lang);
  const missing = ratioMissing(r);
  const cbu = cbuComparison(r.metric_code, bank?.cbu, bank?.sector);
  // Money held for others (an exchange's participants) is not leverage to rank.
  const payables = (r.flags || []).includes('OTHER_PAYABLES_DOMINATE');
  const peer = cbu || missing || payables || r.unranked ? null : peerComparison(r.metric_code, peers, ticker);
  const unitOf = u => reportRatioUnit(u, lang).replace(/^ /, '\u00a0');
  const shown = Number(r.est ? r.est.value : r.value ?? r.raw_result);
  // Name the company's screener figure only when it is not the one on the card.
  const sameFigure = peer && Number.isFinite(shown) && Math.abs(peer.company - shown) <= Math.abs(shown) * 0.01;
  const sentence = (missing && reportRatioReason(r, lang)) || (payables && reportRatioNote(r, lang)) || ratioSentence(r, lang) || ratioMeaning(r, lang);
  const tone = (cbu || peer)?.tone;
  return <article className={`report-ratio-card${missing ? ' is-missing' : ''}${tone === 'bad' ? ' is-alert' : ''}`} data-metric={r.metric_code}>
    <div className="report-ratio-card-top">
      <CardTitle name={ratioName(r, lang)}><RatioHelp r={r} lang={lang} details={ratioDetails(r, lang)}/></CardTitle>
      {cbu && <Chip comparison={cbu} lang={lang}/>}
      {peer && <Chip comparison={peer} label={PEER_CHIP[peerChip(peer)]} lang={lang}/>}
    </div>
    <div className="report-ratio-card-value"><RatioFigure r={r} lang={lang}/></div>
    {/* A card with a peer line and no site figure stays on the period of the header. */}
    {r.periodNote && !missing && (r.unified || !peer) && <p className="report-ratio-period">{r.periodNote}</p>}
    {cbu && <>
      <Bar bank={cbu.bank} sector={cbu.sector} tone={cbu.tone}/>
      <CbuSource date={cbu.date} sourceUrl={cbu.sourceUrl} lang={lang}>
        : {words(lang, 'банк', 'bank', 'bank')} {ratioNumber(cbu.bank, lang)}{unitOf(cbu.unit)} · {words(lang, 'сектор', 'sektor', 'sector')} {ratioNumber(cbu.sector, lang)}{unitOf(cbu.unit)}
      </CbuSource>
    </>}
    {peer && <>
      <Bar bank={peer.company} sector={peer.median} tone={peer.tone}/>
      <p className="report-ratio-ref">
        {words(lang, `Медиана ${peer.count} аналогов`, `${peer.count} ta analog medianasi`, `Median of ${peer.count} peers`)}
        {(peer.counted || peer.period) && ` · ${peer.counted ? periodShort(peer.counted, lang) : peer.period}`} — {ratioNumber(peer.median, lang)}{unitOf(peer.unit)}
        {!sameFigure && <>; {words(lang, 'у компании', 'kompaniyada', 'company')} {ratioNumber(peer.company, lang)}{unitOf(peer.unit)}</>}
      </p>
    </>}
    {sentence && <p className="report-ratio-card-meaning" title={sentence}>{sentence}</p>}
  </article>;
}

export function ReportRatioCards({rows, kind, bank, peers, ticker, lang}) {
  const npl = nplCard(bank?.cbu, bank?.sector);
  const sections = reportRatioSections(npl ? [NPL_ROW, ...rows] : rows, kind);
  const cbuDate = bank?.cbu?.npl?.date || bank?.cbu?.main?.date;
  const quote = latestQuoteDate(rows);
  const footer = [
    cbuDate && `${words(lang, 'Данные ЦБ на', 'MB ma’lumotlari:', 'CBU data as of')} ${dottedDate(cbuDate)}`,
    quote && `${words(lang, 'котировка', 'kotirovka', 'quote')} ${dottedDate(quote)}`,
    words(lang, 'не является инвестиционной рекомендацией', 'investitsiya tavsiyasi emas', 'not investment advice'),
  ].filter(Boolean);
  return <div className="report-ratio-cards">
    {sections.map(group => <section key={group.id} className="report-ratio-group" aria-label={words(lang, ...group.label)}>
      <header><h4>{words(lang, ...group.label)}</h4>{group.hint && <span>{words(lang, ...group.hint)}</span>}</header>
      <div className="report-ratio-grid">
        {group.rows.map((row, i) => row.cbuNpl
          ? <NplCard key="npl" npl={npl} lang={lang}/>
          : <RatioCard key={row.metric_code || i} row={row} bank={bank} peers={peers} ticker={ticker} lang={lang}/>)}
      </div>
    </section>)}
    <p className="report-ratio-footer">{footer.join(' · ')}</p>
  </div>;
}
