import {sectorReturn} from './sectorPerformance.js';
import {HeatmapSizeControl, HeatmapTickerSearch} from "./HeatmapSidebarControls.jsx";
import {heatmapTileLabels} from './tileLabels.js';
import {useHeatmapZoom} from './useHeatmapZoom.js';
import {useHeatmapFullscreen} from './useHeatmapFullscreen.js';
import {HeatmapShare} from './HeatmapShare.jsx';
import {ResponsiveDisclosure} from '../../shared/ResponsiveDisclosure.jsx';
import {mapAreaValue} from "./mapArea.js";
import {CAPITALIZATION_STEPS, matrixLayout, matchesCapitalization} from './heatmapMatrix.js';
import './heatmapMatrix.css';
import React, { useEffect, useState } from "react";
import { normalizeLanguage } from "../../shared/i18n.jsx";
import { CompanyLogo } from "../../shared/CompanyLogo.jsx";
import {sectorOf} from '../../lib/sectors.js';
import {industryOf} from '../../lib/companyIndustries.js';
import {groupMarketIndustries} from '../../lib/marketIndustries.js';
import { compact as formatCompactSum } from "../../lib/format.js";
import { formatMarketNumber, formatRatio } from "../../shared/format.jsx";
import { formatCompactVolume, marketDisplayPrice } from "../../shared/marketModel.jsx";
import {marketIndustryLabel} from '../../shared/industryCopy.js';
import { marketVolumeMetrics } from "../../lib/marketVolume.js";
import { listingMatcher } from "../../lib/listingSearch.js";
import { formatMapMetric, HeatmapMetricPicker, mapMetricCoverage, useHeatmapMetrics } from "./HeatmapMetrics.jsx";
import { HeatmapPreview, useHeatmapHover } from './HeatmapPreview.jsx';

// How far a move has to go before the tile is fully saturated, per period. A
// session's 5 % is a big day; six months' 5 % is nothing, and drawing a half-year
// on the session's scale paints almost every tile the same flat green — a picture
// with no information left in it. The legend is built from the same number, so
// the swatches and the tiles can never describe different scales.
const HEATMAP_FULL_SCALE = { "1d": 5, "1w": 10, "1m": 20, "3m": 35, "6m": 50, "1y": 75, ytd: 75 };

const heatmapFullScale = (period) => HEATMAP_FULL_SCALE[period] || 5;

function heatmapColor(changePercent, full = 5, muted = false) {
  if (changePercent === null || !Number.isFinite(changePercent)) return muted ? "#313844" : "#3b4451";
  const span = Number.isFinite(full) && full > 0 ? full : 5;
  const dead = span / 50;
  const abs = Math.abs(changePercent);
  const intensity = Math.min(abs / span, 1);
  if (changePercent > dead) {
    const lightness = (muted ? 23 : 28) + intensity * (muted ? 11 : 15);
    return `hsl(${164 - intensity * 6} ${muted ? 48 : 66}% ${lightness}%)`;
  }
  if (changePercent < -dead) {
    const lightness = (muted ? 25 : 29) + intensity * (muted ? 10 : 14);
    return `hsl(${352 + intensity * 14} ${muted ? 50 : 70}% ${lightness}%)`;
  }
  return muted ? "#323a45" : "#46505d";
}

// The map's own filters. Turnover steps are absolute UZS, the same for every
// period; the change steps are the legend's own two stops, so «≥ ±2%» on a
// session and «≥ ±8%» over a month both mean "a visible colour", not a number
// that is huge on one scale and noise on the other.
const TURNOVER_STEPS = [0, 1e6, 1e7, 1e8, 1e9];
const CHANGE_FILTERS = ["all", "up", "down", "mid", "full"];

function turnoverStepLabel(value, lang) {
  if (!value) return lang === "en" ? "All" : lang === "uz" ? "Barchasi" : "Все";
  const [n, unit] = value >= 1e9 ? [value / 1e9, { ru: "млрд", uz: "mlrd", en: "bn" }]
    : [value / 1e6, { ru: "млн", uz: "mln", en: "M" }];
  return `≥ ${n} ${unit[lang] || unit.ru}`;
}

function heatmapShortName(name) {
  if (!name) return "";
  // Extract content inside quotes: "Hamkorbank" ATB → Hamkorbank
  const m = name.match(/["""«»]([^"""«»]+)["""«»]/);
  const base = m ? m[1] : name.replace(/\s+(AJ|ATB|MK|OAJ|XK)\b.*/i, "").trim();
  return base.length > 13 ? base.slice(0, 12) + "…" : base;
}

// Bruls/Huizing/van Wijk squarified treemap. Every returned rectangle keeps
// its item's exact proportional area while avoiding unreadable long slivers.
function heatmapWorst(row, length) {
  const sum = row.reduce((total, item) => total + item.area, 0);
  if (sum <= 0) return Infinity;
  let max = -Infinity;
  let min = Infinity;
  row.forEach((item) => {
    max = Math.max(max, item.area);
    min = Math.min(min, item.area);
  });
  const sumSquared = sum * sum;
  const lengthSquared = length * length;
  return Math.max((lengthSquared * max) / sumSquared, sumSquared / (lengthSquared * min));
}

function squarifyTreemap(items, x, y, width, height) {
  const output = [];
  const total = items.reduce((sum, item) => sum + item.value, 0);
  if (total <= 0 || width <= 0 || height <= 0) return output;
  const scale = (width * height) / total;
  const data = items.map((item) => ({ ...item, area: item.value * scale }));
  let rect = { x, y, w: width, h: height };
  let index = 0;
  while (index < data.length) {
    const length = Math.min(rect.w, rect.h);
    let row = [data[index]];
    let next = index + 1;
    while (next < data.length) {
      const candidate = row.concat(data[next]);
      if (heatmapWorst(candidate, length) <= heatmapWorst(row, length)) {
        row = candidate;
        next += 1;
      } else break;
    }
    const rowArea = row.reduce((sum, item) => sum + item.area, 0);
    if (rect.w <= rect.h) {
      const rowHeight = rowArea / rect.w;
      let cursorX = rect.x;
      row.forEach((item) => {
        const itemWidth = item.area / rowHeight;
        output.push({ ...item, x: cursorX, y: rect.y, w: itemWidth, h: rowHeight });
        cursorX += itemWidth;
      });
      rect = { x: rect.x, y: rect.y + rowHeight, w: rect.w, h: rect.h - rowHeight };
    } else {
      const rowWidth = rowArea / rect.h;
      let cursorY = rect.y;
      row.forEach((item) => {
        const itemHeight = item.area / rowWidth;
        output.push({ ...item, x: rect.x, y: cursorY, w: rowWidth, h: itemHeight });
        cursorY += itemHeight;
      });
      rect = { x: rect.x + rowWidth, y: rect.y, w: rect.w - rowWidth, h: rect.h };
    }
    index = next;
  }
  return output;
}

function MarketHeatmap({ notice = null, filters, viewControl, presentation = 'map', isAdmin = false, rows, listed = rows, companies, securitiesMap, language, onAnalyze, onOpenCompany, type, mapData, stats, period = "1d", initialArea = "movement", emptyFiltered = false, onResetFilters }) {
  // Which question the map is drawing. Over a window every cell's colour is the
  // change over it and its bottom meter is the turnover over it — the caller
  // has already restated the rows (see `mapRows`), so the board arithmetic
  // below needs no special case. What does need one is everything the SERVER
  // said about today; see `tileStatus`.
  const windowed = period !== "1d";
  const fullScale = heatmapFullScale(period);
  // Per-tile classification from /api/heatmap (ТЗ §9). The server decides what a
  // tile IS — priced, traded-but-unpriced, dormant, or resting on a single trade
  // — because the same judgement has to hold for the aggregates it also returns.
  const tileMeta = React.useMemo(() => {
    const by = new Map();
    (mapData?.tiles || []).forEach((t) => by.set(String(t.ticker || "").toUpperCase(), t));
    return by;
  }, [mapData]);
  const metaOf = (r) => tileMeta.get(String(r?.ticker || "").toUpperCase()) || null;
  const tileStatus = (r) => {
    // The server's classification answers «did this trade TODAY», and over a
    // window the map is not drawing today: a security that sat out this morning
    // but moved 30 % since May is not a «не торговалась» grey square. A window's
    // own test is simply whether the stored closes reach back far enough to
    // measure it — the same test the «Изм. 1М» column applies.
    if (windowed) return Number.isFinite(r?.changePercent) ? "ok" : "not_traded";
    const meta = metaOf(r);
    if (meta) return meta.status;
    // Before the response lands, fall back to the same rule the server applies.
    if (!Number.isFinite(r?.changePercent)) return r?.inactive ? "inactive" : "not_traded";
    return "ok";
  };
  // «Rests on fewer than five trades» is a statement about one session. A month
  // of sessions is not low-confidence because this morning was thin.
  const lowConfidence = (r) => !windowed && metaOf(r)?.confidence === "low";
  const lang = normalizeLanguage(language);
  const [areaMode,setAreaMode]=useState(initialArea);
  const preview = useHeatmapHover();
  const { hover, close: closePreview } = preview;
  const emptySearch = {type, query: '', ticker: ''};
  const [search, setSearch] = useState(emptySearch);
  if (search.type !== type) setSearch(emptySearch);
  const {query, ticker: selectedTicker} = search;
  const [minTurnover, setMinTurnover] = useState(0);
  const [minCapitalization, setMinCapitalization] = useState(0);
  const matrixMode = presentation === 'matrix';
  const [pointerTarget, setPointerTarget] = useState(null);
  const [focusedTile, setFocusedTile] = useState(null);
  const [lastMapInput, setLastMapInput] = useState('pointer');
  const [changeFilter, setChangeFilter] = useState("all");
  const metricSelection = useHeatmapMetrics(lang, type);
  const selectedMetrics = metricSelection.selected;
  const [treeElement,setTreeElement] = useState(null);
  const [treeSize, setTreeSize] = useState({ w: 0, h: 0 });
  const fullscreen = useHeatmapFullscreen();

  useEffect(() => { closePreview(); }, [isAdmin, period, type, areaMode, minTurnover, minCapitalization, changeFilter, presentation, closePreview]);

  useEffect(() => {
    const element = treeElement;
    if (!element) return undefined;
    const measure = () => setTreeSize({ w: element.clientWidth, h: element.clientHeight });
    measure();
    let observer;
    if (typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(measure);
      observer.observe(element);
    } else window.addEventListener("resize", measure);
    return () => {
      if (observer) observer.disconnect();
      else window.removeEventListener("resize", measure);
    };
  }, [treeElement]);

  const companyMap = {};
  (companies || []).forEach((c) => { companyMap[c.ticker] = c; });
  const nameOf = row => row.name || companyMap[row.ticker]?.company_name || row.ticker;
  // Sector membership comes from lib/sectors.js — the same call the Рынок filter
  // bar makes, so a ticker cannot be Фонды in the table and Прочее on the map.
  const sectorKeyOf = (t) => sectorOf(t, securitiesMap, companyMap);
  const isPreferredRow = (row) =>
    securitiesMap?.[row.ticker]?.is_preferred === true ||
    securitiesMap?.[row.ticker]?.share_type === "preferred" ||
    row.share_type === "preferred";

  // Every listed instrument stays on the map: instruments that traded today are
  // colored by their change, while inactive registry listings and tickers
  // without a price change render as small NEUTRAL (grey, "—") tiles instead of
  // disappearing entirely. Bonds are excluded on the stock-focused views
  // (Акции and its subtypes) but shown when the user picks the Bonds segment.
  const isBond = (row) => row.type === "bond" || securitiesMap?.[row.ticker]?.type === "bond";
  const allowBonds = type === "bond";
  const isNeutralRow = (row) => row.inactive === true || !Number.isFinite(row.changePercent);
  const marketRows = (Array.isArray(rows) ? rows : []).filter((row) => allowBonds || !isBond(row));
  // The filters choose which tiles are DRAWN. The pulse, breadth and legend
  // keep describing the whole board (`marketRows`): a filter for gainers must
  // not report a market that only went up.
  const changeBand = (row) => {
    if (changeFilter === "all") return true;
    if (tileStatus(row) !== "ok" || !Number.isFinite(row.changePercent)) return false;
    const pct = row.changePercent;
    const band = fullScale / 50;
    if (changeFilter === "up") return pct > band;
    if (changeFilter === "down") return pct < -band;
    return Math.abs(pct) >= (changeFilter === "full" ? fullScale : fullScale * 0.4);
  };
  const tradedRows = marketRows.filter((row) => (
    (!minTurnover || (Number.isFinite(row.stockVolume) && row.stockVolume >= minTurnover))
    && matchesCapitalization(row, minCapitalization)
    && changeBand(row)
  ));
  const needle = query.trim();
  const isFound = listingMatcher(needle, [...(listed || []), ...marketRows].map(row => ({ticker: row.ticker, isin: row.isin, names: [nameOf(row)]})));
  const visibleRows = needle ? tradedRows.filter(row => selectedTicker
    ? row.ticker === selectedTicker
    : isFound(row.ticker)) : tradedRows;
  const searchEmpty = Boolean(needle && !visibleRows.length);
  const {zoom, changeZoom, setViewport, onClickCapture, onPointerDownCapture} = useHeatmapZoom(
    closePreview, !matrixMode && visibleRows.length > 0,
  );
  const updateSearch = (nextQuery, ticker = '') => {
    setSearch({type, query: nextQuery, ticker});
    closePreview();
  };
  const filtersActive = minTurnover > 0 || minCapitalization > 0 || changeFilter !== "all";
  const resetFilters = () => { setMinTurnover(0); setMinCapitalization(0); setChangeFilter("all"); };

  // The caller's word on a board still loading or not loaded, in place of the tiles.
  if (notice) return <HeatmapLayout lang={lang} filters={filters} viewControl={viewControl}>{notice}</HeatmapLayout>;

  // A request failure used to leave this panel as a featureless dark rectangle.
  // Say plainly when the market-board request has not produced any rows instead
  // of making a missing response look like a blank exchange session.
  if (marketRows.length === 0) {
    if (emptyFiltered) return <HeatmapLayout lang={lang} filters={filters} viewControl={viewControl}><p className="market-empty-cell heatmap-empty-state" role="status">
      {lang === 'en' ? 'No securities match the selected filters.' : lang === 'uz' ? 'Tanlangan filtrlarga mos qog‘oz yo‘q.' : 'Нет бумаг под выбранные фильтры.'}{' '}
      {onResetFilters && <button type="button" className="heatmap-filters-reset" onClick={onResetFilters}>
        {lang === 'en' ? 'Reset filters' : lang === 'uz' ? 'Filtrlarni tozalash' : 'Сбросить фильтры'}
      </button>}
    </p></HeatmapLayout>;
    const message = lang === "uz"
      ? "Bozor xaritasini chizish uchun ma'lumot hozircha mavjud emas. Sahifani yangilang."
      : lang === "en"
        ? "Market data is not available to draw the map yet. Refresh the page to try again."
        : "Пока нет данных, чтобы построить карту рынка. Обновите страницу и попробуйте ещё раз.";
    return <HeatmapLayout lang={lang} filters={filters} viewControl={viewControl}><p className="market-empty-cell heatmap-empty-state" role="status">{message}</p></HeatmapLayout>;
  }

  // Area answers the same question as colour: how strongly did this security
  // move over the selected period? Direction belongs to colour; magnitude
  // (absolute percentage change) belongs to area. A 0% or unavailable name gets
  // only a tiny floor so it remains discoverable without competing visually
  // with securities that actually moved.
  const movementValue = (row) => (
    areaMode === "movement" && tileStatus(row) !== "ok" ? 0 : mapAreaValue(row,areaMode)
  );
  const maxMovementValue = Math.max(0, ...visibleRows.map(movementValue));
  const movementFloor = maxMovementValue > 0 ? maxMovementValue * 0.002 : 1;
  const tileWeight = (row) => Math.max(
    movementValue(row),
    movementFloor * (isNeutralRow(row) ? 0.65 : 1)
  );

  const formatPct = (pct) => {
    if (pct === null || !Number.isFinite(pct)) return "—";
    return `${pct > 0 ? "+" : ""}${formatRatio(pct, 2, lang)}%`;
  };
  // ТЗ §9: a group moves by TURNOVER, not by headcount. A simple mean gave a
  // security that traded one share the same say as one that traded 98.4 mn on
  // 860 trades, so the sector reported a move nobody could have made. Tiles
  // without a real price never vote — they are not "unchanged".
  const avgOf = (rs) => {
    const counted = rs.filter((r) => Number.isFinite(r.changePercent)
      && tileStatus(r) === "ok");
    return sectorReturn(counted);
  };
  // How many tiles actually entered that number, out of how many are shown —
  // ТЗ §9 requires the count to travel with the aggregate.
  const countedOf = (rs) => ({
    counted: rs.filter((r) => Number.isFinite(r.changePercent) && tileStatus(r) === "ok").length,
    total: rs.length,
  });

  const industries = groupMarketIndustries(visibleRows, securitiesMap, companyMap);
  const sectorItems = industries.map(section => {
    const groups = section.groups.map(group => ({...group,
      rows: [...group.rows].sort((a, b) => tileWeight(b) - tileWeight(a)),
      value: group.rows.reduce((sum, row) => sum + tileWeight(row), 0),
    })).sort((a, b) => b.value - a.value);
    return {...section, groups, value: groups.reduce((sum, group) => sum + group.value, 0)};
  }).sort((a, b) => b.value - a.value);
  const sectorRects = squarifyTreemap(sectorItems, 0, 0, treeSize.w, treeSize.h);
  const matrix = matrixMode ? matrixLayout(industries, treeSize.w, zoom) : null;
  const sectorLayout = matrix ? matrix.sectors : sectorRects.map((sectorRect) => {
    const showHeader = sectorRect.w > 86 && sectorRect.h > 54;
    const headerHeight = showHeader ? 26 : 0;
    const groups = squarifyTreemap(
      sectorRect.groups,
      sectorRect.x,
      sectorRect.y + headerHeight,
      sectorRect.w,
      Math.max(0, sectorRect.h - headerHeight)
    ).map(group => {
      const labelHeight = group.id && group.w > 100 && group.h > 76 ? 22 : 0;
      const stocks = squarifyTreemap(group.rows.map(row => ({row, value: tileWeight(row)})),
        group.x, group.y + labelHeight, group.w, Math.max(0, group.h - labelHeight));
      return {...group, labelHeight, stocks};
    });
    return {...sectorRect, showHeader, headerHeight, groups, stocks: groups.flatMap(group => group.stocks)};
  });
  const TREEMAP_GAP = 1;

  // Drawn from the period's own scale, never from a fixed ±5 %: a legend that
  // says «≥ +5%» over a picture where the saturation point is 50 % is not a key,
  // it is a wrong caption. The stops sit just past saturation and at two fifths
  // of it, which is exactly where the session's ±5,5/±2 always were.
  const mid = fullScale * 0.4;
  const LEGEND_STOPS = [
    { pct: -fullScale * 1.1, label: `≤ −${formatRatio(fullScale, 0, lang)}%` },
    { pct: -mid,             label: `−${formatRatio(mid, 0, lang)}%` },
    { pct: 0,                label: "0" },
    { pct: mid,              label: `+${formatRatio(mid, 0, lang)}%` },
    { pct: fullScale * 1.1,  label: `≥ +${formatRatio(fullScale, 0, lang)}%` },
  ];

  const marketAverage = avgOf(marketRows);
  const flatBand = fullScale / 50;
  const signalRows = marketRows.filter((row) => Number.isFinite(row.changePercent) && tileStatus(row) === "ok");
  const rising = signalRows.filter((row) => row.changePercent > flatBand).length;
  const falling = signalRows.filter((row) => row.changePercent < -flatBand).length;
  const flat = Math.max(0, signalRows.length - rising - falling);
  const unavailable = Math.max(0, marketRows.length - signalRows.length);
  const breadthTotal = Math.max(1, rising + falling + flat + unavailable);
  const mapCopy = lang === "ru"
    ? { pulse: "Пульс рынка", weighted: "взвешено по обороту", up: "Рост", down: "Снижение", flat: "Без изменения", noData: "Без данных", scale: "Изменение цены", area: "Площадь", movement: "Сила движения", securities: "бумаг", board: "Тепловая карта рынка", sectors: "Сектора", price: "Цена", turnover: "Оборот", focus: "В фокусе", mainMove: "Главное движение", open: "Нажмите, чтобы открыть компанию", preferred: "Привилегированная акция", filterTurnover: "Оборот", filterChange: "Изменение", changeUp: "Рост", changeDown: "Снижение", shown: "Показано", reset: "Сбросить фильтры", none: "Нет бумаг под выбранные фильтры" }
    : lang === "uz"
      ? { pulse: "Bozor pulsi", weighted: "aylanma bo'yicha", up: "O'sish", down: "Pasayish", flat: "O'zgarishsiz", noData: "Ma'lumotsiz", scale: "Narx o'zgarishi", area: "Maydon", movement: "Harakat kuchi", securities: "qog'oz", board: "Bozor issiqlik xaritasi", sectors: "Sektorlar", price: "Narx", turnover: "Aylanma", focus: "Tanlangan", mainMove: "Asosiy harakat", open: "Kompaniyani ochish uchun bosing", preferred: "Imtiyozli aksiya", filterTurnover: "Aylanma", filterChange: "O'zgarish", changeUp: "O'sish", changeDown: "Pasayish", shown: "Ko'rsatilgan", reset: "Filtrlarni tozalash", none: "Tanlangan filtrlarga mos qog'oz yo'q" }
      : { pulse: "Market pulse", weighted: "turnover weighted", up: "Up", down: "Down", flat: "Unchanged", noData: "No data", scale: "Price change", area: "Area", movement: "Move magnitude", securities: "securities", board: "Market heatmap", sectors: "Sectors", price: "Price", turnover: "Turnover", focus: "In focus", mainMove: "Largest move", open: "Click to open company", preferred: "Preferred share", filterTurnover: "Turnover", filterChange: "Change", changeUp: "Up", changeDown: "Down", shown: "Showing", reset: "Reset filters", none: "No securities match the selected filters" };
  const mainMover = signalRows.filter((row) => visibleRows.includes(row)).reduce((best, row) => (
    !best || Math.abs(row.changePercent) > Math.abs(best.changePercent) ? row : best
  ), null);
  // Resolve from current rows so changing the period never leaves stale values.
  const hoverRow = visibleRows.find(row => row.ticker === hover?.ticker);
  const focusRow = hoverRow || mainMover || visibleRows[0] || null;
  const focusMetrics = marketVolumeMetrics(focusRow, stats);
  const focusStatus = focusRow ? tileStatus(focusRow) : null;
  const focusPrice = focusRow ? marketDisplayPrice(focusRow) : null;
  const focusName = focusRow ? nameOf(focusRow) : null;
  const hoverSector = hoverRow && sectorLayout.find(sector => sector.sector === sectorKeyOf(hoverRow.ticker));
  const hoverGroup = hoverSector?.groups.find(group => group.id === (industryOf(hoverRow.ticker)?.group || ''));
  const mapTargets = lastMapInput === 'keyboard' ? [focusedTile, pointerTarget] : [pointerTarget, focusedTile];
  const mapTarget = mapTargets.find(target => target && treeElement?.contains(target));
  const highlightedSector = !matrix && mapTarget
    ? sectorLayout.find(sector => sector.sector === mapTarget.dataset.sector)
    : null;
  const highlightedGroup = highlightedSector?.groups.find(group => group.labelHeight && group.id === mapTarget.dataset.group);
  const outlinedGroup = matrix && isAdmin ? hoverGroup : highlightedGroup;
  const outline = outlinedGroup || highlightedSector;
  const handleMapPointer = event => {
    if (event.pointerType === 'touch') return;
    setLastMapInput('pointer');
    setPointerTarget(event.target.closest('[data-sector]'));
  };
  const openCompany = ticker => {
    closePreview();
    if (onOpenCompany) onOpenCompany(ticker);
    else onAnalyze(ticker);
  };

  const changeLabel = (key) => key === "all" ? turnoverStepLabel(0, lang)
    : key === "up" ? mapCopy.changeUp : key === "down" ? mapCopy.changeDown
      : `≥ ±${formatRatio(key === "full" ? fullScale : fullScale * 0.4, 0, lang)}%`;

  const areaTitle = matrixMode || areaMode === 'equal' ? (lang === 'en' ? 'Equal tiles' : lang === 'uz' ? 'Teng kataklar' : 'Равные плитки')
    : areaMode === 'movement' ? mapCopy.movement : areaMode === 'turnover' ? mapCopy.turnover
      : lang === 'en' ? 'Capitalization' : lang === 'uz' ? 'Kapitalizatsiya' : 'Капитализация';
  const zoomCopy = lang === 'ru' ? {label: 'Масштаб карты', in: 'Увеличить карту', out: 'Уменьшить карту', reset: 'Сбросить масштаб'}
    : lang === 'uz' ? {label: 'Xarita masshtabi', in: 'Xaritani kattalashtirish', out: 'Xaritani kichraytirish', reset: 'Masshtabni tiklash'}
      : {label: 'Map zoom', in: 'Zoom in', out: 'Zoom out', reset: 'Reset zoom'};
  const fullscreenLabel = fullscreen.expanded
    ? lang === 'ru' ? 'Свернуть' : lang === 'uz' ? 'Kichraytirish' : 'Restore'
    : lang === 'ru' ? 'На весь экран' : lang === 'uz' ? 'To‘liq ekran' : 'Full screen';
  const toolbarLabel = lang === 'ru' ? 'Управление картой' : lang === 'uz' ? 'Xarita boshqaruvi' : 'Map controls';
  const capLabel = lang === 'ru' ? 'Капитализация, UZS' : lang === 'uz' ? 'Kapitalizatsiya, UZS' : 'Market cap, UZS';
  const trillion = lang === 'ru' ? 'трлн' : lang === 'uz' ? 'trln' : 'T';
  // The value that puts a tile in its matrix column. Two decimals keep
  // 5,04 трлн from reading as the 5 трлн limit.
  const capitalization = type === 'bond' ? null : {
    label: lang === 'ru' ? 'Капитализация' : lang === 'uz' ? 'Kapitalizatsiya' : 'Market cap',
    of: row => row?.marketCap > 0 ? `${formatCompactSum(row.marketCap, lang)} UZS` : '—',
  };
  const noCap = lang === 'ru' ? 'Нет данных' : lang === 'uz' ? 'Ma’lumot yo‘q' : 'Unknown';
  const noMatches = lang === 'ru' ? 'Ничего не найдено' : lang === 'uz' ? 'Hech narsa topilmadi' : 'No matches found';
  return (
    <HeatmapLayout lang={lang} filters={filters} viewControl={viewControl}
      sizeControl={matrixMode ? <div className="heatmap-size-control">
        <span className="heatmap-sidebar-label">{lang === 'ru' ? 'Отображение' : lang === 'uz' ? 'Tasvirlash' : 'Render as'}</span>
        <div className="heatmap-size-options"><button type="button" aria-pressed="true">
          <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M1 1h6v6H1zm8 0h6v6H9zM1 9h6v6H1zm8 0h6v6H9z"/></svg>
          <span>{lang === 'ru' ? 'Сетка' : lang === 'uz' ? 'To‘r' : 'Grid'}</span>
        </button></div>
      </div> : <HeatmapSizeControl lang={lang} value={areaMode} onChange={setAreaMode}/>}
      controls={<>

      <div className="heatmap-filters" role="group" aria-label={`${mapCopy.filterTurnover}, ${mapCopy.filterChange}`}>
        <div className="market-period-row">
          <span className="market-period-label">{capLabel}</span>
          <div className="segmented-control market-period-control" role="group" aria-label={capLabel}>
            {CAPITALIZATION_STEPS.map(value => <button key={value} type="button" className={minCapitalization === value ? 'active' : ''}
              aria-pressed={minCapitalization === value} onClick={() => setMinCapitalization(value)}>
              {value ? `> ${value / 1e12} ${trillion}` : turnoverStepLabel(0, lang)}
            </button>)}
          </div>
        </div>
        <div className="market-period-row">
          <span className="market-period-label">{mapCopy.filterTurnover}</span>
          <div className="segmented-control market-period-control" role="group" aria-label={mapCopy.filterTurnover}>
            {TURNOVER_STEPS.map((value) => <button key={value} type="button" className={minTurnover === value ? "active" : ""}
              aria-pressed={minTurnover === value} onClick={() => setMinTurnover(value)}>{turnoverStepLabel(value, lang)}</button>)}
          </div>
        </div>
        <div className="market-period-row">
          <span className="market-period-label">{mapCopy.filterChange}</span>
          <div className="segmented-control market-period-control" role="group" aria-label={mapCopy.filterChange}>
            {CHANGE_FILTERS.map((key) => <button key={key} type="button" className={changeFilter === key ? "active" : ""}
              aria-pressed={changeFilter === key} onClick={() => setChangeFilter(key)}>{changeLabel(key)}</button>)}
          </div>
        </div>
        <span className="heatmap-filters-count" aria-live="polite">
          {mapCopy.shown}: <b>{visibleRows.length}</b>/{marketRows.length}
          {filtersActive && <button type="button" className="heatmap-filters-reset" onClick={resetFilters}>{mapCopy.reset}</button>}
        </span>
      </div>
    </>}>

      <div ref={fullscreen.element} className={`heatmap-canvas${fullscreen.expanded ? ' is-fullscreen' : ''}`}>
        <div className="heatmap-metrics-toolbar" role="group" aria-label={toolbarLabel}
          onFocusCapture={() => closePreview()} onPointerDownCapture={() => closePreview()}>
          <HeatmapTickerSearch lang={lang} query={query} matches={needle && !selectedTicker ? visibleRows : []}
            nameOf={nameOf} securitiesMap={securitiesMap} focusTicker={focusRow?.ticker}
            onChange={updateSearch} onSelect={ticker => updateSearch(ticker, ticker)}/>
          <HeatmapMetricPicker lang={lang} {...metricSelection} />
          <div className="heatmap-zoom" role="group" aria-label={zoomCopy.label}>
            <HeatmapShare lang={lang} portalContainer={fullscreen.expanded ? fullscreen.element.current : undefined} />
            <button ref={fullscreen.button} type="button" className="heatmap-fullscreen-toggle" aria-label={fullscreenLabel} title={fullscreenLabel} aria-pressed={fullscreen.expanded} onClick={fullscreen.toggle}>
              <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
                <path d={fullscreen.expanded ? 'M3 7h4V3m6 0v4h4M17 13h-4v4M7 17v-4H3' : 'M7 3H3v4m10-4h4v4m0 6v4h-4M7 17H3v-4'}/>
              </svg>
            </button>
            <button type="button" aria-label={zoomCopy.out} title={zoomCopy.out} disabled={zoom === 1} onClick={() => changeZoom(zoom / 2)}>−</button>
            <output role="status" aria-live="polite">{formatRatio(zoom * 100, 0, lang)}%</output>
            <button type="button" aria-label={zoomCopy.in} title={zoomCopy.in} disabled={zoom === 8} onClick={() => changeZoom(zoom * 2)}>+</button>
            <button type="button" aria-label={zoomCopy.reset} title={zoomCopy.reset} disabled={zoom === 1} onClick={() => changeZoom(1)}>
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="M3 6a5 5 0 1 1 0 5M3 2v4h4"/></svg>
            </button>
          </div>
        </div>
      <div className={`heatmap-viewport${zoom > 1 ? ' is-zoomed' : ''}${searchEmpty ? ' is-search-empty' : ''}`} ref={setViewport} tabIndex={0} role="region" aria-label={mapCopy.board}
        onClickCapture={onClickCapture} onPointerDownCapture={onPointerDownCapture}>
      {searchEmpty ? <p className="market-empty-cell heatmap-empty-state" role="status">{noMatches}</p> :
      <div className={`heatmap-tree${matrixMode ? ' heatmap-matrix' : ''}`} ref={setTreeElement} role="group" aria-label={matrixMode ? `${capLabel} · ${mapCopy.sectors}` : mapCopy.board}
        onPointerOver={matrix ? undefined : handleMapPointer}
        onPointerMove={!matrix && lastMapInput === 'keyboard' ? handleMapPointer : undefined}
        onPointerLeave={matrix ? undefined : () => setPointerTarget(null)}
        onFocus={matrix ? undefined : event => {
          if (!event.target.matches('.heatmap-tree-tile:focus-visible')) return;
          setLastMapInput('keyboard');
          setFocusedTile(event.target);
        }}
        onBlur={matrix ? undefined : () => setFocusedTile(null)}
        style={{width: `${zoom * 100}%`, minWidth: matrix?.minWidth, height: matrix ? matrix.height : `calc(var(--heatmap-base-height) * ${zoom})`, '--matrix-zoom': zoom}}>
        {matrix && <>
          <div className="heatmap-matrix-corner" style={{width: matrix.labelWidth, height: matrix.header}}>{capLabel}</div>
          {matrix.columns.map(column => <div key={column.id} className="heatmap-matrix-column" data-cap-tier={column.id}
            style={{left: column.x, width: column.w, height: matrix.header}}>{column.label ? `${column.label} ${trillion}` : noCap}</div>)}
          {matrix.sectors.flatMap(sector => sector.groups.flatMap(group => matrix.columns.map(column => <div
            key={`${sector.sector}:${group.id}:${column.id}`} className="heatmap-matrix-cell" aria-hidden="true"
            data-sector={sector.sector} data-cap-tier={column.id}
            style={{left: column.x, top: group.y, width: column.w, height: group.h}}/>)))}
        </>}
        {outline && <div className="heatmap-group-highlight" data-group={outlinedGroup?.id} aria-hidden="true"
          style={{left: outline.x, top: outline.y, width: outline.w, height: outline.h}} />}
        {sectorLayout.map((sector) => {
          const sectorRows = sector.stocks.map((stock) => stock.row);
          const sectorAverage = avgOf(sectorRows);
          const sectorTally = countedOf(sectorRows);
          return (
            <React.Fragment key={sector.sector}>
              {sector.showHeader && (
                <div
                  className={`heatmap-tree-label${matrix ? ' heatmap-matrix-sector-header' : outline === sector ? ' is-highlighted' : ''}`}
                  data-sector={sector.sector}
                  style={{ left: sector.x, top: sector.y, width: sector.w, height: sector.headerHeight }}
                >
                  <span title={marketIndustryLabel(lang, sector.sector)}>{marketIndustryLabel(lang, sector.sector)}</span>
                  <strong className={`tone-${sectorAverage > flatBand ? "good" : sectorAverage < -flatBand ? "danger" : "neutral"}`}>
                    {formatPct(sectorAverage)}
                  </strong>
                  <small>{sectorTally.total}</small>
                </div>
              )}
              {sector.groups.filter(group => group.labelHeight).map(group => <div key={group.id}
                className={`heatmap-tree-label heatmap-tree-subgroup${highlightedGroup === group ? ' is-highlighted' : ''}`}
                data-sector={sector.sector} data-group={group.id}
                style={{left: matrix ? 0 : group.x, top: group.y, width: matrix ? matrix.labelWidth : group.w, height: group.labelHeight}}
                title={marketIndustryLabel(lang, group.id ? `group:${group.id}` : sector.sector)}>
                <span>{marketIndustryLabel(lang, group.id ? `group:${group.id}` : sector.sector)}</span>
              </div>)}
              {sector.stocks.map((stock) => {
                const row = stock.row;
                const status = tileStatus(row);
                const companyName = nameOf(row);
                const tileGap = matrixMode ? 0 : Math.min(TREEMAP_GAP, stock.w * 0.35, stock.h * 0.35);
                const width = stock.w - tileGap;
                const height = stock.h - tileGap;
                if (width <= 0 || height <= 0) return null;
                const preferred = isPreferredRow(row);
                const showPreferredBadge = preferred && width >= 84 && height >= 44;
                const percentText = status === 'ok' ? formatPct(row.changePercent) : '—';
                const labels = matrixMode ? {tickerSize: 10 * zoom, showTicker: true, showPercent: false, padding: 2 * zoom}
                  : heatmapTileLabels(width, height, row.ticker, percentText, showPreferredBadge ? 17 : 0);
                const {tickerSize, showTicker, showPercent} = labels;
                // Reserve room for identity and movement before adding a logo.
                // Small cells remain readable even when the map is crowded.
                const showLogo = matrixMode || (showTicker && showPercent && width >= 58 && height >= 88);
                const logoSize = matrixMode ? 16 * zoom : showLogo ? Math.max(20, Math.min(56, width * 0.28, (height - 52) / 2)) : 0;
                const logoSpace = showLogo ? logoSize + 6 : 0;
                const showName = !matrixMode && width > 105 && height > (showLogo ? 80 + logoSpace : 62);
                const values = marketVolumeMetrics(row, stats);
                // A tile carries only what the reader compares across the map:
                // price and turnover. Every other trading metric lives in the
                // panel above the map and in the tooltip.
                const tilePrice = marketDisplayPrice(row);
                const metricSlots = !matrixMode && width >= 120 ? Math.max(0, Math.floor((height - 80 - logoSpace) / 17)) : 0;
                const tileMetrics = [
                  { key: "price", label: mapCopy.price, value: tilePrice != null ? formatMarketNumber(tilePrice, lang) : "—" },
                  { key: "volume", label: mapCopy.turnover, value: Number.isFinite(values.volume) ? formatCompactVolume(values.volume, lang) : "—" },
                ].slice(0, metricSlots);
                const microTile = !showTicker && !showPercent;
                const active = hover?.ticker === row.ticker;
                const highlighted = highlightedSector === sector && mapTarget.dataset.ticker === row.ticker;
                return (
                  <button
                    key={row.ticker}
                    className={`heatmap-tree-tile${labels.flow === 'row' ? ' has-inline-labels' : ''}${microTile ? " is-micro" : ""}${active ? " is-active" : ""}${highlighted ? " is-highlighted" : ""}${preferred ? " is-preferred" : ""}${lowConfidence(row) ? " is-low-confidence" : ""}${status !== "ok" ? " is-unavailable" : ""}`}
                    type="button"
                    style={{
                      left: stock.x + tileGap / 2,
                      top: stock.y + tileGap / 2,
                      width,
                      height,
                      padding: microTile ? 0 : labels.padding,
                      "--tile-fill": status === "ok" ? heatmapColor(row.changePercent, fullScale) : undefined,
                    }}
                    aria-label={[row.ticker, companyName, marketIndustryLabel(lang, sector.sector),
                      industryOf(row.ticker)?.group && marketIndustryLabel(lang, `group:${industryOf(row.ticker).group}`),
                      status === 'ok' ? formatPct(row.changePercent) : mapCopy.noData].filter(Boolean).join(', ')}
                    title={isAdmin ? undefined : [marketIndustryLabel(lang, sector.sector),
                      industryOf(row.ticker)?.group && marketIndustryLabel(lang, `group:${industryOf(row.ticker).group}`),
                      capitalization && `${capitalization.label}: ${capitalization.of(row)}`,
                      ...selectedMetrics.map(({key, label}) => [
                        `${label}: ${formatMapMetric(key, values[key], lang)}`,
                        mapMetricCoverage(row, key, lang),
                      ].filter(Boolean).join(' · ')),
                    ].filter(Boolean).join('\n')}
                    aria-haspopup={isAdmin ? 'dialog' : undefined}
                    aria-expanded={isAdmin ? active : undefined}
                    aria-controls={isAdmin && active ? preview.id : undefined}
                    data-ticker={row.ticker}
                    data-cap-tier={stock.tier}
                    data-sector={sector.sector}
                    data-group={industryOf(row.ticker)?.group || ''}
                    onClick={() => openCompany(row.ticker)}
                    onPointerEnter={event => { if (event.pointerType !== 'touch') preview.show(event, row); }}
                    onPointerLeave={preview.leave}
                    onFocus={event => preview.show(event, row, true)}
                    onBlur={event => { if (!preview.panel.current?.contains(event.relatedTarget)) preview.leave(); }}
                    onKeyDown={event => {
                      if (isAdmin && active && (event.key === 'ArrowDown' || (event.key === 'Tab' && !event.shiftKey))) {
                        event.preventDefault();
                        preview.panel.current?.querySelector('button')?.focus();
                      }
                    }}
                  >
                    {showLogo && <span className="htt-logo" style={{ "--logo-size": `${logoSize}px` }} aria-hidden="true">
                      <CompanyLogo logo={securitiesMap?.[row.ticker]?.logo_url || row.logo_url}
                        name={companyName} ticker={row.ticker} />
                    </span>}
                    {showTicker && (
                      <span className="htt-ticker" style={{ fontSize: tickerSize }}>
                        {row.ticker}{showPreferredBadge && <em title={mapCopy.preferred}>P</em>}
                      </span>
                    )}
                    {showPercent && <span className="htt-pct" style={{ fontSize: labels.percentSize }}>{percentText}</span>}
                    {showName && <span className="htt-name">{heatmapShortName(companyName)}</span>}
                    {tileMetrics.length > 0 && <span className="htt-metrics">
                      {tileMetrics.map(({ key, label, value }) => <span key={key} data-metric={key}>
                        <span>{label}</span><b>{value}</b>
                      </span>)}
                    </span>}
                  </button>
                );
              })}
            </React.Fragment>
          );
        })}
      </div>}

      </div>

      </div>

      {focusRow && (
        <button
          className="heatmap-focus-strip"
          type="button"
          onClick={() => (onOpenCompany ? onOpenCompany(focusRow.ticker) : onAnalyze(focusRow.ticker))}
          aria-live="polite"
        >
          <span className="heatmap-focus-signal" style={{ background: focusStatus === "ok" ? heatmapColor(focusRow.changePercent, fullScale) : undefined }} />
          <span className="heatmap-focus-identity">
            <small>{hoverRow || selectedTicker === focusRow.ticker ? mapCopy.focus : mapCopy.mainMove}</small>
            <span>
              <strong>{focusRow.ticker}</strong>
              <b className={`tone-${focusRow.changePercent > flatBand ? "good" : focusRow.changePercent < -flatBand ? "danger" : "neutral"}`}>
                {focusStatus === "ok" ? formatPct(focusRow.changePercent) : "—"}
              </b>
            </span>
            <em>{focusName}</em>
          </span>
          <span className="heatmap-focus-facts">
            <span><small>{mapCopy.price}</small><strong>{focusPrice != null ? `${formatMarketNumber(focusPrice, lang)} UZS` : "—"}</strong></span>
            {capitalization && <span data-fact="capitalization"><small>{capitalization.label}</small><strong>{capitalization.of(focusRow)}</strong></span>}
            <span><small>{mapCopy.sectors}</small><strong>{marketIndustryLabel(lang, sectorKeyOf(focusRow.ticker))}
              {industryOf(focusRow.ticker)?.group && <small>{marketIndustryLabel(lang, `group:${industryOf(focusRow.ticker).group}`)}</small>}
            </strong></span>
          </span>
          <span className="heatmap-focus-open">{type === "bond"
            ? lang === "ru" ? "Нажмите, чтобы открыть выпуск" : lang === "uz" ? "Chiqarilishni ochish uchun bosing" : "Click to open bond"
            : mapCopy.open}<b>↗</b></span>
        </button>
      )}

      {focusRow && selectedMetrics.length > 0 && <div className="heatmap-metric-details" aria-live="polite" data-ticker={focusRow.ticker}>
        {selectedMetrics.map(({ key, label }) => <div key={key} data-metric={key}>
          <small>{label}</small><strong>{formatMapMetric(key, focusMetrics[key], lang)}</strong>
          {mapMetricCoverage(focusRow, key, lang) && <small className="heatmap-metric-note">{mapMetricCoverage(focusRow, key, lang)}</small>}
        </div>)}
      </div>}

      {isAdmin && hoverRow && hoverGroup && <HeatmapPreview interaction={preview} row={hoverRow} peers={hoverGroup.rows}
        industry={[marketIndustryLabel(lang, hoverSector.sector), hoverGroup.id && marketIndustryLabel(lang, `group:${hoverGroup.id}`)].filter(Boolean).join(' · ')}
        name={nameOf(hoverRow)} capitalization={capitalization && {label: capitalization.label, value: capitalization.of(hoverRow)}}
        security={securitiesMap?.[hoverRow.ticker]} lang={lang} period={period} type={type}
        statusOf={tileStatus} formatPct={formatPct} metrics={selectedMetrics} values={marketVolumeMetrics(hoverRow, stats)} onOpen={openCompany}
        portalContainer={fullscreen.expanded ? fullscreen.element.current : undefined} />}

      {!searchEmpty && sectorItems.length === 0 && filtersActive && (
        <p className="market-empty-cell heatmap-empty-state" role="status">
          {mapCopy.none}{" "}
          <button type="button" className="heatmap-filters-reset" onClick={resetFilters}>{mapCopy.reset}</button>
        </p>
      )}
      {!searchEmpty && sectorItems.length === 0 && !filtersActive && (
        <p className="market-empty-cell">
          {lang === "ru" ? "Нет данных для карты" : lang === "uz" ? "Xarita uchun ma'lumot yo'q" : "No data for map"}
        </p>
      )}

      <div className="heatmap-overview">
        <div className="heatmap-pulse">
          <span className="heatmap-overview-kicker">{mapCopy.pulse}</span>
          <div className="heatmap-pulse-main">
            <strong className={`tone-${marketAverage > flatBand ? "good" : marketAverage < -flatBand ? "danger" : "neutral"}`}>
              {formatPct(marketAverage)}
            </strong>
            <span>{mapCopy.weighted}</span>
          </div>
        </div>

        <div className="heatmap-breadth" aria-label={`${mapCopy.up}: ${rising}; ${mapCopy.down}: ${falling}; ${mapCopy.flat}: ${flat}`}>
          <div className="heatmap-breadth-track" aria-hidden="true">
            <span className="is-up" style={{ width: `${(rising / breadthTotal) * 100}%` }} />
            <span className="is-flat" style={{ width: `${(flat / breadthTotal) * 100}%` }} />
            <span className="is-down" style={{ width: `${(falling / breadthTotal) * 100}%` }} />
            <span className="is-missing" style={{ width: `${(unavailable / breadthTotal) * 100}%` }} />
          </div>
          <div className="heatmap-breadth-values">
            <span className="is-up"><i />{mapCopy.up} <b>{rising}</b></span>
            <span className="is-flat"><i />{mapCopy.flat} <b>{flat}</b></span>
            <span className="is-down"><i />{mapCopy.down} <b>{falling}</b></span>
            {unavailable > 0 && <span className="is-missing"><i />{mapCopy.noData} <b>{unavailable}</b></span>}
          </div>
        </div>

        <div className="heatmap-legend">
          <div className="heatmap-legend-head">
            <span>{mapCopy.scale}</span>
            <span className="heatmap-area-note" aria-label={`${mapCopy.area}: ${areaTitle}`}>
              <small>{mapCopy.area}</small>
              <b>{matrixMode || areaMode==="equal"?"=":areaMode==="movement"?"|%|":"UZS"}</b>
              <span>{areaTitle}</span>
            </span>
          </div>
          <div className="heatmap-legend-labels">
            {LEGEND_STOPS.map(({ label, pct }) => <span key={label}
              style={{ backgroundColor: heatmapColor(pct, fullScale) }}>{label}</span>)}
          </div>
        </div>
      </div>

    </HeatmapLayout>
  );
}

function HeatmapLayout({lang, viewControl, sizeControl, filters, controls, children}) {
  const title = lang === 'ru' ? 'Фильтры карты' : lang === 'uz' ? 'Xarita filtrlari' : 'Map filters';
  const closePanel = element => {
    const panel = element.closest('.heatmap-sidebar-panel');
    if (panel) {
      panel.open = false;
      panel.querySelector(':scope > summary')?.focus();
    }
  };
  return <div className="heatmap-layout">
    <ResponsiveDisclosure className="heatmap-sidebar-panel" mediaQuery="(max-width: 980px)" label={<>
      <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="M3 5h14M3 10h14M3 15h14"/><path d="M7 3v4M13 8v4M8 13v4"/></svg>
      <span>{title}</span>
      <svg className="heatmap-sidebar-chevron" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="m4 6 4 4 4-4"/></svg>
    </>}>
    <aside className="heatmap-sidebar" aria-label={title}>
      {viewControl && <div className="heatmap-view-control">
        <span className="heatmap-sidebar-label">{lang === 'ru' ? 'Вид' : lang === 'uz' ? 'Ko‘rinish' : 'View as'}</span>
        {viewControl}
      </div>}
      {sizeControl}
      {filters && <div className="heatmap-map-filters">
        <span className="heatmap-sidebar-label">{lang === 'ru' ? 'Фильтры карты' : lang === 'uz' ? 'Xarita filtrlari' : 'Map filter'}</span>
        {filters}
      </div>}
      {controls}
    </aside>
    <button type="button" className="heatmap-sidebar-apply" onClick={event => closePanel(event.currentTarget)}>
      {lang === 'ru' ? 'Показать карту' : lang === 'uz' ? 'Xaritani ko‘rsatish' : 'Show map'}
    </button>
    </ResponsiveDisclosure>
    <div className="heatmap-wrap">{children}</div>
  </div>;
}

export { MarketHeatmap };
