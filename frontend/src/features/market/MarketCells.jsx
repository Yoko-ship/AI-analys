import {technicalCell} from './TechnicalCell.jsx';
import {TECHNICAL_KEYS} from './technicalColumns.js';
import { safeHref } from "../../lib/safeHref.js";
import { changePeriodLabel } from "../../shared/marketPeriods.jsx";
import { avgSharePrice, avgTradeValue, finValue, marketDisplayPrice, marketRangePrice, sessionCountLabel, tradeCountLabel } from "../../shared/marketModel.jsx";
import { mt } from "../../shared/marketCopy.jsx";
import { RangeHelpIcon, incompleteIssuerCapAvailability, lossLabel, lossTitle, multipleStatusText, noSecuritiesLabel, notApplicableTitle, outlierLabel, outlierTitle } from "../../shared/valuationLabels.jsx";
import { FigureInfo, TermInfo } from "../../shared/TermInfo.jsx";
import { explainMetric, hasExplanation, metricName } from "../../lib/metricCalculation.js";
import { balanceStands, filedDisplay, filedTitle, markedDisplay } from "../../lib/metricMarks.js";
import { formatMarketNumber, formatRatio } from "../../shared/format.jsx";
import { topLineField, finFieldCoverage, finFieldPeriod, finPeriodCoverage, marketRowDay, normalizeMarketDay } from "../../lib/valuation.js";
import { dealsTime, fromEarlierSession, largestTrade, marketVolumeShare, rangeTime } from "../../lib/marketVolume.js";
import { MarketChangeBadge } from "../../shared/MarketChangeBadge.jsx";
import { bankLiquidityReason, markedRatio, ratioCalculationDescription, ratioCalculationLabel, ratioUnavailableLabel } from './ratioCalculation.js';
// Statement forms with no gross-profit line, as `BANK_FORMS` in catalogue/organization.py.
const BANK_FORMS = new Set(["bank", "microfinance_bank", "microbank", "microfinance", "mfo"]);
export function createMarketCells({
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
  technical = {}
}) {
  const statusText = status => multipleStatusText(status, lang);
  // An off-session deal (board T1 negotiated, NC placement): real money that never
  // stood in the order book, so it is flagged beside the turnover rather than
  // added to it — the same † the bond table uses. Dated, because these deals are routinely weeks older than the
  // row's last auction session.
  const negoMark = row => {
    const nego = row.nego;
    if (!(Number.isFinite(nego?.value) && nego.value > 0)) return null;
    const day = String(nego.date || "");
    const date = /^\d{8}$/.test(day) ? ` ${day.slice(6)}.${day.slice(4, 6)}.${day.slice(0, 4)}` : "";
    const sum = `${formatRatio(nego.value, 0, lang)} UZS`;
    const title = lang === "en" ? `Off-session deal${date} (negotiated or placement): ${sum}. Not part of the session's turnover: it never stood in the order book.` : lang === "uz" ? `Sessiyadan tashqari bitim${date} (kelishilgan yoki joylashtirish): ${sum}. Sessiya aylanmasiga kirmaydi.` : `Сделка вне сессии${date} (переговорная или размещение): ${sum}. В оборот сессии не входит: она не проходила через стакан.`;
    return <span className="market-block-mark" title={title} aria-label={title}>†</span>;
  };
  // A press on the figure, or on the words in its place, tells how it was struck.
  const told = (text, label, explain, shown) => explain ? <FigureInfo label={label} value={text} lang={lang} explain={explain}>{shown}</FigureInfo> : shown;
  const multipleCell = (row, field, metric, digits, suffix = "×") => {
    const gap = incompleteIssuerCapAvailability(metric, multiplesOf(row)?.market_cap_issuer, row?.ticker, lang);
    const figure = ({ missing, text }) => told(text, metricName(field, lang), hasExplanation(metric) && (() => explainMetric(field, metric, lang, { gap })),
      missing ? <span className="cell-status">{text}</span> : <strong>{text}</strong>);
    // Struck on the amount the report files; it stands before an earlier year's figure, as on the company page.
    const filed = filedDisplay(metric, digits, suffix, lang);
    if (filed) {
      return (
        <td className="num">
          {figure(filed)}
          {filed.period && <span className="fin-cell-period">{filed.period}</span>}
          <span className="fin-cell-period metric-warning">
            <TermInfo marker="≠" className="market-filed-mark" label={filedTitle(lang)} description={filed.title} lang={lang} />{filed.note && ` ${filed.note}`}
          </span>
        </td>
      );
    }
    const marked = markedDisplay(metric, digits, suffix, lang, { gap });
    if (marked) {
      if (marked.missing && !row.isin) return <td className="num">{noSecLabel(row)}</td>;
      return (
        <td className="num" title={marked.title}>
          {figure(marked)}
          {marked.period && <span className="fin-cell-period">{marked.period}</span>}
          {marked.note && <span className={`fin-cell-period${marked.missing ? "" : " metric-warning"}`}>{marked.note}</span>}
        </td>
      );
    }
    // Keep an outlier visible for audit, but label it so it is never mistaken
    // for an ordinary comparable multiple.
    if (metric?.value != null && metric.status === "out_of_range") {
      const help = outlierTitle(metric, digits, suffix, lang);
      return (
        <td className="num">
          <strong>{formatRatio(metric.value, digits, lang)}{suffix}</strong>
          <span className="fin-cell-period metric-warning metric-warning--out_of_range">
            {outlierLabel(lang)} <RangeHelpIcon title={help} />
          </span>
        </td>
      );
    }
    if (metric?.value != null) {
      const flags = [];
      if (metric.estimate) flags.push(mt(lang, "estimateFlag"));
      const period = metric.base_period || metric.financial_period || null;
      const title = [
        period,
        metric.denominator_period && metric.denominator_period !== period
          ? `${lang === "ru" ? "средняя база" : lang === "uz" ? "o‘rtacha baza" : "average base"}: ${metric.denominator_period}`
          : null,
        metric.note,
        metric.allowed ? `∉ [${metric.allowed.join("; ")}]` : null,
      ].filter(Boolean).join(" · ") || undefined;
      const sub = [period, ...flags].filter(Boolean).join(" · ");
      return (
        <td className="num" title={title}>
          <strong>{formatRatio(metric.value, digits, lang)}{suffix}</strong>
          {sub && <span className="fin-cell-period">{sub}</span>}
        </td>
      );
    }
    if (metric?.computed != null && metric.status === "loss_making") {
      return (
        <td className="num">
          <span className="cell-status" title={lossTitle(metric, digits, suffix, lang)}>{lossLabel(lang)}</span>
        </td>
      );
    }
    if (metric?.computed != null && metric.status === "unverified") {
      const period = metric?.base_period || null;
      return (
        <td className="num" title={period || undefined}>
          <strong>{formatRatio(metric.computed, digits, lang)}{suffix}</strong>
          {period && <span className="fin-cell-period">{period}</span>}
        </td>
      );
    }
    const label = gap?.label || statusText(metric?.status);
    if (!label) return <td className="num">{noSecLabel(row)}</td>;
    if (metric?.status === "not_applicable") {
      return (
        <td className="num">
          <span className="cell-status">{label} <RangeHelpIcon title={notApplicableTitle(lang)} /></span>
        </td>
      );
    }
    const reasons = gap?.title || (metric?.reasons || []).join("; ")
      || (metric?.computed != null
        ? `${formatRatio(metric.computed, digits, lang)}${suffix} ∉ [${metric.allowed?.join(", ")}]`
        : metric?.note || "");
    const period = metric?.base_period ? ` · ${metric.base_period}` : "";
    return <td className="num"><span className="cell-status" title={(reasons + period).trim() || undefined}>{label}</span></td>;
  };
  const noSecLabel = r => r.isin ? "—" : noSecuritiesLabel(lang);
  const naLabel = () => lang === "ru" ? "н/п" : lang === "uz" ? "t/e" : "n/a";
  // One form for every date of the column; what is no date is shown as it came.
  const writtenDay = value => value ? prettyDay(normalizeMarketDay(value) || value) : null;
  const neverTraded = r => !r.last_trade_date && !r.ts ? mt(lang, "noTrade") : "—";
  const finCell = (row, field, {
    naWhenTopLine = false,
    note = null,
    title,
    missing
  } = {}) => {
    const f = finOf(row.ticker);
    const value = f?.[field];
    if (value != null && ON_BALANCE.has(field) && !trusted(row)) return multipleCell(row, "equity_assets", multipleOf(row, "equity_assets"), 1, "%");
    if (value == null && naWhenTopLine && Number.isFinite(f?.revenue)) {
      return <td className="num">{naLabel()}</td>;
    }
    if (!Number.isFinite(value)) return <td className="num" title={missing}>—</td>;
    const period = finFieldPeriod(f, field);
    const borrowed = Boolean((f?.field_periods || {})[field]);
    const coverage = finPeriodCoverage(period, lang);
    // How much trading the figure covers, printed rather than only hovered: NSBU
    // quarters are cumulative, so this column routinely sets one issuer's six
    // months beside another's three and a third's completed year. Balance lines
    // get no suffix — they are a position on the closing date, not an accumulation.
    const length = finFieldCoverage(period, field, lang);
    return <td className="num" title={title}>
        <strong>{finValue(value, lang)}</strong>
        {period && <span className={`fin-cell-period${borrowed ? " borrowed" : ""}`} title={borrowed ? `${period} · ${coverage} — ${lang === "ru" ? "период отличается от периода строки" : lang === "uz" ? "davr qator davridan farq qiladi" : "a different period than the row"}` : `${period} · ${coverage}`}>
            {period}{length ? ` · ${length}` : ""}{borrowed ? " *" : ""}
          </span>}
        {note && <span className="fin-cell-period">{note}</span>}
      </td>;
  };
  // Lines of a balance the site refuses go with the ratios struck on it.
  const ON_BALANCE = new Set(["cash", "total_liabilities"]), trusted = balanceStands(multipleOf);
  const ratioCell = (row, field, {
    digits = 2,
    suffix = ""
  } = {}) => {
    const r = ratioOf(row.ticker);
    const value = r?.[field];
    const calculation = r?.calculations?.[field];
    const period = r?.periods?.[field] || null;
    const own = markedRatio(calculation, digits, suffix, lang);
    const figure = (text, why, shown) => told(text, ratioCalculationLabel(field, lang), why && (() => why), shown);
    if (own) {
      const title = [own.title, calculation.value != null ? ratioCalculationDescription(field, calculation, lang) : null].filter(Boolean).join(' · ');
      return <td className="num" title={title || undefined}>
          {figure(own.text, title, own.missing ? <span className="cell-status">{own.text}</span> : own.text)}
          {own.note && <span className="fin-cell-period">{own.note}</span>}
          {own.period && <span className="fin-cell-period">{own.period}</span>}
        </td>;
    }
    if (!Number.isFinite(value)) {
      const unavailable = ratioUnavailableLabel(calculation, lang);
      if (unavailable) {
        const why = ratioCalculationDescription(field, calculation, lang);
        return <td className="num" title={why}>
            {figure(unavailable, why, <span className="cell-status">{unavailable}</span>)}
            {period && calculation?.reason_code !== "BANK" && <span className="fin-cell-period">{period}</span>}
          </td>;
      }
      const reason = bankLiquidityReason(field, finOf(row.ticker)?.org_type, lang);
      if (reason) {
        return <td className="num">
            {figure(naLabel(), reason, <span className="cell-status" title={reason}>{naLabel()}</span>)}
          </td>;
      }
      return <td className="num">—</td>;
    }
    const annualized = lang === 'en' ? 'ann.' : lang === 'uz' ? 'yillik' : 'год.';
    return <td className="num">
        {figure(`${formatRatio(value, digits, lang)}${suffix}`, ratioCalculationDescription(field, calculation, lang), `${formatRatio(value, digits, lang)}${suffix}`)}
        {period && <span className="fin-cell-period">{period}{calculation?.annualized ? ` · ${annualized}` : ''}</span>}
      </td>;
  };
  const sessionChangeCell = row => {
    if (row.noSessionTrade) return <td className="num market-idle market-no-trade">{mt(lang, "noSessionTrade")}</td>;
    const change = row.latestTradeChange;
    if (!change) {
      return <td className="num"><span className="cell-status">
        {lang === "en" ? "No comparison available" : lang === "uz" ? "Taqqoslash uchun ma’lumot yo‘q" : "Нет данных для сравнения"}
      </span></td>;
    }
    return <td className="num">
      <MarketChangeBadge value={change.value} percent={change.percent} language={lang} />
      {change.day !== stats.boardDay && <small className="fin-cell-period">{prettyDay(change.day)}</small>}
    </td>;
  };
  const windowChangeCell = (row, code) => {
    const hit = changeOver(row.ticker, code);
    if (!hit) {
      return <td className="num">
          <span className="cell-status" title={lang === "en" ? "no settled close that far back" : lang === "uz" ? "bu davr uchun yopilish narxi yo'q" : "нет закрытия за этот период"}>—</span>
        </td>;
    }
    const from = String(hit.from || "");
    const pretty = from.length === 8 ? `${from.slice(6)}.${from.slice(4, 6)}.${from.slice(0, 4)}` : from;
    return <td className="num" title={pretty ? `${lang === "en" ? "from the close of" : lang === "uz" ? "yopilishdan" : "от закрытия"} ${pretty}` : undefined}>
        <MarketChangeBadge percent={hit.pct} language={lang} />
      </td>;
  };
  // An older session's turnover stands beside today's only with its own date on it.
  const earlierDay = row => fromEarlierSession(row, stats.boardDay)
    ? <small className="fin-cell-period">{prettyDay(marketRowDay(row))}</small> : null;
  const PERIOD_COLS = new Set(["open", "high", "low", "volume", "volQty", "avgShare", "avgTrade", "bigTrade", "volShare"]);
  const LABEL_OF = Object.fromEntries([["last", mt(lang, "last")], ...MARKET_COLS].map(([k, label]) => [k, windowed && PERIOD_COLS.has(k) ? `${label} · ${changePeriodLabel(changePeriod, lang, "short")}` : label]));
  const NUM_COLS = new Set(MOVABLE_KEYS.filter(k => k !== "date" && k !== "source"));
  const prettyDay = d => {
    const v = String(d || "");
    return v.length === 8 ? `${v.slice(6)}.${v.slice(4, 6)}.${v.slice(0, 4)}` : v;
  };
  const provisionalTitle = lang === 'en'
    ? 'Provisional statistics from the complete trade feed. Totals differ from the exchange screener.'
    : lang === 'uz'
      ? 'To‘liq bitimlar lentasidan dastlabki statistika. Jami birja skrineri bilan farq qiladi.'
      : 'Предварительная статистика из полной ленты сделок. Итоги расходятся со скринером биржи.';
  const periodHint = (row, {
    extremes = false,
    detail = false
  } = {}) => {
    if (!windowed) return row.ts?.provisional ? provisionalTitle : undefined;
    if (!row?.periodSessions) return undefined;
    const label = changePeriodLabel(changePeriod, lang, "short");
    const sessions = `${formatRatio(row.periodSessions, 0, lang)} ${sessionCountLabel(row.periodSessions, lang)}`;
    const span = row.periodFrom ? `${lang === "en" ? "from" : lang === "uz" ? "dan" : "с"} ${prettyDay(row.periodFrom)}${row.periodTo ? ` ${lang === "en" ? "to" : lang === "uz" ? "gacha" : "по"} ${prettyDay(row.periodTo)}` : ""}` : "";
    // A session banked before the day statistics existed carries no high or low,
    // and its close stands in for both. The extreme is then a bound, not a
    // reading, and the cell that shows it says so rather than implying precision.
    const bound = extremes && row.periodApprox ? lang === "en" ? "some sessions counted by their close" : lang === "uz" ? "ba'zi sessiyalar yopilish narxi bo'yicha" : "по закрытиям части сессий" : "";
    // The deal count and the largest deal exist only for the sessions banked
    // with the day statistics beside them; over a year that is a subset, and a
    // floor presented as a total is the one thing these cells must not be.
    const partial = detail && row.periodDetailSessions ? lang === "en" ? `by ${formatRatio(row.periodDetailSessions, 0, lang)} of ${formatRatio(row.periodSessions, 0, lang)} sessions` : lang === "uz" ? `${formatRatio(row.periodSessions, 0, lang)} sessiyadan ${formatRatio(row.periodDetailSessions, 0, lang)} tasi bo'yicha` : `по ${formatRatio(row.periodDetailSessions, 0, lang)} из ${formatRatio(row.periodSessions, 0, lang)} сессий` : "";
    return [label, sessions, span, bound, partial].filter(Boolean).join(" · ");
  };
  // Deals of a session still trading are counted up to a moment the cell states.
  const asOfNote = time => time
    ? <small className="fin-cell-period">{mt(lang, "dealsAsOf").replace("{time}", time)}</small> : null;
  const asOfHint = (row, time) => mt(lang, "dealsHint").replace("{source}", row.session_deals.source || "openinfo.uz").replace("{time}", time);
  const dealsNote = row => asOfNote(dealsTime(row)) ?? earlierDay(row);
  const dealsHint = row => dealsTime(row) ? asOfHint(row, dealsTime(row)) : periodHint(row, { detail: true });
  // Until the first read the dash would say the share has no deals, beside its turnover.
  const noDeals = row => row.last_trade_only && !windowed && !fromEarlierSession(row, stats.boardDay)
    ? <span className="cell-status" title={mt(lang, "dealsPendingHint")}>{mt(lang, "dealsPending")}</span> : neverTraded(row);
  const rangeCell = (row, field, hint) => {
    const value = marketRangePrice(row, field), time = rangeTime(row);
    return <td className="num" title={time && value != null ? asOfHint(row, time) : periodHint(row, hint)}>
      {value != null ? <>{formatMarketNumber(value, lang)}{asOfNote(time)}</>
        : row.last_trade_only && !windowed ? noDeals(row) : "—"}
    </td>;
  };
  const CELL_OF = {
    ...Object.fromEntries(TECHNICAL_KEYS.map(key => [key, row => technicalCell(row, key, technical, lang)])),
    last: row => <td className={`num${row.noSessionTrade ? " market-idle" : ""}`}>{(() => {
        const p = marketDisplayPrice(row);
        return p == null ? "—" : formatMarketNumber(p, lang);
      })()}</td>,
    // ТЗ §2.4/§9: "отсутствие данных показывается как нулевое изменение" was
    // the defect. This cell substituted 0 whenever a close price existed, so a
    // security that has not traded since 15.07 read as "unchanged today" beside
    // securities that genuinely did not move. Measured against the trade
    // archive, seven rows showed 0 % where the last real session moved by up to
    // 20 %. No trading in this session means no change to report — the cell
    // says so, and names the day the price is actually from.
    change: row => changePeriod === "1d" ? sessionChangeCell(row) : windowChangeCell(row, changePeriod),
    change1w: row => windowChangeCell(row, "1w"),
    change1m: row => windowChangeCell(row, "1m"),
    nominal: row => {
      const par = parOf(row);
      return <td className="num">{par == null ? "—" : formatMarketNumber(par, lang)}</td>;
    },
    priceToPar: row => {
      const ratio = priceToPar(row);
      return <td className="num" title={ratio == null ? undefined : lang === "en" ? `price ${formatMarketNumber(marketDisplayPrice(row), lang)} · par ${formatMarketNumber(parOf(row), lang)}` : lang === "uz" ? `narx ${formatMarketNumber(marketDisplayPrice(row), lang)} · nominal ${formatMarketNumber(parOf(row), lang)}` : `цена ${formatMarketNumber(marketDisplayPrice(row), lang)} · номинал ${formatMarketNumber(parOf(row), lang)}`}>
          {ratio == null ? "—" : `${formatRatio(ratio, 2, lang)}×`}
        </td>;
    },
    // Over a window `openPrice` is the period's own opening price and is
    // `undefined` when no stored session can say — which is why the fallback
    // in marketRangePrice tests for `null` exactly: a window with no open must print a dash,
    // never today's quote under a heading that says a year.
    open: row => rangeCell(row, "openPrice"),
    high: row => rangeCell(row, "highPrice", { extremes: true }),
    low: row => rangeCell(row, "lowPrice", { extremes: true }),
    volume: row => <td className="num" title={periodHint(row)}>
        {row.stockVolume !== null ? formatRatio(row.stockVolume, 0, lang) : "—"}
        {negoMark(row)}
        {row.stockTradeCount !== null && <span title={periodHint(row, {
        detail: true
      })}>{formatRatio(row.stockTradeCount, 0, lang)} {tradeCountLabel(row.stockTradeCount, lang)}</span>}
        {row.stockVolume !== null && earlierDay(row)}
      </td>,
    volQty: row => <td className="num" title={periodHint(row)}>{row.stockQuantity !== null ? <>{formatRatio(row.stockQuantity, 0, lang)}{earlierDay(row)}</> : "—"}</td>,
    avgShare: row => {
      const v = Number.isFinite(row.avgPrice) ? row.avgPrice : avgSharePrice(row);
      return <td className="num" title={periodHint(row)}>{v === null || v === undefined ? neverTraded(row) : <>{formatMarketNumber(v, lang)}{earlierDay(row)}</>}</td>;
    },
    avgTrade: row => <td className="num" title={dealsHint(row)}>
        {avgTradeValue(row) !== null ? <>{formatRatio(avgTradeValue(row), 0, lang)}{dealsNote(row)}</> : noDeals(row)}
      </td>,
    // Over a window this is the biggest deal of the whole period, and the
    // tooltip names the session it was struck in — «крупнейшая сделка за год»
    // is a fact about one day inside the year.
    bigTrade: row => {
      const deal = largestTrade(row);
      return <td className="num" title={dealsHint(row)}>
        {deal ? <>
            {formatRatio(deal.value, 0, lang)}
            <span>
              {deal.qty !== null ? `${formatRatio(deal.qty, 0, lang)} ${mt(lang, "tradeQtyUnit")}` : ""}
              {deal.percent !== null ? ` · ${formatRatio(deal.percent, 1, lang)}%` : ""}
            </span>
            {dealsNote(row)}
          </> : noDeals(row)}
      </td>;
    },
    volShare: row => <td className="num" title={periodHint(row)}>{(() => {
        // Share of the LATEST session's turnover: an untraded security's
        // backfilled old-day volume contributes 0% of today, by definition.
        // Over a window there is no such session — `stats.boardDay` is null — and
        // the share is of the window's own total, which is the same statement one
        // period longer.
        const share = marketVolumeShare(row, stats);
        return share === null ? "—" : share === 0 ? "0%" : `${formatRatio(share, 2, lang)}%`;
      })()}</td>,
    finRevenue: row => {
      const field = topLineField(finOf(row.ticker));
      return finCell(row, field, field === "revenue" ? {} : {
        note: mt(lang, "bankTotalIncome"), title: mt(lang, "bankTotalIncomeTitle"), missing: mt(lang, "bankTotalIncomeMissing"),
      });
    },
    // Some forms have no gross-profit or operating-income line — when the
    // issuer's top line IS published but the form carries no such line, say
    // "not applicable" instead of an ambiguous dash. A bank's form never has
    // gross profit, whatever else of the filing was read.
    finGross: row => BANK_FORMS.has(finOf(row.ticker)?.org_type) ? <td className="num">
        <span className="cell-status" title={lang === "en" ? "The bank report has no gross-profit line" : lang === "uz" ? "Bank hisobotida yalpi foyda qatori yo‘q" : "В банковской отчётности нет строки валовой прибыли"}>{naLabel()}</span>
      </td> : finCell(row, "gross_profit", {
      naWhenTopLine: true
    }),
    finCash: row => finCell(row, "cash"),
    finLiab: row => finCell(row, "total_liabilities"),
    finNet: row => finCell(row, "net_income"),
    finOperating: row => finCell(row, "operating_income", {
      naWhenTopLine: true
    }),
    mktCap: row => <td className="num">{(() => {
        const v = mktCapOf(row);
        return v == null ? noSecLabel(row) : formatRatio(v, 0, lang);
      })()}</td>,
    pe: row => {
      const m = valuationOf(row).pe;
      if (m?.mark || m?.value == null || m.status === "out_of_range") return multipleCell(row, "pe", m, 2);
      // Name the earnings period on the cell: this is the one multiple whose
      // denominator can come from a different filing than the row's own figures.
      const period = m.base_period;
      const months = m.base_months;
      return <td className="num" title={period ? `${lang === "ru" ? "прибыль за" : lang === "uz" ? "foyda" : "earnings for"} ${period}${months ? ` · ${months} ${lang === "ru" ? "мес." : lang === "uz" ? "oy" : "months"}` : ""}` : undefined}>
          <strong>{formatRatio(m.value, 2, lang)}×</strong>
          {(() => {
          const sub = [period, m.estimate ? mt(lang, "estimateFlag") : null].filter(Boolean).join(" · ");
          return sub ? <span className="fin-cell-period">{sub}</span> : null;
        })()}
        </td>;
    },
    pb: row => multipleCell(row, "pb", valuationOf(row).pb, 2),
    ps: row => multipleCell(row, "ps", multipleOf(row, "ps"), 2),
    bvps: row => multipleCell(row, "bvps", multipleOf(row, "bvps"), 2, ""),
    roe: row => multipleCell(row, "roe", multipleOf(row, "roe"), 2, "%"),
    roa: row => multipleCell(row, "roa", multipleOf(row, "roa"), 2, "%"),
    netMargin: row => multipleCell(row, "net_margin", multipleOf(row, "net_margin"), 1, "%"),
    eqAssets: row => multipleCell(row, "equity_assets", multipleOf(row, "equity_assets"), 1, "%"),
    currentRatio: row => ratioCell(row, "current_ratio"),
    quickRatio: row => ratioCell(row, "quick_ratio"),
    debtAssets: row => ratioCell(row, "debt_ratio", {
      digits: 1,
      suffix: "%"
    }),
    assetTurnover: row => ratioCell(row, "total_asset_turnover"),
    roce: row => ratioCell(row, "return_to_capital_employed"),
    date: row => <td>
        {/* The live feed reports last_trade_date=null for some securities
            that did trade — the backfilled day stats carry the real date. */}
        <strong>{writtenDay(row.last_trade_date) || writtenDay(row.ts?.trade_date) || mt(lang, "noTrade")}</strong>
        {row.close_date && !row.noSessionTrade && <span>{mt(lang, "closeDate")} {writtenDay(row.close_date)}</span>}
      </td>,
    source: row => <td>
        {row.url ? <a className="market-source-link" href={safeHref(row.url)} target="_blank" rel="noreferrer">{mt(lang, "source")}</a> : "—"}
      </td>
  };
  return {
    LABEL_OF,
    NUM_COLS,
    CELL_OF
  };
}
