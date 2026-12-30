import React from "react";
import { filedDisplay, filedNote, markedDisplay } from "../../lib/metricMarks.js";
import { explainMetric, hasExplanation, metricName } from "../../lib/metricCalculation.js";
import { plainMetric, plainPar } from "../../lib/plainMetrics.js";
import { FigureInfo } from "../../shared/TermInfo.jsx";
import { formatMarketNumber, formatRatio, safeNumber } from "../../shared/format.jsx";
import { avgSharePrice } from "../../shared/marketModel.jsx";
import { compact } from "../../lib/format.js";
import { RangeHelpIcon, incompleteIssuerCapAvailability, lossLabel, lossTitle, multipleStatusText, notApplicableTitle, outlierLabel, outlierTitle } from "../../shared/valuationLabels.jsx";
import { issuerCapComposition } from "../../lib/valuation.js";

// The numbers beside the chart: the day, the year, and what the issuer is worth
// (specification of 25.12.2026, §7).
//
// Every valuation figure here comes from /api/market/multiples — the same
// issuer-level envelope the market board reads, audit suppression included. The
// page used to recompute P/E and P/B on the client at CLASS level, which is the
// wrong denominator for a two-class issuer and, worse, bypassed the auditor: a
// figure the board withheld still printed here.

/** «Сегодня» and «За год»: where the price stands between the lowest and the highest. */
function RangeBar({ low, high, at, caption, text }) {
  if (!(low > 0) || !(high >= low)) return null;
  const share = high > low && at > 0 ? Math.min(100, Math.max(0, ((at - low) / (high - low)) * 100)) : null;
  return (
    <div className="keystat-range">
      <small>{caption}</small>
      <div className="keystat-range-track">
        {share != null && <span className="keystat-range-dot" style={{ left: `${share}%` }} />}
      </div>
      <div className="keystat-range-ends"><span>{text(low)}</span><span>{text(high)}</span></div>
    </div>
  );
}

/** A block that opens and closes, its main figure in the heading. */
function StatDisclosure({ block, title, headline, open = false, note, children }) {
  return (
    <details className="co-sidebar-block keystat-fold" data-block={block} open={open}>
      <summary><h3 className="co-heading">{title}</h3>{headline && <span className="keystat-headline">{headline}</span>}</summary>
      <div className="company-metrics-list">{children}</div>
      {note && <div className="keystat-note muted">{note}</div>}
    </details>
  );
}

const Row = ({ label, hint, plain, children }) => (
  <div className="company-metric-row">
    <span className="panel-label">{label}{plain && <small>{plain}</small>}</span>
    <span className="company-metric-val" title={hint || undefined}>{children}</span>
  </div>
);

/**
 * How a multiple is shown: { text, node, value }: the server's figure, or the reason
 * there is none. `source` are the reports it was struck from, told by a hint and by a
 * press. Null when there is nothing to say of it.
 */
function readMultiple({ field, metric, digits = 2, suffix, source, gap, lang }) {
  if (!metric) return null;
  const label = metricName(field, lang);
  const from = source ? `${lang === "uz" ? "Hisoblash manbasi" : lang === "en" ? "Calculated from" : "Источник расчёта"}: ${source}` : null;
  const hint = (text) => [text, from].filter(Boolean).join(" · ") || undefined;
  const explained = hasExplanation(metric);
  const told = (text) => (explained || from
    ? <FigureInfo label={label} value={text} lang={lang} explain={() => [explained ? explainMetric(field, metric, lang, { gap }) : null, from].filter(Boolean).join("\n")}>{text}</FigureInfo> : text);
  const figure = (value) => `${formatRatio(value, digits, lang)}${suffix}`;
  // Blank for the market, struck here on the amount the report files.
  const filed = filedDisplay(metric, digits, suffix, lang);
  if (filed) {
    return { text: filed.text, value: metric.as_filed.value,
      node: <span title={hint(filed.title)}>{told(filed.text)}<span className="company-metric-warning"> ≠{filed.note ? ` · ${filed.note}` : ""}</span></span> };
  }
  const marked = markedDisplay(metric, digits, suffix, lang, { gap });
  if (marked) {
    return { text: marked.text, value: marked.missing ? null : metric.value, missing: marked.missing,
      node: <span className={marked.missing ? "cell-status" : undefined} title={hint(marked.title)}>{told(marked.text)}
        {marked.note && <span className={marked.missing ? undefined : "company-metric-warning"}> · {marked.note}</span>}</span> };
  }
  if (metric.computed != null && metric.status === "loss_making") {
    return { text: lossLabel(lang), missing: true, node: <span className="cell-status" title={lossTitle(metric, digits, suffix, lang)}>{lossLabel(lang)}</span> };
  }
  // Statement consistency findings remain available to the internal audit,
  // while the storefront publishes the calculated value.
  if (metric.computed != null && metric.status === "unverified") {
    return { text: figure(metric.computed), value: metric.computed, node: <span title={hint()}>{told(figure(metric.computed))}</span> };
  }
  if (metric.value != null && metric.status === "out_of_range") {
    return { text: figure(metric.value), value: null,
      node: <span title={hint()}>{told(figure(metric.value))}<span className="company-metric-warning"> · {outlierLabel(lang)} <RangeHelpIcon title={outlierTitle(metric, digits, suffix, lang)} /></span></span> };
  }
  if (metric.value != null) return { text: figure(metric.value), value: metric.value, node: <span title={hint()}>{told(figure(metric.value))}</span> };
  const words = gap?.label || multipleStatusText(metric.status, lang);
  if (!words) return null;
  return { text: words, missing: true, node: metric.status === "not_applicable"
    ? <span className="cell-status">{words} <RangeHelpIcon title={notApplicableTitle(lang)} /></span>
    : <span className="cell-status" title={gap?.title || (metric.reasons || []).join("; ") || metric.note || undefined}>{words}</span> };
}

const dayOf = (value) => String(value || "").replace(/^(\d{4})(\d{2})(\d{2})$/, "$1-$2-$3").slice(0, 10);

function CompanyKeyStats({ isAdmin = false, row, sec, metrics12, mult, dividends, lastPrice, asOf = null, securityType, lang }) {
  const t = (ru, uz, en) => (lang === "uz" ? uz : lang === "en" ? en : ru);
  const num = (v) => (Number.isFinite(v) ? formatMarketNumber(v, lang) : null);
  const count = (v) => (Number.isFinite(v) ? formatRatio(v, 0, lang) : null);
  const money = (v) => (Number.isFinite(v) ? `${compact(v, lang)} ${t("сум", "so‘m", "UZS")}` : null);
  const dateText = (value) => { const [y, m, d] = dayOf(value).split("-"); return d ? `${d}.${m}.${y}` : null; };
  // Prices only: a 0 here is the board mirror's filler for a never-traded
  // listing, not a close anybody paid.
  const price = (v) => (Number.isFinite(v) && v > 0 ? num(v) : null);

  // A row is drawn only when there is something to put in it: an empty label with
  // a dash tells the reader nothing they did not already know.
  const put = (label, value, { hint, plain } = {}) => (value == null || value === "" ? null
    : <Row key={label} label={label} hint={hint} plain={plain}>{value}</Row>);
  const read = {};
  const multiple = (field, suffix, source) => {
    const metric = mult?.[field];
    const shown = readMultiple({ field, metric, suffix, source, lang, gap: metric ? incompleteIssuerCapAvailability(metric, mult?.market_cap_issuer, row?.ticker, lang) : null });
    if (!shown) return null;
    read[field] = shown;
    return <Row key={field} label={metricName(field, lang)} plain={shown.missing ? null : plainMetric(field, shown.value, lang)}>{shown.node}</Row>;
  };
  const headline = (field) => (read[field] ? `${metricName(field, lang)} ${read[field].text}` : null);

  // --- «Сегодня» -----------------------------------------------------------
  // A negotiated deal is real money at a bilaterally agreed price — not a
  // session number. Its own line, never summed into the turnover above, and
  // with its own date: every such deal here was older than the last session.
  const nego = row?.nego || (Number.isFinite(row?.ts?.block_value) && row.ts.block_value > 0 ? { value: row.ts.block_value, date: null } : null);
  // The board carries a close forward through sessions with no trades, so an old
  // session is called what it is and always dated.
  const sessionDate = dayOf(row?.last_trade_date || row?.close_date || sec?.last_trade_date);
  const isToday = !sessionDate || !asOf || sessionDate >= dayOf(asOf);
  const session = [
    put(t("Открытие", "Ochilish", "Open"), price(row?.openPrice)),
    put(t("Прошлое закрытие", "Oldingi yopilish", "Previous close"), price(row?.closePrice)),
    put(t("Средняя цена", "O‘rtacha narx", "Average price"), price(Number.isFinite(row?.avgPrice) ? row.avgPrice : avgSharePrice(row))),
    put(t("Оборот", "Aylanma", "Turnover"), money(row?.stockVolume)),
    put(t("Бумаг", "Qog‘ozlar", "Shares traded"), count(row?.stockQuantity)),
    put(t("Сделок", "Bitimlar", "Trades"), count(row?.stockTradeCount)),
    nego?.value > 0 ? put(t("Пакетные сделки, вне сессии", "Paket bitimlar, sessiyadan tashqari", "Block trades, off-session"),
      <>{money(nego.value)}{dateText(nego.date) && <span className="co-metric-period"> · {dateText(nego.date)}</span>}</>,
      { hint: t("переговорная сделка: цена согласована вне стакана и в оборот сессии не входит", "kelishilgan bitim: narx stakandan tashqari kelishilgan",
        "a negotiated deal: the price was agreed off-book and is not part of the session's turnover") }) : null,
  ].filter(Boolean);
  const dayBar = row?.lowPrice > 0 && row?.highPrice > 0
    ? <RangeBar low={row.lowPrice} high={row.highPrice} at={lastPrice} text={num} caption={t("Минимум и максимум дня", "Kunning eng past va eng yuqori narxi", "Low and high of the day")} /> : null;

  // --- «За год» ------------------------------------------------------------
  // Every figure is the SERVER's (/api/company/{t}/metrics?months=12, ТЗ §3: one
  // calc layer, and the screen is not one of its implementations). The average is
  // turnover over shares, the price actually paid.
  const year = metrics12?.window;
  const noTrades = year?.points === 0;

  // --- «Оценка» ------------------------------------------------------------
  // Капитализация is THIS class, the figure the market board's column shows and
  // the only one that divides by the share count on the next line. The issuer
  // total is a different quantity and gets its own row when there is more than
  // one class.
  const capClass = safeNumber(row?.marketCap), capIssuer = mult?.market_cap_issuer?.value;
  const par = row?.nominal > 0 ? row.nominal : null;
  let issuerCap = null;
  if ((mult?.issuer_classes?.length || 0) > 1 && Number.isFinite(capIssuer) && (!Number.isFinite(capClass) || Math.abs(capIssuer - capClass) > 1)) {
    // Name the classes the figure is the sum of, and those it leaves out ON the
    // row: a reader adds them up and must arrive at the same number.
    const { included, excluded } = issuerCapComposition(mult?.market_cap_issuer, mult.issuer_classes);
    const why = excluded.map((c) => (c.priceAsOf ? `${c.ticker}: ${t("последняя цена", "oxirgi narx", "last price")} ${c.priceAsOf}` : c.ticker)).join("; ");
    issuerCap = put(t("Капитализация эмитента", "Emitent kapitalizatsiyasi", "Issuer market cap"),
      <>{money(capIssuer)}{excluded.length > 0 && <span className="co-metric-period"> · {t("без", "siz", "excl.")} {excluded.map((c) => c.ticker).join(", ")}</span>}</>,
      { hint: `${t("сумма классов", "sinflar yig‘indisi", "sum of classes")}: ${included.join(" + ")}${why ? `; ${t("не включены", "kiritilmagan", "excluded")} — ${why}` : ""}` });
  }
  const base = mult?.base_period, balance = mult?.balance_period;
  const valuation = [
    multiple("pe", "×", mult?.pe?.base_period || base), multiple("pb", "×", mult?.pb?.base_period || balance),
    multiple("ps", "×", mult?.ps?.base_period || base), multiple("bvps", "", mult?.bvps?.base_period || balance),
    put(t("Капитализация", "Kapitalizatsiya", "Market cap"), capClass > 0 ? money(capClass) : null),
    issuerCap,
    put(t("Акций в обращении", "Muomaladagi aksiyalar", "Shares outstanding"), count(row?.sharesOutstanding)),
    par ? put(t("Номинал", "Nominal", "Par value"), `${num(par)} ${t("сум", "so‘m", "UZS")}`, { plain: plainPar(lastPrice / par, lang) }) : null,
  ].filter(Boolean);

  // --- «Рентабельность» ----------------------------------------------------
  // Капитал/Активы stands for the debt load on a scale of 0…100 %, where times
  // and percent cannot be confused.
  const profitability = [
    multiple("roe", "%", mult?.roe?.base_period), multiple("roa", "%", mult?.roa?.base_period), multiple("net_margin", "%", mult?.net_margin?.base_period),
    multiple("equity_assets", "%", mult?.equity_assets?.base_period || balance),
  ].filter(Boolean);

  // --- «Дивиденды» ---------------------------------------------------------
  // Bonds pay coupons, not dividends; the tab is hidden for them and so is this.
  const d = securityType !== "bond" && dividends?.length ? dividendSummary(dividends, { isPreferred: isPreferredRow(sec), lastPrice }) : null;
  const yieldText = d?.yieldPct != null ? `${formatRatio(d.yieldPct, 2, lang)}%` : null;
  // A yield built on an old payout says so on the block: KSCM's last declaration
  // was 2020 and against today's price it reads 64 %.
  const oldPayout = d?.latestYear && !d.latestIsRecent;
  const payouts = d ? [
    put(t("Дивидендная доходность", "Dividend daromadliligi", "Dividend yield"), yieldText,
      { plain: oldPayout ? t(`по выплате ${d.latestYear} года к текущей цене`, `${d.latestYear}-yil to‘lovi bo‘yicha`, `on the ${d.latestYear} payout, at the current price`)
        : t("последняя выплата к текущей цене", "so‘nggi to‘lov joriy narxga", "the last payout against the current price") }),
    put(t("Последний дивиденд", "Oxirgi dividend", "Last dividend"), d.latestAmt != null ? `${num(safeNumber(d.latestAmt))} ${t("сум", "so‘m", "UZS")}` : null,
      { plain: t("на одну акцию", "bir aksiyaga", "per share") }),
    put(t("Выплат в истории", "Tarixdagi to‘lovlar", "Payouts on record"), count(d.payouts)),
  ].filter(Boolean) : [];

  if (!session.length && !dayBar && !year && !valuation.length && !profitability.length && !payouts.length) return null;
  return (
    <div className="company-keystats">
      {(session.length > 0 || dayBar) && (
        <section className="co-sidebar-block" data-block="session">
          <h3 className="co-heading">{isToday ? t("Сегодня", "Bugun", "Today") : t("Последние торги", "So‘nggi savdolar", "Last session")}
            {sessionDate && <span className="co-metric-period"> · {dateText(sessionDate)}</span>}</h3>
          {dayBar}
          <div className="company-metrics-list">{session}</div>
        </section>
      )}
      {year && (year.points > 0 || noTrades) && (
        <section className="co-sidebar-block" data-block="year">
          <h3 className="co-heading">{t("За год", "Bir yilda", "Over the year")}</h3>
          <RangeBar low={year.min_close?.value} high={year.max_close?.value} at={lastPrice} text={num}
            caption={t("Минимум и максимум года, по закрытию", "Yilning eng past va eng yuqori yopilish narxi", "Low and high of the year, on closing prices")} />
          {noTrades ? <div className="keystat-note muted">{t("Сделок за год не было", "Yil davomida savdo bo‘lmagan", "No trades over the year")}</div>
            : <div className="company-metrics-list">
                {put(t("Оборот", "Aylanma", "Turnover"), money(year.turnover?.value))}
                {put(t("Средняя цена", "O‘rtacha narx", "Average price"), num(year.vwap?.value), { hint: t("оборот ÷ число бумаг за год", "yillik aylanma ÷ qog‘ozlar soni", "turnover ÷ shares over the year") })}
              </div>}
        </section>
      )}
      {valuation.length > 0 && <StatDisclosure block="valuation" open title={t(isAdmin ? "Мультипликатор" : "Оценка", "Baholash", "Valuation")}
        headline={headline("pe") || headline("pb")} note={filedNote([mult?.pe, mult?.pb, mult?.ps, mult?.bvps], lang)}>{valuation}</StatDisclosure>}
      {profitability.length > 0 && <StatDisclosure block="profitability" title={t("Рентабельность", "Rentabellik", "Profitability")}
        headline={headline("roe") || headline("roa")} note={filedNote([mult?.roe, mult?.roa, mult?.net_margin, mult?.equity_assets], lang)}>{profitability}</StatDisclosure>}
      {payouts.length > 0 && <StatDisclosure block="dividends" title={t("Дивиденды", "Dividendlar", "Dividends")}
        headline={yieldText && (oldPayout ? `${yieldText} · ${d.latestYear}` : yieldText)}
        note={d.latest?.decision_date ? `${t("решение", "qaror", "declared")} ${dateText(d.latest.decision_date)}` : null}>{payouts}</StatDisclosure>}
    </div>
  );
}

// Preferred detection, matching the shapes the securities map and the board use.
function isPreferredRow(sec) {
  return sec?.stock_type === "preferred" || sec?.share_type === "preferred" || sec?.is_preferred === true;
}

/**
 * The dividend headline: latest declared payout, its yield, and how many are on
 * record. ONE rule, because the tab and the key-stats rail both state it and a
 * page that answers "последний дивиденд" twice with two numbers is worse than a
 * page that does not answer it at all.
 *
 * `latest` is the newest filing that declared something for THIS share class —
 * openinfo's calendar also carries decisions that declared nothing (Aloqabank
 * files four dated 11.06.2013 alone), and those are not the latest dividend.
 * `payouts` counts filings that declared for EITHER class, which is what the
 * issuer's payout history means.
 */
function dividendSummary(items, { isPreferred, lastPrice } = {}) {
  const rows = Array.isArray(items) ? items : [];
  const amtKey = isPreferred ? "preferred_amount" : "ordinary_amount";
  const latest = rows.find((r) => (r[amtKey] || 0) > 0) || rows[0] || null;
  const latestAmt = latest ? latest[amtKey] : null;
  const yieldPct = (latestAmt && lastPrice) ? (latestAmt / lastPrice) * 100 : null;
  const declared = rows.filter((r) => (r.ordinary_amount || 0) > 0 || (r.preferred_amount || 0) > 0);
  const latestYear = latestAmt && latest?.decision_date ? String(latest.decision_date).slice(0, 4) : null;
  return {
    rows, latest, latestAmt, yieldPct, declared,
    payouts: declared.length,
    latestYear,
    // The last payout is not always a recent one: SQBN's ordinary line was last
    // paid in 2019 while its preferred line still pays every year, so a bare
    // "к текущей цене" would read as this year's yield.
    latestIsRecent: !!latestYear && (new Date().getFullYear() - Number(latestYear)) <= 1,
  };
}

export { CompanyKeyStats, dividendSummary };
