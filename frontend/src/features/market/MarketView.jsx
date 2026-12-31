import {SectorPerformance, performanceTitle, showMarketScreen} from './SectorPerformance.jsx';
import { OtcBoard } from './OtcBoard.jsx';
import {useMarketTechnical} from './useMarketTechnical.js';
import {isTechnical} from './technicalColumns.js';
import {TechnicalStatus} from './TechnicalSettings.jsx';
import { normalizeLanguage } from "../../shared/i18n.jsx";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMediaQuery } from "../../shared/useMediaQuery.js";
import { useRowDrag } from "../../shared/useRowDrag.js";
import { DRAWER_FIGURES, SecurityDrawer } from "./SecurityDrawer.jsx";
import { CHANGE_PERIODS, CHANGE_PERIOD_KEY, changePeriodLabel } from "../../shared/marketPeriods.jsx";
import { mt } from "../../shared/marketCopy.jsx";
import {marketIndustryLabel} from "../../shared/industryCopy.js";
import { formatRatio } from "../../shared/format.jsx";
import { CompanyInfoPanel } from "./CompanyInfoPanel.jsx";
import { marketColumns } from "./marketColumns.js";
import { useMarketColumns } from "./useMarketColumns.js";
import { useMarketEnrichment } from "./useMarketEnrichment.js";
import { useMarketSorting } from "./useMarketSorting.js";
import { useCompanyPanel } from "./useCompanyPanel.js";
import { useMarketRows } from "./useMarketRows.js";
import { summarizeMarket } from "./marketSummary.js";
import { createMarketCells } from "./MarketCells.jsx";
import { sortMarketRows } from "./marketSorting.js";
import { createMarketExport } from "./marketExport.js";
import { useMarketExport } from "./useMarketExport.js";
import { createMarketHeaders } from "./MarketHeaders.jsx";
import { MarketHeader } from "./MarketHeader.jsx";
import { MarketSession } from "./MarketSession.jsx";
import { useShowSecurity } from "./useShowSecurity.js";
import { MarketOverview } from "./MarketOverview.jsx";
import { AppMarketHero } from "./AppMarketHero.jsx";
import { AppLeaders } from "./AppLeaders.jsx";
import { isNativeApp } from "../../lib/nativeApp.js";

// The mobile app opens on this board rather than on the main page, which is
// where the site keeps its leaders strip; the app shows the strip here, above
// the board (uzstock-mobile docs/DESIGN.md §4). Phone-only clutter goes too:
// the map and sector views have their own entries under «Ещё», and a CSV
// download has nowhere to land inside the app.
const nativeApp = isNativeApp();
import { MarketFilters } from "./MarketFilters.jsx";
import { MarketTable } from "./MarketTable.jsx";
import { MarketLoadError } from "./MarketLoadError.jsx";
import { SavedScreenerLink } from "./SavedScreenerLink.jsx";
import { matchesDirection } from "./savedScreeners.js";
function MarketView({
  rows,
  meta,
  loading,
  error = false,
  onRetry,
  loadVersion,
  message,
  query,
  onQueryChange,
  type,
  onTypeChange,
  onRefresh,
  onAnalyze,
  onOpenCompany,
  onOpenBond,
  onOpenBankFx,
  language,
  companies,
  securitiesMap,
  financials,
  tradeStats,
  favoriteTickers,
  onToggleFavorite,
  viewMode: viewModeProp,
  onViewModeChange,
  accountKey, apiFetch, onSavedScreener,
  onAlert, onTrade, onReorderFavorites,
  isAdmin = false
}) {
  const lang = normalizeLanguage(language);
  const [screenQuery, setScreenQuery] = useState(() => window.location.search);
  useEffect(() => {
    const read = () => setScreenQuery(window.location.search);
    window.addEventListener('popstate', read);
    return () => window.removeEventListener('popstate', read);
  }, []);
  useEffect(() => { setScreenQuery(window.location.search); }, [viewModeProp]);
  const screenParams = new URLSearchParams(screenQuery);
  const performance = type !== 'bond' && viewModeProp !== 'heatmap' && screenParams.get('view') === 'performance';
  const viewMode = performance ? 'performance' : viewModeProp || 'table';
  const [mapPresentation, setMapPresentation] = useState('map');
  useEffect(() => {
    if (viewMode === "heatmap") window.scrollTo({ top: 0, left: 0, behavior: "instant" });
  }, [viewMode]);
  const setViewMode = onViewModeChange || (() => {});
  const [marketSector, setMarketSector] = useState(null);
  const [favOnly, setFavOnly] = useState(false);
  const [searching, setSearching] = useState(() => Boolean(query));
  const [direction, setDirection] = useState("all");
  const hasFav = useCallback(t => !!favoriteTickers && favoriteTickers.has(String(t || "").trim().toUpperCase()), [favoriteTickers]);
  const [changePeriod, setChangePeriod] = useState(() => {
    try {
      const saved = localStorage.getItem(CHANGE_PERIOD_KEY);
      if (CHANGE_PERIODS.some(p => p.code === saved)) return saved;
    } catch (e) {/* ignore */}
    return "1d";
  });
  useEffect(() => {
    try {
      localStorage.setItem(CHANGE_PERIOD_KEY, changePeriod);
    } catch (e) {/* ignore */}
  }, [changePeriod]);
  const technicalEnabled = isAdmin && type !== 'bond' && viewMode === 'table';
  const [inactiveOnly, setInactiveOnly] = useState(false);
  // Off-listing (SMS) board — administrators only, table view only.
  const [otc, setOtc] = useState(false);
  const otcActive = isAdmin && otc && viewMode === "table";
  // The bonds table loads, searches, filters and counts its own issues.
  const bondTable = type === "bond" && viewMode === "table";
  const loadFailed = error && !loading && !rows.length;
  const {
    COL_GROUPS,
    MARKET_COLS,
    CORE_COLS,
    SORT_LABEL_OF
  } = useMemo(() => marketColumns({
    lang,
    changePeriod,
    isAdmin:technicalEnabled
  }), [lang, changePeriod, technicalEnabled]);
  const {
    visibleCols,
    setVisibleCols,
    colsOpen,
    setColsOpen,
    colsBtnRef,
    colsSearch,
    setColsSearch,
    openGroups,
    toggleGroup,
    toggleCol,
    MOVABLE_KEYS,
    dragCol,
    setDragCol,
    dragOverCol,
    setDragOverCol,
    wrapRef,
    moveCol,
    resetColOrder,
    pinnedCols,
    togglePin,
    shownOrder,
    visibleOrder,
    colSpan,
    pinAt,
    pinCls,
    colGroupOf,
    moveColBy,
    colMenu,
    setColMenu,
    closeColMenu
  } = useMarketColumns({
    MARKET_COLS,
    type
  });
  // The card beside the board, on a screen with room for both (Б.7). Phones and the
  // mobile app keep opening the company's own page.
  const aside = useMediaQuery('(min-width: 761px)') && !nativeApp && viewMode === 'table' && !bondTable && !otcActive;
  const [asideTicker, setAsideTicker] = useState(null);
  const asideFrom = useRef(null);
  const showAside = useCallback(ticker => {
    if (!document.activeElement?.closest('.security-drawer')) asideFrom.current = document.activeElement;
    setAsideTicker(ticker);
  }, []);
  const closeAside = useCallback(() => {
    setAsideTicker(null);
    if (asideFrom.current?.isConnected) asideFrom.current.focus({preventScroll: true});
  }, []);
  useEffect(() => { if (!aside) setAsideTicker(null); }, [aside]);
  const neededCols = useMemo(() => asideTicker ? new Set([...visibleCols, ...DRAWER_FIGURES, 'change1w']) : visibleCols, [visibleCols, asideTicker]);
  const {
    prepareExport,
    ratios,
    changes,
    changesStatus,
    multiples,
    multiplesStatus,
    onDemandFinancials,
    marketSummary,
    mapData,
    instruments,
    suppliedFinancials
  } = useMarketEnrichment({
    loadVersion,
    changePeriod,
    rows,
    loading,
    viewMode,
    visibleCols: neededCols,
    financials,
    type
  });
  const {
    sortKeys: storedSortKeys,
    setSortKeys,
    sortRankOf,
    sortDirOf,
    onSort,
    clearSort,
    longPress,
    startLongPress,
    cancelLongPress,
    sortHintSeen,
    dismissSortHint,
    coarsePointer
  } = useMarketSorting();
  const sortKeys = useMemo(() => storedSortKeys.filter(({key}) => Object.hasOwn(SORT_LABEL_OF, key)), [storedSortKeys, SORT_LABEL_OF]);
  const technicalNeeded = [...visibleCols].some(isTechnical) || sortKeys.some(({key}) => isTechnical(key));
  const technical = useMarketTechnical({enabled:technicalEnabled, needed:technicalNeeded, accountKey, apiFetch, loadVersion});
  const {
    panelTicker,
    setPanelTicker,
    panelWiki,
    setPanelWiki,
    panelWikiLoading,
    openPanel
  } = useCompanyPanel({
    lang
  });
  const {
    changeOver,
    parOf,
    priceToPar,
    smap,
    finOf,
    windowed,
    byClass,
    isDormant,
    dormantCount,
    prepared,
    search,
    matchesIndustry,
    industryOptions,
    sectorWord,
    activeIndustry,
    sectorMapRows,
    sessionRows,
    ratioOf,
    mktCapOf,
    multipleOf,
    multiplesOf,
    valuationOf,
    peOf,
    annualisedFin,
    pbOf
  } = useMarketRows({
    changes,
    securitiesMap,
    companies,
    suppliedFinancials,
    financials,
    onDemandFinancials,
    tradeStats,
    rows,
    changePeriod,
    type,
    instruments,
    inactiveOnly,
    query,
    lang,
    marketSector,
    ratios,
    multiples,
    multiplesStatus
  });
  const {
    cardIndustry,
    leaders,
    stats,
    cardStats,
    capPeriodChange,
    sectorDormant
  } = useMemo(() => summarizeMarket({
    activeIndustry,
    byClass,
    isDormant,
    windowed,
    matchesIndustry,
    mktCapOf
  }), [activeIndustry, byClass, isDormant, windowed, matchesIndustry, mktCapOf]);
  const {
    LABEL_OF,
    NUM_COLS,
    CELL_OF
  } = useMemo(() => createMarketCells({
    lang,
    finOf,
    ratioOf,
    changeOver,
    MARKET_COLS,
    windowed,
    changePeriod,
    MOVABLE_KEYS,
    parOf,
    priceToPar,
    stats,
    mktCapOf,
    valuationOf,
    multipleOf,
    multiplesOf,
    technical:technical.data
  }), [lang, finOf, ratioOf, changeOver, MARKET_COLS, windowed, changePeriod, MOVABLE_KEYS, parOf, priceToPar, stats, mktCapOf, valuationOf, multipleOf, multiplesOf, technical.data]);
  const favOrder = useMemo(() => favoriteTickers ? new Map([...favoriteTickers].map((ticker, i) => [ticker, i])) : null, [favoriteTickers]);
  const {
    visibleRows: sortedRows
  } = useMemo(() => sortMarketRows({
    listed: rows,
    changePeriod,
    changeOver,
    parOf,
    priceToPar,
    annualisedFin,
    finOf,
    mktCapOf,
    peOf,
    pbOf,
    multipleOf,
    ratioOf,
    prepared: prepared.filter(row => matchesDirection(row.changePercent, direction)),
    technical:technical.data,
    favOnly,
    favOrder,
    hasFav,
    matchesIndustry,
    search,
    sortKeys,
    boardDay: stats.boardDay
  }), [favOrder, changePeriod, changeOver, parOf, priceToPar, annualisedFin, finOf, mktCapOf, peOf, pbOf, multipleOf, ratioOf, rows, prepared, direction, favOnly, hasFav, matchesIndustry, search, sortKeys, stats.boardDay, technical.data]);
  // The reader's own order can be changed where the list is shown in it: the
  // favourites, not sorted by a column. The rest of the favourites (another class,
  // an unlisted share) keep their places around the rows on the board.
  const canArrange = Boolean(favOnly && !sortKeys.length && onReorderFavorites && sortedRows.length > 1);
  const sortedIds = useMemo(() => sortedRows.map(row => row.ticker), [sortedRows]);
  const saveOrder = useCallback(shown => {
    const queue = [...shown], listed = new Set(shown);
    return onReorderFavorites([...favoriteTickers].map(ticker => listed.has(ticker) ? queue.shift() : ticker));
  }, [favoriteTickers, onReorderFavorites]);
  const {order: arranged, handle: dragHandle, said: dragSaid} = useRowDrag({box: wrapRef, ids: sortedIds, onOrder: saveOrder, language: lang});
  const visibleRows = useMemo(() => {
    if (!canArrange) return sortedRows;
    const of = new Map(sortedRows.map(row => [row.ticker, row]));
    return arranged.map(ticker => of.get(ticker));
  }, [canArrange, sortedRows, arranged]);
  const {
    exportCsv
  } = createMarketExport({
    lang,
    type,
    activeSector: activeIndustry ? marketIndustryLabel(lang, activeIndustry) : null,
    favOnly,
    inactiveOnly,
    query,
    stats,
    windowed,
    changePeriod,
    sortKeys,
    SORT_LABEL_OF,
    visibleRows,
    visibleOrder,
    LABEL_OF,
    smap,
    finOf,
    ratioOf,
    parOf,
    priceToPar,
    changeOver,
    mktCapOf,
    multipleOf,
    multiplesOf,
    technical:technical.data
  });
  const { startExport, exporting, exportError } = useMarketExport({ type, prepareExport:() => technicalEnabled && technicalNeeded && technical.status !== 'ready' ? Promise.reject(new Error('Technical data unavailable')) : prepareExport(), exportCsv });
  const {
    headCells,
    pinTicker,
    pinCompany
  } = createMarketHeaders({
    pinAt,
    sortRankOf,
    sortDirOf,
    sortKeys,
    dragCol,
    dragOverCol,
    colMenu,
    lang,
    longPress,
    onSort,
    startLongPress,
    cancelLongPress,
    setDragCol,
    setDragOverCol,
    moveCol,
    setColMenu,
    visibleOrder,
    LABEL_OF,
    NUM_COLS,
    aside
  });
  const formatLeader = row => row ? `${row.ticker} ${formatRatio(row.changePercent, 2, lang)}%` : "—";
  const resetFilters = () => {
    setMarketSector(null); onQueryChange(''); onTypeChange('stock'); setDirection('all');
    setFavOnly(false); setInactiveOnly(false); setSortKeys([]);
  };
  // Choosing a security above the table must end with it on screen: filters that
  // hide it give way, and the page moves to its row.
  const showSecurity = useShowSecurity({
    visibleRows,
    wrapRef,
    reveal: ticker => {
      const row = sessionRows.find(item => item.ticker === ticker);
      const shown = row && prepared.some(item => item.ticker === ticker && matchesDirection(item.changePercent, direction))
        && matchesIndustry(row) && (!favOnly || hasFav(ticker));
      if (row && !shown) {
        setMarketSector(null); setDirection('all'); setFavOnly(false); onTypeChange('stock');
        setInactiveOnly(isDormant(row));
      }
      onQueryChange(ticker);
    }
  });
  const asideRow = asideTicker && sessionRows.find(row => row.ticker === asideTicker);
  const viewControl = (<div className="market-view-toggle">
              <button type="button" className={viewMode === "heatmap" && mapPresentation === 'map' ? "active" : ""} data-track-control="market_view" data-track-value="heatmap" onClick={() => {setMapPresentation('map'); setViewMode("heatmap");}} title={lang === "en" ? "Market map" : lang === "uz" ? "Bozor xaritasi" : "Карта рынка"}>
                <svg width="15" height="15" viewBox="0 0 15 15" fill="currentColor">
                  <rect x="1" y="1" width="5.8" height="5.8" rx="1.2" />
                  <rect x="8.2" y="1" width="5.8" height="5.8" rx="1.2" />
                  <rect x="1" y="8.2" width="5.8" height="5.8" rx="1.2" />
                  <rect x="8.2" y="8.2" width="5.8" height="5.8" rx="1.2" />
                </svg>
                <span>{lang === "en" ? "Map" : lang === "uz" ? "Xarita" : "Карта"}</span>
              </button>
              {viewMode === 'heatmap' && <button type="button" className={mapPresentation === 'matrix' ? 'active' : ''}
                aria-pressed={mapPresentation === 'matrix'} onClick={() => setMapPresentation('matrix')}>
                <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true"><rect x="1" y="1" width="14" height="14" rx="1"/><path d="M5 1v14M10 1v14M1 5h14M1 10h14"/></svg>
                <span>{lang === 'en' ? 'Matrix' : lang === 'uz' ? 'Matritsa' : 'Матрица'}</span>
              </button>}
              {type !== 'bond' && <button type="button" data-track-control="market_view" data-track-value="performance" className={performance ? 'active' : ''} aria-pressed={performance}
                title={performanceTitle(lang)} aria-label={performanceTitle(lang)} onClick={() => showMarketScreen(lang,{view:'performance'})}>
                <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M2 3h12M2 8h8M2 13h4"/></svg>
                <span>{performanceTitle(lang)}</span>
              </button>}
              <button type="button" className={viewMode === "table" ? "active" : ""} data-track-control="market_view" data-track-value="table" onClick={() => performance ? showMarketScreen(lang) : setViewMode("table")} title={lang === "en" ? "Table view" : lang === "uz" ? "Jadval ko'rinishi" : "Таблица"}>
                <svg width="15" height="15" viewBox="0 0 15 15" fill="currentColor">
                  <rect x="1" y="2" width="13" height="1.8" rx="0.9" />
                  <rect x="1" y="6.6" width="13" height="1.8" rx="0.9" />
                  <rect x="1" y="11.2" width="13" height="1.8" rx="0.9" />
                </svg>
                <span>{lang === "en" ? "Table" : lang === "uz" ? "Jadval" : "Таблица"}</span>
              </button>
            </div>);
  const filters = (<MarketFilters
          isAdmin={isAdmin}
          otc={otcActive}
          onOtcChange={isAdmin ? setOtc : undefined}
          lang={lang}
          type={type}
          onTypeChange={onTypeChange}
          industryOptions={industryOptions}
          activeIndustry={activeIndustry}
          setMarketSector={setMarketSector}
          sectorWord={sectorWord}
          viewMode={viewMode}
          favOnly={favOnly}
          setFavOnly={setFavOnly}
          dormantCount={dormantCount}
          inactiveOnly={inactiveOnly}
          setInactiveOnly={setInactiveOnly}
          exportCsv={nativeApp ? undefined : startExport}
          exporting={exporting || (technicalEnabled && technicalNeeded && technical.status === 'loading')}
          exportDisabled={exporting || loading || !rows.length || (technicalEnabled && technicalNeeded && technical.status === 'loading')}
          exportError={exportError}
          colsBtnRef={colsBtnRef}
          colsOpen={colsOpen}
          setColsOpen={setColsOpen}
          shownOrder={shownOrder}
          colsSearch={colsSearch}
          setColsSearch={setColsSearch}
          CORE_COLS={CORE_COLS}
          MARKET_COLS={MARKET_COLS}
          COL_GROUPS={COL_GROUPS}
          openGroups={openGroups}
          visibleCols={visibleCols}
          setVisibleCols={setVisibleCols}
          toggleGroup={toggleGroup}
          toggleCol={toggleCol}
          coarsePointer={coarsePointer}
          resetColOrder={resetColOrder}
          changePeriod={changePeriod}
          setChangePeriod={setChangePeriod}
          sortKeys={sortKeys}
          onSort={onSort}
          SORT_LABEL_OF={SORT_LABEL_OF}
          sortHintSeen={sortHintSeen}
          dismissSortHint={dismissSortHint}
          clearSort={clearSort}
        >

        {/* ТЗ Дополнение 1 §А.2: bonds get their own table, not a row in the
            equity board — an issue has a value rather than a capitalisation, and
            no earnings for a multiple to divide by. The «Облигации» segment IS
            the bond section: screener + yield map, a row opens /bond/{T}. */}
        {viewMode === "table" && type !== "bond" && <SavedScreenerLink key={accountKey || "guest"} accountKey={accountKey} apiFetch={apiFetch} onSaved={onSavedScreener}
          onApply={saved => {
            setMarketSector(saved.sector || null); onQueryChange(saved.query); onTypeChange(saved.type);
            setChangePeriod(saved.period); setDirection(saved.direction); setFavOnly(saved.favoriteOnly);
            setSortKeys(saved.sortKeys); setInactiveOnly(false);
          }}
        />}
        </MarketFilters>);
  return <section className={`market-layout${viewMode === "heatmap" ? " is-heatmap" : ""}`}>
      {nativeApp ? viewMode === "table" && <>
        <AppMarketHero lang={lang} stats={cardStats} leaders={leaders} changePeriod={changePeriod} smap={smap} bonds={bondTable || otcActive}
          query={query} onQueryChange={onQueryChange} searching={searching} onSearching={setSearching} onOpenCompany={onOpenCompany || onAnalyze} />
        {!otcActive && !bondTable && !searching && <AppLeaders stats={cardStats} lang={lang} changePeriod={changePeriod} smap={smap} onOpenCompany={onOpenCompany || onAnalyze} />}
      </>
      : viewMode === "table" && !bondTable && !otcActive ? <MarketSession lang={lang} meta={meta} rows={sessionRows} isDormant={isDormant}
        securities={smap} loading={loading} isAdmin={isAdmin} onRefresh={onRefresh} query={query} onQueryChange={onQueryChange} onPick={aside ? showAside : showSecurity}
        picked={asideTicker} industries={aside ? industryOptions : null} />
      : <MarketHeader lang={lang} isAdmin={isAdmin} meta={meta} onRefresh={onRefresh} loading={loading} rows={rows} compact={viewMode !== "table"} bonds={bondTable} showSearch={viewMode === "table" && !bondTable} query={query} onQueryChange={onQueryChange} />}


      <article className="panel market-board">
        <div className="market-board-head">
          <div>
            {performance ? <h1>{performanceTitle(lang)}</h1> : viewMode === "heatmap"
              ? <h1>{lang === "en" ? "Market Map" : lang === "uz" ? "Bozor xaritasi" : "Карта рынка"}</h1>
              : otcActive ? <><div className="panel-label">{lang === "en" ? "Off-listing market" : lang === "uz" ? "Listingdan tashqari bozor" : "Внебиржевой рынок"}</div><h2>{lang === "en" ? "Off-listing" : lang === "uz" ? "Listingdan tashqari" : "Вне листинга"}</h2></>
              : <><div className="panel-label">{mt(lang, "tableTitle")}</div><h2>{mt(lang, "tableTitle")}</h2></>}
          </div>
          <div className="market-board-head-right">
            {!performance && !otcActive && !bondTable && (windowed || stats.boardDay) && <span className="market-session-date">
                {windowed ? changePeriodLabel(changePeriod, lang, "label") : `${stats.boardDay.slice(6, 8)}.${stats.boardDay.slice(4, 6)}.${stats.boardDay.slice(0, 4)}`}
              </span>}
            {viewMode !== "heatmap" && !nativeApp && viewControl}
            {viewMode === "table" && !otcActive && !nativeApp && !bondTable && rows.length > 0 && <span className="status-badge muted">{mt(lang, "showing")}: {visibleRows.length}/{prepared.length}</span>}
          </div>
        </div>

        {/* Every filter the board has — instrument class, share class, favourites,
            search, the column picker and the sector chips — lives in one block so
            it can stick under the topbar as a unit. Scrolling to row 300 must not
            cost the reader the controls that put those rows on screen. */}
        {viewMode === "table" && filters}
        {!otcActive && technicalEnabled && technicalNeeded && <TechnicalStatus lang={lang} status={technical.status} asOf={technical.asOf} retry={technical.retry} />}
        {otcActive ? <OtcBoard lang={lang} apiFetch={apiFetch} /> : performance && loadFailed ? <MarketLoadError lang={lang} onRetry={onRetry} /> : performance ? <SectorPerformance rows={sessionRows} companies={companies} securitiesMap={smap} lang={lang}
          changes={changes} changesStatus={changesStatus} loading={loading} boardDay={meta?.trade_date} params={screenParams} onOpen={onOpenCompany || onAnalyze} /> : <MarketTable
          heatmapFilters={filters}
          heatmapViewControl={viewControl}
          mapPresentation={mapPresentation}
          isAdmin={isAdmin}
          onResetFilters={resetFilters}
          aside={aside}
          openTicker={asideTicker}
          onShowSecurity={showAside}
          onAlert={onAlert}
          onTrade={onTrade}
          drag={canArrange ? dragHandle : null}
          dragSaid={dragSaid}
          filtered={Boolean(query || marketSector || favOnly || inactiveOnly || direction !== 'all' || type === 'ordinary' || type === 'preferred')}
          stats={stats}
          windowed={windowed}
          viewMode={viewMode}
          type={type}
          lang={lang}
          onOpenBond={onOpenBond}
          onAnalyze={onAnalyze}
          loading={loading}
          loadFailed={loadFailed}
          onRetry={onRetry}
          rows={rows}
          sectorMapRows={sectorMapRows}
          companies={companies}
          smap={smap}
          onOpenCompany={onOpenCompany}
          mapData={mapData}
          changePeriod={changePeriod}
          inactiveOnly={inactiveOnly}
          wrapRef={wrapRef}
          headCells={headCells}
          colSpan={colSpan}
          visibleRows={visibleRows}
          hasFav={hasFav}
          pinCls={pinCls}
          pinTicker={pinTicker}
          onToggleFavorite={onToggleFavorite}
          openPanel={openPanel}
          pinCompany={pinCompany}
          visibleOrder={visibleOrder}
          CELL_OF={CELL_OF}
          pinAt={pinAt}
          favOnly={favOnly}
          colMenu={colMenu}
          colGroupOf={colGroupOf}
          sortDirOf={sortDirOf}
          pinnedCols={pinnedCols}
          setSortKeys={setSortKeys}
          moveColBy={moveColBy}
          togglePin={togglePin}
          toggleCol={toggleCol}
          setColMenu={setColMenu}
          closeColMenu={closeColMenu}
        />}
      </article>

      {/* Supporting market totals follow the map; arrivals see the tiles first. */}
      {/* No quotes, no totals: «0 up, 0 down» would state a market that was never read. */}
      {rows.length > 0 && <MarketOverview
        viewMode={viewMode}
        lang={lang}
        cardIndustry={cardIndustry}
        setMarketSector={setMarketSector}
        cardStats={cardStats}
        formatLeader={formatLeader}
        marketSummary={marketSummary}
        sectorDormant={sectorDormant}
        capPeriodChange={capPeriodChange}
        changePeriod={changePeriod}
        windowed={windowed}
      />}

      {asideRow && <SecurityDrawer row={asideRow} security={smap[asideTicker] || {}} lang={lang} anchor={stats.boardDay || meta?.trade_date}
        isFavorite={hasFav(asideTicker)} changeOver={changeOver} CELL_OF={CELL_OF} LABEL_OF={LABEL_OF}
        onToggleFavorite={onToggleFavorite} onAlert={onAlert} onTrade={onTrade} onOpenCompany={onOpenCompany} onClose={closeAside} />}

      {panelTicker && <CompanyInfoPanel ticker={panelTicker} secInfo={smap[panelTicker]} wikiInfo={panelWiki} language={language} onClose={() => {
      setPanelTicker(null);
      setPanelWiki(null);
    }} loading={panelWikiLoading} />}
    </section>;
}
export { MarketView };
