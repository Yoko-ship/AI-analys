/** «Анализ» of «Обзор»: the server's text on the latest report (server/catalog/issuer_text.py), in Russian. */
import React from 'react';
import { safeHref } from '../../../lib/safeHref.js';
import { Why } from './common.jsx';
import { t } from './i18n.js';

const TONE = { сильное: 'good', хорошая: 'good', слабое: 'bad', слабая: 'bad', критическая: 'bad' };

/** The report the text was written on, from the page's own list of reports. */
function reportUrl(index, key) {
  const [year, month] = key.replace(/^asof:/, '').split('-').map(Number), filed = index?.availability?.NSBU;
  const report = month ? filed?.quarter?.find(r => r.year === year && r.quarter === month / 3) : filed?.annual?.find(r => r.year === year);
  return safeHref(report?.excel_url);
}

/** About how tall a section stands in a column of a desktop page, in pixels. */
const lines = (text, per = 62) => Math.ceil(text.length / per) * 22 + 8;
const tall = s => 44 + (s.paras || []).reduce((n, p) => n + lines(`${p.b || ''} ${p.text}`), 0) + (s.lists || []).reduce((n, l) => n + 30 + l.items.reduce((m, x) => m + lines(x, 58), 0), 0)
  + (s.table ? 48 + s.table.rows.length * 30 : 0) + (s.note ? lines(s.note, 74) : 0);

/** Two columns of about the same length, in reading order; the quarter's change opens the right one. */
export function columns(sections) {
  const quarter = sections.filter(s => s.id === 'quarter'), rest = sections.filter(s => s.id !== 'quarter');
  const total = sections.reduce((n, s) => n + tall(s), 0);
  let best = 0, gap = Infinity, left = 0;
  rest.forEach((s, i) => { left += tall(s); if (Math.abs(total - 2 * left) < gap) { gap = Math.abs(total - 2 * left); best = i + 1; } });
  return [rest.slice(0, best), [...quarter, ...rest.slice(best)]];
}

/** The longest word of a heading may break on a phone, so the last column stays in view. */
const breakable = head => head.replace('Операционная', 'Операци\u00adонная');

function Section({ s }) {
  return <section className="an-sec" data-section={s.id}>
    <h4>{s.title}{s.word && <b className={`an-word ${TONE[s.word] || ''}`}>{s.word}</b>}</h4>
    {s.paras?.map(p => <p key={p.b || p.text}>{p.b && <><b>{p.b}</b> </>}{p.text}</p>)}
    {s.lists?.map(l => <div key={l.title} className="an-list"><p>{l.title}</p><ul>{l.items.map(x => <li key={x}>{x}</li>)}</ul></div>)}
    {s.table && <div className="an-table" role="region" tabIndex={0} aria-label={s.title}><table data-own-export><thead><tr>{s.table.head.map(h => <th key={h} scope="col">{breakable(h)}</th>)}</tr></thead>
      <tbody>{s.table.rows.map(([name, ...cells]) => <tr key={name}><th scope="row">{name}</th>{cells.map((c, i) => <td key={i}>{c}</td>)}</tr>)}</tbody></table></div>}
    {s.note && <p className="an-note">{s.note}</p>}
  </section>;
}

export function AnalysisText({ ctx }) {
  const { data, prev, error, retry } = ctx.analysis, { grid, sel } = ctx;
  // While the other currency loads, the same company's text stays.
  const a = data || (prev?.data?.ticker === ctx.co.ticker ? prev.data : null);
  if (error && !a) return <p className="smallnote an-none" role="status">{t('Анализ сейчас не загрузился.')} <button type="button" className="btn" onClick={retry}>{t('Повторить')}</button></p>;
  if (!a) return <div className="card analysis skel" aria-busy="true"><span className="sk-line" /><span className="sk-line short" /></div>;
  if (!a.supported) return null;
  const at = grid.index[a.key];
  if (at != null && at !== sel) return <section className="card analysis an-other" aria-label={t('Анализ')} data-testid="analysis">
    <p>{t('Текст за {y} ещё не готов.', { y: grid.short[sel] })}</p><button type="button" className="btn" onClick={() => ctx.choosePeriod(at)}>{t('Открыть последний отчёт')}</button></section>;
  const src = reportUrl(ctx.index, a.key);
  return <section className="card analysis" aria-label={t('Анализ')} aria-busy={data ? undefined : true} data-testid="analysis">
    <p className="an-line">{a.line}{a.caution && <Why text={a.caution} className="an-care">{t('⚠ Читать с осторожностью')}</Why>}</p>
    <h3>{a.headline}</h3>
    <div className="an-cols">{columns(a.sections).map((part, i) => part.length > 0 && <div key={i}>{part.map(s => <Section key={s.id} s={s} />)}</div>)}</div>
    <p className="an-sign">{a.signature} {src && <a className="src" href={src} target="_blank" rel="noreferrer">{t('Источник отчёта ↗')}</a>}</p>
  </section>;
}
