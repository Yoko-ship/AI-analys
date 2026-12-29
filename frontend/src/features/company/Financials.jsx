import { dataFetch as fetch } from "../../session/dataFetch.js";
import { downloadFile } from "../../session/download.js";
import { safeHref } from "../../lib/safeHref.js";
import { formatBillionAmount } from "../../lib/numberFormat.js";
import { reportPeriodLabel } from "../../lib/reportingLabels.js";
import { finPeriodLabel, parseQPeriod, periodsWithData } from "./financialPeriods.js";
import { passportRows } from "./passportRows.js";
import { roundedDisplayValue } from "../../lib/format.js";
import { shareActionName } from "../../lib/shareAction.js";
import { nearestPointIndex } from "../../lib/geometry.js";
import { continuousPoints } from "../../lib/financialHistory.js";
import React from "react";
import { formatCompactVolume } from "../../shared/marketModel.jsx";
import { formatRatio } from "../../shared/format.jsx";
import { finLabel } from "../../shared/financialLabels.jsx";
import { createPortal } from "react-dom";
import { TermInfo } from "../../shared/TermInfo.jsx";
import { dividendSummary } from "./keyStats.jsx";
import { formatChangePercent } from "../../shared/format.jsx";

const seriesLabel = (field, series, lang) => series?.[field]?.[`label_${lang}`] || series?.[field]?.filed_label || finLabel(field, lang);

// The Финансы tab, on the reference page's shape: sub-tabs across the statement,
// a multi-series chart of the section's headline lines, then a table with one
// column per YEAR and a growth row under each absolute figure.
//
// The series comes from /api/company/{t}/financials — the fact store, which has
// held nine to eleven annual periods per issuer all along and was serving
// nobody. This tab used to show ONE period's five ratios out of the reports
// cache, and «не кешированы» for every issuer whose cache was cold.
//
// No Cash Flow sub-tab: NSBU form 4 is not parsed, so there is no cash-flow
// series to put behind it. An empty fourth tab would look like a loading bug.
const FIN_SECTIONS = [
  {
    key: "income",
    label: ["Прибыли и убытки", "Foyda va zarar", "Income Statement"],
    // The reference page's income statement, in its order: what came in, what
    // the goods cost, what running the business cost, what was left.
    rows: ["net_revenue", "gross_profit", "operating_expenses", "operating_income", "net_profit"],
    // Percentages get their own block, as on the reference: mixing a margin
    // into a column of sums invites reading 5.62 as five sums.
    margins: ["gross_margin", "net_margin"],
    chart: ["net_revenue", "operating_expenses", "operating_income"],
  },
  {
    key: "balance",
    label: ["Баланс", "Balans", "Balance Sheet"],
    rows: ["total_assets", "loans_gross", "total_liabilities", "customer_funds", "demand_deposits", "savings_deposits", "term_deposits", "total_equity"],
    margins: ["loans_to_deposits"],
    chart: ["total_assets", "total_liabilities", "total_equity"],
  },
  {
    key: "ratios",
    label: ["Коэффициенты", "Koeffitsiyentlar", "Key Ratios"],
    margins: ["roe", "roa", "current_ratio", "quick_ratio", "debt_ratio",
              "debt_to_equity", "total_asset_turnover", "return_to_capital_employed", "loans_to_deposits"],
    chart: ["roe", "roa"],
  },
];

// The quarterly view carries only what the quarterly FILINGS carry: the income
// statement plus the balance snapshots the parse keeps. Its Баланс sub-tab
// uses the same balance fields as the annual view, including bank deposits when filed.
// No Коэффициенты sub-tab — quarterly ROE/ROA off a cumulative income against a
// point-in-time balance is a figure that needs annualising to mean anything,
// and a wrong ratio beside a right one discredits both.
const FIN_SECTIONS_QUARTER = [
  {
    key: "income",
    label: ["Прибыли и убытки", "Foyda va zarar", "Income Statement"],
    rows: ["net_revenue", "gross_profit", "operating_expenses", "operating_income", "net_profit"],
    margins: ["gross_margin", "net_margin"],
    chart: ["net_revenue", "operating_expenses", "operating_income"],
  },
  {
    key: "balance",
    label: ["Баланс", "Balans", "Balance Sheet"],
    rows: ["total_assets", "loans_gross", "total_liabilities", "customer_funds", "demand_deposits", "savings_deposits", "term_deposits", "total_equity"],
    margins: ["loans_to_deposits"],
    chart: ["total_assets", "total_liabilities", "total_equity"],
  },
];

// A bank's income statement is its own form's lines (BANK_PL): what it earned
// in interest and outside it, their sum, the currency gains and losses (4б, 5б)
// the form files inside its non-interest income and expense, and the
// result lines down to the net profit. A bank has no gross or operating
// profit, so those rows never appear. The chart opens with the total beside its
// two parts: it is the bank's top line, as revenue is a company's.
const BANK_INCOME = {
  rows: ["interest_income", "noninterest_income", "net_revenue", "fx_income", "fx_expense", "net_interest_before_ecl",
         "credit_loss_expense", "income_before_opex", "operating_expenses", "profit_before_tax", "net_profit"],
  margins: [],
  chart: ["net_revenue", "interest_income", "noninterest_income", "net_profit"],
  // With no total in any period the table has no row for it, and the notes on
  // its parts say why.
  headlines: ["interest_income", "noninterest_income", "net_profit"],
};

// A lessor borrows to lease: its interest (стр.180) is what its revenue costs,
// so it sits under revenue and there is no gross profit (ТЗ v2 §4.4).
const LEASING_INCOME = {
  rows: ["net_revenue", "interest_expense", "net_leasing_income", "operating_expenses", "operating_income", "net_profit"],
  margins: ["operating_margin", "net_margin"],
  chart: ["net_revenue", "net_leasing_income", "net_profit"],
};

// An insurer earns on underwriting and on its float: both reach the table,
// so profit before tax adds up from the lines above it (ТЗ v2 §4.3).
const INSURANCE_INCOME = {
  rows: ["premiums_written", "net_revenue", "insurance_result", "operating_expenses", "investment_other_income",
         "profit_before_tax", "net_profit"],
  margins: [],
  chart: ["net_revenue", "investment_other_income", "net_profit"],
};

// A fund earns dividends, interest and revaluation, not «revenue» (ТЗ v2 §4.6).
const FUND_INCOME = {
  rows: ["fund_income", "dividend_income", "interest_income", "revaluation_other_income", "fund_expenses",
         "profit_before_tax", "net_profit"],
  margins: [],
  chart: ["fund_income", "fund_expenses", "net_profit"],
};

// A company's form №2 step by step, so each subtotal is visibly the lines
// above it (ТЗ v2 §4.2). Only for a filing read line by line (NSBU).
const COMMERCIAL_INCOME = {
  rows: ["net_revenue", "cost_of_sales", "gross_profit", "operating_expenses", "other_operating_income",
         "operating_income", "finance_other_result", "profit_before_tax", "income_tax", "net_profit"],
};


// Which glossary entry explains a row of the Финансы table (lib/glossary.js is
// the one definition store; `id` matches the market board's column key, so most
// of these are the field's own name and the map only bridges the two that are
// not). A ratio is where the reader actually needs the explanation: «Выручка»
// says what it is, «ROCE» and «Долг/Активы» do not, and a coefficient printed
// bare — 0,07 — says least of all. Only the fields listed here get a !; the
// marker renders nothing for a term that has no entry, so an unmapped row
// simply stays plain.
const FIN_FIELD_TERMS = {
  net_margin: "netMargin",
  roe: "roe",
  roa: "roa",
  current_ratio: "currentRatio",
  quick_ratio: "quickRatio",
  debt_ratio: "debtAssets",
  debt_to_equity: "debtEq",
  total_asset_turnover: "assetTurnover",
  return_to_capital_employed: "roce",
};

// One palette for the chart, the legend and the table's row dots. A field's
// colour comes from its position in the SECTION's row list, not in the current
// selection — toggling a line on or off must not repaint the others.
const FIN_CHART_COLORS = ["#38bdf8", "#f59e0b", "#a855f7", "#34d399", "#f472b6",
                          "#facc15", "#60a5fa", "#fb7185", "#4ade80", "#c084fc", "#84cc16"];

const FIN_CHART_COMPACT_MEDIA = "(max-width: 620px)";

// The section's headline lines over time. Deliberately not the price chart: no
// range buttons, no hover — this is a shape, and the table underneath is the data.
function useFinancialChartFrame() {
  const [compact, setCompact] = React.useState(() => (
    typeof window !== "undefined" && window.matchMedia(FIN_CHART_COMPACT_MEDIA).matches
  ));

  React.useEffect(() => {
    const media = window.matchMedia(FIN_CHART_COMPACT_MEDIA);
    const update = () => setCompact(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  // A desktop-shaped 820×210 viewBox is only ~90px tall on a phone.  Give the
  // compact plot its own frame so a reader can see the actual series, rather
  // than a flattened strip of axis labels.
  return compact
    ? { W: 380, H: 230, PAD: { t: 12, r: 10, b: 30, l: 52 } }
    : { W: 820, H: 210, PAD: { t: 12, r: 14, b: 26, l: 70 } };
}

// Every n-th period label. Thirteen at most (the desktop frame), and on the
// phone frame (318 units of plot) a label per ~40 units — eleven years at 10px
// ran together into «20242025». A label that would crowd the always-named last
// period gives way to it.
function finLabelStep(count, plotWidth) {
  return Math.max(1, Math.ceil(count / Math.min(13, Math.max(2, Math.floor(plotWidth / 40)))));
}

function moneyAxisLabel(value, lang) {
  return Math.abs(value) >= 1000 ? formatCompactVolume(value, lang) : formatBillionAmount(value, lang);
}

function FinancialsChart({ fields, series, periods, lang, colorOf, onToggle }) {
  // A chart nobody can interrogate is a picture. This one had no hover at all:
  // pointing at a year gave nothing, which is what «no info» meant.
  const [hover, setHover] = React.useState(null);
  const [hoverY, setHoverY] = React.useState(0);
  const { W, H, PAD } = useFinancialChartFrame();
  const cols = periods;               // already oldest → newest, left → right
  const drawn = fields
    .map((f, i) => ({ f, color: colorOf ? colorOf(f) : FIN_CHART_COLORS[i % FIN_CHART_COLORS.length], s: series[f] }))
    .filter((d) => d.s && cols.some((c) => Number.isFinite(d.s.values[c])));
  // Two periods with figures, not two on the axis: a quarter with no income
  // (KVTS 2026Q2) leaves a line of one point, drawn as loose dots.
  if (drawn.length === 0 || periodsWithData(fields, series, cols).length < 2) return null;

  const all = drawn.flatMap((d) => cols.map((c) => d.s.values[c]).filter(Number.isFinite));
  // Zero-based, as on the reference: an axis that starts at its own minimum
  // turns a three-percent move into a cliff.
  const max = Math.max(...all, 0), min = Math.min(...all, 0);
  const span = max - min || 1;
  const x = (i) => PAD.l + (i / Math.max(1, cols.length - 1)) * (W - PAD.l - PAD.r);
  const y = (v) => PAD.t + (1 - (v - min) / span) * (H - PAD.t - PAD.b);
  const money = drawn[0].s.money;
  // The axis carries the % sign only when EVERY drawn line is a percentage:
  // ROE beside Долг/Капитал shares a numeric scale, not a unit, and the
  // per-row unit lives in the tooltip.
  const pct = drawn.every((d) => d.s.unit === "%");
  const axis = (v) => (money ? moneyAxisLabel(v, lang)
    : `${formatRatio(v, 1, lang)}${pct ? "%" : ""}`);
  const onMove = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    if (!r.width) return;
    const relX = ((e.clientX - r.left) / r.width) * W;
    const i = Math.max(0, Math.min(cols.length - 1,
      nearestPointIndex((relX - PAD.l) / (W - PAD.l - PAD.r), cols.length)));
    setHover(i);
    const wrap = e.currentTarget.parentElement;
    setHoverY(e.clientY - (wrap ? wrap.getBoundingClientRect().top : r.top));
  };

  return (
    <div className="fin-chart">
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", height: "auto" }}
        onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
        {[0, 0.5, 1].map((f, i) => (
          <line key={i} x1={PAD.l} y1={y(min + f * span)} x2={W - PAD.r} y2={y(min + f * span)}
            stroke="currentColor" strokeOpacity="0.16" strokeDasharray="4 6" strokeWidth="0.8" />
        ))}
        {[0, 0.5, 1].map((f, i) => (
          <text key={`l${i}`} x={PAD.l - 8} y={y(min + f * span) + 3.5} textAnchor="end"
            fontSize="10" fill="currentColor" opacity="0.5">{axis(min + f * span)}</text>
        ))}
        {drawn.flatMap((d) => continuousPoints(d.s.values, cols).map((points, index) => {
          const key = `${d.f}:${index}`;
          if (points.length === 1) return <circle key={key} cx={x(points[0].index)} cy={y(points[0].value)} r="3" fill={d.color}/>;
          const path = points.map((point, i) => `${i ? "L" : "M"}${x(point.index).toFixed(1)},${y(point.value).toFixed(1)}`).join(" ");
          return <path key={key} d={path} fill="none" stroke={d.color} strokeWidth="2"
            strokeLinejoin="round" vectorEffect="non-scaling-stroke" />;
        }))}
        {cols.map((c, i) => {
          // A quarterly series can put 15+ columns here; labels every ~60px at
          // most, the ends always named.
          const step = finLabelStep(cols.length, W - PAD.l - PAD.r);
          if (i !== cols.length - 1 && (i % step !== 0 || cols.length - 1 - i < step)) return null;
          return (
            <text key={c} x={x(i)} y={H - 8} fontSize="10" fill="currentColor" opacity="0.5"
              textAnchor={i === 0 ? "start" : i === cols.length - 1 ? "end" : "middle"}>
              {finPeriodLabel(c, true)}
            </text>
          );
        })}
        {hover != null && (
          <>
            <line x1={x(hover)} y1={PAD.t} x2={x(hover)} y2={H - PAD.b}
              stroke="currentColor" strokeOpacity="0.38" strokeDasharray="3 3" />
            {drawn.map((d) => (Number.isFinite(d.s.values[cols[hover]]) ? (
              <circle key={d.f} cx={x(hover)} cy={y(d.s.values[cols[hover]])} r="3.6"
                fill={d.color} stroke="var(--panel, #0b0f1a)" strokeWidth="1.5" />
            ) : null))}
          </>
        )}
      </svg>
      {hover != null && (
        <div className={`cpc-tooltip ${x(hover) > W * 0.62 ? "" : ""}`}
          style={{
            top: `${Math.max(6, hoverY - 40)}px`,
            ...(x(hover) > W * 0.62
              ? { right: `calc(${((W - x(hover)) / W) * 100}% + 12px)` }
              : { left: `calc(${(x(hover) / W) * 100}% + 12px)` }),
          }}>
          <div className="cpc-tt-date">{finPeriodLabel(cols[hover])}</div>
          {drawn.map((d) => {
            const v = d.s.values[cols[hover]];
            return (
              <div className="cpc-tt-row" key={d.f}>
                <span><i className="fin-tt-dot" style={{ background: d.color }} />{seriesLabel(d.f, series, lang)}</span>
                <b>{!Number.isFinite(v) ? "—"
                  : d.s.money ? formatBillionAmount(v, lang)
                  : `${formatRatio(v, 2, lang)}${d.s.unit === "%" ? "%" : ""}`}</b>
              </div>
            );
          })}
        </div>
      )}
      <div className="fin-legend">
        {drawn.map((d) => (onToggle ? (
          <button key={d.f} type="button" className="fin-legend-item clickable"
            onClick={() => onToggle(d.f)}>
            <i style={{ background: d.color }} />{seriesLabel(d.f, series, lang)}
          </button>
        ) : (
          <span key={d.f} className="fin-legend-item">
            <i style={{ background: d.color }} />{seriesLabel(d.f, series, lang)}
          </span>
        )))}
      </div>
    </div>
  );
}

// The same series as columns of bars. A line says "this is the shape of a
// trend"; a bar says "this is how big each period was" — for revenue or profit,
// which is what most readers open this tab for, the second is the honest picture,
// and a line between two annual points implies twelve months of movement nobody
// measured.
//
// Deliberately the same frame as FinancialsChart — same viewBox, padding, axis
// formatter, palette and tooltip — so switching the view does not re-teach the
// reader where to look. The zero line is drawn, not implied: on this market a
// year of losses is common, and a bar hanging below the axis has to hang from
// something.
function FinancialsBars({ fields, series, periods, lang, colorOf, onToggle }) {
  const [hover, setHover] = React.useState(null);
  const [hoverY, setHoverY] = React.useState(0);
  const { W, H, PAD } = useFinancialChartFrame();
  const cols = periods;
  const drawn = fields
    .map((f, i) => ({ f, color: colorOf ? colorOf(f) : FIN_CHART_COLORS[i % FIN_CHART_COLORS.length], s: series[f] }))
    .filter((d) => d.s && cols.some((c) => Number.isFinite(d.s.values[c])));
  if (drawn.length === 0 || cols.length === 0) return null;

  const all = drawn.flatMap((d) => cols.map((c) => d.s.values[c]).filter(Number.isFinite));
  const max = Math.max(...all, 0), min = Math.min(...all, 0);
  const span = max - min || 1;
  const plot = W - PAD.l - PAD.r;
  const y = (v) => PAD.t + (1 - (v - min) / span) * (H - PAD.t - PAD.b);
  const zero = y(0);
  const money = drawn[0].s.money;
  const pct = drawn.every((d) => d.s.unit === "%");
  const axis = (v) => (money ? moneyAxisLabel(v, lang)
    : `${formatRatio(v, 1, lang)}${pct ? "%" : ""}`);
  // One slot per period, the bars of a period sharing it. A tenth of the slot
  // stays empty on each side so neighbouring periods do not touch.
  const slot = plot / cols.length;
  const groupW = slot * 0.8;
  const barW = Math.max(1.5, groupW / drawn.length);
  const slotX = (i) => PAD.l + i * slot;
  const onMove = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    if (!r.width) return;
    const relX = ((e.clientX - r.left) / r.width) * W;
    const i = Math.max(0, Math.min(cols.length - 1, Math.floor((relX - PAD.l) / slot)));
    setHover(i);
    const wrap = e.currentTarget.parentElement;
    setHoverY(e.clientY - (wrap ? wrap.getBoundingClientRect().top : r.top));
  };

  return (
    <div className="fin-chart">
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", height: "auto" }}
        onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
        {[0, 0.5, 1].map((f, i) => (
          <line key={i} x1={PAD.l} y1={y(min + f * span)} x2={W - PAD.r} y2={y(min + f * span)}
            stroke="currentColor" strokeOpacity="0.16" strokeDasharray="4 6" strokeWidth="0.8" />
        ))}
        {[0, 0.5, 1].map((f, i) => (
          <text key={`l${i}`} x={PAD.l - 8} y={y(min + f * span) + 3.5} textAnchor="end"
            fontSize="10" fill="currentColor" opacity="0.5">{axis(min + f * span)}</text>
        ))}
        {min < 0 && (
          <line x1={PAD.l} y1={zero} x2={W - PAD.r} y2={zero}
            stroke="currentColor" strokeOpacity="0.45" strokeWidth="1" />
        )}
        {hover != null && (
          <rect x={slotX(hover)} y={PAD.t} width={slot} height={H - PAD.t - PAD.b}
            fill="currentColor" opacity="0.06" />
        )}
        {cols.map((c, i) => drawn.map((d, k) => {
          const v = d.s.values[c];
          if (!Number.isFinite(v)) return null;
          const top = Math.min(y(v), zero);
          // A period whose value rounds to nothing still gets a visible sliver:
          // «0» and «not filed» are different statements and the chart must not
          // render them the same way.
          const height = Math.max(1, Math.abs(zero - y(v)));
          const x = slotX(i) + (slot - groupW) / 2 + k * barW;
          return <rect key={`${c}-${d.f}`} x={x.toFixed(1)} y={top.toFixed(1)}
            width={Math.max(1, barW - 1.5).toFixed(1)} height={height.toFixed(1)}
            fill={d.color} rx={Math.min(2, barW / 3)} />;
        }))}
        {cols.map((c, i) => {
          const step = finLabelStep(cols.length, plot);
          if (i !== cols.length - 1 && (i % step !== 0 || cols.length - 1 - i < step)) return null;
          return (
            <text key={c} x={slotX(i) + slot / 2} y={H - 8} fontSize="10" fill="currentColor"
              opacity="0.5" textAnchor="middle">{finPeriodLabel(c, true)}</text>
          );
        })}
      </svg>
      {hover != null && (
        <div className="cpc-tooltip"
          style={{
            top: `${Math.max(6, hoverY - 40)}px`,
            ...((slotX(hover) + slot / 2) > W * 0.62
              ? { right: `calc(${((W - slotX(hover)) / W) * 100}% + 12px)` }
              : { left: `calc(${((slotX(hover) + slot) / W) * 100}% + 12px)` }),
          }}>
          <div className="cpc-tt-date">{finPeriodLabel(cols[hover])}</div>
          {drawn.map((d) => {
            const v = d.s.values[cols[hover]];
            return (
              <div className="cpc-tt-row" key={d.f}>
                <span><i className="fin-tt-dot" style={{ background: d.color }} />{seriesLabel(d.f, series, lang)}</span>
                <b>{!Number.isFinite(v) ? "—"
                  : d.s.money ? formatBillionAmount(v, lang)
                  : `${formatRatio(v, 2, lang)}${d.s.unit === "%" ? "%" : ""}`}</b>
              </div>
            );
          })}
        </div>
      )}
      <div className="fin-legend">
        {drawn.map((d) => (onToggle ? (
          <button key={d.f} type="button" className="fin-legend-item clickable"
            onClick={() => onToggle(d.f)}>
            <i style={{ background: d.color }} />{seriesLabel(d.f, series, lang)}
          </button>
        ) : (
          <span key={d.f} className="fin-legend-item">
            <i style={{ background: d.color }} />{seriesLabel(d.f, series, lang)}
          </span>
        )))}
      </div>
    </div>
  );
}

// How the financial section is drawn. Three, because that is what the customer
// asked for and because they answer three different questions: a line for the
// trend, bars for the size of each period, the table for the figures themselves.
const FIN_DASHBOARDS = [
  { key: "line", label: ["Линейный", "Chizmali", "Line"] },
  { key: "bar", label: ["Столбчатый", "Ustunli", "Bars"] },
  { key: "table", label: ["Таблица", "Jadval", "Table"] },
];

// v2 resets the old table-first preference after historical series were
// restored. The financial page should open with its trend visible; a reader's
// later choice of bars or table is still remembered under this new key.
const FIN_DASHBOARD_KEY = "uz_fin_dashboard_v2";

// The «Сплиты» sub-tab: the events every price series on the site is
// back-adjusted by, shown as their own record — uzse.uz's «Список сплитов» with
// its date and coefficient, and the verified issues it does not list, because a
// holder's 3× on ALSM is the two together. A line of uzse.uz's that the prices
// do not show says so and stays out of the total. For most securities the honest
// content is «не зафиксировано», and that renders as a sentence, not as an empty
// table.
function CompanySplitsTable({ items, lang }) {
  const t = React.useCallback((ru, uz, en) => (lang === "uz" ? uz : lang === "en" ? en : ru), [lang]);
  const locale = lang === "en" ? "en-US" : "ru-RU";
  if (items === null) return <div className="chart-loading muted">{t("Загрузка…", "Yuklanmoqda…", "Loading…")}</div>;
  const rows = items || [];
  if (rows.length === 0) return (
    <div className="panel" style={{ padding: 32, textAlign: "center" }}>
      <p className="muted">{t("Сплитов и бесплатных дополнительных эмиссий по этой бумаге не зафиксировано",
                              "Bu qog'oz bo'yicha splitlar va bepul qo'shimcha emissiyalar qayd etilmagan",
                              "No splits or free additional issues on record for this security")}</p>
    </div>
  );
  const fmtDate = (d) => (d ? new Date(d).toLocaleDateString(locale, { year: "numeric", month: "short", day: "numeric" }) : "—");
  const fmtN = (v) => Number(v).toLocaleString(locale, { maximumFractionDigits: 2 });
  // «1 → 1,69» on its own is a riddle; the sentence beside it is the row.
  const effectLabel = (r) => {
    const n = Number(r.ratio) || 1;
    if (n < 1) return t(`каждые ${fmtN(1 / n)} акций объединены в одну`,
                        `har ${fmtN(1 / n)} ta aksiya bittaga birlashtirildi`,
                        `every ${fmtN(1 / n)} shares were merged into one`);
    if (r.kind === "bonus") {
      const per100 = roundedDisplayValue((n - 1) * 100);
      return t(`держателю бесплатно начислено ${fmtN(per100)} новых акций на каждые 100`,
               `har 100 aksiyaga ${fmtN(per100)} ta yangi aksiya bepul qo'shildi`,
               `${fmtN(per100)} new shares credited free for every 100 held`);
    }
    return t(`каждая акция раздроблена на ${fmtN(n)}`,
             `har bir aksiya ${fmtN(n)} taga bo'lindi`,
             `each share was split into ${fmtN(n)}`);
  };
  // The events compound: one pre-2024 ALKB share is 121 × 205/121 = 205 of
  // today's, and that product — not either row alone — is what explains the
  // step a reader remembers seeing in an unadjusted price.
  const restated = rows.filter((r) => r.prices_adjusted !== false);
  const total = restated.reduce((acc, r) => acc * (Number(r.ratio) || 1), 1);
  const ratioLabel = (n) => (n < 1 ? `${fmtN(1 / n)} → 1` : `1 → ${fmtN(n)}`);
  const sources = (r) => [r.exchange_source, r.source]
    .filter((href, i, all) => href && all.indexOf(href) === i)
    .map((href) => <a key={href} href={safeHref(href)} target="_blank" rel="noreferrer">{href === r.exchange_source ? "uzse.uz" : "openinfo"} ↗</a>);
  return (
    <div className="panel fin-panel">
      <div className="fin-table-wrap">
        <table className="fin-table splits-table">
          <thead>
            <tr>
              <th scope="col" className="splits-col-date">{t("Дата", "Sana", "Date")}</th>
              <th scope="col" className="splits-col-kind">{t("Событие", "Hodisa", "Event")}</th>
              <th scope="col" className="num splits-col-ratio">{t("Коэффициент", "Koeffitsiyent", "Ratio")}</th>
              <th scope="col">{t("Что произошло", "Nima bo'ldi", "What happened")}</th>
              <th scope="col" className="splits-col-src">{t("Источник", "Manba", "Source")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                <td>{fmtDate(r.exchange_date || r.ex_date)}</td>
                <td><span className={`splits-kind splits-kind--${r.kind === "bonus" ? "bonus" : "split"}`}>{shareActionName(r.kind, lang)}</span></td>
                <td className="num">{ratioLabel(Number(r.ratio) || 1)}</td>
                <td className="splits-effect">{effectLabel(r)}{r.prices_adjusted === false && t(
                  "; цены до этой даты не пересчитаны: на графике этого сплита не видно",
                  "; bu sanagacha narxlar qayta hisoblanmagan: grafikda bu split ko'rinmaydi",
                  "; prices before this date are not restated: they show no such split")}</td>
                <td className="splits-src">{sources(r).length ? sources(r) : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="fin-note muted">
        {restated.length > 1 && (
          <>{t("Итого одна акция до всех событий — это ", "Jami: barcha hodisalargacha bitta aksiya — bugungi ", "In total one pre-event share is ")}
            <strong>{fmtN(total)}</strong>
            {t(" сегодняшних. ", " ta aksiya. ", " of today's. ")}</>
        )}
        {t("Дата — из списка сплитов uzse.uz, а если события там нет — первая торговая сессия на новом количестве акций. Цены на графиках и в истории до этой сессии пересчитаны на сегодняшнюю акцию, если в строке не сказано иное; объёмы торгов не пересчитываются.",
           "Sana — uzse.uz splitlar ro'yxatidan, u yerda bo'lmasa — yangi aksiyalar sonidagi birinchi savdo sessiyasi. Qatorda boshqacha aytilmagan bo'lsa, grafik va tarixdagi shu sessiyagacha bo'lgan narxlar bugungi aksiyaga qayta hisoblangan; savdo hajmlari qayta hisoblanmaydi.",
           "The date comes from uzse.uz's list of splits or, for an event it does not list, is the first session traded on the new share count. Prices on the charts and in the history before that session are restated onto today's share unless the row says otherwise; traded volumes are not restated.")}
      </p>
    </div>
  );
}

// «отчётов за 3 и 9 мес. 2025» — the filings whose opening balance settled a
// year-end, named the way a reader says them, never as 2025Q1.
function openingFilings(periods = [], lang = "ru") {
  const language = lang === "uz" || lang === "en" ? lang : "ru";
  const byYear = new Map();
  for (const period of periods) {
    const match = /^(\d{4})Q([1-4])$/.exec(String(period));
    if (!match) continue;
    const entry = byYear.get(match[1]) || { months: [], annual: false };
    if (match[2] === "4") entry.annual = true; else entry.months.push(Number(match[2]) * 3);
    byYear.set(match[1], entry);
  }
  const and = { ru: " и ", uz: " va ", en: " and " }[language];
  const parts = [];
  let count = 0;
  for (const [year, { months, annual }] of byYear) {
    count += months.length + (annual ? 1 : 0);
    if (months.length) parts.push({
      ru: `${months.join(and)} мес. ${year}`,
      uz: `${year} yil ${months.join(and)} oylik`,
      en: `${months.map((m) => `${m}-month`).join(and)} ${year}`,
    }[language]);
    if (annual) parts.push({ ru: `${year} год`, uz: `${year} yillik`, en: `${year} annual` }[language]);
  }
  const list = parts.join(and);
  if (language === "ru") return `${count > 1 ? "отчётов" : "отчёта"} за ${list}`;
  if (language === "uz") return `${list} ${count > 1 ? "hisobotlaridan" : "hisobotidan"}`;
  return `the ${list} ${count > 1 ? "filings" : "filing"}`;
}

const billions = (value, lang) => `${formatBillionAmount(value / 1e9, lang)} ${{ ru: "млрд", uz: "mlrd", en: "bn" }[lang === "uz" || lang === "en" ? lang : "ru"]}`;

function FinancialPassportDialog({ passport, loading, field, rowLabel, period, lang, onClose }) {
  const [downloadError, setDownloadError] = React.useState('');
  const openDocument = (event, open) => {
    const url = new URL(event.currentTarget.href);
    if (url.origin !== window.location.origin || !url.pathname.startsWith('/api/')) return;
    event.preventDefault();
    setDownloadError('');
    downloadFile(url.href, 'report', fetch, {open})
      .catch(() => setDownloadError(t('Не удалось загрузить документ', 'Hujjatni yuklab bo‘lmadi', 'Could not load document')));
  };
  const dialogRef = React.useRef(null);
  const closeRef = React.useRef(null);
  const t = React.useCallback((ru, uz, en) => (lang === "uz" ? uz : lang === "en" ? en : ru), [lang]);
  const titleId = `financial-passport-${String(field || "value").replace(/[^a-zA-Z0-9_-]/g, "-")}`;
  const source = passport?.source;

  React.useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeRef.current?.focus();
    const onKey = (event) => {
      if (event.key === "Escape") { event.preventDefault(); onClose(); }
    };
    document.addEventListener("keydown", onKey);
    return () => { document.body.style.overflow = previousOverflow; document.removeEventListener("keydown", onKey); };
  }, [onClose]);

  // The row this issuer's table names the value by comes first: a bank's
  // net_revenue row is «Совокупные доходы», never the generic «Выручка».
  const label = rowLabel || passport?.filed_label || finLabel(field, lang);
  const stateLabel = passport?.status === "SOURCED"
    ? t("Источник подтверждён", "Manba tasdiqlangan", "Source linked")
    : passport?.status === "DERIVED"
      ? t("Рассчитано платформой", "Platforma hisoblagan", "Calculated by the platform")
      : passport?.status === "NEXT_OPENING"
        ? t("Итог на начало следующего года", "Keyingi yil boshidagi jami", "Next year's opening balance")
        : passport?.status === "PASSIVE_TOTAL"
          ? t("Строка 31 отчёта", "Hisobotning 31-satri", "Line 31 of the filing")
          : t("Паспорт источника недоступен", "Manba pasporti mavjud emas", "Source passport unavailable");
  const explained = ["SOURCED", "DERIVED", "NEXT_OPENING", "PASSIVE_TOTAL"].includes(passport?.status);
  // The check line 31 passed, in the filing's own figures: 25 + 30 = 31.
  const passive = passport?.status === "PASSIVE_TOTAL" && Number.isFinite(passport.liabilities) && Number.isFinite(passport.equity)
    ? `: ${t("обязательства", "majburiyatlar", "liabilities")} ${billions(passport.liabilities, lang)} + ${t("капитал", "kapital", "equity")} ${billions(passport.equity, lang)} = ${billions(passport.value, lang)}`
    : "";

  return createPortal((
    <div className="company-insight-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <article ref={dialogRef} className="company-insight-dialog financial-passport-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <header className="company-insight-dialog-head">
          <button ref={closeRef} className="company-insight-close" type="button" onClick={onClose}
            aria-label={t("Закрыть паспорт источника", "Manba pasportini yopish", "Close source passport")}>×</button>
          <div>
            <div className="company-insight-eyebrow">{t("Паспорт значения", "Qiymat pasporti", "Value passport")}</div>
            <h2 id={titleId}>{label}</h2>
            <p>{finPeriodLabel(period)}</p>
          </div>
        </header>
        {loading ? <div className="chart-loading muted" style={{ padding: "28px 0" }}>{t("Загрузка…", "Yuklanmoqda…", "Loading…")}</div> : (
          <div className="financial-passport-copy">
            <div className={`financial-passport-status ${passport?.status || "unknown"}`}>{stateLabel}</div>
            {passport?.status === "SOURCED" && source && (
              <dl className="financial-passport-grid">
                {passportRows(source, passport, lang).map(({ key, label: name, value, href }) => (
                  <div key={key}><dt>{name}</dt><dd>{value}{href && <> · <a href={safeHref(href)} target="_blank" rel="noreferrer">CBU</a></>}</dd></div>
                ))}
              </dl>
            )}
            {passport?.status === "DERIVED" && (
              <section className="financial-passport-formula">
                <span>{t("Формула", "Formula", "Formula")}</span>
                <code>{passport.formula}</code>
                <p>{t("Это расчёт платформы. Откройте входные значения в таблице, чтобы увидеть их источники.", "Bu platforma hisobi. Manbalarni ko‘rish uchun jadvaldagi kirish qiymatlarini oching.", "This is a platform calculation. Open its input values in the table to inspect their filing sources.")}</p>
              </section>
            )}
            {passport?.status === "NEXT_OPENING" && (
              <p className="financial-passport-reason">{t(
                `Годовой отчёт указывает итог актива ${billions(passport.filed_value, lang)}, и он не сходится с капиталом и обязательствами того же отчёта. Показано ${billions(passport.value, lang)} — итог на начало следующего года из ${openingFilings(passport.source_periods, lang)}.`,
                `Yillik hisobotda aktiv jami ${billions(passport.filed_value, lang)}, u shu hisobotdagi kapital va majburiyatlarga mos kelmaydi. ${billions(passport.value, lang)} ko‘rsatilgan — keyingi yil boshidagi jami, ${openingFilings(passport.source_periods, lang)} olingan.`,
                `The annual states total assets of ${billions(passport.filed_value, lang)}, which does not match its own equity and liabilities. Shown is ${billions(passport.value, lang)}, the next year's opening balance from ${openingFilings(passport.source_periods, lang)}.`)}</p>
            )}
            {passport?.status === "PASSIVE_TOTAL" && (
              <p className="financial-passport-reason">{t(
                `В отчёте строка «14. Итого активов» пустая или 0. Вместо неё показана строка «31. Итого обязательств и собственного капитала»${passive}.`,
                `Hisobotda «14. Aktivlar jami» satri bo‘sh yoki 0. Uning o‘rniga «31. Majburiyatlar va xususiy kapital jami» satri ko‘rsatilgan${passive}.`,
                `The filing leaves line 14, total assets, blank or zero. Shown instead is line 31, total liabilities and equity${passive}.`)}</p>
            )}
            {!explained && (
              <p className="financial-passport-reason">{
                passport?.status === "NO_SOURCE_PASSPORT"
                  ? t("Значение взято из строк формы отчёта; отдельный паспорт источника для этого показателя пока не заведён.", "Qiymat hisobot shakli satrlaridan olingan; bu ko‘rsatkich uchun alohida manba pasporti hali yaratilmagan.", "The value is taken from the filing's form lines; no separate source passport is defined for this indicator yet.")
                  : passport?.status === "NO_DATA"
                    ? t("Разобранного значения из отчёта за этот период нет.", "Bu davr uchun hisobotdan ajratilgan qiymat yo‘q.", "No parsed filing value exists for this period.")
                    : passport?.reason || t("Для этого значения нет проверяемой связи с исходным документом.", "Bu qiymat uchun asl hujjat bilan tekshiriladigan bog‘lanish yo‘q.", "This value has no verifiable link to a source document.")
              }</p>
            )}
            {passport?.reason && passport?.status === "SOURCED" && <p className="financial-passport-reason">{passport.reason}</p>}
            {passport?.filing_links?.map(({ url, period, code }) => (
              <a key={url} className="company-insight-action" href={safeHref(url)} target="_blank" rel="noreferrer">
                {t("Открыть отчёт", "Hisobotni ochish", "Open filing")} · {finPeriodLabel(period)}{code ? ` · ${t("строка", "satr", "line")} ${code}` : ""} ↗
              </a>
            ))}
            {source?.excel_url && <a className="company-insight-action" href={safeHref(source.excel_url)} target="_blank" rel="noreferrer">{t("Открыть Excel-отчёт ↗", "Excel hisobotni ochish ↗", "Open Excel report ↗")}</a>}
            {downloadError && <p role="alert">{downloadError}</p>}
            {!source?.excel_url && (source?.rendered_url || source?.archived_url || source?.pdf_url) && <a className="company-insight-action" href={safeHref(source.rendered_url || source.archived_url || source.pdf_url)} onClick={event => openDocument(event, true)} target="_blank" rel="noreferrer">{t("Открыть PDF-отчёт ↗", "PDF hisobotni ochish ↗", "Open PDF report ↗")}</a>}
            {source?.rendered_url && source?.archived_url && <a className="company-insight-action" href={safeHref(source.archived_url)} onClick={event => openDocument(event, false)} target="_blank" rel="noreferrer">{t("Скачать оригинал ↗", "Asl hujjatni yuklab olish ↗", "Download original ↗")}</a>}
          </div>
        )}
      </article>
    </div>
  ), document.body);
}

function CompanyFinancialsTab({ currency = "UZS", ticker, ratios, series, periods, loading, lang, standard = "NSBU", freq = "annual", onFreqChange, splits, dataGaps = [], periodBasis, scope, onScopeChange, section: sectionProp, onSectionChange, organizationType, incomeLayout }) {
  const t = React.useCallback((ru, uz, en) => (lang === "uz" ? uz : lang === "en" ? en : ru), [lang]);
  // A host may steer the sub-tab: the catalog terminal opens PL, BS and RAT as
  // sections of this one view. A click is still the tab's own (the host only
  // hears about it), so a sub-tab the host has no code for, such as «Сплиты»,
  // still opens.
  const [section, setOwnSection] = React.useState(sectionProp || "income");
  React.useEffect(() => { if (sectionProp) setOwnSection(sectionProp); }, [sectionProp]);
  const setSection = (key) => { setOwnSection(key); onSectionChange?.(key); };
  // Which lines the chart draws, per section (annual and quarterly sections
  // share a key space, which is fine — «income» means the same lines in both).
  // Unset = the section's default; from the first click the reader owns it.
  const [chartSel, setChartSel] = React.useState({});
  const [passport, setPassport] = React.useState(null);
  const [passportTarget, setPassportTarget] = React.useState(null);
  const [passportLoading, setPassportLoading] = React.useState(false);
  // Line | Bars | Table — the reader's choice, remembered. Exclusive on purpose:
  // «TABLE» is one of the three, so it cannot also be permanently underneath the
  // other two, and a chart with the whole table below it is what this tab was.
  const [dashboard, setDashboard] = React.useState(() => {
    try {
      const saved = localStorage.getItem(FIN_DASHBOARD_KEY);
      if (FIN_DASHBOARDS.some((d) => d.key === saved)) return saved;
    } catch (e) { /* ignore */ }
    return "line";
  });
  React.useEffect(() => {
    try { localStorage.setItem(FIN_DASHBOARD_KEY, dashboard); } catch (e) { /* ignore */ }
  }, [dashboard]);
  const quarterly = freq === "quarterly";
  // ТЗ v2 §5: a figure kept but in doubt. The server marks it; the page says why.
  const warningReason = (code) => {
    if (code === "REPEATED_VALUE") return t(
      "Совпадает с прошлым периодом до последней цифры — возможно, отчёт скопирован. Рост не считается.",
      "Oldingi davr bilan oxirgi raqamigacha bir xil — hisobot ko‘chirilgan bo‘lishi mumkin. O‘sish hisoblanmaydi.",
      "Exactly the same as the previous period — the filing may be a copy. Growth is not formed.");
    if (code === "JUMP") return t(
      "Изменилось больше чем в 8 раз к прошлому периоду — проверьте единицы отчёта. Рост не считается.",
      "Oldingi davrga nisbatan 8 martadan ko‘p o‘zgardi — hisobot birliklarini tekshiring. O‘sish hisoblanmaydi.",
      "Changed more than eightfold on the previous period — check the filing's units. Growth is not formed.");
    if (code === "OTHER_ABOVE_REVENUE") return t(
      "Прочие доходы больше выручки — проверьте по исходному отчёту.",
      "Boshqa daromadlar tushumdan katta — manba hisobotida tekshiring.",
      "Other income exceeds revenue — check against the source filing.");
    return code ? t("Значение под вопросом.", "Qiymat shubhali.", "This figure is in doubt.") : "";
  };
  const doubtful = (f, p) => Boolean(series[f]?.warnings?.[p]);
  const gapReason = (code, gap = {}) => {
    if (code === "FROM_COMPARATIVE") return t(
      `Отдельного отчёта за год нет: цифры взяты из колонки «прошлый год» годового отчёта за ${gap.source_year}.`,
      `Yil uchun alohida hisobot yo‘q: raqamlar ${gap.source_year} yillik hisobotining «o‘tgan yil» ustunidan olingan.`,
      `No filing of its own: figures taken from the prior-year column of the ${gap.source_year} annual.`);
    if (code === "BALANCE_MISMATCH") {
      const sides = Number.isFinite(gap.assets) && Number.isFinite(gap.equity_and_liabilities);
      return t(
        `Итог актива${sides ? ` (${billions(gap.assets, lang)})` : ""} не равен сумме капитала и обязательств${sides ? ` (${billions(gap.equity_and_liabilities, lang)})` : ""}; какой из итогов верен, установить нельзя — значения не показаны.`,
        `Aktiv jami${sides ? ` (${billions(gap.assets, lang)})` : ""} kapital va majburiyatlar yig‘indisiga${sides ? ` (${billions(gap.equity_and_liabilities, lang)})` : ""} teng emas; qaysi jami to‘g‘riligini aniqlab bo‘lmaydi — qiymatlar ko‘rsatilmagan.`,
        `Total assets${sides ? ` (${billions(gap.assets, lang)})` : ""} do not equal equity plus liabilities${sides ? ` (${billions(gap.equity_and_liabilities, lang)})` : ""}; which is right cannot be told, so none of them is shown.`);
    }
    if (code === "ASSETS_FROM_NEXT_OPENING") {
      const filed = Number.isFinite(gap.filed_value) && gap.filed_value > 0;
      return filed ? t(
        `Итог актива в годовом отчёте (${billions(gap.filed_value, lang)}) не сходится с капиталом и обязательствами; показан итог на начало следующего года из ${openingFilings(gap.source_periods, lang)}.`,
        `Yillik hisobotdagi aktiv jami (${billions(gap.filed_value, lang)}) kapital va majburiyatlarga mos kelmaydi; keyingi yil boshidagi jami ${openingFilings(gap.source_periods, lang)} olingan.`,
        `The annual's total assets (${billions(gap.filed_value, lang)}) do not match its equity and liabilities; shown is the next year's opening balance from ${openingFilings(gap.source_periods, lang)}.`) : t(
        `Итог актива в годовом отчёте не заполнен; показан итог на начало следующего года из ${openingFilings(gap.source_periods, lang)}.`,
        `Yillik hisobotda aktiv jami to‘ldirilmagan; keyingi yil boshidagi jami ${openingFilings(gap.source_periods, lang)} olingan.`,
        `The annual leaves total assets blank; shown is the next year's opening balance from ${openingFilings(gap.source_periods, lang)}.`);
    }
    if (code === "ASSETS_FROM_PASSIVE_TOTAL") return t(
      "В отчёте строка «Итого активов» пустая или 0; показана строка 31 — сумма обязательств и капитала.",
      "Hisobotda «Aktivlar jami» satri bo‘sh yoki 0; 31-satr — majburiyatlar va kapital yig‘indisi ko‘rsatilgan.",
      "The filing's total assets line is blank or zero; shown is line 31, the sum of liabilities and equity.");
    if (code === "ASSET_SIDE_REJECTED") {
      const filed = Number.isFinite(gap.filed_value) && gap.filed_value > 0 ? ` (${billions(gap.filed_value, lang)})` : "";
      return t(
        `Не показано: актив годового отчёта отклонён — его итог${filed} не сходится с капиталом и обязательствами.`,
        `Ko‘rsatilmagan: yillik hisobot aktivi rad etilgan — uning jami${filed} kapital va majburiyatlarga mos kelmaydi.`,
        `Not shown: the annual's asset side is rejected — its total${filed} does not match equity and liabilities.`);
    }
    if (code === "BALANCE_REPEATED") {
      const source = reportPeriodLabel(gap.source_period, lang);
      return t(
        `Баланс совпадает с балансом за ${source} до последней цифры: в отчёте повторён прошлый баланс — значения не показаны.`,
        `Balans ${source} balansi bilan oxirgi raqamigacha bir xil: hisobotda oldingi balans takrorlangan — qiymatlar ko‘rsatilmagan.`,
        `The balance sheet is identical to the ${source} balance sheet to the last digit: the filing repeats the earlier balance, so its figures are not shown.`);
    }
    if (code === "NO_ASSET_TOTAL") return t(
      "В отчёте строка «Итого активов» пустая или 0 — баланс за этот период не показан.",
      "Hisobotda «Aktivlar jami» satri bo‘sh yoki 0 — bu davr balansi ko‘rsatilmagan.",
      "The filing's total assets line is blank or zero, so this period's balance sheet is not shown.");
    if (code === "RATIO_ON_REPLACED_ASSETS") return t(
      "Источник рассчитал коэффициент по итогу актива из годового отчёта, который здесь заменён итогом на начало следующего года; коэффициент не показан.",
      "Manba koeffitsiyentni yillik hisobotdagi aktiv jamidan hisoblagan, u bu yerda keyingi yil boshidagi jami bilan almashtirilgan; koeffitsiyent ko‘rsatilmagan.",
      "The source computed this ratio from the annual's total assets, which is replaced here by the next year's opening balance; the ratio is not shown.");
    if (code === "EMPTY_SOURCE_FILING") return t("В источнике опубликован пустой баланс.", "Manbada bo‘sh balans e'lon qilingan.", "The source filing contains an empty balance sheet.");
    if (code === "INCONSISTENT_CUMULATIVE_INCOME") return t("Показатели дохода в отчётах противоречат друг другу.", "Hisobotlardagi daromad ko‘rsatkichlari bir-biriga zid.", "Income figures conflict between source filings.");
    if (code === "EMPTY_REPORT") return t("Отчёт за этот период опубликован пустым: все строки — нули.", "Bu davr hisoboti bo‘sh e’lon qilingan: barcha satrlar nol.", "The filing for this period was published empty: every line is nought.");
    if (code === "FORM_CHANGED") return t("Эмитент сменил форму отчётности: сравнение с прошлыми периодами приблизительное.", "Emitent hisobot shaklini o‘zgartirdi: oldingi davrlar bilan taqqoslash taxminiy.", "The issuer changed its reporting form: comparison with earlier periods is approximate.");
    if (code === "SOURCES_DISAGREE" && gap.form_adds_up) return t("Значение за этот период взято из другого отчёта и не сходится со строками формы; строки формы сходятся между собой, поэтому показаны они.", "Bu davr qiymati boshqa hisobotdan olingan va shakl satrlariga mos kelmaydi; shakl satrlari o‘zaro mos keladi, shuning uchun ular ko‘rsatilgan.", "This period's figure comes from another filing and does not agree with the form lines; the form's own lines add up, so they are shown instead.");
    if (code === "SOURCES_DISAGREE") return t("Итог за этот период взят из другого отчёта, чем строки формы, и с ними не сходится; какой из отчётов верен, установить нельзя — значения не показаны.", "Bu davr yakuni shakl satrlaridan boshqa hisobotdan olingan va ularga mos kelmaydi; qaysi hisobot to‘g‘riligini aniqlab bo‘lmaydi — qiymatlar ko‘rsatilmagan.", "This period's total comes from another filing than the form lines and does not agree with them; which is right cannot be told, so neither is shown.");
    if (code === "LINES_COPIED") return t("Две строки отчёта за этот период совпадают до последней цифры — одна скопирована в другую; обе не показаны.", "Bu davr hisobotining ikki satri oxirgi raqamigacha bir xil — biri ikkinchisiga ko‘chirilgan; ikkalasi ham ko‘rsatilmagan.", "Two lines of this period's filing are identical to the last digit — one was copied into the other; neither is shown.");
    if (code === "FILINGS_DIFFER") return t("В отчётах компании за этот период разные суммы этой строки, её значение не показано.", "Kompaniyaning bu davr hisobotlarida bu satr summalari turlicha, qiymati ko‘rsatilmagan.", "The company's filings give different amounts for this line in this period; its value is not shown.");
    if (code === "FILING_UNSOUND") return t("В одном из отчётов компании за этот период строка пустая или не сходится с другими, её значение не показано.", "Kompaniyaning bu davr hisobotlaridan birida qator bo‘sh yoki boshqalariga mos kelmaydi, qiymati ko‘rsatilmagan.", "In one of the company's filings for this period the line is empty or does not agree with the others; its value is not shown.");
    if (code === "LINE_CORRECTED") {
      const filed = billions(gap.filed_value, lang), lastYear = gap.reason === "PRIOR_YEAR_COST";
      return t(
        `Сумма исправлена. По отчёту компании было бы ${filed}${lastYear ? ": в него попала себестоимость прошлого года" : ""}.`,
        `Summa tuzatilgan. Kompaniya hisoboti bo‘yicha ${filed} bo‘lardi${lastYear ? ": unga o‘tgan yilgi tannarx tushib qolgan" : ""}.`,
        `The amount is corrected. The company's report would give ${filed}${lastYear ? ": it carries last year's cost of sales" : ""}.`);
    }
    if (code === "LINE_CHECK_FAILED") return t("Строка отчёта не сходится с другими его строками, её значение не показано.", "Hisobot qatori uning boshqa qatorlariga mos kelmaydi, qiymati ko‘rsatilmagan.", "This line of the filing does not agree with its other lines; its value is not shown.");
    if (code === "FALSE_ZERO") return t("В отчёте стоит 0 там, где в другие периоды есть сумма: строка не заполнена, показано «—».", "Hisobotda boshqa davrlarda summa bo‘lgan qatorda 0 turibdi: qator to‘ldirilmagan, «—» ko‘rsatilgan.", "The filing shows 0 where other periods have an amount: the line was left blank, shown as «—».");
    if (code === "ZERO_GROSS_LINE") return t("В отчёте вместо суммы дохода или расходов указан 0.", "Hisobotda daromad yoki xarajat summasi o‘rniga 0 ko‘rsatilgan.", "The filing states 0 instead of an income or expense amount.");
    if (code === "MISSING_COMPARATIVE_INPUT") return t("Для расчёта квартала не хватает данных предыдущего периода.", "Chorakni hisoblash uchun oldingi davr ma'lumotlari yetishmaydi.", "A required prior-period figure is unavailable for this quarter.");
    if (code === "UNDER_REVIEW") return t("Данные находятся на проверке.", "Ma'lumotlar tekshirilmoqda.", "These figures are under review.");
    if (code === "UNSUPPORTED_DUPLICATE_PERIOD") return t("Дубликат периода не подтверждён отдельным отчётом.", "Takrorlangan davr alohida hisobot bilan tasdiqlanmagan.", "The duplicate period has no supporting filing.");
    return t("Данные отчёта ещё не получены полностью.", "Hisobot ma'lumotlari hali to‘liq olinmagan.", "The filing's figures have not been fully collected.");
  };
  // A cell blank with no note: a derived line misses one of its inputs; a
  // filed line is not in this period's report.
  const blankReason = (field) => series[field]?.derived
    ? t("Не рассчитывается: за этот период нет одной из строк, из которых он складывается.", "Hisoblanmaydi: bu davr uchun uni tashkil etuvchi satrlardan biri yo‘q.", "Not computed: one of the lines it is built from is missing for this period.")
    : t("В отчёте за этот период этой строки нет.", "Bu davr hisobotida bu satr yo‘q.", "This line is not in the period's filing.");

  const openPassport = React.useCallback((field, period) => {
    if (!ticker) return;
    setPassportTarget({ field, period });
    setPassport(null);
    setPassportLoading(true);
    const params = new URLSearchParams({ period, field, form: standard });
    if (standard === "MSFO" && scope) params.set("scope", scope);
    fetch(`/api/company/${encodeURIComponent(ticker)}/financials/passport?${params.toString()}`)
      .then((response) => response.json())
      .then((body) => setPassport(body?.ok ? body : { status: "NO_SOURCE_PASSPORT" }))
      .catch(() => setPassport({ status: "NO_SOURCE_PASSPORT", reason: t("Не удалось загрузить паспорт источника.", "Manba pasportini yuklab bo‘lmadi.", "The source passport could not be loaded.") }))
      .finally(() => setPassportLoading(false));
  }, [ticker, standard, scope, t]);

  const scopeToggle = standard === "MSFO" && onScopeChange ? (
    <div className="fin-freq" role="group" aria-label={t("Периметр отчётности", "Hisobot qamrovi", "Accounting scope")}>
      {[["consolidated", t("Группа", "Guruh", "Consolidated group")],
        ["separate", t("Отдельная компания", "Alohida kompaniya", "Separate entity")]].map(([code, label]) => (
        <button key={code} type="button" className={`fin-freq-btn ${scope === code ? "active" : ""}`}
          aria-pressed={scope === code} onClick={() => onScopeChange(code)}>{label}</button>
      ))}
    </div>
  ) : null;

  // Годовые | Квартальные. The switch stays on screen in every state —
  // including "this issuer files no quarterlies" — or there is no way back.
  const freqToggle = onFreqChange ? (
    <div className="fin-freq" role="group" aria-label={t("Период", "Davr", "Period")}>
      {[["annual", t("Годовые", "Yillik", "Annual")],
        ["quarterly", t("Квартальные", "Choraklik", "Quarterly")]].map(([k, label]) => (
        <button key={k} type="button"
          className={`fin-freq-btn ${freq === k ? "active" : ""}`}
          onClick={() => onFreqChange(k)}>{label}</button>
      ))}
    </div>
  ) : null;

  if (loading) return (
    <div className="company-financials">
      <div className="fin-subtabs">{scopeToggle}{freqToggle}</div>
      <div className="chart-loading muted">{t("Загрузка…", "Yuklanmoqda…", "Loading…")}</div>
    </div>
  );

  // The server sends newest-first; the table reads oldest → newest, left → right.
  const cols = [...(periods || [])].reverse();
  const has = (f) => series?.[f] && cols.some((p) => Number.isFinite(series[f].values[p]));
  const sections = standard === "MSFO" && has("interest_income")
    ? FIN_SECTIONS.map((sec) => sec.key === "income" ? { ...sec,
      rows: ["interest_income", "interest_expense", "operating_income", "operating_expenses", "net_profit"],
      margins: [], chart: ["interest_income", "operating_income", "net_profit"],
    } : sec) : (quarterly ? FIN_SECTIONS_QUARTER : FIN_SECTIONS);
  const layout = sections
    .map(sec=>organizationType==='fund'&&sec.key==='income'?{...sec,...(incomeLayout==='fund'&&standard==='NSBU'?FUND_INCOME:{rows:['net_profit'],margins:[],chart:['net_profit']})}:sec)
    .map(sec=>organizationType==='bank'&&standard==='NSBU'&&sec.key==='income'?{...sec,...BANK_INCOME}:sec)
    .map(sec=>incomeLayout==='leasing'&&standard==='NSBU'&&sec.key==='income'?{...sec,...LEASING_INCOME}:sec)
    .map(sec=>incomeLayout==='insurance'&&standard==='NSBU'&&sec.key==='income'?{...sec,...INSURANCE_INCOME}:sec)
    .map(sec=>incomeLayout==='commercial'&&standard==='NSBU'&&sec.key==='income'?{...sec,...COMMERCIAL_INCOME}:sec);
  const available = layout
    .map((sec) => {
      const filed = Object.keys(series || {}).filter((field) => series[field]?.statement_section === sec.key);
      return { ...sec, rows: [...(sec.rows || []), ...filed].filter(has), margins: (sec.margins || []).filter(has) };
    })
    .filter((sec) => sec.rows.length + sec.margins.length > 0);

  const incomeRows = new Set(available.filter((sec) => sec.key === "income").flatMap((sec) => [...sec.rows, ...sec.margins]));

  // One note per reason and line, its years merged, the line named:
  // «2018, 2019, 2020: … (Сберегательные депозиты)». Each sub-tab lists the
  // notes on its own rows and its own columns (DRBK's Баланс listed
  // «(Совокупные доходы, Чистая прибыль)», and every tab years with no
  // column), its periods under the columns' own labels («Q3 2026», not
  // «2026Q3»). A line is named when the tab shows it, or when it is a
  // headline of the tab's statement — the lines it charts, and the net
  // profit of the income statement — which the reader looks for even when
  // no column has a figure (UZMK 2025: only liabilities survive). A
  // sub-line with no figure anywhere has no row, and an internal figure has
  // none at all, so naming those sent the reader after rows that are not
  // there (GRBK 2024: savings deposits, earning assets); a note about such
  // lines alone is not listed, nor one about another tab's lines. A note
  // naming no line is about its whole period. With no table on screen,
  // every line with a label is named, as the panel's only account of the gaps.
  const labelled = (field) => finLabel(field, lang) !== field || Boolean(series[field]?.[`label_${lang}`]);
  // Named in the table's row order (Активы, Обязательства, Капитал).
  const rowOrder = [...new Set(layout.flatMap((sec) => [...(sec.rows || []), ...(sec.margins || [])]))];
  const rank = (field) => (rowOrder.includes(field) ? rowOrder.indexOf(field) : rowOrder.length);
  const byRow = (a, b) => rank(a) - rank(b);
  const headlines = (sec) => [...(sec.headlines || sec.chart || []), ...(sec.key === "income" ? ["net_profit"] : [])];
  // A statement with no figure at all has no tab (UZTL's quarterly income,
  // UZMK's 2025): its headline notes are read on the tab that is shown.
  const tabless = layout.filter((l) => l.key !== "ratios" && !available.some((sec) => sec.key === l.key)).flatMap(headlines);
  const notice = (sec) => {
    const own = sec && new Set([...sec.rows, ...sec.margins,
      ...headlines(layout.find((l) => l.key === sec.key) || {}), ...tabless]);
    const named = sec ? (field) => own.has(field) : labelled;
    const columns = new Set(cols);
    const byLine = dataGaps.reduce((groups, gap) => {
      if (sec && !columns.has(gap.period)) return groups;
      const listed = gap.fields || (gap.field ? [gap.field] : []);
      const fields = listed.filter(named);
      if (sec && listed.length > 0 && fields.length === 0) return groups;
      for (const field of fields.length ? fields : [""]) {
        // Notes are told apart by what they say: two whose reason reads the
        // same are one (OCBK: the same «prior period» sentence, sent once with
        // the quarter it needs and once without, made two bullets).
        const key = `${gapReason(gap.code, gap)}\n${field}`;
        const group = groups.get(key) || { ...gap, fields: field ? [field] : [], periods: [] };
        if (!group.periods.includes(gap.period)) group.periods.push(gap.period);
        groups.set(key, group);
      }
      return groups;
    }, new Map());
    // Lines with one reason over the same years share a bullet.
    const gapRows = [...[...byLine.values()].reduce((merged, group) => {
      const periods = [...group.periods].sort();
      const key = `${gapReason(group.code, group)}\n${periods.join(",")}`;
      const row = merged.get(key) || { ...group, key, periods, fields: [] };
      row.fields = [...row.fields, ...group.fields].sort(byRow);
      return merged.set(key, row);
    }, new Map()).values()];
    // The bullet of the newest period first, as the table's newest column.
    // Period keys («2025», «2025Q3») sort as strings.
    const latest = (row) => row.periods[row.periods.length - 1];
    gapRows.sort((a, b) => (latest(a) < latest(b) ? 1 : latest(a) > latest(b) ? -1 : 0));
    return gapRows.length > 0 ? (
      <details className="panel" style={{ padding: "12px 16px", marginBottom: 12 }}>
        <summary>{t("Некоторые финансовые данные недоступны", "Ayrim moliyaviy ma'lumotlar mavjud emas", "Some financial figures are unavailable")}</summary>
        <ul>{gapRows.map((gap) => (
          <li key={gap.key}>
            {gap.periods.map((p) => finPeriodLabel(p)).join(", ")}: {gapReason(gap.code, gap)}
            {gap.fields.length > 0 && ` (${gap.fields.map((field) => seriesLabel(field, series, lang)).join(", ")})`}
          </li>
        ))}</ul>
      </details>
    ) : null;
  };
  const gapNotice = notice(null);

  // 66 of ~110 issuers file quarterlies; for the rest this view is honestly
  // empty. The annual fallback below must not answer for it — a reader who
  // asked for quarters and got a single year's ratios would take them for one.
  if (available.length === 0 && quarterly) {
    return (
      <div className="company-financials">
        <div className="fin-subtabs">{scopeToggle}{freqToggle}</div>
        <div className="panel" style={{ padding: 32, textAlign: "center" }}>
          <p className="muted">{t("Квартальные финансовые данные пока недоступны. Опубликованные документы можно проверить во вкладке «Отчётность».",
                                  "Choraklik moliyaviy ma'lumotlar hozircha mavjud emas. E'lon qilingan hujjatlarni Hisobotlar bo‘limida tekshiring.",
                                  "Quarterly figures are not available yet. Check the Reports tab for published documents.")}</p>
          {gapNotice}
        </div>
      </div>
    );
  }

  // Nothing in the fact store.  The legacy ratios cache has no reliable
  // accounting-standard dimension, so it is a NSBU-only fallback.  Reusing it
  // while the reader selected IFRS would put a familiar number under a false
  // label — the exact cross-standard substitution the product prohibits.
  if (available.length === 0) {
    if (standard !== "NSBU") return (
      <div className="company-financials">
        <div className="fin-subtabs">{scopeToggle}{freqToggle}</div>
        <div className="panel" style={{ padding: 32, textAlign: "center" }}>
          <p className="muted">{t("Для выбранного периметра проверенные показатели по МСФО пока недоступны. Опубликованные документы можно открыть во вкладке «Отчётность».",
                                  "Tanlangan qamrov uchun tekshirilgan MHXS ko‘rsatkichlari hali mavjud emas. E'lon qilingan hujjatlarni Hisobotlar bo‘limida oching.",
                                  "Reviewed IFRS figures are not yet available for this accounting scope. Published documents can be opened in the Reports tab.")}</p>
          {gapNotice}
        </div>
      </div>
    );
    const m = ratios?.metrics || {};
    const legacy = [["ROA", "ROA"], ["ROE", "ROE"],
                    ["net_margin", finLabel("net_profit_margin", lang)],
                    ["debt_ratio", finLabel("debt_ratio", lang)],
                    ["debt_to_equity", finLabel("debt_to_equity", lang)]]
      .filter(([k]) => m[k] != null);
    if (legacy.length === 0) return (
      <div className="company-financials">
        <div className="fin-subtabs">{scopeToggle}{freqToggle}</div>
        <div className="panel" style={{ padding: 32, textAlign: "center" }}>
          <p className="muted">{t("Финансовые показатели пока недоступны",
                                  "Moliyaviy ko‘rsatkichlar hozircha mavjud emas",
                                  "Financial figures are not available yet")}</p>
        </div>
      </div>
    );
    return (
      <div className="company-financials">
        <div className="fin-subtabs">{scopeToggle}{freqToggle}</div>
        <div className="panel" style={{ padding: "16px 20px" }}>
          {ratios?.year && (
            <div className="muted" style={{ marginBottom: 12, fontSize: 13 }}>
              {t("Последние данные", "Songgi malumotlar", "Latest")}: {ratios.year}
              {ratios.quarter ? ` Q${ratios.quarter}` : ""}
            </div>
          )}
          <div className="company-metrics-list">
            {legacy.map(([k, l]) => (
              <div key={k} className="company-metric-row">
                <span className="panel-label">{l}</span>
                <span className="company-metric-val">{formatRatio(m[k], 2, lang)}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  const active = available.find((sec) => sec.key === section) || available[0];

  // Every row of the active section is a candidate line — the list is built
  // from the section's rows, so a field added to FIN_SECTIONS later is
  // clickable with no further wiring. Colours are keyed to this canonical
  // order: toggling one line must not repaint the rest.
  const sectionFields = [...(active.rows || []), ...(active.margins || [])];
  const colorOf = (f) =>
    FIN_CHART_COLORS[Math.max(0, sectionFields.indexOf(f)) % FIN_CHART_COLORS.length];
  const defaultChart = (active.chart || []).filter(has);
  const selected = (chartSel[active.key] || defaultChart)
    .filter((f) => sectionFields.includes(f) && has(f));
  const chartFields = sectionFields.filter((f) => selected.includes(f));
  const toggleChartField = (f) => {
    if (!has(f)) return;
    setChartSel((prev) => {
      const cur = prev[active.key] || defaultChart;
      // Sums and coefficients cannot share an axis — a billion-сум revenue
      // line flattens ROE into the baseline. Adding a line from the other
      // register keeps only the rows it can honestly be drawn beside.
      const next = cur.includes(f)
        ? cur.filter((x) => x !== f)
        : [...cur.filter((x) => !!series[x]?.money === !!series[f]?.money), f];
      return { ...prev, [active.key]: next };
    });
  };

  // Years the issuer filed nothing for, between the oldest and newest it did.
  const yearNums = cols.map((p) => Number(p)).filter((n) => Number.isFinite(n));
  const absentYears = yearNums.length > 1
    ? Array.from({ length: Math.max(...yearNums) - Math.min(...yearNums) + 1 },
                 (_, i) => Math.min(...yearNums) + i)
        .filter((y) => !yearNums.includes(y))
    : [];
  // A year whose filing the issuer published blank (SQBN 2024: every balance
  // line nought) says so, not that the figures are unavailable.
  const blankYears = absentYears.filter((y) => dataGaps.some((gap) => gap.code === "EMPTY_SOURCE_FILING" && String(gap.period) === String(y)));
  const missingYears = absentYears.filter((y) => !blankYears.includes(y));
  // …and one whose balance the company's own filings give differently says that.
  const yearsNoted = (code) => absentYears.filter((y) => dataGaps.some((gap) => gap.code === code && String(gap.period) === String(y)));
  const disputedYears = yearsNoted("FILINGS_DIFFER"), unsoundYears = yearsNoted("FILING_UNSOUND");

  // «Рост г/г» has to be year OVER YEAR, and on this market the column to the
  // left is often not last year. 53 of 100 issuers have a hole in their annual
  // series — AGBA is missing 2019, BECM is missing 2019, 2021 AND 2023 — and the
  // row happily compared 2020 with 2018 and called it a year. A two-year change
  // labelled as one is the kind of figure a reader takes to a valuation.
  //
  // So a gap yields a dash, and the dash says which year is missing. The value
  // is not lost: both columns are on screen, and a reader who wants the two-year
  // change can see both numbers. What is gone is the wrong label.
  const yearOf = (p) => (/^\d{4}$/.test(String(p)) ? Number(p) : null);
  const growth = (f, i) => {
    // Quarters compare with the SAME quarter a year earlier — the standard
    // comparison, because Q4 against Q3 measures the season, not the business.
    // The base is looked up by key, not by the column to the left, so a hole
    // in the filings yields a dash instead of a mislabelled change.
    if (quarterly) {
      const pq = parseQPeriod(cols[i]);
      if (!pq) return null;
      const v = series[f].values[cols[i]];
      const prev = series[f].values[`${pq.y - 1}Q${pq.q}`];
      if (doubtful(f, cols[i]) || doubtful(f, `${pq.y - 1}Q${pq.q}`)) return { doubt: true };
      if (!Number.isFinite(v) || !Number.isFinite(prev) || prev === 0) return null;
      return { value: ((v - prev) / Math.abs(prev)) * 100 };
    }
    const v = series[f].values[cols[i]], prev = series[f].values[cols[i - 1]];
    const y = yearOf(cols[i]), yPrev = yearOf(cols[i - 1]);
    if (y != null && yPrev != null && y - yPrev !== 1) {
      return { gap: true, missing: y - yPrev === 2 ? `${y - 1}` : `${yPrev + 1}–${y - 1}` };
    }
    if (doubtful(f, cols[i]) || (i > 0 && doubtful(f, cols[i - 1]))) return { doubt: true };
    if (!Number.isFinite(v) || !Number.isFinite(prev) || prev === 0) return null;
    return { value: ((v - prev) / Math.abs(prev)) * 100 };
  };
  // The secondary convention, quarterly only: against the PREVIOUS quarter
  // (Q1's predecessor is last year's Q4). Also keyed, never the neighbouring
  // column, for the same reason as above.
  const growthQoQ = (f, i) => {
    const pq = parseQPeriod(cols[i]);
    if (!pq) return null;
    const prevKey = pq.q === 1 ? `${pq.y - 1}Q4` : `${pq.y}Q${pq.q - 1}`;
    const v = series[f].values[cols[i]], prev = series[f].values[prevKey];
    if (doubtful(f, cols[i]) || doubtful(f, prevKey)) return { doubt: true };
    if (!Number.isFinite(v) || !Number.isFinite(prev) || prev === 0) return null;
    return { value: ((v - prev) / Math.abs(prev)) * 100 };
  };
  const cell = (f, p) => {
    const v = series[f].values[p];
    if (!Number.isFinite(v)) return "—";
    if (series[f].money) return formatBillionAmount(v, lang);
    const suffix = series[f].unit === "%" ? "%" : "";
    return `${formatRatio(v, 2, lang)}${suffix}`;
  };

  const rowsBlock = (fields, withGrowth) => fields.map((f) => (
    <React.Fragment key={f}>
      <tr>
        <th scope="row">
          <button type="button"
            className={`fin-row-toggle ${selected.includes(f) ? "on" : ""}`}
            aria-pressed={selected.includes(f)}
            onClick={() => toggleChartField(f)}
            title={selected.includes(f)
              ? t("Убрать с графика", "Grafikdan olib tashlash", "Remove from chart")
              : t("Показать на графике", "Grafikda korsatish", "Show on chart")}>
            <i className="fin-row-dot"
              style={selected.includes(f) ? { background: colorOf(f) } : undefined} />
            {seriesLabel(f, series, lang)}
          </button>
          {/* Beside the label, not inside the toggle: the row header is already
              a button (it draws the line on the chart), and a button inside a
              button is invalid markup — the ⓘ would put a line on the chart
              instead of explaining the term. */}
          <TermInfo termId={FIN_FIELD_TERMS[f]} lang={lang} label={seriesLabel(f, series, lang)} />
        </th>
        {cols.map((p) => {
          const value = series[f].values[p];
          if (!Number.isFinite(value)) {
            // The note that names this line first; a period-wide note otherwise.
            // «Taken from the prior-year column» says where figures came from,
            // not why this one is blank.
            const gap = dataGaps.find((item) => item.period === p && (item.field === f || item.fields?.includes(f)))
              || dataGaps.find((item) => item.period === p && !item.field && !item.fields && item.code !== "FROM_COMPARATIVE")
              // A quarter whose income is held holds every statement line.
              || (incomeRows.has(f) && dataGaps.find((item) => item.period === p
                && (item.code === "INCONSISTENT_CUMULATIVE_INCOME" || item.code === "MISSING_COMPARATIVE_INPUT")));
            return <td key={p} className="num" title={gap ? gapReason(gap.code, gap) : blankReason(f)}>—</td>;
          }
          return (
            <td key={p} className="num fin-passport-cell">
              <button type="button" onClick={() => openPassport(f, p)}
                title={t("Открыть паспорт источника", "Manba pasportini ochish", "Open source passport")}>
                {cell(f, p)}
              </button>
              {doubtful(f, p) && (
                <sup className="fin-doubt" tabIndex={0} title={warningReason(series[f].warnings[p])}
                  aria-label={warningReason(series[f].warnings[p])}>?</sup>
              )}
            </td>
          );
        })}
      </tr>
      {/* Only when there is a year to compare against: on a single-period
          issuer (ACMT1B2, UZNF and seven more) this row was a line of dashes
          under a heading promising growth. */}
      {withGrowth && cols.length > 1 && (
        <tr className="fin-growth">
          <th scope="row">{t("Рост г/г", "Osish y/y", "Growth YoY")}</th>
          {cols.map((p, i) => {
            const g = growth(f, i);
            const v = g && !g.gap && !g.doubt ? g.value : null;
            return (
              <td key={p} className={`num ${v == null ? "" : v >= 0 ? "pos" : "neg"}`}
                title={g && g.gap
                  ? t(`Нет отчёта за ${g.missing} — рост за год не посчитать`,
                      `${g.missing} uchun hisobot yo'q`,
                      `No filing for ${g.missing} — a year-on-year change cannot be formed`)
                  : g && g.doubt
                    ? t("Значение под вопросом — рост не считается",
                        "Qiymat shubhali — o‘sish hisoblanmaydi",
                        "A figure is in doubt — growth is not formed")
                    : undefined}>
                {v == null ? "—" : formatChangePercent(v, lang)}
              </td>
            );
          })}
        </tr>
      )}
      {withGrowth && quarterly && periodBasis !== "cumulative_ytd" && cols.length > 1 && (
        <tr className="fin-growth">
          <th scope="row">{t("Рост кв/кв", "Osish ch/ch", "Growth QoQ")}</th>
          {cols.map((p, i) => {
            const g = growthQoQ(f, i);
            const v = g && !g.doubt ? g.value : null;
            return (
              <td key={p} className={`num ${v == null ? "" : v >= 0 ? "pos" : "neg"}`}>
                {v == null ? "—" : formatChangePercent(v, lang)}
              </td>
            );
          })}
        </tr>
      )}
    </React.Fragment>
  ));

  return (
    <div className="company-financials">
      {periodBasis === "cumulative_ytd" && <p className="muted">{t("МСФО: доходы и расходы — нарастающим итогом с января, не за отдельные три месяца.", "MHXS: daromad va xarajatlar yanvardan jamlangan, alohida uch oy uchun emas.", "IFRS: income and expenses are cumulative from January, not standalone three-month figures.")}</p>}
      <div className="fin-subtabs">
        {available.map((sec) => (
          <button key={sec.key} type="button"
            className={`fin-subtab ${section !== "splits" && active.key === sec.key ? "active" : ""}`}
            onClick={() => setSection(sec.key)}>
            {sec.label[lang === "uz" ? 1 : lang === "en" ? 2 : 0]}
          </button>
        ))}
        {/* «Сплиты» is always on the bar, as uzse.uz always shows the link:
            for most securities its content is honestly «не зафиксировано»,
            and hiding the tab would make the seven that DID split look like
            the only ones anyone checked. */}
        <button type="button"
          className={`fin-subtab ${section === "splits" ? "active" : ""}`}
          onClick={() => setSection("splits")}>
          {t("Сплиты", "Splitlar", "Splits")}
        </button>
        {section !== "splits" && (
          <>
        {scopeToggle}
        {freqToggle}
            {/* Line | Bars | Table. Sits with the period switch because it answers
                the same kind of question — how to READ this section, not which
                section — and the two are the only controls this tab has. Neither
                applies to the splits register, so both leave the bar with it. */}
            <div className="fin-freq fin-dash" role="group"
              aria-label={t("Вид", "Ko'rinish", "View")}>
              {FIN_DASHBOARDS.map((d) => (
                <button key={d.key} type="button"
                  className={`fin-freq-btn ${dashboard === d.key ? "active" : ""}`}
                  aria-pressed={dashboard === d.key}
                  onClick={() => setDashboard(d.key)}>
                  {d.label[lang === "uz" ? 1 : lang === "en" ? 2 : 0]}
                </button>
              ))}
            </div>
          </>
        )}
      </div>

      {section !== "splits" && notice(active)}
      {section === "splits" ? (
        <CompanySplitsTable items={splits === undefined ? null : splits} lang={lang} />
      ) : (
      <div className="panel fin-panel">
        {dashboard !== "table" && (
          <>
            {/* In a chart view the table is not on screen, so its row headers
                cannot be what picks the lines. Every row of the section is a
                chip here: the legend below the chart can only take a line away,
                and a reader who has switched them all off would otherwise be
                looking at an empty frame with no way back. */}
            <div className="fin-picker">
              {sectionFields.filter(has).map((f) => (
                <button key={f} type="button"
                  className={`fin-picker-chip ${selected.includes(f) ? "on" : ""}`}
                  aria-pressed={selected.includes(f)}
                  onClick={() => toggleChartField(f)}>
                  <i style={selected.includes(f) ? { background: colorOf(f) } : undefined} />
                  {seriesLabel(f, series, lang)}
                </button>
              ))}
            </div>
            {dashboard === "bar"
              ? <FinancialsBars fields={chartFields} series={series} periods={cols} lang={lang}
                  colorOf={colorOf} onToggle={toggleChartField} />
              : <FinancialsChart fields={chartFields} series={series} periods={cols} lang={lang}
                  colorOf={colorOf} onToggle={toggleChartField} />}
            {dashboard === "line" && chartFields.length > 0 && periodsWithData(chartFields, series, cols).length === 1 && (
              <p className="fin-note muted" style={{ textAlign: "center" }}>
                {t("Линейный график появится, когда будет как минимум два отчётных периода. Сейчас доступен 1 период — его можно посмотреть в таблице или на столбчатом графике.",
                   "Chiziqli grafik kamida ikki hisobot davri bo'lganda paydo bo'ladi. Hozir 1 davr mavjud — uni jadvalda yoki ustunli grafikda ko'ring.",
                   "A line chart needs at least two reporting periods. One period is currently available; view it in the table or bar chart.")}
              </p>
            )}
            {chartFields.length === 0 && (
              <p className="fin-note muted" style={{ textAlign: "center" }}>
                {t("Выберите показатель выше, чтобы построить график",
                   "Grafik uchun yuqoridan ko'rsatkich tanlang",
                   "Pick an indicator above to draw the chart")}
              </p>
            )}
          </>
        )}

        {dashboard === "table" && (
        <div className="fin-table-wrap">
          <table className="fin-table">
            <thead>
              <tr>
                <th scope="col">{quarterly
                  ? t("Квартальные данные", "Choraklik malumotlar", "Fiscal quarter")
                  : t("Годовые данные", "Yillik malumotlar", "Fiscal year")}
                  {(active.rows || []).some(f => series[f]?.money) && <small> · {t("млрд", "mlrd", "billion")} {currency}</small>}
                </th>
                {cols.map((p) => <th key={p} scope="col" className="num">{finPeriodLabel(p)}</th>)}
              </tr>
            </thead>
            <tbody>
              {rowsBlock(active.rows || [], true)}
              {(active.margins || []).length > 0 && (active.rows || []).length > 0 && (
                <tr className="fin-section-row">
                  <th scope="row" colSpan={cols.length + 1}>
                    {active.key === "balance" ? t("Коэффициенты баланса", "Balans koeffitsiyentlari", "Balance ratios") : t("Маржинальность", "Marjinallik", "Margin Analysis")}
                  </th>
                </tr>
              )}
              {rowsBlock(active.margins || [], false)}
            </tbody>
          </table>
        </div>
        )}

        <p className="fin-note muted">
          {currency === "USD" ? t("Суммы в млрд USD по курсу ЦБ на конец каждого периода. Коэффициенты рассчитаны в UZS. Паспорт показывает исходные данные в UZS.", "Summalar davr oxiridagi MB kursida mlrd USDda. Koeffitsiyentlar UZSda hisoblangan.", "Amounts in billions of USD at each period-end CBU rate. Ratios are calculated in UZS. Source passports show original UZS data.") : periodBasis === "cumulative_ytd"
            ? t("Суммы в млрд UZS по промежуточной отчётности МСФО. Доходы и расходы — с начала года; активы, обязательства и капитал — на отчётную дату. Рост г/г сравнивает одинаковую длительность периода.",
                "Summalar mlrd UZSda, MHXS oraliq hisobotlaridan. Daromad va xarajatlar yil boshidan jamlangan; aktivlar, majburiyatlar va kapital hisobot sanasiga. Yillik o‘sish bir xil davomiylikdagi davrlarni taqqoslaydi.",
                "Sums in billions of UZS from interim IFRS filings. Income and expenses are year-to-date; assets, liabilities and equity are at the reporting date. YoY growth compares periods of equal duration.")
            : quarterly
            ? t("Суммы в млрд UZS, за отдельный квартал (3 месяца) — рассчитаны из накопительных квартальных отчётов НСБУ; IV квартал — разница годового и девятимесячного отчётов. Рост г/г — к тому же кварталу прошлого года, кв/кв — к предыдущему кварталу. Активы, обязательства и капитал — на конец квартала.",
                "Summalar mlrd UZSda, alohida chorak (3 oy) uchun — NSBU choraklik hisobotlaridan hisoblangan; IV chorak — yillik va 9 oylik hisobotlar farqi. Osish y/y — otgan yilning shu chorogiga, ch/ch — oldingi chorakka nisbatan. Aktivlar, majburiyatlar va kapital — chorak oxiriga.",
                "Sums in billions of UZS per discrete quarter (3 months), derived from the cumulative NSBU filings; Q4 is the annual less the nine-month filing. Growth YoY compares the same quarter a year earlier, QoQ the preceding quarter. Assets, liabilities and equity are quarter-end snapshots.")
            : t("Суммы в млрд UZS, по годовым отчётам эмитента.",
                "Summalar mlrd UZSda, emitentning yillik hisobotlari bo‘yicha.",
                "Sums in billions of UZS, from the issuer's annual filings.")}
          {active.key === "ratios" && standard === "NSBU" && <>{" "}{t("ROE, ROA и другие коэффициенты показаны так, как они опубликованы на OpenInfo. В каталоге и сравнении UZStock считает их по одной формуле для всех, поэтому цифры могут отличаться.",
            "ROE, ROA va boshqa koeffitsiyentlar OpenInfo’da e’lon qilinganidek ko‘rsatilgan. Katalog va taqqoslashda UZStock ularni hamma uchun bitta formula bilan hisoblaydi, shuning uchun raqamlar farq qilishi mumkin.",
            "ROE, ROA and the other ratios are shown as published on OpenInfo. The catalogue and the comparison use one UZStock formula for everyone, so the figures can differ.")}</>}
          {active.key === "income" && incomeLayout === "leasing" && standard === "NSBU" && <>{" "}{t("Операционная прибыль лизинговой компании показана здесь после процентных расходов; в каталоге — строка 100 отчёта, до их вычета.",
            "Lizing kompaniyasining operatsion foydasi bu yerda foiz xarajatlaridan keyin ko‘rsatilgan; katalogda — hisobotning 100-satri, ular chegirilmasdan oldin.",
            "A leasing company's operating profit is shown here after interest expense; the catalogue shows line 100 of the filing, before it.")}</>}
          {/* Said once, under the table, rather than left for the reader to
              notice that 2019 is simply not there. Half the issuers on this
              market have at least one such hole. */}
          {!quarterly && missingYears.length > 0 && (
            <> {t(`За ${missingYears.join(", ")} годовые данные недоступны — рост к этим годам не рассчитывается.`,
                  `${missingYears.join(", ")} uchun yillik ma'lumotlar mavjud emas; bu yillarga nisbatan o‘sish hisoblanmaydi.`,
                  `Annual figures are unavailable for ${missingYears.join(", ")} — growth against those years is not calculated.`)}</>
          )}
          {!quarterly && disputedYears.length > 0 && (
            <> {t(`На конец ${disputedYears.join(", ")} в отчётах компании разные суммы баланса, поэтому они не показаны.`,
                  `${disputedYears.join(", ")} oxiriga kompaniya hisobotlarida balans summalari turlicha, shuning uchun ular ko‘rsatilmagan.`,
                  `The company's filings give different balance sheet amounts for the end of ${disputedYears.join(", ")}, so they are not shown.`)}</>
          )}
          {!quarterly && unsoundYears.length > 0 && (
            <> {t(`Баланс на конец ${unsoundYears.join(", ")} в одном из отчётов компании неполный или не сходится, поэтому он не показан.`,
                  `${unsoundYears.join(", ")} oxiridagi balans kompaniya hisobotlaridan birida to‘liq emas yoki mos kelmaydi, shuning uchun u ko‘rsatilmagan.`,
                  `The balance sheet for the end of ${unsoundYears.join(", ")} is incomplete or does not add up in one of the company's filings, so it is not shown.`)}</>
          )}
          {!quarterly && blankYears.length > 0 && (
            <> {blankYears.join(", ")}: {gapReason("EMPTY_SOURCE_FILING")} {t("Рост к этим годам не рассчитывается.",
                  "Bu yillarga nisbatan o‘sish hisoblanmaydi.", "Growth against those years is not calculated.")}</>
          )}
        </p>
      </div>
      )}
      {passportTarget && (
        <FinancialPassportDialog passport={passport} loading={passportLoading}
          field={passportTarget.field} rowLabel={series?.[passportTarget.field]?.[`label_${lang}`]}
          period={passportTarget.period} lang={lang}
          onClose={() => { setPassportTarget(null); setPassport(null); }} />
      )}
    </div>
  );
}

function CompanyDividendsTab({ items, loading, lang, isPreferred, lastPrice }) {
  // openinfo's calendar also carries decisions that declared nothing — Aloqabank
  // files four of them dated 11.06.2013 alone, and they render as rows of dashes
  // that read like a broken table. They stay available behind the toggle, because
  // "the meeting resolved to pay nothing" is an answer to the question the tab asks.
  const [showSilent, setShowSilent] = React.useState(false);
  const t = React.useCallback((ru, uz, en) => (lang === "uz" ? uz : lang === "en" ? en : ru), [lang]);
  const locale = lang === "en" ? "en-US" : "ru-RU";
  const fmt = (v) => v == null ? "—" : Number(v).toLocaleString(locale, { maximumFractionDigits: 2 });
  const fmtDate = (d) => d ? new Date(d).toLocaleDateString(locale, { year: "numeric", month: "short", day: "numeric" }) : "—";

  if (loading) return <div className="chart-loading muted">{t("Загрузка...", "Yuklanmoqda...", "Loading...")}</div>;
  const rows = items || [];
  if (rows.length === 0) return (
    <div className="panel" style={{ padding: 32, textAlign: "center" }}>
      <p className="muted">{t("Дивиденды не объявлялись", "Dividendlar e'lon qilinmagan", "No dividends on record")}</p>
    </div>
  );

  // Same rule as the key-stats rail — see dividendSummary().
  const { latest, latestAmt, yieldPct, declared, payouts, latestYear, latestIsRecent } =
    dividendSummary(rows, { isPreferred, lastPrice });
  // O'zsanoatqurilishbank files 92 calendar entries and declared a payout in 9 of
  // them. When an issuer declared nothing at all there is nothing to fold away —
  // the silent filings ARE the record, so they stay on screen.
  const silent = payouts === 0 ? 0 : rows.length - payouts;
  const visible = (showSilent || payouts === 0) ? rows : declared;

  return (
    <div className="company-dividends">
      <div className="dividend-cards">
        <div className="dividend-card panel">
          <div className="dividend-card-label">{t("Последний дивиденд", "Oxirgi dividend", "Latest dividend")}</div>
          <div className="dividend-card-val">{fmt(latestAmt)} <span className="dividend-card-unit">{t("сум/акц.", "so'm/aksiya", "UZS/sh")}</span></div>
          {latest && <div className="muted" style={{ fontSize: 12 }}>{fmtDate(latest.decision_date)}</div>}
        </div>
        {yieldPct != null && (
          <div className="dividend-card panel">
            <div className="dividend-card-label">{t("Дивидендная доходность", "Dividend daromadliligi", "Dividend yield")}</div>
            <div className="dividend-card-val">{yieldPct.toFixed(2)}%</div>
            {/* The last payout is not always a recent one: SQBN's ordinary line was
                last paid in 2019 while its preferred line still pays every year. A
                bare "к текущей цене" then reads as this year's yield, so the caption
                names the year the figure actually comes from. */}
            <div className="muted" style={{ fontSize: 12 }}>
              {latestYear && !latestIsRecent
                ? t(`по выплате ${latestYear} г. к текущей цене`, `${latestYear}-yil to'lovi bo'yicha`, `on the ${latestYear} payout, at the current price`)
                : t("к текущей цене", "joriy narxga", "to current price")}
            </div>
          </div>
        )}
        <div className="dividend-card panel">
          <div className="dividend-card-label">{t("Выплат в истории", "Tarixdagi to'lovlar", "Payouts on record")}</div>
          <div className="dividend-card-val">{payouts}</div>
        </div>
      </div>
      <div className="dividend-table-wrap panel">
        <table className="dividend-table">
          <thead>
            <tr>
              <th>{t("Дата решения", "Qaror sanasi", "Decision date")}</th>
              <th className="dividend-num">{t("Обыкн., сум", "Oddiy, so'm", "Ordinary, UZS")}</th>
              <th className="dividend-num">%</th>
              <th className="dividend-num">{t("Прив., сум", "Imtiyozli, so'm", "Preferred, UZS")}</th>
              <th className="dividend-num">%</th>
              <th>{t("Реестр / выплата", "Reyestr / to'lov", "Record / payment")}</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {visible.map((r, i) => (
              <tr key={i}>
                <td>{fmtDate(r.decision_date)}</td>
                <td className="dividend-num">{r.ordinary_amount ? fmt(r.ordinary_amount) : "—"}</td>
                <td className="dividend-num muted">{r.ordinary_percent ? `${fmt(r.ordinary_percent)}%` : "—"}</td>
                <td className="dividend-num">{r.preferred_amount ? fmt(r.preferred_amount) : "—"}</td>
                <td className="dividend-num muted">{r.preferred_percent ? `${fmt(r.preferred_percent)}%` : "—"}</td>
                {/* The payment window belongs to the share class being viewed: a
                    filing declares a separate one for the preferred line, and a
                    preferred page showing the ordinary window dates the wrong payout. */}
                <td className="muted" style={{ fontSize: 12, whiteSpace: "nowrap" }}>{(() => {
                  const start = isPreferred ? (r.preferred_start || r.ordinary_start) : r.ordinary_start;
                  const end = isPreferred ? (r.preferred_end || r.ordinary_end) : r.ordinary_end;
                  return (start || end) ? `${fmtDate(start)} – ${fmtDate(end)}` : "—";
                })()}</td>
                <td>{r.link && <a href={safeHref(r.link)} target="_blank" rel="noreferrer" className="ghost-btn" style={{ fontSize: 12 }}>→</a>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {silent > 0 && (
        <button type="button" className="ghost-btn" style={{ fontSize: 12, marginTop: 10 }}
                onClick={() => setShowSilent((v) => !v)}>
          {showSilent
            ? t("Скрыть решения без выплаты", "To'lovsiz qarorlarni yashirish", "Hide no-payout decisions")
            : t(`Показать ещё ${silent} решений без выплаты`, `Yana ${silent} ta to'lovsiz qaror`, `Show ${silent} more no-payout decisions`)}
        </button>
      )}
      {yieldPct != null && (
        <p className="muted" style={{ fontSize: 11, marginTop: 10 }}>
          {t("Доходность рассчитана по последней цене и без учёта даты закрытия реестра.", "Daromadlilik oxirgi narx bo'yicha hisoblangan.", "Yield is computed against the latest price, before the record date.")}
        </p>
      )}
    </div>
  );
}

export { CompanyDividendsTab, CompanyFinancialsTab };
