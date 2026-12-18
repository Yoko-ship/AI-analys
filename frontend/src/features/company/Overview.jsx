import { safeHref } from "../../lib/safeHref.js";
import { formatMarketNumber, safeNumber } from "../../shared/format.jsx";
import { CompanyPriceChart } from "../../shared/CompanyPriceChart.jsx";
import { QuickCompareStrip } from "../../shared/QuickCompareStrip.jsx";
import { QC_COLORS } from "../../shared/priceChartModel.jsx";
import { CompanyRegistryCard } from "./Registry.jsx";
import { CompanyKeyStats } from "./keyStats.jsx";
import { sectorLabel } from "../../shared/marketCopy.jsx";
import React from "react";
import { reportFormLabel } from "../../lib/reportPresentation.js";
import { reportGrid } from "../../lib/reportGrid.js";

function CompanyOverviewTab({ isAdmin = false, sec, ticker, priceHistory, priceLoading, priceAdjustments, priceAsOf, intraday, priceRange, onRangeChange, lang, infoLoading, registryData, registryLoading, registryError, onRegistryRetry, securityType, isPreferred, industry, marketRow, priceMetrics, metrics12, mult, dividends, lastPrice, watchRail, compare, onExpandChart }) {
  const nominalVal = safeNumber(marketRow?.nominal) || null;

  return (
    <div className="company-overview-layout">
      {/* Three columns at full width, MSN's shape: the watchlist on the left,
          the security in the middle, its numbers on the right. Valuation,
          profitability and the session all come from /api/market/multiples and
          the board row, so nothing here is recomputed and nothing can disagree
          with the market table. */}
      <div className="company-hero-grid">
        <div className="company-hero-watch">{watchRail}</div>
        <div className="company-hero-main">
          <div className="company-chart-panel panel">
            {/* The metrics response still decides whether candles mean anything
                here (`quality`) and how long a moving average is (`ma_windows`);
                only its numbers stopped being printed. */}
            <CompanyPriceChart history={priceHistory} loading={priceLoading} range={priceRange} onRangeChange={onRangeChange} adjustments={priceAdjustments} lang={lang}
              asOf={priceAsOf}
              intraday={intraday} quality={priceMetrics?.quality} metricsWindows={priceMetrics?.ma_windows}
              ticker={ticker} compare={compare?.series} compareLoading={compare?.loading} compareTools={compare}
              onExpand={onExpandChart} />
            {/* Inside the chart panel, as on the reference page: the strip is a
                control for the chart above it, not a section of its own. */}
            {compare && (
              <QuickCompareStrip peers={compare.peers} securitiesMap={compare.securitiesMap}
                selected={compare.selected} colors={QC_COLORS} onToggle={compare.onToggle}
                lang={lang} loading={compare.loading} />
            )}
          </div>
          <div className="company-overview-main">
            <h3 className="co-heading">{lang === "ru" ? "О компании" : lang === "uz" ? "Kompaniya haqida" : "About the company"}</h3>
            {sec.company_description ? (
              <>
                <p className="company-description-text">{sec.company_description}</p>
                {sec.source_url && (
                  <a href={safeHref(sec.source_url)} target="_blank" rel="noreferrer" className="wiki-link">
                    {sec.info_source === "wikipedia"
                      ? (lang === "ru" ? "Читать на Википедии →" : lang === "uz" ? "Vikipediyada o'qish →" : "Read on Wikipedia →")
                      : (lang === "ru" ? "Официальный сайт →" : lang === "uz" ? "Rasmiy sayt →" : "Official website →")}
                  </a>
                )}
              </>
            ) : infoLoading ? (
              <div className="company-desc-skeleton" aria-hidden="true">
                <span /><span /><span /><span style={{ width: "62%" }} />
              </div>
            ) : (
              <p className="muted" style={{ fontSize: 14 }}>{lang === "ru" ? "Информация о компании недоступна." : lang === "uz" ? "Kompaniya haqida ma'lumot mavjud emas." : "Company information is currently unavailable."}</p>
            )}
            <CompanyRegistryCard data={registryData} loading={registryLoading} error={registryError} onRetry={onRegistryRetry} lang={lang} />
          </div>
        </div>

        {/* Everything the page states ABOUT THIS SECURITY, in one column: the
            session, the year's range, the multiples, the returns — and under
            them the two reference blocks. They belong here by subject. The left
            rail is other people's securities, and an issuer's own dividend
            history read oddly in a column of peers.
            The 2026-08-08 note under this comment recorded the cost of a long
            rail: six blocks ran to 1521px against a 1029px main column. It is
            back, smaller — measured after this change at 1920px, the rail ends
            below the main column rather than level with it. That is the trade
            the customer chose: subject over balance. */}
        <div className="company-overview-sidebar">
          <CompanyKeyStats isAdmin={isAdmin} row={marketRow} sec={sec} metrics12={metrics12} mult={mult}
            metricsWindow={priceMetrics} range={priceRange}
            dividends={dividends} lastPrice={lastPrice} securityType={securityType} lang={lang}
            placement="rail" />
          <CompanyKeyStats isAdmin={isAdmin} row={marketRow} sec={sec} metrics12={metrics12} mult={mult}
            dividends={dividends} lastPrice={lastPrice} securityType={securityType} lang={lang}
            placement="lower" />
          <div className="co-sidebar-block">
            <h3 className="co-heading">{lang === "ru" ? "Детали" : lang === "uz" ? "Tafsilotlar" : "Details"}</h3>
            <div className="company-metrics-list">
              {sec.isin && <div className="company-metric-row"><span className="panel-label">ISIN</span><span className="isin-mono">{sec.isin}</span></div>}
              {nominalVal && <div className="company-metric-row"><span className="panel-label">{lang === "ru" ? "Номинал" : lang === "uz" ? "Nominal" : "Nominal"}</span><span>{formatMarketNumber(nominalVal, lang)} UZS</span></div>}
              {industry && <div className="company-metric-row"><span className="panel-label">{lang === "ru" ? "Отрасль" : lang === "uz" ? "Soha" : "Sector"}</span><span>{sectorLabel(lang, industry)}</span></div>}
              {securityType && <div className="company-metric-row"><span className="panel-label">{lang === "ru" ? "Тип" : lang === "uz" ? "Turi" : "Type"}</span><span>{securityType === "bond" ? (lang === "ru" ? "Облигация" : lang === "uz" ? "Obligatsiya" : "Bond") : (lang === "ru" ? "Акция" : lang === "uz" ? "Aksiya" : "Stock")}</span></div>}
              {securityType !== "bond" && (
                <div className="company-metric-row">
                  <span className="panel-label">{lang === "ru" ? "Класс" : lang === "uz" ? "Sinf" : "Class"}</span>
                  <span>{isPreferred ? (lang === "ru" ? "Привилегированная" : lang === "uz" ? "Imtiyozli" : "Preferred") : (lang === "ru" ? "Обыкновенная" : lang === "uz" ? "Oddiy" : "Common")}</span>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

    </div>
  );
}

const REPORTS_COPY = {
  ru: {
    table: "Отчёты по годам", year: "Год", annual: "год", quarter: "квартал", balance: "Баланс",
    columns: { "nsbu-annual": "НСБУ · год", msfo: "МСФО", audit: "Аудиторское заключение" },
    note: "Оригиналы отчётов эмитента на openinfo.uz: НСБУ — таблицы Excel, МСФО и аудиторские заключения — PDF.",
    apart: "Год не указан в источнике",
    apartNote: "Эмитент не указал отчётный год этих документов, поэтому они перечислены по дате публикации, а не по годам.",
    published: "опубл.", loading: "Загружаем отчёты…", empty: "Отчётов не найдено",
  },
  uz: {
    table: "Yillar bo‘yicha hisobotlar", year: "Yil", annual: "yil", quarter: "chorak", balance: "Balans",
    columns: { "nsbu-annual": "NSBU · yil", msfo: "MHXS", audit: "Auditor xulosasi" },
    note: "Emitentning openinfo.uz dagi asl hisobotlari: NSBU — Excel jadvallari, MHXS va auditor xulosalari — PDF.",
    apart: "Manbada yil ko‘rsatilmagan",
    apartNote: "Emitent bu hujjatlarning hisobot yilini ko‘rsatmagan, shuning uchun ular yillar bo‘yicha emas, e’lon sanasi bo‘yicha berilgan.",
    published: "e’lon", loading: "Hisobotlar yuklanmoqda…", empty: "Hisobotlar topilmadi",
  },
  en: {
    table: "Reports by year", year: "Year", annual: "annual", quarter: "quarter", balance: "Balance",
    columns: { "nsbu-annual": "NAS · annual", msfo: "IFRS", audit: "Auditor's report" },
    note: "The issuer's original filings on openinfo.uz: NAS as Excel tables, IFRS and auditor's reports as PDF.",
    apart: "Year not stated by the source",
    apartNote: "The issuer did not state the reporting year of these documents, so they are listed by publication date rather than by year.",
    published: "publ.", loading: "Loading reports…", empty: "No reports found",
  },
};

function reportDay(value) {
  const [year, month, day] = String(value || "").split("-");
  return day ? `${day}.${month}.${year}` : "";
}

function ReportFileLink({ file, copy, lang, inColumn = true }) {
  const period = file.period === "annual" ? copy.annual : file.period === "quarter" ? copy.quarter : file.period.toUpperCase();
  const form = reportFormLabel(file.form, lang);
  const kind = file.kind === "excel" ? "Excel" : file.kind === "balance" ? copy.balance : "PDF";
  // Under an NSBU period column the column already names the period.
  const text = file.kind === "pdf" && (file.form !== "NSBU" || !inColumn) ? `${period} · PDF` : kind;
  const published = file.published ? `${copy.published} ${reportDay(file.published)}` : "";
  const name = [`${form}${file.year ? ` ${file.year}` : ""} · ${period}`, kind, published].filter(Boolean).join(" · ");
  return (
    <a className={`company-report-file is-${file.kind}`} href={safeHref(file.href)} target="_blank" rel="noreferrer"
      aria-label={name} title={file.fileName ? `${name}\n${file.fileName}` : name}>
      {inColumn ? text : `${form} · ${text}`}
      {inColumn && file.showDate && file.published && <span className="company-report-file-date">{reportDay(file.published)}</span>}
    </a>
  );
}

/** Whether a horizontally scrolling box still hides columns on its right. */
function useHiddenRight() {
  const [box, setBox] = React.useState(null);
  const [hidden, setHidden] = React.useState(false);
  React.useEffect(() => {
    if (!box) return undefined;
    const check = () => setHidden(box.scrollLeft + box.clientWidth < box.scrollWidth - 2);
    check();
    box.addEventListener("scroll", check, { passive: true });
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(check) : null;
    observer?.observe(box);
    if (box.firstElementChild) observer?.observe(box.firstElementChild);
    return () => { box.removeEventListener("scroll", check); observer?.disconnect(); };
  }, [box]);
  return [setBox, hidden];
}

function CompanyReportsTab({ reports, loading = false, error = false, lang }) {
  const copy = REPORTS_COPY[lang] || REPORTS_COPY.ru;
  const grid = React.useMemo(() => reportGrid(reports), [reports]);
  const [scrollBox, hiddenRight] = useHiddenRight();
  const columnLabel = (column) => copy.columns[column] || `${reportFormLabel("NSBU", lang)} · ${column.slice(-2).toUpperCase()}`;
  if (loading) return <div className="panel company-reports-state"><p className="muted">{copy.loading}</p></div>;
  // A failed load is announced above the tabs with a retry; it is not «no reports».
  if (error) return null;
  if (!grid.rows.length && !grid.unplaced.length) {
    return <div className="panel company-reports-state"><p className="muted">{copy.empty}</p></div>;
  }
  return (
    <div className="company-reports">
      <p className="company-reports-note">{copy.note}</p>
      {grid.rows.length > 0 && (
        <div className="panel company-reports-panel">
          <div className={`company-reports-scroll${hiddenRight ? " has-hidden-right" : ""}`}>
            <div className="company-reports-table-wrap" ref={scrollBox}>
              <table className="fin-table company-reports-table" aria-label={copy.table}>
                <thead>
                  <tr>
                    <th scope="col">{copy.year}</th>
                    {grid.columns.map((column) => <th key={column} scope="col">{columnLabel(column)}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {grid.rows.map((row) => (
                    <tr key={row.year}>
                      <th scope="row">{row.year}</th>
                      {grid.columns.map((column) => (
                        <td key={column}>
                          {row.cells[column]
                            ? <span className="company-report-files">{row.cells[column].map((file) => <ReportFileLink key={file.href} file={file} copy={copy} lang={lang} />)}</span>
                            : <span className="company-report-none">—</span>}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
      {grid.unplaced.length > 0 && (
        <section className="company-reports-apart" aria-labelledby="company-reports-apart-title">
          <h3 id="company-reports-apart-title" className="co-heading">{copy.apart}</h3>
          <p className="company-reports-note">{copy.apartNote}</p>
          <ul>
            {grid.unplaced.map((file) => (
              <li key={file.href}>
                <ReportFileLink file={file} copy={copy} lang={lang} inColumn={false} />
                {file.published && <span className="muted">{copy.published} {reportDay(file.published)}</span>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

export { CompanyOverviewTab, CompanyReportsTab };
