import React from "react";
import { dataFetch as fetch } from "../session/dataFetch.js";
import { eventKey, layoutBadges, periodLabel, splitRatio } from "../lib/chartEvents.js";
import { compact, price } from "../lib/format.js";
import { shareActionName } from "../lib/shareAction.js";
import "./chartEvents.css";

const NO_EVENTS = [];
const BADGE = 24;
const CARD_W = 260;
/** The right edge of the library's logo in the corner of a chart's last pane (lwCanvas.css). */
const LOGO = 44;
const LETTER = { dividend: "D", report: "E" };

/** «Сплит 1:3», the name of a free issue too: to a holder and to the price it is one. */
const splitName = (event, lang) => [lang === "uz" || lang === "en" ? "Split" : "Сплит", splitRatio(event.ratio)].filter(Boolean).join(" ");
const splitKind = (event, lang) => (event.kind === "bonus"
  ? shareActionName(event.kind, lang)
  : { uz: "Aksiyalarni maydalash", en: "Share split" }[lang] || "Дробление акций");
// The label's box has to be known before it is drawn, to keep its neighbours off it.
const splitWidth = (name) => Math.ceil(name.length * 6.6) + 14;

/** Dated dividends and filed reports of one security; empty until they arrive. */
export function useChartEvents(ticker) {
  const [state, setState] = React.useState({ ticker: null, items: NO_EVENTS });
  React.useEffect(() => {
    if (!ticker) return undefined;
    let alive = true;
    fetch(`/api/company/${encodeURIComponent(ticker)}/chart-events`)
      .then((response) => response.json())
      .then((body) => { if (alive) setState({ ticker, items: body.ok && Array.isArray(body.items) ? body.items : NO_EVENTS }); })
      // The chart is complete without its badges.
      .catch(() => { if (alive) setState({ ticker, items: NO_EVENTS }); });
    return () => { alive = false; };
  }, [ticker]);
  return state.ticker === ticker ? state.items : NO_EVENTS;
}

/**
 * Verified EPS of the opened reports, by period. Proving a share count is slow,
 * so it is asked for one report at a time, when its card opens, and the card is
 * complete without it.
 */
function useReportEps(ticker, periods) {
  const [eps, setEps] = React.useState({});
  const asked = React.useRef(new Set());
  const wanted = periods.join(",");
  React.useEffect(() => {
    (wanted ? wanted.split(",") : []).forEach((period) => {
      const key = `${ticker}:${period}`;
      if (asked.current.has(key)) return;
      asked.current.add(key);
      fetch(`/api/company/${encodeURIComponent(ticker)}/chart-events/eps?period=${encodeURIComponent(period)}`)
        .then((response) => response.json())
        .then((body) => { if (body.ok && body.eps != null) setEps((now) => ({ ...now, [key]: body.eps })); })
        .catch(() => {});
    });
  }, [ticker, wanted]);
  return (period) => eps[`${ticker}:${period}`] ?? null;
}

function day(value, lang) {
  if (!value) return "—";
  return new Date(`${value}T00:00:00Z`).toLocaleDateString(lang === "en" ? "en-US" : "ru-RU",
    { timeZone: "UTC", day: "2-digit", month: lang === "en" ? "short" : "2-digit", year: "numeric" });
}

function eventText(event, lang, eps = null) {
  const t = (ru, uz, en) => (lang === "uz" ? uz : lang === "en" ? en : ru);
  const currency = t("сум", "so'm", "UZS");
  if (event.type === "dividend") {
    const rows = [
      event.date_basis === "published"
        ? [t("Опубликовано", "E'lon qilingan", "Published"), day(event.date, lang)]
        : [t("Дата решения", "Qaror sanasi", "Decision date"), day(event.date, lang)],
      [t("На акцию", "Bir aksiyaga", "Per share"), `${price(event.amount, lang)} ${currency}`, true],
    ];
    if (event.pay_from && event.pay_to) {
      rows.push([t("Выплата", "To'lov", "Payment"), `${day(event.pay_from, lang)} – ${day(event.pay_to, lang)}`]);
    }
    return { title: t("Дивиденды", "Dividendlar", "Dividends"), rows };
  }
  if (event.type === "split") {
    const ratio = Number(event.ratio);
    const rows = [
      [t("Дата", "Sana", "Date"), day(event.date, lang)],
      [t("Событие", "Hodisa", "Event"), splitKind(event, lang)],
    ];
    if (ratio > 0) {
      rows.push([t("Коэффициент", "Koeffitsiyent", "Ratio"),
        `×${ratio.toLocaleString(lang === "en" ? "en-US" : "ru-RU", { maximumFractionDigits: 6 })}`, true]);
    }
    return { title: splitName(event, lang), rows, note: t("Цены до этой даты пересчитаны на текущую акцию.",
      "Bu sanagacha bo'lgan narxlar joriy aksiyaga qayta hisoblangan.", "Prices before this date are restated onto the current share.") };
  }
  const money = (value) => (value == null ? "—" : `${compact(value, lang)} ${currency}`);
  const income = {
    total_income: t("Совокупный доход", "Jami daromad", "Total income"),
    net_insurance_revenue: t("Доход от страхования", "Sug'urta daromadi", "Insurance revenue"),
  }[event.income?.kind] || t("Выручка", "Tushum", "Revenue");
  const rows = [
    [t("Опубликован", "E'lon qilingan", "Published"), day(event.date, lang)],
    [t("Период", "Davr", "Period"), periodLabel(event.period, lang)],
  ];
  if (eps != null) rows.push(["EPS", `${price(eps, lang)} ${currency}`, true]);
  rows.push([income, money(event.income?.value), true],
    [t("Чистая прибыль", "Sof foyda", "Net profit"), money(event.net_income), true]);
  return { title: t("Отчёт НСБУ", "NSBU hisoboti", "NSBU report"), rows };
}

/**
 * The splits of a chart in words under it: both charts open on a year, and an older
 * split has its line and label out of sight. `splits` are what placeSplits returned.
 */
export function ChartSplitsNote({ splits, lang, className }) {
  if (!splits.length) return null;
  const t = (ru, uz, en) => (lang === "uz" ? uz : lang === "en" ? en : ru);
  return (
    <p className={className} data-testid="chart-splits-note">
      {splits.map(({ event }, index) => (
        <React.Fragment key={eventKey(event)}>
          {index > 0 && "; "}
          <b className="chart-split-name">{splitName(event, lang)}</b>
          {event.kind === "bonus" && ` (${splitKind(event, lang).toLowerCase()})`} — {day(event.date, lang)}
        </React.Fragment>
      ))}
      {t(". Пунктиром с подписью «Сплит» на графике отмечен этот день; цены до него пересчитаны на текущую акцию, на бирже они котировались в прежних долях.",
        ". Grafikda bu kun “Split” yozuvli punktir chiziq bilan belgilangan; undan oldingi narxlar joriy aksiyaga qayta hisoblangan, birjada ular eski ulushlarda kotirovka qilingan.",
        ". The dashed line labelled “Split” marks that day on the chart; prices before it are restated onto the current share, the exchange quoted them in the old units.")}
    </p>
  );
}

/**
 * The badges and the open card, laid over a chart canvas. `layout` is what
 * LwCanvas reports: the plot's width, the price pane's height and `x(time)`.
 * `items` are [{ time, event }] of `ticker`. `logo`: the library's logo is in this pane.
 */
export function ChartEventBadges({ ticker, layout, items, lang, logo = false }) {
  const t = (ru, uz, en) => (lang === "uz" ? uz : lang === "en" ? en : ru);
  const cardId = React.useId();
  const rootRef = React.useRef(null);
  const [open, setOpen] = React.useState(null);
  const inView = items.map(({ time, event }) => ({ event, x: layout.x(time) }))
    .filter(({ x }) => x != null && x >= 0 && x <= layout.width);
  // The line stands on the session; its label is moved in from the edge of the plot.
  const badges = layoutBadges(inView.map((item) => {
    if (item.event.type !== "split") return item;
    const width = splitWidth(splitName(item.event, lang));
    return { ...item, width, x: Math.max(width / 2, Math.min(item.x, layout.width - width / 2)) };
  }), { size: BADGE, clear: logo ? LOGO : 0 });
  // One line per session, down to the lowest label of it.
  const splitLines = new Map();
  inView.filter(({ event }) => event.type === "split").forEach(({ event, x }) => {
    const { lane } = badges.find((badge) => badge.events.includes(event));
    splitLines.set(x, Math.min(lane, splitLines.get(x) ?? lane));
  });
  const keyOf = (badge) => eventKey(badge.events[0]);
  const active = badges.find((badge) => keyOf(badge) === open?.key);
  const tabStop = active || badges.at(-1);
  const epsOf = useReportEps(ticker, (active?.events || []).filter((event) => event.type === "report").map((event) => event.period));

  const isOpen = Boolean(open);
  React.useEffect(() => {
    if (!isOpen) return undefined;
    const away = (event) => { if (!rootRef.current?.contains(event.target)) setOpen(null); };
    const escape = (event) => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setOpen(null); } };
    document.addEventListener("pointerdown", away);
    window.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("pointerdown", away);
      window.removeEventListener("keydown", escape, true);
    };
  }, [isOpen]);

  if (!badges.length) return null;
  const step = (event) => {
    const move = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (!move) return;
    event.preventDefault();
    const buttons = [...rootRef.current.querySelectorAll(".chart-event-badge")];
    buttons[buttons.indexOf(event.currentTarget) + move]?.focus();
  };
  const top = (lane) => layout.height - (lane + 1) * BADGE - 2;
  const reach = (badge) => (badge.width || BADGE) / 2;
  const width = Math.min(CARD_W, layout.width - 8);
  const left = active ? Math.max(4, Math.min(active.x - width / 2, layout.width - width - 4)) : 0;
  // The card stands clear of every badge under it, stacked neighbours included.
  const cardBottom = active ? top(Math.max(...badges
    .filter((badge) => badge.x + reach(badge) > left && badge.x - reach(badge) < left + width).map((badge) => badge.lane))) - 6 : 0;

  return (
    <div className="chart-events" ref={rootRef} role="group" data-testid="chart-events"
      aria-label={t("Отчёты, дивиденды и сплиты на графике", "Grafikdagi hisobotlar, dividendlar va splitlar", "Reports, dividends and splits on the chart")}>
      {[...splitLines].map(([x, lane], index) => (
        <i key={index} className="chart-split-line" data-testid="chart-split-line" aria-hidden="true"
          style={{ left: x - 0.5, height: top(lane) + BADGE / 2 }} />
      ))}
      {badges.map((badge) => {
        const key = keyOf(badge);
        const types = new Set(badge.events.map((event) => event.type));
        const type = types.size > 1 ? "mixed" : badge.events[0].type;
        const names = badge.events.map((event) => `${eventText(event, lang).title}, ${day(event.date, lang)}`);
        return (
          <button key={key} type="button" className={`chart-event-badge is-${type}`} data-event-type={type}
            style={{ left: badge.x - reach(badge), top: top(badge.lane), width: badge.width }}
            tabIndex={badge === tabStop ? 0 : -1}
            aria-label={names.join("; ")} aria-expanded={badge === active} aria-controls={badge === active ? cardId : undefined}
            onPointerEnter={(event) => { if (event.pointerType === "mouse") setOpen((now) => (now?.pinned ? now : { key })); }}
            onPointerLeave={() => setOpen((now) => (now?.pinned ? now : null))}
            onFocus={(event) => { if (event.currentTarget.matches(":focus-visible")) setOpen({ key }); }}
            onBlur={() => setOpen((now) => (now?.pinned ? now : null))}
            onClick={() => setOpen((now) => (now?.pinned && now.key === key ? null : { key, pinned: true }))}
            onKeyDown={step}>
            <span aria-hidden="true">{badge.events.length > 1 ? badge.events.length : LETTER[type] || splitName(badge.events[0], lang)}</span>
          </button>
        );
      })}
      {active && (
        <div id={cardId} className={`chart-event-card ${open.pinned ? "is-pinned" : ""}`} role="status" data-testid="chart-event-card"
          style={{ width, left, bottom: `calc(100% - ${cardBottom}px)`, maxHeight: Math.max(120, cardBottom - 4) }}>
          {active.events.map((event) => {
            const eps = event.type === "report" ? epsOf(event.period) : null;
            const { title, rows, note } = eventText(event, lang, eps);
            return (
              <section key={eventKey(event)}>
                <header><i className={`is-${event.type}`} aria-hidden="true">{LETTER[event.type]}</i>{title}</header>
                <dl>
                  {rows.map(([label, value, strong]) => (
                    <div key={label}><dt>{label}</dt><dd className={strong ? "is-figure" : undefined}>{value}</dd></div>
                  ))}
                </dl>
                {note && <p>{note}</p>}
                {event.before_split && (event.type === "dividend" || eps != null) && (
                  <p>{t("На акцию до дробления: цены на графике пересчитаны, эта сумма — нет.",
                    "Maydalashdan oldingi aksiyaga: grafik narxlari qayta hisoblangan, bu summa — yo'q.",
                    "Per share before the split: chart prices are restated, this amount is not.")}</p>
                )}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
