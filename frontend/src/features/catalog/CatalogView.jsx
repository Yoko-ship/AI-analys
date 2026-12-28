import { matchesSecurity } from "../../lib/nameSearch.js";
import { issuerDisplayName } from "../../lib/issuerDisplayName.js";
import { dataFetch as fetch } from "../../session/dataFetch.js";
import { safeHref } from "../../lib/safeHref.js";
import { apiErrorMessage, readApiResponse, unavailableMessage } from "../../lib/httpErrors.js";
import { roundedDisplayValue } from "../../lib/format.js";
import React, { useEffect, useState } from "react";
import { formatCatalogDate } from "../../shared/format.jsx";
import { TEXTS, clg, normalizeLanguage } from "../../shared/i18n.jsx";
import { TermInfo } from "../../shared/TermInfo.jsx";
import { STORAGE_KEY } from "../../shared/sessionKeys.jsx";
import { orderSectors } from "../../lib/sectors.js";
import { sectorLabel } from "../../shared/marketCopy.jsx";
import { SectionCard, StructuredReportBlocks, getSectionTitle } from "../../shared/ReportDocument.jsx";
import { plural } from "../../lib/plural.js";
import { uzbekDay } from "../../lib/dayMonth.js";
import { screenUrl } from "../../lib/terminalWorkspace.js";
import { CompanyLogo } from "../../shared/CompanyLogo.jsx";
import { reportScreenLoad } from "../../lib/terminalJournal.js";
import { CatalogTools, offered, useCatalogFunctions } from "../../lib/siteSwitches.js";
import { functionLabel, parseCommand, isEmptyCommand } from "../../lib/terminalCommands.js";
import { IssuerFinancials, FinancialColumns, InvestorView } from "../company/index.js";
import { CommandBar } from "./terminal/CommandBar.jsx";
import { FunctionTabs, HelpPanel, LastPanel, NewsScreen, QualityScreen } from "./terminal/TerminalPanels.jsx";
import { useTerminal } from "./terminal/useTerminal.js";
import { MarketScreen, PanelWorkspace, DividendsScreen, AnalyticsScreen, Reconciliation, PeersScreen, ContextControls } from "./terminal/Workspace.jsx";
import { useTableExports, words } from "../../shared/TerminalTables.jsx";
import { TerminalValuation } from "../../shared/TerminalValuation.jsx";
import "./terminal/catalogTerminal.css";
import "./catalogShell.css";
import { StatementOverview } from "./terminal/StatementOverview.jsx";
import { TerminalAdmin } from "../../admin/TerminalAdmin.jsx";
import { CatalogDataProvider, useCatalogRequests } from '../../shared/CatalogData.jsx';
import { CatalogIssuerList } from './CatalogIssuerList.jsx';
import { pageData } from '../../lib/pageData.js';
import { RowSkeleton } from '../../shared/PageSkeleton.jsx';
import { IssuerPage } from './issuer/IssuerPage.jsx';
import { periodShort } from '../../lib/metricMarks.js';

const ISSUERS = "/api/catalog/companies";
const STATUS = "/api/catalog/status";

// The terminal's PL, BS and RAT are sections of the one Финансы view.
const FINANCIAL_SECTIONS = { PL: "income", BS: "balance" };
const SECTION_FUNCTIONS = { income: "PL", balance: "BS", ratios: "RAT" };
const normalizeSearch = value => String(value || "").trim().replace(/\s+/g, " ").toLowerCase();
const validValuationRows = data => data?.ok === true && Array.isArray(data.rows);

// ---------------------------------------------------------------------------
// CatalogView helpers
// ---------------------------------------------------------------------------

const CATALOG_TERMINAL_TEXT = {
  ru: {
    eyebrow: "Раскрытие и финансовая отчётность",
    heading: "Каталог эмитентов",
    allSectors: "Все отрасли",
    allForms: "Все типы отчётов",
    allYears: "Все годы",
    results: "Результаты",
    totals: (companies, reports, updated) => [`${count(companies, "ru")} ${plural(companies, "эмитент", "эмитента", "эмитентов")}`,
      `${count(reports, "ru")} ${plural(reports, "отчёт", "отчёта", "отчётов")}`, updated && `обновлено ${updated}`].filter(Boolean).join(" · "),
    allReports: "Все отчёты",
    auditShort: "Аудит",
    moreFilters: "Ещё фильтры",
    sector: "Отрасль",
    reportType: "Тип отчёта",
    year: "Год",
    issuer: "Эмитент",
    undervaluedOnly: "Только недооценённые",
    tools: "Инструменты каталога",
    more: "Ещё",
    helpMenu: "Справка и горячие клавиши",
    nobody: "Никого не нашли. Измените фильтр или поиск.",
    issuers: "Эмитенты",
    reports: "Финансовые отчёты",
    scrollReports: "Прокрутите вправо, чтобы увидеть даты, источники и файлы",
    newest: "Сначала новые",
    period: "Период",
    type: "Тип",
    status: "Статус",
    published: "Опубликован",
    source: "Источник",
    file: "Файл",
    available: "Доступен",
    selected: "Выбранный отчёт",
    analyze: "Анализировать отчёт",
    latest: "Последний отчёт",
    tickers: "Тикеры",
    chart: "Динамика цены",
    noChart: "Для этой бумаги пока нет истории торгов",
    noFilteredReports: "По выбранным фильтрам отчётов нет",
    annualDetail: "12 месяцев",
    quarterDetail: (q) => `${q * 3} месяцев`,
    publicationPeriod: "По дате публикации",
    fileNamePeriod: "Год из имени файла",
  },
  en: {
    eyebrow: "Disclosures and financial reporting",
    heading: "Issuer catalog",
    allSectors: "All sectors",
    allForms: "All report types",
    allYears: "All years",
    results: "Results",
    totals: (companies, reports, updated) => [`${count(companies, "en")} ${companies === 1 ? "issuer" : "issuers"}`,
      `${count(reports, "en")} ${reports === 1 ? "report" : "reports"}`, updated && `updated ${updated}`].filter(Boolean).join(" · "),
    allReports: "All reports",
    auditShort: "Audit",
    moreFilters: "More filters",
    sector: "Sector",
    reportType: "Report type",
    year: "Year",
    issuer: "Issuer",
    undervaluedOnly: "Undervalued only",
    tools: "Catalogue tools",
    more: "More",
    helpMenu: "Help and keyboard shortcuts",
    nobody: "Nothing found. Change the filter or the search.",
    issuers: "Issuers",
    reports: "Financial reports",
    scrollReports: "Scroll right to see dates, sources and files",
    newest: "Newest first",
    period: "Period",
    type: "Type",
    status: "Status",
    published: "Published",
    source: "Source",
    file: "File",
    available: "Available",
    selected: "Selected report",
    analyze: "Analyze report",
    latest: "Latest report",
    tickers: "Tickers",
    chart: "Price history",
    noChart: "No trading history is available for this security yet",
    noFilteredReports: "No reports match the selected filters",
    annualDetail: "12 months",
    quarterDetail: (q) => `${q * 3} months`,
    publicationPeriod: "Based on publication date",
    fileNamePeriod: "Year from the file name",
  },
  uz: {
    eyebrow: "Oshkorotlar va moliyaviy hisobotlar",
    heading: "Emitentlar katalogi",
    allSectors: "Barcha tarmoqlar",
    allForms: "Barcha hisobot turlari",
    allYears: "Barcha yillar",
    results: "Natijalar",
    totals: (companies, reports, updated) => [`${count(companies, "uz")} emitent`, `${count(reports, "uz")} hisobot`,
      updated && `yangilangan: ${updated}`].filter(Boolean).join(" · "),
    allReports: "Barcha hisobotlar",
    auditShort: "Audit",
    moreFilters: "Qo‘shimcha filtrlar",
    sector: "Tarmoq",
    reportType: "Hisobot turi",
    year: "Yil",
    issuer: "Emitent",
    undervaluedOnly: "Faqat past baholanganlar",
    tools: "Katalog vositalari",
    more: "Yana",
    helpMenu: "Yordam va tezkor tugmalar",
    nobody: "Hech narsa topilmadi. Filtr yoki qidiruvni o‘zgartiring.",
    issuers: "Emitentlar",
    reports: "Moliyaviy hisobotlar",
    scrollReports: "Sanalar, manbalar va fayllarni ko‘rish uchun o‘ngga suring",
    newest: "Yangilari avval",
    period: "Davr",
    type: "Turi",
    status: "Holati",
    published: "E'lon qilingan",
    source: "Manba",
    file: "Fayl",
    available: "Mavjud",
    selected: "Tanlangan hisobot",
    analyze: "Hisobotni tahlil qilish",
    latest: "So'nggi hisobot",
    tickers: "Tikerlar",
    chart: "Narx dinamikasi",
    noChart: "Bu qimmatli qog'oz uchun savdo tarixi hali mavjud emas",
    noFilteredReports: "Tanlangan filtrlarga mos hisobot yo'q",
    annualDetail: "12 oy",
    quarterDetail: (q) => `${q * 3} oy`,
    publicationPeriod: "E’lon sanasi asosida",
    fileNamePeriod: "Yil fayl nomidan",
  },
};

function count(value, language) {
  return new Intl.NumberFormat(language === "en" ? "en-US" : "ru-RU").format(Number(value) || 0);
}

// «15 дек., 14:41» — the day and the time of the last sync, on Tashkent time.
function syncStamp(value, language) {
  const date = value ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) return "";
  const part = (locale, options) => new Intl.DateTimeFormat(locale, { ...options, timeZone: "Asia/Tashkent" }).format(date);
  const time = part("ru-RU", { hour: "2-digit", minute: "2-digit" });
  if (language === "uz") return `${uzbekDay(part("en-CA", {}), { day: true, month: "short" })}, ${time}`;
  return `${part(language === "en" ? "en-GB" : "ru-RU", { day: "numeric", month: "short" })}, ${time}`;
}

function catalogTerminalText(language, key, ...args) {
  const value = (CATALOG_TERMINAL_TEXT[language] || CATALOG_TERMINAL_TEXT.ru)[key];
  return typeof value === "function" ? value(...args) : value;
}

function catalogReportRows(index) {
  if (!index?.availability) return [];
  const rows = [];
  const formOrder = { NSBU: 0, MSFO: 1, Audition: 2 };
  Object.entries(index.availability).forEach(([reportForm, buckets]) => {
    ["annual", "quarter"].forEach((periodType) => {
      (buckets?.[periodType] || []).forEach((report) => {
        if (!report?.year) return;
        rows.push({ ...report, form: reportForm, periodType });
      });
    });
  });
  return rows.sort((a, b) => {
    if (b.year !== a.year) return b.year - a.year;
    const aRank = a.periodType === "annual" ? 4 : Number(a.quarter || 0);
    const bRank = b.periodType === "annual" ? 4 : Number(b.quarter || 0);
    if (bRank !== aRank) return bRank - aRank;
    return (formOrder[a.form] ?? 9) - (formOrder[b.form] ?? 9);
  });
}

function catalogReportKey(report) {
  return report ? `${report.form}:${report.year}:${report.quarter || 0}` : "";
}

// The catalog tables label their rows with the filing's own field names; the
// glossary keys them by term. One map, used by both tables.
const FIN_TERM_OF = {
  revenue: "finRevenue",
  net_income: "finNet",
  total_assets: "totalAssets",
  equity: "equity",
  total_liabilities: "finLiab",
};

function CatalogRatioTable({ result, language }) {
  const lang = language;
  const metrics = result.metrics || {};
  const prevMetrics = result.prev_metrics || {};
  const vals = result.source_values || {};
  const labelMap = (TEXTS[lang] || TEXTS.ru).catalog.ratioLabels;
  const valLabels = (TEXTS[lang] || TEXTS.ru).catalog.dynamicsLabels;
  const fmt = (v) => (v === null || v === undefined ? clg(lang, "noValue") : `${Number(v).toFixed(1)}%`);
  const fmtDE = (v) => (v === null || v === undefined ? clg(lang, "noValue") : Number(v).toFixed(2));
  const fmtRaw = (v) => {
    if (v === null || v === undefined) return clg(lang, "noValue");
    return new Intl.NumberFormat(lang === "en" ? "en-US" : "ru-RU", { notation: "compact", maximumFractionDigits: 1 }).format(v);
  };

  // Returns over a part-year are stated per year by the server; say so on
  // the card instead of printing a half-year ROE beside an annual one.
  const ANNUALIZED_KEYS = ["ROA", "ROE", "nav_return", "expense_ratio"];
  // Counted over the twelve months to the report's end (server/catalog/analysis.py TWELVE_METRICS).
  const TWELVE_KEYS = [...ANNUALIZED_KEYS, "net_margin", "cost_to_income", "cost_of_risk"];
  const renderCard = (k, v) => {
    const prev = prevMetrics[k];
    const hasDelta = prev !== null && prev !== undefined && v !== null && v !== undefined;
    const delta = hasDelta ? (Number(v) - Number(prev)).toFixed(1) : null;
    const up = delta !== null && Number(delta) > 0;
    const down = delta !== null && Number(delta) < 0;
    const sectorVal = result.sector_avg?.[k];
    return (
      <div key={k} className="catalog-ratio-card">
        <span className="ratio-name">{labelMap[k] || k}</span>
        <strong className="ratio-value">{k === "debt_to_equity" ? fmtDE(v) : fmt(v)}</strong>
        {result.annualized && ANNUALIZED_KEYS.includes(k) && v !== null && v !== undefined && (
          <span className="ratio-delta-label">{clg(lang, "annualized")}</span>
        )}
        {result.twelve && TWELVE_KEYS.includes(k) && v !== null && v !== undefined && (
          <span className="ratio-delta-label">{periodShort(result.twelve, lang)}</span>
        )}
        {delta !== null && (
          <div className={`ratio-delta ${up ? "pos" : down ? "neg" : "neutral"}`}>
            {up ? "↑" : down ? "↓" : "→"} {up ? "+" : ""}{delta}{k !== "debt_to_equity" ? "%" : ""}
            <span className="ratio-delta-label"> vs {result.prev_year}</span>
          </div>
        )}
        {sectorVal !== undefined && sectorVal !== null && (
          <div className="ratio-sector-avg" title={clg(lang, "sectorMedian")}>
            {clg(lang, "sectorMedian")}: {k === "debt_to_equity" ? fmtDE(sectorVal) : fmt(sectorVal)}
            {result.sector_avg?.n ? <span className="ratio-delta-label"> ({result.sector_avg.n})</span> : null}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="catalog-result-body">
      <div className="catalog-ratio-grid">
        {Object.entries(metrics)
          .filter(([, v]) => result.data_source !== "verified_cache" || (v !== null && v !== undefined))
          .map(([k, v]) => renderCard(k, v))}
      </div>
      <table className="catalog-source-table">
        <tbody>
          {Object.entries(vals).filter(([, v]) => v !== null).map(([k, v]) => (
            <tr key={k}><td>{valLabels[k] || k}<TermInfo termId={FIN_TERM_OF[k]} lang={lang} label={valLabels[k]} /></td><td className="num">{fmtRaw(v)}</td></tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function CatalogDynamicsTable({ result, language }) {
  const years = result.years || [];
  const series = result.series || {};
  const quarterly = result.quarterly || [];
  const labels = (TEXTS[language] || TEXTS.ru).catalog.dynamicsLabels;
  // The server picks the rows: a fund leads with its total income, not a
  // revenue line that is nought every year.
  const metricKeys = Object.keys(series).length ? Object.keys(series) : Object.keys(labels);
  const seasonLabel = (labels[result.seasonality?.metric] || labels.revenue).toLowerCase();
  const fmtN = (v) => {
    if (v === null || v === undefined) return "—";
    return new Intl.NumberFormat(language === "en" ? "en-US" : "ru-RU", { notation: "compact", maximumFractionDigits: 1 }).format(v);
  };
  if (!years.length && !quarterly.length) return <p className="muted">{clg(language, "noReports")}</p>;
  return (
    <div className="catalog-result-body">
      {years.length > 0 && (
        <div className="catalog-table-wrap">
          <table className="market-table">
            <thead>
              <tr>
                <th>{language === "ru" ? "Показатель" : language === "uz" ? "Ko'rsatkich" : "Metric"}</th>
                {years.map((y) => <th key={y} className="num">{y}</th>)}
              </tr>
            </thead>
            <tbody>
              {Object.entries(series).map(([key, vals]) => (
                <tr key={key}>
                  <td>{labels[key] || key}</td>
                  {vals.map((v, i) => <td key={i} className="num">{fmtN(v)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {quarterly.length > 0 && (
        <div style={{ marginTop: 20 }}>
          <div className="panel-label" style={{ marginBottom: 8 }}>
            {language === "ru" ? "Поквартальная динамика" : language === "uz" ? "Choraklik dinamika" : "Quarterly dynamics"}
          </div>
          <div className="catalog-table-wrap">
            <table className="market-table">
              <thead>
                <tr>
                  <th>{language === "ru" ? "Период" : "Period"}</th>
                  {metricKeys.map((m) => <th key={m} className="num">{labels[m] || m}</th>)}
                </tr>
              </thead>
              <tbody>
                {quarterly.map((row) => (
                  <tr key={row.label}>
                    <td>{row.label}</td>
                    {metricKeys.map((m) => <td key={m} className="num">{fmtN(row[m])}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {result.seasonality && (
        <div style={{ marginTop: 20 }}>
          <div className="panel-label" style={{ marginBottom: 8 }}>
            {language === "ru" ? `Сезонность (${seasonLabel} по кварталам)` : language === "uz" ? `Mavsumiylik (choraklar bo'yicha ${seasonLabel})` : `Seasonality (${seasonLabel} by quarter)`}
          </div>
          {result.seasonality.insufficient ? (
            <p className="muted">
              {language === "ru"
                ? "Недостаточно данных для сезонного анализа (требуется ≥3 лет истории)."
                : language === "uz"
                ? "Mavsumiy tahlil uchun ma'lumot yetarli emas (≥3 yil tarix kerak)."
                : "Insufficient data for seasonal analysis (≥3 years of history required)."}
            </p>
          ) : (
            <div className="catalog-table-wrap">
              <table className="market-table">
                <thead>
                  <tr>{[1, 2, 3, 4].map((q) => <th key={q} className="num">Q{q}</th>)}</tr>
                </thead>
                <tbody>
                  <tr>{[1, 2, 3, 4].map((q) => <td key={q} className="num">{fmtN(result.seasonality.quarter_avg?.[q])}</td>)}</tr>
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function CatalogCompareTable({ result, language }) {
  const p1 = result.period1 || {};
  const p2 = result.period2 || {};
  const m1 = p1.metrics || {};
  const m2 = p2.metrics || {};
  const v1 = p1.source_values || {};
  const v2 = p2.source_values || {};
  const ratioLabels = (TEXTS[language] || TEXTS.ru).catalog.ratioLabels;
  const valLabels = (TEXTS[language] || TEXTS.ru).catalog.dynamicsLabels;
  const periodLabel = (p) => p.quarter > 0 ? `Q${p.quarter} ${p.year}` : `${p.year}`;
  const fmt = (v, isPercent = true) => (v === null || v === undefined ? "—" : isPercent ? `${v}%` : String(v));
  const fmtN = (v) => {
    if (v === null || v === undefined) return "—";
    return new Intl.NumberFormat(language === "en" ? "en-US" : "ru-RU", { notation: "compact", maximumFractionDigits: 1 }).format(v);
  };
  const diff = (a, b) => {
    if (a === null || b === null || a === undefined || b === undefined) return null;
    return roundedDisplayValue(a - b, 2);
  };
  const valueKeys = Object.keys({ ...v1, ...v2 }).filter((key) => (
    result.data_source !== "verified_cache"
    || v1[key] !== null && v1[key] !== undefined
    || v2[key] !== null && v2[key] !== undefined
  ));
  const metricKeys = result.data_source === "verified_cache"
    ? Object.keys({ ...m1, ...m2 }).filter((key) => (
      m1[key] !== null && m1[key] !== undefined
      || m2[key] !== null && m2[key] !== undefined
    ))
    : Object.keys(ratioLabels);
  return (
    <div className="catalog-result-body">
      <div className="catalog-table-wrap">
        <table className="market-table">
          <thead>
            <tr>
              <th>{language === "ru" ? "Показатель" : "Metric"}</th>
              <th className="num">{periodLabel(p1)}</th>
              <th className="num">{periodLabel(p2)}</th>
              <th className="num">{language === "ru" ? "Изменение" : "Change"}</th>
            </tr>
          </thead>
          <tbody>
            {valueKeys.map((k) => (
              <tr key={k}>
                <td>{valLabels[k] || k}<TermInfo termId={FIN_TERM_OF[k]} lang={normalizeLanguage(language)} label={valLabels[k]} /></td>
                <td className="num">{fmtN(v1[k])}</td>
                <td className="num">{fmtN(v2[k])}</td>
                <td className={`num ${diff(v1[k], v2[k]) > 0 ? "tone-good" : diff(v1[k], v2[k]) < 0 ? "tone-danger" : ""}`}>
                  {diff(v1[k], v2[k]) !== null ? fmtN(diff(v1[k], v2[k])) : "—"}
                </td>
              </tr>
            ))}
            {metricKeys.map((k) => (
              <tr key={`r-${k}`}>
                <td>{ratioLabels[k]}</td>
                <td className="num">{fmt(m1[k], k !== "debt_to_equity")}</td>
                <td className="num">{fmt(m2[k], k !== "debt_to_equity")}</td>
                <td className={`num ${diff(m1[k], m2[k]) > 0 ? "tone-good" : diff(m1[k], m2[k]) < 0 ? "tone-danger" : ""}`}>
                  {diff(m1[k], m2[k]) !== null ? `${diff(m1[k], m2[k])}${k !== "debt_to_equity" ? "%" : ""}` : "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

const MONEY_SCALES = [[1e12, ["трлн сум", "trln so‘m", "trn UZS"]], [1e9, ["млрд сум", "mlrd so‘m", "bn UZS"]], [1e6, ["млн сум", "mln so‘m", "mn UZS"]]];

/** Two companies of one kind side by side, on every line the server found for them. */
function CatalogPeerTable({ result, language }) {
  const say = (names) => words(language, ...names);
  const groups = [];
  for (const row of result.comparison.rows) {
    if (groups.at(-1)?.key !== row.group) groups.push({ key: row.group, label: row.group_label, rows: [] });
    groups.at(-1).rows.push(row);
  }
  const number = (value, digits) => new Intl.NumberFormat(language === "en" ? "en-US" : "ru-RU", { maximumFractionDigits: digits })
    .format(value).replace("-", "−");
  // Amounts come in thousand UZS. Both cells of a row share one unit, the one
  // that suits the smaller amount, so neither is rounded away to nought.
  const scaleOf = (row) => {
    const amounts = [row.left, row.right].filter(Boolean).map((value) => Math.abs(value) * 1000);
    const least = amounts.length ? Math.min(...amounts) : 0;
    return MONEY_SCALES.find(([size]) => least >= size) || MONEY_SCALES.at(-1);
  };
  const cell = (row, value) => {
    if (value === null || value === undefined) return "—";
    if (row.unit === "money") {
      const scaled = value * 1000 / scaleOf(row)[0];
      return number(scaled, Math.abs(scaled) < 10 ? 2 : 1);
    }
    const sign = row.group === "growth" && value > 0 ? "+" : "";
    return `${sign}${number(value, 2)}${row.unit === "multiple" ? "×" : "%"}`;
  };
  const note = (row) => (row.unit === "money" ? say(scaleOf(row)[1]) : row.annualized ? clg(language, "annualized") : periodShort(row.twelve, language));
  return (
    <div className="catalog-table-wrap">
      <table className="market-table catalog-peer-table">
        <thead>
          <tr>
            <th scope="col">{words(language, "Показатель", "Ko‘rsatkich", "Metric")}</th>
            <th scope="col" className="num">{result.company_name || result.ticker}</th>
            <th scope="col" className="num">{result.compare_company_name || result.compare_ticker}</th>
          </tr>
        </thead>
        {groups.map((group) => (
          <tbody key={group.key}>
            <tr className="catalog-peer-group"><th scope="rowgroup" colSpan={3}>{group.label}</th></tr>
            {group.rows.map((row) => (
              <tr key={row.metric} data-metric={row.metric}>
                <td>{row.label}{note(row) && <small>, {note(row)}</small>}</td>
                <td className="num">{cell(row, row.left)}</td>
                <td className="num">{cell(row, row.right)}</td>
              </tr>
            ))}
          </tbody>
        ))}
      </table>
    </div>
  );
}

const CatalogFinancials = React.memo(function CatalogFinancials({ticker, lang, form, scope, func, fromYear, onForm, onScope, go, user, apiFetch}) {
  return <React.Suspense fallback={<div className="catalog-loading">{clg(lang, 'loading')}</div>}>
    <section className="terminal-screen" aria-label={functionLabel(func, lang)}>
      <FinancialColumns statement={func === 'BS' ? 'balance' : 'income'} showIncomeFlow={func === 'PL'} showContextControls={false}
        isAdmin={Boolean(user?.is_admin || user?.admin_role === 'administrator')} apiFetch={apiFetch}
        ticker={ticker} lang={lang} standard={form} scope={scope} fromYear={fromYear}
        onStandardChange={onForm} onScopeChange={onScope}
        onLoad={load => reportScreenLoad({ticker, func, form, ...load})}
        fallback={FINANCIAL_SECTIONS[func] && <>
          <StatementOverview ticker={ticker} form={form} scope={scope} lang={lang} section={FINANCIAL_SECTIONS[func]} fromYear={fromYear}/>
          <IssuerFinancials isAdmin={Boolean(user?.is_admin || user?.admin_role === "administrator")} ticker={ticker} lang={lang} showContextControls={false} standard={form} onStandardChange={onForm}
            scope={scope} onScopeChange={onScope} section={FINANCIAL_SECTIONS[func]} fromYear={fromYear}
            onSectionChange={key => SECTION_FUNCTIONS[key] && go({func:SECTION_FUNCTIONS[key]})}
            onLoad={load => reportScreenLoad({ticker, func, form, ...load})}/>
        </>}/>
    </section>
  </React.Suspense>;
});

/** Alphabetical by the name itself: a leading quote or bracket («Чиланзарский…») does not move it to the top. */
const sortName = c => issuerDisplayName(c, c.ticker || '').replace(/^[^\p{L}\p{N}]+/u, '');

function CatalogView({ tools = false, ...props }) {
  return <CatalogTools.Provider value={tools}><CatalogDataProvider key={props.token} token={props.token}><CatalogScreen {...props}/></CatalogDataProvider></CatalogTools.Provider>;
}

function CatalogScreen({ language, token, addToast, initialStatus, user, theme, onToggleTheme }) {
  const {read, version, invalidate} = useCatalogRequests();
  const lang = normalizeLanguage(language);
  const [status, setStatus] = useState(() => initialStatus || pageData.peek(STATUS) || null);
  const [catalogComps, setCatalogComps] = useState(() => pageData.peek(ISSUERS) || []);
  const [compsLoading, setCompsLoading] = useState(() => !pageData.peek(ISSUERS));
  const [search, setSearch] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRoot = React.useRef(null);
  const [ticker, setTicker] = useState("");
  const [loadedIndex, setLoadedIndex] = useState(null);
  const index = loadedIndex?.ticker === ticker ? loadedIndex.data : null;
  const indexRequest = React.useRef(0);
  const [indexLoading, setIndexLoading] = useState(false);
  const [form, setForm] = useState("NSBU");
  const [year, setYear] = useState("");
  const [quarter, setQuarter] = useState(0);
  const [analysisType, setAnalysisType] = useState("financial");
  // «Разобрать отчёт» on the issuer page picks the report and the analysis and starts it.
  const [autoRun, setAutoRun] = useState(false);
  const [result, setResult] = useState(null);
  const [resultLoading, setResultLoading] = useState(false);
  const [resultError, setResultError] = useState("");
  const [syncing, setSyncing] = useState(false);
  const [sectorFilter, setSectorFilter] = useState("all");
  const [reportFilter, setReportFilter] = useState("all");
  const [yearFilter, setYearFilter] = useState("all");
  const [undervaluedOnly, setUndervaluedOnly] = useState(false);
  const [valuationLoad, setValuationLoad] = useState(null);
  const [valuationAttempt, setValuationAttempt] = useState(0);
  const [reportPage, setReportPage] = useState(0);
  const [peerLoad, setPeerLoad] = useState(null);
  const [comparedWith, setComparedWith] = useState("");
  const analysisRequest = React.useRef(0);
  const terminal = useTerminal({
    companies: catalogComps, ticker, setTicker, lang,
  });
  const {form: valuationForm, scope: valuationScope} = terminal;
  const access = useCatalogFunctions(), {valuation: valuationShown} = access;
  const tools = offered(["EQS", "MON", "PNL"], access);
  const valuationUrl = user?.is_admin && valuationShown && undervaluedOnly && !terminal.market
    ? `/api/admin/terminal/valuations?${new URLSearchParams({form:valuationForm, scope:valuationScope})}`
    : null;
  const valuationKey = valuationUrl ? `${valuationUrl}:${version}:${valuationAttempt}` : null;
  useEffect(() => {
    if (!valuationUrl) return;
    let active = true;
    read(valuationUrl, {validate:validValuationRows}).then(data => {
      if (active) setValuationLoad({key:valuationKey, rows:data.rows});
    }).catch(() => {
      if (active) setValuationLoad({key:valuationKey, error:true});
    });
    return () => { active = false; };
  }, [read, valuationUrl, valuationKey]);
  const valuation = valuationKey && valuationLoad?.key === valuationKey ? valuationLoad : null;
  const undervaluedTickers = React.useMemo(() => new Set(valuation?.rows?.filter(row =>
    row.standard === valuationForm && row.scope === valuationScope
    && /^\d{4}$/.test(row.period) && (yearFilter === 'all' || String(row.period) === String(yearFilter))
    && Number.isFinite(row.price_to_value_pct) && row.price_to_value_pct < 100
  ).map(row => row.ticker)), [valuation, valuationForm, valuationScope, yearFilter]);
  const valuationPending = Boolean(valuationUrl && !valuation?.rows);
  const exportRoot = React.useRef(null);
  useTableExports(exportRoot, {ticker:terminal.market?null:ticker, function:terminal.market || terminal.func, standard:terminal.form, scope:terminal.scope});
  const terminalFunc = React.useRef(terminal.func);
  terminalFunc.current = terminal.func;

  const apiFetch = React.useCallback((path, options = {}) => {
    const stored = localStorage.getItem(STORAGE_KEY) || sessionStorage.getItem(STORAGE_KEY) || "";
    return fetch(path, { ...options, headers: { "Content-Type": "application/json", ...(stored ? { Authorization: `Bearer ${stored}` } : {}), ...(options.headers || {}) } });
  }, []);

  const loadStatus = React.useCallback(async () => {
    const keep = pageData.keeper(STATUS);
    try {
      const res = await apiFetch(STATUS);
      const data = await res.json();
      if (res.ok) { keep(data); setStatus(data); }
    } catch { /* optional */ }
  }, [apiFetch]);

  const loadCatalogComps = React.useCallback(async () => {
    const keep = pageData.keeper(ISSUERS);
    // The list the reader had stays in place while it is read again.
    if (!pageData.peek(ISSUERS)) setCompsLoading(true);
    try {
      const res = await apiFetch(ISSUERS);
      const data = await res.json();
      if (res.ok) { keep(data.companies || []); setCatalogComps(data.companies || []); }
    } catch { /* ignore */ }
    finally { setCompsLoading(false); }
  }, [apiFetch]);

  const loadIndex = React.useCallback(async (t) => {
    const request = ++indexRequest.current;
    setIndexLoading(true);
    setLoadedIndex(null);
    setYear("");
    setQuarter(0);
    setResult(null);
    // The issuer's filings back the SUM and CF screens; a failure or a slow
    // answer goes to the terminal journal.
    const startedAt = performance.now();
    const func = ["SUM", "CF"].includes(terminalFunc.current) ? terminalFunc.current : "SUM";
    try {
      const data = await read(`/api/catalog/index/${encodeURIComponent(t)}`);
      if (indexRequest.current !== request) return;
      setLoadedIndex({ticker:t, data});
      reportScreenLoad({ ticker: t, func, startedAt });
    } catch (err) {
      if (indexRequest.current === request) reportScreenLoad({ ticker: t, func, startedAt, error: err.message, errorId:err.errorId });
    }
    finally { if (indexRequest.current === request) setIndexLoading(false); }
  }, [read]);

  useEffect(() => { loadStatus(); loadCatalogComps(); }, [loadStatus, loadCatalogComps]);
  useEffect(() => {
    if (ticker || !catalogComps.length) return;
    // Open on a useful, data-rich issuer instead of an empty instruction panel.
    const first = catalogComps.slice().sort((a, b) => (b.total_count || 0) - (a.total_count || 0))[0];
    if (first?.ticker) setTicker(first.ticker);
  }, [catalogComps, ticker]);
  useEffect(() => {
    if (ticker) loadIndex(ticker);
    else { setLoadedIndex(null); setYear(''); setQuarter(0); setResult(null); }
    const request = indexRequest.current;
    return () => {indexRequest.current = request + 1;};
  }, [ticker, loadIndex, version]);

  const handleSync = async (specificTicker = null) => {
    if (!token) { addToast(lang === "ru" ? "Войдите для синхронизации" : "Sign in to sync", "error"); return; }
    setSyncing(true);
    try {
      const body = { force: true, ...(specificTicker ? { ticker: specificTicker } : {}) };
      const res = await apiFetch("/api/catalog/sync", { method: "POST", body: JSON.stringify(body) });
      const { data } = await readApiResponse(res);
      if (!res.ok || !data) throw new Error(apiErrorMessage(res, data, lang));
      invalidate();
      await Promise.all([loadStatus(), loadCatalogComps()]);
      if (Array.isArray(data.errors) && data.errors.length) {
        addToast(clg(lang, "syncSourceError"), "error");
      } else {
        addToast(clg(lang, "syncDone"), "success");
      }
    } catch (err) { addToast(err.message, "error"); }
    finally { setSyncing(false); }
  };

  // The issuer page's «Разобрать отчёт» names the report and the analysis. A
  // comparison of periods takes the server's default second period (the year
  // before); a comparison of companies takes the closest peer.
  const handleRunAnalysis = async ({ compareTicker = "" } = {}) => {
    if (!token) { addToast(lang === "ru" ? "Войдите для анализа" : "Sign in to analyze", "error"); return; }
    if (!ticker || !year) return;
    // Another peer can be picked before the last answer is in: only the newest shows.
    const request = ++analysisRequest.current;
    setComparedWith(compareTicker);
    setResultLoading(true);
    setResult(null);
    setResultError("");
    try {
      const body = {
        ticker, year: parseInt(year), quarter, form, analysis_type: analysisType, language: lang,
        ...(analysisType === "multi_company" && compareTicker ? { compare_ticker: compareTicker } : {}),
      };
      const res = await apiFetch("/api/catalog/analyze", { method: "POST", body: JSON.stringify(body) });
      const { data } = await readApiResponse(res);
      if (!res.ok || !data) throw new Error(apiErrorMessage(res, data, lang));
      if (analysisRequest.current === request) setResult(data);
    } catch (err) {
      if (analysisRequest.current === request) setResultError(err instanceof TypeError ? unavailableMessage(0, lang) : err.message);
    }
    finally { if (analysisRequest.current === request) setResultLoading(false); }
  };

  // Peers belong to one issuer and period: a list read for another is not used.
  const peerKey = analysisType === "multi_company" && ticker && year ? `${ticker}:${form}:${year}:${quarter || 0}:${lang}` : "";
  const peers = peerKey && peerLoad?.key === peerKey ? peerLoad.list : null;
  useEffect(() => {
    if (!peerKey) return undefined;
    let cancelled = false;
    const params = new URLSearchParams({ year: String(parseInt(year)), quarter: String(quarter || 0), form, language: lang });
    apiFetch(`/api/catalog/peers/${encodeURIComponent(ticker)}?${params}`)
      .then(async (res) => {
        const { data } = await readApiResponse(res);
        if (!cancelled) setPeerLoad({ key: peerKey, list: res.ok && data?.peers ? data.peers : [] });
      })
      .catch(() => { if (!cancelled) setPeerLoad({ key: peerKey, list: [] }); });
    return () => { cancelled = true; };
  }, [peerKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleSelectReport = (report) => {
    setForm(report.form);
    setYear(String(report.year));
    setQuarter(Number(report.quarter || 0));
    setResult(null);
    setResultError("");
    // The analysis appears under the reports list; bring the reader to it.
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        document.getElementById("catalog-analysis")?.scrollIntoView({
          behavior: "smooth",
          block: "start",
        });
      });
    });
  };

  // Derived availability helpers
  const allReportRows = React.useMemo(() => catalogReportRows(index), [index]);
  const reportYears = [...new Set(allReportRows.map((r) => r.year))].sort((a, b) => b - a);
  const visibleReportRows = allReportRows.filter((report) => (
    (reportFilter === "all" || report.form === reportFilter)
    && (yearFilter === "all" || report.year === Number(yearFilter))
  ));
  const reportsPerPage = 10;
  const reportPageCount = Math.max(1, Math.ceil(visibleReportRows.length / reportsPerPage));
  const safeReportPage = Math.min(reportPage, reportPageCount - 1);
  const pagedReportRows = visibleReportRows.slice(safeReportPage * reportsPerPage, (safeReportPage + 1) * reportsPerPage);

  useEffect(() => {
    if (!index) return;
    const rows = catalogReportRows(index).filter((report) => (
      (reportFilter === "all" || report.form === reportFilter)
      && (yearFilter === "all" || report.year === Number(yearFilter))
    ));
    if (!rows.length) {
      if (year) {
        setYear("");
        setQuarter(0);
        setResult(null);
      }
      return;
    }
    const currentKey = `${form}:${year}:${quarter || 0}`;
    if (!rows.some((report) => catalogReportKey(report) === currentKey)) {
      const latest = rows[0];
      setForm(latest.form);
      setYear(String(latest.year));
      setQuarter(Number(latest.quarter || 0));
      setResult(null);
    }
  }, [index, reportFilter, yearFilter, form, year, quarter]);
  useEffect(() => { setReportPage(0); }, [index, reportFilter, yearFilter]);

  useEffect(() => {
    if (!autoRun || !ticker || !year) return;
    if (analysisType === "multi_company") {
      // The comparison waits for the list of peers, then takes the first.
      if (peers === null) return;
      setAutoRun(false);
      if (peers.length) handleRunAnalysis({ compareTicker: peers[0].ticker });
      else setResultError(clg(lang, "noPeers"));
      return;
    }
    setAutoRun(false);
    handleRunAnalysis();
  }, [autoRun, ticker, form, year, quarter, analysisType, peers]); // eslint-disable-line react-hooks/exhaustive-deps

  const catalogSectors = React.useMemo(() => orderSectors(new Set(catalogComps.map((c) => c.sector || "other")))
    .sort((a, b) => sectorLabel(lang, a).localeCompare(sectorLabel(lang, b), lang)), [catalogComps, lang]);
  const parsedSearch = parseCommand(search, terminal.index, terminal.markets);
  // The one search also filters the list. A command such as UZTL BS keeps
  // that issuer visible; navigation commands alone do not filter companies.
  const companyQuery = parsedSearch.ticker
    || (!parsedSearch.unknown.length && !isEmptyCommand(parsedSearch) ? "" : search);
  const q = normalizeSearch(companyQuery);
  const filteredComps = React.useMemo(() => catalogComps.filter((c) => {
    const matchesSector = sectorFilter === "all" || (c.sector || "other") === sectorFilter;
    const matchesReport = reportFilter === "all"
      || (reportFilter === "NSBU" && c.nsbu_count > 0)
      || (reportFilter === "MSFO" && c.msfo_count > 0)
      || (reportFilter === "Audition" && c.audit_count > 0);
    // An entry stands for every ticker of its issuer, so searching for a bond
    // series (ACMT2B4) has to reach the company it belongs to.
    const matchesSearch = matchesSecurity(q, c.tickers?.length ? c.tickers : [c.ticker], [normalizeSearch(c.company_name)]);
    return matchesSearch && matchesSector && matchesReport && (!valuationUrl || undervaluedTickers.has(c.ticker));
  // Issuers with НСБУ statements first, then by name (the prototype's list).
  }).sort((a, b) => Number((b.nsbu_count || 0) > 0) - Number((a.nsbu_count || 0) > 0)
    || sortName(a).localeCompare(sortName(b), lang)), [catalogComps, sectorFilter, reportFilter, q, lang, valuationUrl, undervaluedTickers]);
  const sectorCounts = React.useMemo(() => catalogComps.reduce((counts, c) => {
    const sector = c.sector || "other";
    counts[sector] = (counts[sector] || 0) + 1;
    return counts;
  }, {}), [catalogComps]);
  const issuerCount = valuationPending ? "—" : filteredComps.length;
  const goToIssuer = terminal.go;
  const selectIssuer = React.useCallback(ticker => goToIssuer({ticker}), [goToIssuer]);

  // The ⋯ menu closes on a choice, a click outside it and Esc (which then
  // does not also take the terminal back a screen).
  useEffect(() => {
    if (!menuOpen) return undefined;
    const onPointer = event => { if (!menuRoot.current?.contains(event.target)) setMenuOpen(false); };
    const onKey = event => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      setMenuOpen(false);
      menuRoot.current?.querySelector(".cs-more-btn")?.focus();
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [menuOpen]);
  const runFromMenu = code => { setMenuOpen(false); terminal.run(code); };
  const toolLink = (code, label = functionLabel(code, lang)) => {
    const active = code === "CAT" ? false : terminal.market === code;
    return <a key={code} href={screenUrl({ticker, func:terminal.func, form:terminal.form, scope:terminal.scope, market:code === "CAT" ? null : code}, window.location.href)}
      className={active ? "on" : undefined} aria-current={active ? "page" : undefined}
      data-track-control="catalog_function" data-track-value={code}
      onClick={event => {
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        terminal.run(code);
      }}>{label}</a>;
  };
  const isAdmin = Boolean(user?.is_admin);

  const selectedCompany = catalogComps.find((c) => c.ticker === ticker);
  const latestReport = allReportRows[0] || null;

  const analysisTypesObj = (TEXTS[lang] || TEXTS.ru).catalog.analysisTypes;
  const formsObj = (TEXTS[lang] || TEXTS.ru).catalog.forms;
  const periodsObj = (TEXTS[lang] || TEXTS.ru).catalog.periods;

  const renderResult = () => {
    if (!result) return null;
    const type = result.analysis_type;

    if (type === "ratio") return <CatalogRatioTable result={result} language={lang} />;
    if (type === "dynamics") return <CatalogDynamicsTable result={result} language={lang} />;
    if (type === "quarter_compare" || type === "annual_compare") return <CatalogCompareTable result={result} language={lang} />;

    if (type === "multi_company" && result.comparison?.rows?.length) {
      const scoring = result.sections?.["СКОРИНГ"];
      return (
        <div className="catalog-result-body">
          <CatalogPeerTable result={result} language={lang} />
          {scoring && <p className="catalog-section-text">{scoring}</p>}
        </div>
      );
    }

    // AI analysis — three distinct lenses on one computed report:
    //   financial      → полный финансовый разбор (статья с таблицами)
    //   swot           → сильные/слабые стороны и катализаторы
    //   recommendation → скоринг, оценка цены и итоговый вердикт
    const sections = result.sections || {};
    const TYPE_SECTIONS = {
      financial: ["ДОСЬЕ", "ЧТО_С_ДЕНЬГАМИ", "ТРЕНД", "ЭФФЕКТИВНОСТЬ", "ОЦЕНКА_ЦЕНЫ", "РЫНОЧНЫЕ_ДАННЫЕ"],
      swot: ["СИЛЬНЫЕ_СТОРОНЫ", "СЛАБЫЕ_СТОРОНЫ", "ВОЗМОЖНОСТИ", "УГРОЗЫ", "КАТАЛИЗАТОРЫ"],
      recommendation: ["СКОРИНГ", "КРАСНЫЕ_ФЛАГИ", "ОЦЕНКА_ЦЕНЫ", "ВЕРДИКТ", "ИТОГ"],
    };
    const wanted = TYPE_SECTIONS[type] || null;

    // SWOT & recommendation: curated raw sections rendered as expandable cards.
    if (wanted && type !== "financial") {
      const picked = wanted.filter((k) => typeof sections[k] === "string" && sections[k].trim());
      if (picked.length) {
        return (
          <div className="catalog-result-body">
            {picked.map((k, i) => (
              <SectionCard key={k} title={getSectionTitle(lang, k)} body={sections[k]} index={i} open language={lang} />
            ))}
          </div>
        );
      }
    }

    // financial (and fallback): article report with tables, filtered to the lens.
    const allArticle = result.article_report?.sections || [];
    const articleSections = wanted ? allArticle.filter((s) => wanted.includes(s.id)) : allArticle;
    const hasArticle = articleSections.length > 0;
    const allEntries = Object.entries(sections).filter(([, v]) => v && typeof v === "string");
    const sectionEntries = wanted ? allEntries.filter(([k]) => wanted.includes(k)) : allEntries;
    return (
      <div className="catalog-result-body">
        {hasArticle ? articleSections.map((section, i) => (
          <div key={section.id || i} className="catalog-section">
            <div className="panel-label">{section.title || getSectionTitle(lang, section.id)}</div>
            <div className="catalog-section-text">
              <StructuredReportBlocks blocks={section.blocks || []} keyPrefix={`cat-${i}`} />
            </div>
          </div>
        )) : sectionEntries.map(([key, text], i) => (
          <SectionCard key={key} title={getSectionTitle(lang, key)} body={text} index={i} open language={lang} />
        ))}
        {!hasArticle && !sectionEntries.length && (
          <p className="muted">{lang === "ru" ? "Нет данных для отображения" : "No data to display"}</p>
        )}
      </div>
    );
  };

  // The analysis the issuer page's «Разобрать отчёт» started, under the reports
  // list: its progress, its error or its result. The page itself picks the
  // report and the kind of analysis.
  const cfAnalysis = terminal.func === "CF" && (resultLoading || resultError || result) ? (
    <section className="catalog-analysis" id="catalog-analysis" aria-live="polite">
      {analysisType === "multi_company" && comparedWith && peers?.length > 1 && (
        <label className="catalog-peer-pick no-print">
          <span>{clg(lang, "compareWith")}</span>
          <select value={comparedWith} onChange={(event) => handleRunAnalysis({ compareTicker: event.target.value })}>
            {peers.map((peer) => <option key={peer.ticker} value={peer.ticker}>{peer.company_name || peer.ticker} · {peer.ticker}</option>)}
          </select>
        </label>
      )}
      {resultLoading && <p className="catalog-analysis-status muted" role="status">{clg(lang, "analysisLoading")}</p>}
      {!resultLoading && resultError && <p className="catalog-analysis-error" role="alert">{resultError}</p>}
      {!resultLoading && result && (
        <article className="panel catalog-result-panel" id="catalog-print-target">
          <div className="panel-head">
            <div>
              <div className="panel-label">{analysisTypesObj[result.analysis_type] || result.analysis_type}</div>
              <h3>{result.company_name || ticker} · {result.year}{result.quarter > 0 ? ` Q${result.quarter}` : ""}</h3>
              {result.sector && <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>{result.sector}</div>}
            </div>
            <button className="ghost-btn catalog-export-btn no-print" type="button" onClick={() => window.print()}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" width="15" height="15"><polyline points="6 9 6 2 18 2 18 9"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/></svg>
              {clg(lang, "exportPdf")}
            </button>
          </div>
          {Array.isArray(result.notes) && result.notes.length > 0 && (
            <ul className="catalog-result-notes muted">
              {result.notes.map((note) => <li key={note}>{note}</li>)}
            </ul>
          )}
          {renderResult()}
        </article>
      )}
    </section>
  ) : null;

  const t = (key, ...args) => catalogTerminalText(lang, key, ...args);
  const issuerTickers = c => (c.tickers?.length ? c.tickers : [c.ticker]);
  return (
    <section className="catalog-layout catalog-terminal-ui catalog-shell" ref={exportRoot}>
      <div className="cs-head">
        <div className="cs-title">
          <h1>{t("heading")}</h1>
          <p>{status ? t("totals", status.companies_synced, status.total_reports, syncStamp(status.last_sync, lang)) : clg(lang, "loading")}</p>
        </div>
        <CommandBar className="cs-search" terminal={terminal} companies={catalogComps} lang={lang} text={search} onTextChange={setSearch} />
        <nav className="cs-tools" aria-label={t("tools")}>
          {terminal.market && toolLink("CAT")}
          {tools.map(code => toolLink(code))}
          <span className="cs-more" ref={menuRoot}>
            <button type="button" className="cs-more-btn" aria-label={t("more")} aria-haspopup="menu" aria-expanded={menuOpen}
              onClick={() => setMenuOpen(open => !open)}>⋯</button>
            {menuOpen && (
              <div className="cs-menu" role="menu" aria-label={t("more")}>
                {/* The tool links fold away on narrow screens; the menu keeps them. */}
                {terminal.market && <button type="button" role="menuitem" className="cs-menu-narrow" onClick={() => runFromMenu("CAT")}>{functionLabel("CAT", lang)}</button>}
                {tools.map(code => <button key={code} type="button" role="menuitem" className="cs-menu-narrow" onClick={() => runFromMenu(code)}>{functionLabel(code, lang)}</button>)}
                {tools.length > 0 && <hr className="cs-menu-narrow" />}
                <button type="button" role="menuitem" data-track-control="catalog_function" data-track-value="LAST" onClick={() => runFromMenu("LAST")}>{functionLabel("LAST", lang)}</button>
                <button type="button" role="menuitem" data-track-control="catalog_function" data-track-value="HELP" onClick={() => runFromMenu("HELP")}>{t("helpMenu")}</button>
                {isAdmin && <>
                  <hr />
                  <button type="button" role="menuitem" className="catalog-sync-all" disabled={syncing}
                    onClick={() => { setMenuOpen(false); handleSync(); }}>{syncing ? clg(lang, "syncing") : clg(lang, "syncAll")}</button>
                  <button type="button" role="menuitem" data-track-control="catalog_function" data-track-value="ADM" onClick={() => runFromMenu("ADM")}>{functionLabel("ADM", lang)}</button>
                </>}
              </div>
            )}
          </span>
        </nav>
      </div>
      {terminal.overlay === "HELP" && (
        <HelpPanel lang={lang} onClose={() => terminal.setOverlay(null)}
          onRun={(code) => { terminal.setOverlay(null); terminal.run(code); }} />
      )}
      {terminal.overlay === "LAST" && <LastPanel terminal={terminal} lang={lang} />}
      {["EQS", "MON"].includes(terminal.market) && <MarketScreen mode={terminal.market} terminal={terminal} lang={lang} user={user} apiFetch={apiFetch} />}
      {terminal.market === "PNL" && <PanelWorkspace companies={catalogComps} terminal={{...terminal,ticker}} lang={lang} user={user} apiFetch={apiFetch} />}
      {terminal.market === "ADM" && (isAdmin
        ? <TerminalAdmin language={lang} apiFetch={apiFetch} />
        : <section className="panel"><h2>{lang === "ru" ? "Только для администраторов" : lang === "uz" ? "Faqat administratorlar uchun" : "Administrators only"}</h2></section>)}
      {!terminal.market && <>

      <div className="cs-layout">
        <aside className="cs-side" aria-label={t("issuers")}>
          <select className="cs-sec" aria-label={t("sector")} value={sectorFilter} onChange={e => setSectorFilter(e.target.value)}>
            <option value="all">{t("allSectors")} · {catalogComps.length}</option>
            {catalogSectors.map(sector => <option key={sector} value={sector}>{sectorLabel(lang, sector)} · {sectorCounts[sector] || 0}</option>)}
          </select>
          <details className="cs-fmore">
            <summary>{t("moreFilters")}</summary>
            <div>
              <select aria-label={t("reportType")} value={reportFilter} onChange={e => setReportFilter(e.target.value)}>
                <option value="all">{t("allReports")}</option>
                {Object.entries(formsObj).map(([key, label]) => <option key={key} value={key}>{key === "Audition" ? t("auditShort") : label}</option>)}
              </select>
              <select aria-label={t("year")} value={yearFilter} onChange={e => setYearFilter(e.target.value)}>
                <option value="all">{t("allYears")}</option>
                {reportYears.map(reportYear => <option key={reportYear} value={reportYear}>{reportYear}</option>)}
              </select>
            </div>
          </details>
          {/* Prices against the admin valuation models: admins only until the models are reviewed. */}
          {isAdmin && valuationShown && <>
            <label className="cs-tgl">
              <input type="checkbox" checked={undervaluedOnly} onChange={e => setUndervaluedOnly(e.target.checked)} />
              <i aria-hidden="true" />{t("undervaluedOnly")}
            </label>
            {undervaluedOnly && <small className="cs-tgl-note">{words(lang, "Цена к оценке < 100% по последнему годовому отчёту", "Oxirgi yillik hisobot bo‘yicha narx / baho < 100%", "Price / valuation < 100% using the latest annual filing")}</small>}
          </>}
          {filteredComps.length > 0 && !valuationPending && (
            <select className="cs-mobsel" aria-label={t("issuer")} value={filteredComps.some(c => c.ticker === ticker) ? ticker : ""}
              onChange={e => e.target.value && selectIssuer(e.target.value)}>
              {!filteredComps.some(c => c.ticker === ticker) && <option value="">—</option>}
              {filteredComps.map(c => <option key={c.ticker} value={c.ticker}>{issuerDisplayName(c, c.ticker)} · {issuerTickers(c)[0]}</option>)}
            </select>
          )}
          <div className="cs-lhead"><span>{t("issuers")}</span><span>{issuerCount}</span></div>
          {valuationPending ? (
            valuation?.error ? (
              <div className="cs-empty" role="alert">
                <div>{words(lang, "Не удалось загрузить оценки", "Baholar yuklanmadi", "Could not load valuations")}</div>
                <button className="ghost-btn" type="button" onClick={() => setValuationAttempt(n => n + 1)}>{words(lang, "Повторить", "Qayta urinish", "Retry")}</button>
              </div>
            ) : <div className="cs-empty" role="status">{words(lang, "Загрузка оценок…", "Baholar yuklanmoqda…", "Loading valuations…")}</div>
          ) : compsLoading ? (
            <div className="cs-empty" role="status">{clg(lang, "loading")}<RowSkeleton rows={7} compact /></div>
          ) : filteredComps.length === 0 ? (
            <p className="cs-empty">
              {valuationUrl ? words(lang, "Нет подходящих эмитентов", "Mos emitentlar yo‘q", "No matching issuers") : catalogComps.length === 0 ? clg(lang, "empty") : t("nobody")}
            </p>
          ) : (
            <CatalogIssuerList key={`${q}:${sectorFilter}:${reportFilter}:${undervaluedOnly}:${undervaluedOnly ? yearFilter : ''}`} companies={filteredComps}
              ticker={ticker} lang={lang} onSelect={selectIssuer}/>
          )}
        </aside>

        <main className="cs-main">
          {!ticker && compsLoading ? <RowSkeleton rows={9} /> : !ticker ? (
            <div className="empty-state"><p className="empty-copy">{clg(lang, "selectCompany")}</p></div>
          ) : (
            <>
              <IssuerPage ticker={ticker} companies={catalogComps} func={terminal.func} onFunc={code => terminal.go({func:code})}
                onOpenIssuer={selectIssuer} index={index} user={user} apiFetch={apiFetch} form={terminal.form} onForm={terminal.setForm}
                onSync={isAdmin ? () => handleSync(ticker) : undefined} syncing={syncing} theme={theme} onToggleTheme={onToggleTheme}
                onAnalyze={(report, type) => { setAnalysisType(type); handleSelectReport({form:"NSBU", year:report.year, quarter:Number(report.quarter || 0)}); setAutoRun(true); }}
                language={lang}
                reportsExtra={cfAnalysis}>
              {indexLoading && <p className="muted" role="status">{clg(lang, 'loading')}</p>}
              <section className="catalog-company-overview">
                <div className="catalog-company-summary">
                  <div className="catalog-company-header">
                    <div className="catalog-company-identity">
                      <CompanyLogo logo={selectedCompany?.logo} name={index?.company_name || ticker} ticker={ticker} />
                      <div>
                        <h2>{index?.company_name ? issuerDisplayName(index, ticker) : ticker}</h2>
                        <div className="catalog-company-facts">
                          <p>{(index?.tickers?.length ? index.tickers : [ticker]).join(" · ")}</p>
                          <div className="catalog-eyebrow">{sectorLabel(lang, index?.display_sector || index?.sector || selectedCompany?.sector || "other")}</div>
                        <div className="catalog-report-stats">
                          <span><small>{catalogTerminalText(lang, "tickers")}</small><strong>{(index?.tickers?.length ? index.tickers : [ticker]).join(" · ")}</strong></span>
                          <span><small>{formsObj.NSBU}</small><strong>{selectedCompany?.nsbu_count || 0}</strong></span>
                          <span><small>{formsObj.MSFO}</small><strong>{selectedCompany?.msfo_count || 0}</strong></span>
                          <span><small>{formsObj.Audition}</small><strong>{selectedCompany?.audit_count || 0}</strong></span>
                          <span>
                            <small>{catalogTerminalText(lang, "latest")}</small>
                            <strong>{latestReport ? `${latestReport.year} · ${latestReport.quarter ? `Q${latestReport.quarter}` : periodsObj.annual}` : "—"}</strong>
                          </span>
                        </div>
                        </div>
                      </div>
                    </div>
                    <div className="catalog-company-actions">
                      <ContextControls tabs form={terminal.form} scope={terminal.scope} onForm={terminal.setForm} onScope={terminal.setScope} lang={lang} />
                      {isAdmin && <button className="ghost-btn" type="button" onClick={() => handleSync(ticker)} disabled={syncing}>
                        {syncing ? clg(lang, "syncing") : clg(lang, "syncCompany")}
                      </button>}
                    </div>
                  </div>
                </div>
              </section>
              <FunctionTabs terminal={terminal} lang={lang} />
              {terminal.form !== "MSFO" && terminal.func === "RAT" && <AnalyticsScreen ticker={ticker} form={terminal.form} scope={terminal.scope} lang={lang} fromYear={terminal.fromYear} />}
              {terminal.func === "REC" && <Reconciliation ticker={ticker} scope={terminal.scope} lang={lang} />}
              {terminal.func === "RV" && <PeersScreen ticker={ticker} form={terminal.form} scope={terminal.scope} lang={lang} onOpen={t => terminal.go({ticker:t,func:"SUM"})} />}
              {terminal.func === "FV" && (user?.is_admin ? <TerminalValuation ticker={ticker} form={terminal.form} scope={terminal.scope} apiFetch={apiFetch} lang={lang}/> : <p className="terminal-warning">{lang === "ru" ? "Оценка доступна администраторам до проверки моделей на 10 эмитентах." : "Valuation is restricted to administrators pending validation on ten issuers."}</p>)}


              {terminal.form === "MSFO" && ["SUM","PL","BS","RAT","DQ"].includes(terminal.func) && <React.Suspense fallback={<div className="catalog-loading">{clg(lang,"loading")}</div>}><InvestorView ticker={ticker} lang={lang} scope={terminal.scope} onScopeChange={terminal.setScope} initialTab={({SUM:"overview",PL:"pl",BS:"bs",RAT:"rat",DQ:"quality"})[terminal.func]} onLoad={load=>reportScreenLoad({ticker,func:terminal.func,form:terminal.form,...load})}/></React.Suspense>}
              {terminal.form !== "MSFO" && terminal.func === "SUM" && <AnalyticsScreen ticker={ticker} form={terminal.form} scope={terminal.scope} lang={lang} summary fromYear={terminal.fromYear} />}
              {terminal.form !== "MSFO" && (terminal.func === "SUM" || FINANCIAL_SECTIONS[terminal.func]) && (
                <CatalogFinancials ticker={ticker} lang={lang} form={terminal.form} scope={terminal.scope}
                  user={user} apiFetch={apiFetch}
                  func={terminal.func} fromYear={terminal.fromYear} onForm={terminal.setForm} onScope={terminal.setScope} go={terminal.go}/>
              )}
              {terminal.func === "DVD" && (
                <React.Suspense fallback={<div className="catalog-loading">{clg(lang, "loading")}</div>}>
                  <section className="terminal-screen" aria-label={functionLabel("DVD", lang)}>
                    <DividendsScreen ticker={ticker} lang={lang} form={terminal.form} scope={terminal.scope} />
                  </section>
                </React.Suspense>
              )}
              {terminal.func === "CN" && (
                <section className="terminal-screen panel" aria-label={functionLabel("CN", lang)}>
                    <h2 className="terminal-screen-title">{functionLabel("CN", lang)}</h2>
                  <NewsScreen ticker={ticker} lang={lang} />
                </section>
              )}
              {terminal.form !== "MSFO" && terminal.func === "DQ" && (
                <section className="terminal-screen panel" aria-label={functionLabel("DQ", lang)}>
                  <h2 className="terminal-screen-title">{functionLabel("DQ", lang)}</h2>
                  <QualityScreen ticker={ticker} form={terminal.form} scope={terminal.scope} lang={lang} fromYear={terminal.fromYear} />
                </section>
              )}


              {cfAnalysis}
              {terminal.func === "CF" && <section className="catalog-report-section">
                <div className="catalog-report-head">
                  <div>
                    <h3>{catalogTerminalText(lang, "reports")}</h3>
                    <span>{visibleReportRows.length} {clg(lang, "reports")} · {catalogTerminalText(lang, "newest")}</span>
                  </div>
                </div>

                {visibleReportRows.length ? (
                  <>
                    <div className="catalog-report-table-wrap" role="region" aria-label={catalogTerminalText(lang, "reports")} tabIndex={0}>
                      <table className="catalog-report-table">
                      <thead>
                        <tr>
                          <th>{catalogTerminalText(lang, "period")}</th>
                          <th>{catalogTerminalText(lang, "type")}</th>
                          <th>{catalogTerminalText(lang, "status")}</th>
                          <th>{catalogTerminalText(lang, "published")}</th>
                          <th>{catalogTerminalText(lang, "source")}</th>
                          <th>{catalogTerminalText(lang, "file")}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {pagedReportRows.map((report) => {
                          const reportKey = catalogReportKey(report);
                          const selected = reportKey === `${form}:${year}:${quarter || 0}`;
                          const safePdf = report.pdf_url && !report.pdf_url.includes("/reports/to_pdf");
                          return (
                            <tr key={reportKey} className={selected ? "is-selected" : ""}>
                              <td>
                                <button
                                  className="catalog-report-select"
                                  type="button"
                                  aria-pressed={selected}
                                  onClick={() => handleSelectReport(report)}
                                >
                                  <strong>{report.year} · {report.quarter ? `Q${report.quarter}` : periodsObj.annual}</strong>
                                  <small>{report.period_source === "publication_date" ? catalogTerminalText(lang, "publicationPeriod") : report.period_source === "file_name" ? catalogTerminalText(lang, "fileNamePeriod") : report.quarter ? catalogTerminalText(lang, "quarterDetail", report.quarter) : catalogTerminalText(lang, "annualDetail")}</small>
                                </button>
                              </td>
                              <td><span className={`catalog-report-type type-${report.form.toLowerCase()}`} title={formsObj[report.form] || report.form}>
                                {report.form === "Audition" ? (
                                  // «Аудиторское заключение» is ~150px; the phone column is 52px.
                                  <>
                                    <span className="catalog-report-type-full">{formsObj.Audition}</span>
                                    <span className="catalog-report-type-short">{lang === "ru" ? "Аудит" : "Audit"}</span>
                                  </>
                                ) : (formsObj[report.form] || report.form)}
                              </span></td>
                              <td><span className="catalog-report-status"><i />{catalogTerminalText(lang, "available")}</span></td>
                              <td>{formatCatalogDate(report.published_at, lang)}</td>
                              <td><a className="catalog-source-link" href="https://openinfo.uz" target="_blank" rel="noreferrer">openinfo.uz</a></td>
                              <td>
                                <div className="catalog-file-actions">
                                  {report.excel_url && <a href={safeHref(report.excel_url)} target="_blank" rel="noreferrer">XLSX</a>}
                                  {safePdf && <a href={safeHref(report.pdf_url)} target="_blank" rel="noreferrer">PDF</a>}
                                  {!report.excel_url && !safePdf && <span>—</span>}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                      </table>
                    </div>
                    <p className="catalog-report-scroll-hint">{catalogTerminalText(lang, "scrollReports")}</p>
                    {reportPageCount > 1 && (
                      <div className="catalog-report-pagination">
                        <span>{safeReportPage * reportsPerPage + 1}–{Math.min((safeReportPage + 1) * reportsPerPage, visibleReportRows.length)} / {visibleReportRows.length}</span>
                        <div>
                          <button type="button" onClick={() => setReportPage((page) => Math.max(0, page - 1))} disabled={safeReportPage === 0} aria-label="Previous">←</button>
                          <span>{safeReportPage + 1} / {reportPageCount}</span>
                          <button type="button" onClick={() => setReportPage((page) => Math.min(reportPageCount - 1, page + 1))} disabled={safeReportPage >= reportPageCount - 1} aria-label="Next">→</button>
                        </div>
                      </div>
                    )}
                  </>
                ) : (
                  <div className="catalog-report-empty">{catalogTerminalText(lang, "noFilteredReports")}</div>
                )}
              </section>}
              </IssuerPage>
            </>
          )}
        </main>
      </div>
      </>}
    </section>
  );
}

export { CatalogView };
