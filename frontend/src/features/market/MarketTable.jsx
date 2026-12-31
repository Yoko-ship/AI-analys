import React from "react";
import { mt } from "../../shared/marketCopy.jsx";
import { CompanyPreviewProvider } from "./CompanyPreview.jsx";
import { MarketRow } from "./MarketRow.jsx";
import { useProgressiveCount } from "../../shared/useProgressiveCount.js";
import { ListEnd } from "../../shared/ListEnd.jsx";
import { RowSkeleton } from "../../shared/PageSkeleton.jsx";
import { MarketLoadError } from "./MarketLoadError.jsx";
const EMPTY_SECURITY = {};
import { MarketColMenu, MarketFloatScroll, MarketStickyHead } from "./TableOverlays.jsx";
import { BondsView } from "../bonds/index.js";
import { blocksMarketContent } from "../../lib/marketLoading.js";
import { MarketHeatmap } from "./Heatmap.jsx";
export function MarketTable({
  heatmapFilters,
  heatmapViewControl,
  mapPresentation,
  isAdmin = false,
  stats,
  windowed,
  viewMode,
  type,
  lang,
  onOpenBond,
  onAnalyze,
  loading,
  loadFailed = false,
  onRetry,
  rows,
  sectorMapRows,
  companies,
  smap,
  onOpenCompany,
  mapData,
  changePeriod,
  inactiveOnly,
  wrapRef,
  headCells,
  visibleRows,
  hasFav,
  pinCls,
  pinTicker,
  onToggleFavorite,
  openPanel,
  pinCompany,
  visibleOrder,
  CELL_OF,
  pinAt,
  favOnly,
  colMenu,
  colGroupOf,
  sortDirOf,
  pinnedCols,
  setSortKeys,
  moveColBy,
  togglePin,
  toggleCol,
  setColMenu,
  closeColMenu,
  filtered,
  onResetFilters,
  aside = false,
  openTicker = null,
  onShowSecurity,
  onAlert,
  onTrade,
  drag = null,
  dragSaid = ''
}) {
  // Event handlers must see the current session/navigation without invalidating
  // unchanged quote rows whenever the shell or a column control renders.
  const rowActions = React.useRef(null);
  rowActions.current ??= {onOpenCompany, onAnalyze, onToggleFavorite, openPanel, onShowSecurity, onAlert, onTrade};
  React.useLayoutEffect(() => {
    rowActions.current = {onOpenCompany, onAnalyze, onToggleFavorite, openPanel, onShowSecurity, onAlert, onTrade};
  }, [onOpenCompany, onAnalyze, onToggleFavorite, openPanel, onShowSecurity, onAlert, onTrade]);
  // Every filter, sort, count and export works on all rows; only the drawing is
  // spread over the reader's scroll.
  const { count: drawn, more, sentinel } = useProgressiveCount(visibleRows.length, { name: "market", initial: 40, step: 40 });
  const waiting = blocksMarketContent(loading, rows.length);
  // One map through loading, failure and data: a second component in its place would
  // be mounted anew and shut the filters a phone reader has already opened.
  const heatmapNotice = loadFailed ? <MarketLoadError lang={lang} onRetry={onRetry} />
    : waiting ? <p className="market-empty-cell">{mt(lang, "loading")}</p> : null;
  return <CompanyPreviewProvider enabled={isAdmin} lang={lang} changePeriod={changePeriod} onOpenCompany={onOpenCompany || onAnalyze}>{viewMode === "table" && type === "bond" ? <BondsView language={lang} onOpenBond={onOpenBond || onAnalyze} embedded /> : loadFailed && viewMode !== "heatmap" ? <MarketLoadError lang={lang} onRetry={onRetry} /> : viewMode === "heatmap" ? <MarketHeatmap
    notice={heatmapNotice}
    filters={heatmapFilters}
    viewControl={heatmapViewControl}
    presentation={mapPresentation}
    isAdmin={isAdmin}
    rows={sectorMapRows}
    listed={rows}
    emptyFiltered={filtered && rows.length > 0}
    onResetFilters={onResetFilters}
    companies={companies}
    securitiesMap={smap}
    language={lang}
    onAnalyze={onAnalyze}
    onOpenCompany={type === "bond" ? onOpenBond || onOpenCompany : onOpenCompany}
    type={type}
    mapData={mapData}
    period={windowed ? changePeriod : "1d"}
    stats={stats}
  /> : <>
          {inactiveOnly && <p className="market-dormant-note">
              {lang === "en" ? "These securities last traded over 90 days ago. Each price is from the security’s own last trading session. The market capitalisation above excludes these securities." : lang === "uz" ? "Bu qimmatli qog‘ozlar oxirgi marta 90 kundan ko‘proq vaqt oldin sotilgan. Narx har bir qog‘ozning oxirgi savdo sessiyasiga tegishli. Yuqoridagi bozor kapitallashuviga ular kiritilmagan." : "Эти бумаги торговались более 90 дней назад. Цена указана за последнюю сессию каждой бумаги. Капитализация рынка выше рассчитана без этих бумаг."}
            </p>}
          <div className="market-table-wrap" ref={wrapRef}>
            <table className="market-table">
              <thead>
                <tr>{headCells}</tr>
              </thead>
              <tbody>
                {waiting ? null : visibleRows.slice(0, drawn).map(row => (
                  <MarketRow key={`${row.ticker}-${row.isin}`} row={row} sec={smap[row.ticker] || EMPTY_SECURITY}
                    lang={lang} isFav={hasFav(row.ticker)} aside={aside} isOpen={row.ticker === openTicker} drag={drag} pinCls={pinCls} pinTicker={pinTicker} pinCompany={pinCompany}
                    visibleOrder={visibleOrder} CELL_OF={CELL_OF} pinAt={pinAt} actions={rowActions}/>
                ))}
              </tbody>
            </table>
          </div>
          {drag && <p className="sr-only" role="status">{dragSaid}</p>}
          {more && <div ref={sentinel} aria-hidden="true" />}
          {!waiting && <ListEnd language={lang} shown={drawn} total={visibleRows.length} filtered={filtered} />}
          {(waiting || !visibleRows.length) && <div className="market-empty-cell" role="status">
            <p>{waiting ? mt(lang,'loading') : favOnly ? lang === "en" ? "No favorites yet — tap ☆ next to a company to track it." : lang === "uz" ? "Hali tanlanganlar yo'q — kuzatish uchun kompaniya yonidagi ☆ ni bosing." : "Пока нет избранного — нажмите ☆ рядом с компанией, чтобы следить за ней." : inactiveOnly ? lang === "en" ? "No dormant listing matches the current filters." : lang === "uz" ? "Joriy filtrlarga mos keladigan faol bo'lmagan qog'oz yo'q." : "Под текущие фильтры не попала ни одна неактивная бумага." : mt(lang,'empty')}</p>
            {waiting && <RowSkeleton />}
            {!waiting && filtered && <button type="button" className="ghost-btn" onClick={onResetFilters}>{lang === 'en' ? 'Reset filters' : lang === 'uz' ? 'Filtrlarni tozalash' : 'Сбросить фильтры'}</button>}
          </div>}
          <MarketStickyHead wrapRef={wrapRef} cells={headCells} colSignature={visibleOrder.join("|")} rowCount={drawn} loading={loading} />
          <MarketFloatScroll wrapRef={wrapRef} colSignature={visibleOrder.join("|")} rowCount={drawn} loading={loading} />
          {colMenu && visibleOrder.includes(colMenu.key) && (() => {
        const key = colMenu.key;
        const group = colGroupOf(key);
        const i = group.indexOf(key);
        return <MarketColMenu colKey={key} fromSticky={colMenu.fromSticky} lang={lang} state={{
          dir: sortDirOf(key),
          pinned: pinnedCols.has(key),
          canLeft: i > 0,
          canRight: i >= 0 && i < group.length - 1,
          // "Последняя" is a core column: the picker keeps it locked too.
          canHide: key !== "last"
        }} actions={{
          sort: dir => setSortKeys([{
            key,
            dir
          }]),
          move: step => moveColBy(key, step),
          pin: () => togglePin(key),
          hide: () => {
            toggleCol(key);
            setColMenu(null);
          }
        }} onClose={closeColMenu} />;
      })()}
          </>}</CompanyPreviewProvider>;
}
