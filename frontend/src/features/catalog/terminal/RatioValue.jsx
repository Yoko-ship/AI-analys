import React from 'react';
import { displayReportRatio, reportRatioFigure, reportRatioUnit, reportRatioReason, reportRatioNote, reportRatioEstimate, reportRatioPrior } from '../../../lib/reportRatioDisplay.js';
import { finLabel } from '../../../shared/financialLabels.jsx';
import OtherFilingValue from '../../../shared/OtherFilingValue.jsx';
import { RatioInfo } from '../../../shared/RatioInfo.jsx';
import { safeHref } from '../../../lib/safeHref.js';
import { words } from '../../../shared/TerminalTables.jsx';

// One filing-ratio value with its estimate marker, notes and reason. The table
// and the card view both render it, so they always say the same thing.
export const ratioNumber = (n, lang) => n == null ? '—' : Number(n).toLocaleString(lang === 'en' ? 'en-US' : 'ru-RU', {maximumFractionDigits: 2});
export const ratioName = (r, lang) => r[`name_${lang}`] || r.name_ru || finLabel(r.metric_code, lang);
export const ratioMeaning = (r, lang) => r[`meaning_${lang}`] || r.meaning_ru;
const EXPORTED = ['eps_basic', 'eps_closing_estimate', 'book_value_per_share', 'price_to_book', 'ebit', 'fx_and_other_finance_cost'];

export function prepareRatio(r, lang) {
  const est = reportRatioEstimate(r, lang);
  return est ? {...r, est, prior: reportRatioPrior(r, lang)} : {...displayReportRatio(r, lang), est: null};
}

export const ratioMissing = r => !r.est && (r.value ?? r.raw_result) == null;

export function ratioExportValue(r, lang) {
  if (r.est) return r.est.exportValue;
  if (!EXPORTED.includes(r.metric_code)) {
    // The file keeps the number where the screen words it ("Кредитов нет", "< 0,01").
    const raw = r.value ?? r.raw_result, {text, worded} = reportRatioFigure(r, 'en');
    return raw != null && (worded || r.unified || /^[<>]/.test(text)) ? String(Number(raw)) : undefined;
  }
  return r.datedExport ?? r.raw_result ?? (r.value == null ? reportRatioReason(r, lang) : String(r.value));
}

// `details` carries the notes a compact card leaves out of its face, so they
// stay one tap away in the "!" instead of disappearing.
export function RatioHelp({r, lang, details = []}) {
  const formula = [r.formula, ...((r.method_id || '').startsWith('report-investor')
    ? (r.components || []).filter(c => c.value != null).map(c => [c.source_code || c.source_line_id || c.metric_id, c.value].filter(Boolean).join(' = '))
    : [])].filter(Boolean).join('\n');
  return <RatioInfo metric={r.metric_code} label={ratioName(r, lang)} lang={lang} meaning={ratioMeaning(r, lang)}
    formula={[formula, ...details].filter(Boolean).join('\n\n')}/>;
}

// Everything RatioValue prints under the figure, as plain lines.
export function ratioDetails(r, lang) {
  return [
    !r.est && (r.value ?? r.raw_result) == null && reportRatioReason(r, lang),
    r.unified && !r.unified.missing && r.unified.title, r.est?.note, r.prior, reportRatioNote(r, lang), r.asOfLabel,
    r.market_as_of && `${words(lang, 'Котировка', 'Kotirovka', 'Quote')}: ${r.market_as_of}`,
  ].filter(Boolean);
}

// The figure alone (with its estimate marker): the card's headline number.
export function RatioFigure({r, lang}) {
  if (r.est) return <span className="terminal-ratio-estimate" title={reportRatioReason(r, lang)}>
    <span className="terminal-ratio-estimate-value">≈ {ratioNumber(r.est.value, lang)}<RatioUnit unit={r.unit} lang={lang}/></span> <span className="terminal-ratio-estimate-label">{r.est.label}</span>
  </span>;
  if (r.unified) return <>{r.unified.missing ? <span className="terminal-ratio-worded">{r.unified.text}</span> : r.unified.text}{r.unified.note && <span className="terminal-ratio-estimate-label"> {r.unified.note}</span>}</>;
  const {text, unit, worded} = reportRatioFigure(r, lang);
  return <>{worded ? <span className="terminal-ratio-worded">{text}</span> : text}{unit && <RatioUnit unit={r.unit} lang={lang}/>}</>;
}

// The unit is its own element so the card view can set a worded unit
// ("тыс. UZS", "UZS/акция") smaller than the figure; the table leaves it inline.
export function RatioUnit({unit, lang}) {
  const text = reportRatioUnit(unit, lang);
  if (!text) return null;
  return <span className={`terminal-ratio-unit${/\p{L}/u.test(text) ? ' is-word' : ''}`}>{text}</span>;
}

export function RatioValue({r, lang}) {
  const shown = r.value ?? r.raw_result;
  return <>
    {r.est ? <>
      <span className="terminal-ratio-estimate" title={reportRatioReason(r, lang)}><span className="terminal-ratio-estimate-value">≈ {ratioNumber(r.est.value, lang)}<RatioUnit unit={r.unit} lang={lang}/></span> <span className="terminal-ratio-estimate-label">{r.est.label}</span></span>
      {r.est.note && <div className="muted">{r.est.note}</div>}
      {r.prior && <div className="muted">{r.prior}</div>}
    </> : <><RatioFigure r={r} lang={lang}/>{shown == null && <div className="muted" title={reportRatioReason(r, lang)}>{reportRatioReason(r, lang)}</div>}</>}
    {reportRatioNote(r, lang) && <div className="muted">{reportRatioNote(r, lang)}</div>}
    {r.asOfLabel && <div className="muted">{r.asOfLabel}</div>}
    {/* The column head names the filing's period; only the twelve months differ from it. */}
    {r.unified && r.periodNote && !ratioMissing(r) && <div className="muted">{r.periodNote}</div>}
    {r.other_filing && <div className="terminal-ratio-other-filing"><OtherFilingValue filing={r.other_filing} lang={lang}/></div>}
    {r.market_as_of && <div className="muted">{words(lang, 'Котировка', 'Kotirovka', 'Quote')}: {r.market_as_of}</div>}
    {safeHref(r.share_disclosure_url) && <div><a href={safeHref(r.share_disclosure_url)} target="_blank" rel="noreferrer">
      {words(lang, 'Раскрытие об акциях', 'Aksiyalar haqidagi ma’lumot', 'Share disclosure')}
    </a></div>}
  </>;
}
