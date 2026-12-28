/**
 * The phone shell (ТЗ «Мобильная версия»): a bottom bar of five sections,
 * each remembering its last tab, and sheets that slide up for the period,
 * the issuer and «Ещё». A sheet closes by ×, the backdrop, a swipe down of
 * more than 90 px or Esc; the page under it does not scroll.
 */
import React from 'react';
import { unitText } from './model.js';
import { lang, t } from './i18n.js';
import { sectorLabel } from '../../../shared/marketCopy.jsx';
import { hasFunction, useCatalogFunctions } from '../../../lib/siteSwitches.js';
import { issuerDisplayName } from '../../../lib/issuerDisplayName.js';

export const SECTIONS = {
  sum: { label: 'Обзор', first: 'SUM' },
  fin: { label: 'Финансы', tabs: [['PL', 'Прибыль и убыток'], ['BS', 'Баланс']] },
  cmp: { label: 'Сравнение', tabs: [['RAT', 'Коэффициенты'], ['RV', 'Аналоги']] },
  val: { label: 'Оценка', tabs: [['FV', 'Оценка'], ['DVD', 'Дивиденды']] },
  more: { label: 'Ещё' },
};
/** Without «Оценка» its section holds «Дивиденды» alone and is named after it. */
export const sections = access => hasFunction('FV', access) ? SECTIONS : { ...SECTIONS, val: { label: 'Дивиденды', first: 'DVD' } };
export const sectionOf = tab => ({ SUM: 'sum', PL: 'fin', BS: 'fin', RAT: 'cmp', RV: 'cmp', FV: 'val', DVD: 'val' })[tab] || 'more';

const ICONS = {
  sum: <><path d="M4 11.5 12 5l8 6.5" /><path d="M6.5 10v9h11v-9" /></>,
  fin: <><path d="M5 19V11" /><path d="M10 19V6" /><path d="M15 19v-5" /><path d="M20 19V9" /></>,
  cmp: <><circle cx="8" cy="12" r="4" /><circle cx="16" cy="12" r="4" /></>,
  val: <><path d="M12 3v18" /><path d="M16.5 7.5c0-1.7-2-3-4.5-3s-4.5 1.3-4.5 3S9.5 10.4 12 11s4.5 1.6 4.5 3.5-2 3.5-4.5 3.5-4.5-1.3-4.5-3" /></>,
  more: <><circle cx="6" cy="12" r="1.2" /><circle cx="12" cy="12" r="1.2" /><circle cx="18" cy="12" r="1.2" /></>,
};
const Icon = ({ name }) => <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{ICONS[name]}</svg>;

export function BottomNav({ tab, sectionTabs, onGo, onMore, alert }) {
  const cur = sectionOf(tab), shown = sections(useCatalogFunctions());
  return <nav className="bnav" aria-label={t('Разделы')}>
    {Object.entries(shown).map(([k, s]) => <button key={k} type="button" aria-current={cur === k ? 'page' : undefined} className={cur === k ? 'on' : ''}
      onClick={() => k === 'more' ? onMore() : onGo(s.first || sectionTabs[k])}>
      <span className="bi"><Icon name={k} />{k === 'more' && alert && <i className="bdot" aria-label={t('Аудитор нашёл ошибки')} />}</span>{t(s.label)}</button>)}
  </nav>;
}

function useLockScroll() {
  React.useEffect(() => {
    const body = document.body, prev = body.style.overflow;
    body.style.overflow = 'hidden';
    return () => { body.style.overflow = prev; };
  }, []);
}

/** A bottom sheet: role=dialog, aria-modal, focus moves in and returns on close. */
export function Sheet({ title, onClose, children, footer, top }) {
  useLockScroll();
  const ref = React.useRef(null);
  const drag = React.useRef(null);
  const [dy, setDy] = React.useState(0);
  const [closing, setClosing] = React.useState(false);
  const close = React.useCallback(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { onClose(); return; }
    setClosing(true); setTimeout(onClose, 340);
  }, [onClose]);
  React.useEffect(() => {
    const back = document.activeElement;
    ref.current?.focus();
    const key = e => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('keydown', key); back?.focus?.(); };
  }, [close]);
  const start = e => { if (ref.current.querySelector('.sh-body').scrollTop > 0 && !e.target.closest('.sh-grab, .sh-head')) return; drag.current = e.clientY; };
  const move = e => { if (drag.current == null) return; setDy(Math.max(0, e.clientY - drag.current)); };
  const end = () => { if (drag.current == null) return; drag.current = null; if (dy > 90) close(); else setDy(0); };
  return <div className={`sheet-wrap${closing ? ' closing' : ''}`}>
    <div className="sheet-bg" onClick={close} aria-hidden="true" />
    <div className="sheet" role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} ref={ref}
      style={dy ? { transform: `translateY(${dy}px)`, transition: 'none' } : undefined}
      onPointerDown={start} onPointerMove={move} onPointerUp={end} onPointerCancel={end}>
      <div className="sh-grab" aria-hidden="true"><i /></div>
      <div className="sh-head"><b>{title}</b><button type="button" className="sh-x" aria-label={t('Закрыть')} onClick={close}>×</button></div>
      {top && <div className="sh-top">{top}</div>}
      <div className="sh-body">{children}</div>
      {footer && <div className="sh-foot">{footer(close)}</div>}
    </div>
  </div>;
}

export function PeriodSheet({ onClose, grid, years, sel, onPeriod, unit, onUnit, ccy, shownCcy, onCcy, msfo, onForm }) {
  return <Sheet title={t('Период и суммы')} onClose={onClose} footer={close => <button type="button" className="btn pri sh-done" onClick={close}>{t('Готово')}</button>}>
    <h5>{t('Год')}</h5>
    <div className="ygrid">{years.map(i => <button key={i} type="button" className={`${i === sel ? 'on' : ''}${i === grid.ytd ? ' wide' : ''}`} aria-pressed={i === sel} onClick={() => onPeriod(i)}>{grid.short[i]}</button>)}</div>
    <h5>{t('Суммы')}</h5>
    <div className="seg full" role="group" aria-label={t('Суммы')}>{['bn', 'mn', 'th'].map(u => <button key={u} type="button" className={unit === u ? 'on' : ''} aria-pressed={unit === u} onClick={() => onUnit(u)}>{unitText(u, shownCcy)}</button>)}</div>
    <h5>{t('Стандарт')}</h5>
    <div className="seg full" role="group" aria-label={t('Стандарт')}><button type="button" className="on" aria-pressed="true">{t('НСБУ')}</button><button type="button" aria-pressed="false" disabled={!msfo} onClick={() => onForm('MSFO')}>{t('МСФО')}</button></div>
    <h5>{t('Валюта')}</h5>
    <div className="seg full" role="group" aria-label={t('Валюта')}>{['UZS', 'USD'].map(c => <button key={c} type="button" className={ccy === c ? 'on' : ''} aria-pressed={ccy === c} onClick={() => onCcy(c)}>{c}</button>)}</div>
  </Sheet>;
}

export function IssuerSheet({ onClose, companies, ticker, onPick }) {
  const [q, setQ] = React.useState('');
  const [sector, setSector] = React.useState('');
  const cur = React.useRef(null);
  React.useEffect(() => { cur.current?.scrollIntoView({ block: 'center' }); }, []);
  const sectors = [...new Set(companies.map(c => c.sector || 'other'))];
  const needle = q.trim().toLowerCase();
  const list = companies.filter(c => (!sector || (c.sector || 'other') === sector) && (!needle || `${c.company_name || ''} ${(c.tickers || [c.ticker]).join(' ')}`.toLowerCase().includes(needle)))
    .sort((a, b) => (Number(!!b.nsbu_count) - Number(!!a.nsbu_count)) || issuerDisplayName(a, a.ticker).localeCompare(issuerDisplayName(b, b.ticker), lang()));
  // Search and sectors stay above the list, which scrolls to the open issuer.
  const top = <>
    <input className="inp sh-q" type="search" placeholder={t('Название или тикер')} aria-label={t('Поиск эмитента')} value={q} onChange={e => setQ(e.target.value)} />
    <div className="chips" role="group" aria-label={t('Отрасль')}><button type="button" className={!sector ? 'on' : ''} aria-pressed={!sector} onClick={() => setSector('')}>{t('Все')} · {companies.length}</button>
      {sectors.map(s => <button key={s} type="button" className={sector === s ? 'on' : ''} aria-pressed={sector === s} onClick={() => setSector(s)}>{sectorLabel(lang(), s)}</button>)}</div>
  </>;
  return <Sheet title={t('Эмитенты')} onClose={onClose} top={top}>
    <div className="list">{list.length ? list.map(c => <button key={c.ticker} ref={c.ticker === ticker ? cur : undefined} type="button" className={`it ${c.ticker === ticker ? 'on' : ''}`} aria-current={c.ticker === ticker ? 'true' : undefined} onClick={() => onPick(c.ticker)}>
      <b>{issuerDisplayName(c, c.ticker)}</b><small><span className="mono">{(c.tickers || [c.ticker]).slice(0, 2).join(' · ')}</span> · {sectorLabel(lang(), c.sector || 'other')}{c.nsbu_count ? <span className="rep">{t('отчётность')}</span> : null}</small></button>)
      : <p className="empty-l">{t('Никого не нашли. Измените фильтр или поиск.')}</p>}</div>
  </Sheet>;
}

export function MoreSheet({ onClose, tab, onGo, count, dqColor, theme, onToggleTheme }) {
  return <Sheet title={t('Ещё')} onClose={onClose}>
    <div className="mrows">
      {[['CF', 'Отчёты'], ['CN', 'Новости'], ['DQ', 'Качество данных']].map(([k, l]) => <button key={k} type="button" className={`mrow2 ${tab === k ? 'on' : ''}`} aria-current={tab === k ? 'page' : undefined} onClick={() => onGo(k)}>
        <span>{t(l)}</span>{k === 'DQ' && count > 0 && <i className="dqn" style={{ '--dc': dqColor }}>{count}</i>}<em aria-hidden="true">›</em></button>)}
      {onToggleTheme && <button type="button" className="mrow2" role="switch" aria-checked={theme === 'light'} onClick={onToggleTheme}><span>{t('Тема')}</span><em>{theme === 'light' ? t('светлая') : t('тёмная')}</em></button>}
    </div>
  </Sheet>;
}
