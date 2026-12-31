import React from 'react';
import {mt} from '../../shared/marketCopy.jsx';
import {CompanyPreviewLogo} from './CompanyPreview.jsx';
import {Bell, Plus} from './SecurityDrawer.jsx';
import {drawerCopy} from './securityDrawerCopy.js';
import {issuerDisplayName} from '../../lib/issuerDisplayName.js';
import {isNativeApp} from '../../lib/nativeApp.js';

// The app has no company column in sight, so the name stands under the ticker.
const nativeApp = isNativeApp();

export const MarketRow = React.memo(function MarketRow({row, sec, lang, isFav, aside, isOpen, drag, pinCls, pinTicker, pinCompany, visibleOrder, CELL_OF, pinAt, actions}) {
  const isPreferred = sec.is_preferred || row.share_type === "preferred";
  const shareLabel = row.type === 'bond' || sec.type === 'bond' ? mt(lang,'bondOne') : isPreferred ? mt(lang,'preferred') : row.share_type ? mt(lang,row.share_type) : row.type || '—';
  const shortShareLabel = row.type === 'bond' || sec.type === 'bond' ? mt(lang,'bondOne') : isPreferred ? lang === 'en' ? 'Pref.' : lang === 'uz' ? 'Imt.' : 'прив.' : lang === 'en' ? 'Common' : lang === 'uz' ? 'Oddiy' : 'обыкн.';
  const words = drawerCopy(lang);
  const open = () => aside ? actions.current.onShowSecurity(row.ticker)
    : actions.current.onOpenCompany ? actions.current.onOpenCompany(row.ticker) : actions.current.onAnalyze?.(row.ticker);
  // Anywhere on the row, except what has its own press, and never at the end of selecting text.
  const pressRow = event => {
    if (event.target.closest('button, a, input') || String(window.getSelection())) return;
    open();
  };
  return <tr className={[aside && 'opens-aside', isOpen && 'is-open-aside'].filter(Boolean).join(' ') || undefined}
    data-drag-id={drag ? row.ticker : undefined} data-favorite-row={drag ? row.ticker : undefined} onClick={aside ? pressRow : undefined}>
          <td className={`market-ticker-cell${pinCls(pinTicker)}`} style={pinTicker ? {
      left: pinTicker.left
    } : undefined}>
            {/* The flex row lives inside the cell: a <td> that is itself
                `display: flex` drops out of table layout and stops
                stretching to its row, which misaligned every row. */}
            <div className="market-ticker-cell-inner">
            {drag && <button type="button" className="drag-handle" {...drag(row.ticker)} />}
            <button type="button" data-track-control="market_favorite" data-track-ticker={row.ticker} className={`market-fav-btn ${isFav ? "is-fav" : ""}`} aria-pressed={isFav} title={isFav ? lang === "en" ? "Remove from favorites" : lang === "uz" ? "Tanlanganlardan olib tashlash" : "Убрать из избранного" : lang === "en" ? "Add to favorites" : lang === "uz" ? "Tanlanganlarga qo'shish" : "В избранное"} onClick={e => {
        e.stopPropagation();
        actions.current.onToggleFavorite?.(row.ticker, row.name);
      }}>
              {isFav ? "★" : "☆"}
            </button>
            <CompanyPreviewLogo row={row} security={sec} />
            <div className="market-ticker-info">
              <button type="button" data-track-control="company_open" data-track-ticker={row.ticker} className="market-ticker-btn" onClick={open}>
                {row.ticker || "—"}
              </button>
              {nativeApp && <span className="app-row-name">{issuerDisplayName({...sec, name: sec.name || row.name}, row.ticker)}{isPreferred && `, ${shortShareLabel}`}</span>}
              <span className="market-share-class" title={shareLabel} aria-label={shareLabel}>
                <span className="market-share-full">{shareLabel}</span>
                <span className="market-share-short" aria-hidden="true">{shortShareLabel}</span>
              </span>
            </div>
            <button type="button" data-track-control="company_info" data-track-ticker={row.ticker} className="market-info-btn" title={lang === "en" ? "Company info" : lang === "uz" ? "Kompaniya ma'lumoti" : "О компании"} onClick={() => actions.current.openPanel(row.ticker)}>ℹ</button>
            </div>
          </td>
          <td className={pinCls(pinCompany).trim() || undefined} style={pinCompany ? {
      left: pinCompany.left
    } : undefined}>
            <button type="button" data-track-control="company_open" data-track-ticker={row.ticker} className="market-company-name-btn" onClick={open}>
              {row.name || sec.name || "—"}
            </button>
            <span>{row.isin || "—"}</span>
          </td>
          {visibleOrder.map(k => {
      const cell = CELL_OF[k](row);
      const pin = pinAt(k);
      if (!pin) return React.cloneElement(cell, {
        key: k
      });
      return React.cloneElement(cell, {
        key: k,
        className: `${cell.props.className || ""}${pinCls(pin)}`.trim(),
        style: {
          ...(cell.props.style || {}),
          left: pin.left
        }
      });
    })}
          {aside && <td className="market-row-actions"><div>
            <button type="button" aria-label={words.alertOn(row.ticker)} title={words.alertOn(row.ticker)} onClick={() => actions.current.onAlert(row.ticker)}><Bell /></button>
            <button type="button" aria-label={words.tradeOn(row.ticker)} title={words.tradeOn(row.ticker)} onClick={() => actions.current.onTrade(row.ticker)}><Plus /></button>
          </div></td>}
        </tr>;
});
