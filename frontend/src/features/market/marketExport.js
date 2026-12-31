import {TECHNICAL_KEYS, TECHNICAL_PERCENT, isTechnical, technicalValue} from './technicalColumns.js';
import { roundedDisplayValue } from "../../lib/format.js";
import { csvText, saveCsv } from "../../lib/csv.js";
import { changePeriodLabel } from "../../shared/marketPeriods.jsx";
import { avgSharePrice, avgTradeValue, marketDisplayPrice, marketRangePrice } from "../../shared/marketModel.jsx";
import { mt } from "../../shared/marketCopy.jsx";
import { marketRowDay, topLineField } from "../../lib/valuation.js";
import { dealsTime, largestTrade, marketVolumeShare, rangeTime } from "../../lib/marketVolume.js";
import { calculationLine } from "../../lib/metricCalculation.js";
import { balanceStands, exportedMultiple } from "../../lib/metricMarks.js";
import { multipleNote } from "../../shared/multipleNote.js";
import { ratioCalculationDescription, ratioCalculationLabel, ratioNote } from "./ratioCalculation.js";
// The columns that rest on a calculation, by the names the server gives the figures.
const MULTIPLES = { pe: "pe", pb: "pb", ps: "ps", bvps: "bvps", roe: "roe", roa: "roa", netMargin: "net_margin", eqAssets: "equity_assets" };
const COEFFICIENTS = { currentRatio: "current_ratio", quickRatio: "quick_ratio", debtAssets: "debt_ratio",
  assetTurnover: "total_asset_turnover", roce: "return_to_capital_employed" };
// Lines of a balance the site may refuse, with the figure that says so.
const ON_BALANCE = { finCash: "equity_assets", finLiab: "equity_assets" };
export function createMarketExport({
  lang,
  type,
  activeSector,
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
  technical = {}
}) {
  const trusted = balanceStands(multipleOf);
  const exportCsv = () => {
    // Rounded the way the screen rounds: a report states a figure, it does not dump a float.
    const round = (v, digits) => Number.isFinite(v) ? Number(v.toFixed(digits)) : "";
    const money = v => Number.isFinite(v) ? roundedDisplayValue(v) : "";
    const filters = [mt(lang, type === "stock" ? "stocks" : type === "bond" ? "bonds" : type === "preferred" ? "preferredStocks" : type === "ordinary" ? "ordinaryStocks" : "all"),
    // The file states the filters that ACTUALLY shaped it — a suspended sector
    // named in the header would describe a selection the rows never went through.
    activeSector || "", favOnly ? mt(lang, "csvFav") : "",
    // The export states its filters, and «только неактивные» changes what the
    // whole file IS — a sheet of eleven dormant listings that looks like the
    // board would be read as the board.
    inactiveOnly ? lang === "en" ? "inactive only" : lang === "uz" ? "faqat faol emas" : "только неактивные" : "", String(query || "").trim() ? `${mt(lang, "csvSearch")}: ${String(query).trim()}` : ""].filter(Boolean).join(" · ");
    // `last_trade_date` arrives as DD.MM.YYYY from the live feed and YYYY-MM-DD from the
    // listings registry. Normalise both through marketRowDay so one column holds one format.
    const day = d => /^\d{8}$/.test(d || "") ? `${d.slice(6)}.${d.slice(4, 6)}.${d.slice(0, 4)}` : "";
    const session = day(stats.boardDay);

    // Two columns, so the block reads as label/value in a spreadsheet rather than as text
    // spilled across the sheet. A blank row separates it from the table proper.
    const lines = [[mt(lang, "csvTitle"), ""],
    // Stamped DD.MM.YYYY like every other date in the file. Deliberately not the browser
    // locale's own format: on en-US that prints 7/29/2026 next to a 29.07.2026 trade-date
    // column, and one report should not carry two date conventions.
    [mt(lang, "csvGenerated"), (() => {
      const d = new Date();
      const pad = n => String(n).padStart(2, "0");
      return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    })()],
    // Over a window there is no ONE session to stamp — `stats.boardDay` is
    // null by design — and a «Торговая сессия» row with nothing after it reads
    // as a missing value rather than as a period export. The period line below
    // takes its place.
    ...(session ? [[mt(lang, "csvSession"), session]] : []),
    // Which PERIOD the volume columns describe. Without it the file is a set
    // of numbers that look like a session and are a year — the one thing a
    // spreadsheet, unlike the screen, carries no control to reveal.
    ...(windowed ? [[mt(lang, "csvPeriod"), changePeriodLabel(changePeriod, lang, "label")], [mt(lang, "csvPeriodNote"), ""]] : []), [mt(lang, "csvFilter"), filters],
    // The file is the table as it stands on screen, so the row ORDER is part of
    // what is being exported — state it rather than let the reader guess.
    [mt(lang, "csvSort"), sortKeys.length ? sortKeys.map(({
      key,
      dir
    }) => `${SORT_LABEL_OF[key] || key} ${dir === "asc" ? "↑" : "↓"}`).join(" → ") : mt(lang, windowed ? "csvSortPeriod" : "csvSortDefault")], [mt(lang, "csvRows"), visibleRows.length], [mt(lang, "csvMoneyNote"), ""], [mt(lang, "csvSources"), ""], []];
    // The file carries exactly the columns the board shows, in the board's order
    // (frozen ones first): ticker and company, which cannot be hidden, then every
    // column the reader left switched on. A column switched off on screen is
    // absent from the file too.
    const EXPORT_OF = {
      ...Object.fromEntries(TECHNICAL_KEYS.map(key => [key, row => round(technicalValue(technical, row.ticker, key), key === "dayVolume" ? 0 : 2)])),
      last: row => round(marketDisplayPrice(row), 2),
      change: row => changePeriod === "1d" ? round(row.changePercent, 2) : round(changeOver(row.ticker, changePeriod)?.pct, 2),
      change1w: row => round(changeOver(row.ticker, "1w")?.pct, 2),
      change1m: row => round(changeOver(row.ticker, "1m")?.pct, 2),
      nominal: row => round(parOf(row), 2),
      priceToPar: row => round(priceToPar(row), 2),
      open: row => round(marketRangePrice(row, "openPrice"), 2),
      high: row => round(marketRangePrice(row, "highPrice"), 2),
      low: row => round(marketRangePrice(row, "lowPrice"), 2),
      volume: row => money(row.stockVolume),
      volQty: row => row.stockQuantity,
      avgShare: row => round(Number.isFinite(row.avgPrice) ? row.avgPrice : avgSharePrice(row), 2),
      avgTrade: row => money(avgTradeValue(row)),
      bigTrade: row => money(largestTrade(row)?.value),
      volShare: row => round(marketVolumeShare(row, stats), 2),
      finRevenue: row => {
        const fin = finOf(row.ticker);
        return money(fin?.[topLineField(fin)]);
      },
      finGross: row => money(finOf(row.ticker)?.gross_profit),
      finCash: row => trusted(row) ? money(finOf(row.ticker)?.cash) : "",
      finLiab: row => trusted(row) ? money(finOf(row.ticker)?.total_liabilities) : "",
      finNet: row => money(finOf(row.ticker)?.net_income),
      finOperating: row => money(finOf(row.ticker)?.operating_income),
      mktCap: row => money(mktCapOf(row)),
      pe: row => round(exportedMultiple(multipleOf(row, "pe")), 2),
      pb: row => round(exportedMultiple(multipleOf(row, "pb")), 2),
      ps: row => round(exportedMultiple(multipleOf(row, "ps")), 2),
      bvps: row => round(exportedMultiple(multipleOf(row, "bvps")), 2),
      roe: row => round(exportedMultiple(multipleOf(row, "roe")), 2),
      roa: row => round(exportedMultiple(multipleOf(row, "roa")), 2),
      netMargin: row => round(exportedMultiple(multipleOf(row, "net_margin")), 2),
      eqAssets: row => round(multipleOf(row, "equity_assets").value, 2),
      currentRatio: row => round(ratioOf(row.ticker)?.current_ratio, 2),
      quickRatio: row => round(ratioOf(row.ticker)?.quick_ratio, 2),
      debtAssets: row => round(ratioOf(row.ticker)?.debt_ratio, 1),
      assetTurnover: row => round(ratioOf(row.ticker)?.total_asset_turnover, 2),
      roce: row => round(ratioOf(row.ticker)?.return_to_capital_employed, 2),
      date: row => day(marketRowDay(row)),
      source: row => row.url || ""
    };
    // The screen prints «%» inside the cell; a spreadsheet cell holds the bare number,
    // so the unit moves to the heading.
    const PCT_COLS = new Set([...TECHNICAL_PERCENT, "change", "change1w", "change1m", "volShare", "roe", "roa", "netMargin", "eqAssets", "debtAssets"]);
    const cols = visibleOrder.filter(k => EXPORT_OF[k]);
    const includeTechnicalDate = cols.some(isTechnical);
    const label = k => LABEL_OF[k] || k;
    if (cols.includes("finRevenue") && visibleRows.some(row => topLineField(finOf(row.ticker)) !== "revenue")) {
      lines.push([label("finRevenue"), mt(lang, "bankTotalIncomeTitle")]);
    }
    // What the cell says beside or instead of a figure («Старый отчёт», «Убыток»): a column of
    // numbers alone would pass a two-year-old ratio off as today's. It stands in the row itself,
    // with the calculation, so that sorting or copying a part of the sheet cannot part them.
    const explained = cols.some(col => MULTIPLES[col] || COEFFICIENTS[col]);
    const notesOf = row => {
      const said = new Map();
      for (const col of cols) {
        const ratio = COEFFICIENTS[col], field = MULTIPLES[col] || (!trusted(row) && ON_BALANCE[col]);
        const words = ratio ? ratioNote(ratio, ratioOf(row.ticker)?.[ratio], ratioOf(row.ticker)?.calculations?.[ratio], finOf(row.ticker)?.org_type, lang)
          : field ? multipleNote(row, field, multipleOf(row, field), multiplesOf(row)?.market_cap_issuer, lang) : "";
        if (words) said.set(words, [...(said.get(words) || []), label(col)]);
      }
      return [...said].map(([words, names]) => [names.join(", "), words]);
    };
    const calculationsOf = row => cols.map(col => {
      if (MULTIPLES[col]) return calculationLine(MULTIPLES[col], multipleOf(row, MULTIPLES[col]), lang);
      const field = COEFFICIENTS[col], ratio = field && ratioOf(row.ticker);
      if (!Number.isFinite(ratio?.[field])) return null;
      const words = ratioCalculationDescription(field, ratio.calculations?.[field], lang);
      return words && `${ratioCalculationLabel(field, lang)}: ${words}`;
    }).filter(Boolean).join(" | ");
    if (!explained) for (const row of visibleRows) for (const [names, words] of notesOf(row)) lines.push([`${row.ticker} · ${names}`, words]);
    // During the session these columns may stand behind the turnover beside them.
    const READ_AT = { open: rangeTime, high: rangeTime, low: rangeTime, avgTrade: dealsTime, bigTrade: dealsTime };
    const dealCols = cols.filter(k => READ_AT[k] && visibleRows.some(READ_AT[k]));
    const read = [...new Set(dealCols.flatMap(k => visibleRows.map(READ_AT[k])).filter(Boolean))].sort();
    if (read.length) lines.push([dealCols.map(label).join(", "),
      mt(lang, "csvDealsNote").replace("{time}", read.length > 1 ? `${read[0]}–${read.at(-1)}` : read[0])]);
    const header = [mt(lang, "ticker"), mt(lang, "company"), ...cols.map(k => PCT_COLS.has(k) && !label(k).includes("%") ? `${label(k)}, %` : label(k))];
    if (includeTechnicalDate) header.push(mt(lang, "csvTechnicalDate"));
    if (explained) header.push(mt(lang, "csvNote"), mt(lang, "csvCalculation"));
    lines.push(header);
    for (const row of visibleRows) {
      const values = [row.ticker, row.name || smap[row.ticker]?.name || "", ...cols.map(k => EXPORT_OF[k](row))];
      if (includeTechnicalDate) values.push(day(technical[row.ticker]?.as_of?.replaceAll("-", "")));
      if (explained) values.push(notesOf(row).map(([names, words]) => `${names}: ${words}`).join(" | "), calculationsOf(row));
      lines.push(values);
    }

    saveCsv(`uzstock_${type || "all"}_${windowed ? changePeriod : (stats.boardDay || "").slice(0, 8) || "latest"}`, csvText(lines, lang));
  };
  return {
    exportCsv
  };
}
