import React from "react";
import { dataFetch as fetch } from "../session/dataFetch.js";
import { eventKey, layoutBadges, periodLabel } from "../lib/chartEvents.js";
import { compact, price } from "../lib/format.js";
import "./chartEvents.css";

const NO_EVENTS = [];
const BADGE = 24;
const CARD_W = 260;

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
  const money = (value) => (value == null ? "—" : `${compact(value, lang)} ${currency}`);
  const income = {
    interest_income: t("Процентные доходы", "Foizli daromadlar", "Interest income"),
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
 * The badges and the open card, laid over a chart canvas. `layout` is what
 * LwCanvas reports: the plot's width, the price pane's height and `x(time)`.
 * `items` are [{ time, event }] of `ticker`.
 */
export function ChartEventBadges({ ticker, layout, items, lang }) {
  const t = (ru, uz, en) => (lang === "uz" ? uz : lang === "en" ? en : ru);
  const cardId = React.useId();
  const rootRef = React.useRef(null);
  const [open, setOpen] = React.useState(null);
  const badges = layoutBadges(items.map(({ time, event }) => ({ event, x: layout.x(time) }))
    .filter(({ x }) => x != null && x >= 0 && x <= layout.width), { size: BADGE });
  const keyOf = (badge) => eventKey(badge.events[0]);
  const active = badges.find((badge) => keyOf(badge) === open?.key);
  const tabStop = active || badges.at(-1);
  const epsOf = useReportEps(ticker, (active?.events || []).filter((event) => event.type === "report").map((event) => event.period));

  const isOpen = Boolean(open);
  React.useEffect(() => {
    if (!isOpen) return undefined;
    const away = (event) => { if (!rootRef.current?.contains(event.target)) setOpen(null); };
    const escape = (event) => { if (event.key === "Escape") { event.preventDefault(); setOpen(null); } };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", escape, true);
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
  const width = Math.min(CARD_W, layout.width - 8);
  const left = active ? Math.max(4, Math.min(active.x - width / 2, layout.width - width - 4)) : 0;
  // The card stands clear of every badge under it, stacked neighbours included.
  const cardBottom = active ? top(Math.max(...badges
    .filter((badge) => badge.x > left - BADGE / 2 && badge.x < left + width + BADGE / 2).map((badge) => badge.lane))) - 6 : 0;

  return (
    <div className="chart-events" ref={rootRef} role="group" data-testid="chart-events"
      aria-label={t("Отчёты и дивиденды на графике", "Grafikdagi hisobotlar va dividendlar", "Reports and dividends on the chart")}>
      {badges.map((badge) => {
        const key = keyOf(badge);
        const types = new Set(badge.events.map((event) => event.type));
        const type = types.size > 1 ? "mixed" : badge.events[0].type;
        const names = badge.events.map((event) => `${eventText(event, lang).title}, ${day(event.date, lang)}`);
        return (
          <button key={key} type="button" className={`chart-event-badge is-${type}`} data-event-type={type}
            style={{ left: badge.x - BADGE / 2, top: top(badge.lane) }}
            tabIndex={badge === tabStop ? 0 : -1}
            aria-label={names.join("; ")} aria-expanded={badge === active} aria-controls={badge === active ? cardId : undefined}
            onPointerEnter={(event) => { if (event.pointerType === "mouse") setOpen((now) => (now?.pinned ? now : { key })); }}
            onPointerLeave={() => setOpen((now) => (now?.pinned ? now : null))}
            onFocus={(event) => { if (event.currentTarget.matches(":focus-visible")) setOpen({ key }); }}
            onBlur={() => setOpen((now) => (now?.pinned ? now : null))}
            onClick={() => setOpen((now) => (now?.pinned && now.key === key ? null : { key, pinned: true }))}
            onKeyDown={step}>
            <span aria-hidden="true">{badge.events.length > 1 ? badge.events.length : type === "dividend" ? "D" : "E"}</span>
          </button>
        );
      })}
      {active && (
        <div id={cardId} className={`chart-event-card ${open.pinned ? "is-pinned" : ""}`} role="status" data-testid="chart-event-card"
          style={{ width, left, bottom: `calc(100% - ${cardBottom}px)`, maxHeight: Math.max(120, cardBottom - 4) }}>
          {active.events.map((event) => {
            const eps = event.type === "report" ? epsOf(event.period) : null;
            const { title, rows } = eventText(event, lang, eps);
            return (
              <section key={eventKey(event)}>
                <header><i className={`is-${event.type}`} aria-hidden="true">{event.type === "dividend" ? "D" : "E"}</i>{title}</header>
                <dl>
                  {rows.map(([label, value, strong]) => (
                    <div key={label}><dt>{label}</dt><dd className={strong ? "is-figure" : undefined}>{value}</dd></div>
                  ))}
                </dl>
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
