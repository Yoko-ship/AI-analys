import React from "react";
import { SourceDateEvidence } from "./SourceDateEvidence.jsx";
import { safeHref } from "../../lib/safeHref.js";
import { interceptNav, newsArticlePath } from "./editorial.jsx";
import { calendarAnnouncementPath } from "./calendarCopy.js";
import { calendarFile } from "./calendarFile.js";
import { daysBetween, dividendKind, eventTitle, formatAmount, formatDay, isBondIncome, paymentText } from "./calendarEvents.js";
import { EventMark, longDay } from "./CalendarEvent.jsx";
import { fromToday } from "./CorporateCard.jsx";
import { saveFile } from "./saveFile.js";

/** What is known about an event beyond its name, as [label, value] lines. */
function factsOf(event, ctx) {
  const { tx, locale, lang, forms } = ctx, d = event.details || {}, rows = [];
  const add = (label, value) => { if (value != null && value !== "") rows.push([label, value]); };
  const day = iso => iso ? formatDay(iso.slice(0, 10), locale) : null;
  const filed = ["notice", "fact", "report"].includes(event.type);
  add(filed ? tx.d.published : tx.d.date, `${formatDay(event.date, locale, { weekday: "long" })}, ${longDay(event.date, ctx)} · ${fromToday(event.date, ctx.today, lang)}`);
  if (event.type === "meeting" || event.type === "dividend" || event.time) add(tx.d.time, event.time || tx.noTime);
  if (event.type === "notice" && d.meeting_date) add(tx.d.meeting, `${day(d.meeting_date)}${d.meeting_time ? `, ${d.meeting_time}` : ""}`);
  if (event.type === "dividend") {
    const classes = d.classes || [], [only] = classes;
    if (classes.length === 1) {
      add(tx.d.cls, tx.divClasses[only.class] || only.class);
      if (only.amount != null) add(tx.d.amount, <strong>{formatAmount(only.amount, locale)} {tx.d.sum}</strong>);
      if (only.percent) add(tx.d.percent, `${formatAmount(only.percent, locale)}%`);
      if (only.start && only.end) add(tx.d.window, `${day(only.start)} – ${day(only.end)}`);
    }
    add(tx.d.decision, day(d.decision_date));
  }
  if (event.type === "meeting" || event.type === "dividend") add(tx.d.published, day(d.pub_date));
  if (event.type === "report") {
    add(tx.d.form, forms[d.report_form] || d.report_form);
    add(tx.d.period, eventTitle(event, lang, tx, locale, forms));
  }
  if (event.type === "listing") {
    add(tx.d.cls, tx.shareTypes[d.share_type] || d.share_type);
    add(tx.d.isin, d.isin);
    add(tx.d.nominal, d.nominal ? `${formatAmount(d.nominal, locale)} ${tx.d.sum}` : null);
  }
  return rows;
}

function Payments({ event, ctx }) {
  const { tx, locale } = ctx, classes = event.details?.classes || [], day = iso => iso ? formatDay(iso, locale) : "—";
  // One security is told in the lines above; several need columns.
  if (event.type !== "dividend" || classes.length < 2) return null;
  return <div className="newscal-detail-table"><table>
      <thead><tr><th>{tx.d.cls}</th><th>{tx.d.amount}</th><th>{tx.d.percent}</th><th>{tx.d.window}</th></tr></thead>
      <tbody>{classes.map(c => <tr key={c.class}>
          <td>{tx.divClasses[c.class] || c.class}</td><td>{formatAmount(c.amount, locale)} {tx.d.sum}</td>
          <td>{c.percent ? `${formatAmount(c.percent, locale)}%` : "—"}</td><td>{c.start || c.end ? `${day(c.start)} – ${day(c.end)}` : "—"}</td>
        </tr>)}</tbody>
    </table></div>;
}

/** The event card: from the side on a computer, from below on a phone. The page behind it stays put. */
export function CalendarCard({ event, events, ctx, onClose, onCompany, onOpenCompany, onOpenAnnouncement, onOpenNews }) {
  const { tx, locale, lang, forms, today, open, logos } = ctx, dialog = React.useRef(null), panel = React.useRef(null);
  React.useEffect(() => {
    const before = document.activeElement, el = dialog.current, { overflow } = document.body.style;
    el.showModal();
    document.body.style.overflow = "hidden";
    const onKey = e => {
      if (e.key !== "Tab") return;
      const controls = [...el.querySelectorAll("button:not(:disabled), a[href]")], first = controls[0], last = controls.at(-1);
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); }
    };
    el.addEventListener("keydown", onKey);
    return () => {
      el.removeEventListener("keydown", onKey);
      el.close();
      document.body.style.overflow = overflow;
      before?.focus?.({ preventScroll: true });
    };
  }, []);
  React.useEffect(() => { panel.current.scrollTop = 0; }, [event]);
  const d = event.details || {}, title = eventTitle(event, lang, tx, locale, forms), name = event.organization || event.ticker;
  const kind = event.type === "dividend" ? dividendKind(event, tx) : tx.typeOne[event.type];
  const about = event.type === "dividend" ? (isBondIncome(event) ? tx.about.bond : tx.about.dividend)[event.kind] : tx.about[event.type];
  const tickers = [...new Set([event.ticker, ...(event.tickers || [])].filter(Boolean))];
  const others = events.filter(other => other.id !== event.id && other.organization && other.organization === event.organization).sort((a, b) => a.date.localeCompare(b.date));
  const announcement = ["meeting", "notice"].includes(event.type) ? calendarAnnouncementPath(event, lang) : "";
  const news = event.type === "fact" && event.news_id ? newsArticlePath({ id: event.news_id }, lang) : "";
  const go = act => { onClose(); act(); };
  const save = () => saveFile(`uzstock-${event.date}.ics`, "text/calendar;charset=utf-8",
    calendarFile(event, { title: `${event.type === "dividend" ? paymentText(event, tx, locale) : title} — ${name}`, place: `${window.location.origin}/news?tab=calendar&date=${event.date}` }));
  return <dialog ref={dialog} className="newscal-modal" aria-labelledby="newscal-detail-title" onCancel={e => { e.preventDefault(); onClose(); }} onClick={onClose}>
      <div ref={panel} className={`newscal-detail ev-${event.type}`} onClick={e => e.stopPropagation()}>
        <button type="button" className="newscal-close" aria-label={tx.close} onClick={onClose}>×</button>
        <p className="newscal-detail-kind"><i aria-hidden="true" />{kind}</p>
        <header>
          <EventMark event={event} logos={logos} className="is-big" />
          <div><h2 id="newscal-detail-title" className="newscal-detail-org">{name}</h2>
            {tickers.map(ticker => onOpenCompany ? <button key={ticker} type="button" className="newscal-ticker" onClick={() => go(() => onOpenCompany(ticker))}>{ticker}</button> : <span key={ticker} className="newscal-ticker">{ticker}</span>)}</div>
        </header>
        {event.type !== "dividend" && title !== kind && <p className="newscal-detail-title">{title}</p>}
        <dl>{factsOf(event, ctx).map(([label, value]) => <React.Fragment key={label}><dt>{label}</dt><dd>{value}</dd></React.Fragment>)}</dl>
        <Payments event={event} ctx={ctx} />
        {about && <p className="newscal-detail-about">{about}</p>}
        <SourceDateEvidence document={d} language={lang} />
        <div className="newscal-detail-actions">
          {daysBetween(today, event.date) >= 0 && <button type="button" className="is-main" onClick={save}>{tx.addToCalendar}</button>}
          {event.organization && others.length > 0 && <button type="button" onClick={() => go(() => onCompany(event.organization))}>{tx.allCompany}</button>}
          {event.ticker && onOpenCompany && <button type="button" onClick={() => go(() => onOpenCompany(event.ticker))}>{tx.d.openCompany}</button>}
          {announcement && <a href={announcement} {...(onOpenAnnouncement ? { onClick: interceptNav(() => go(() => onOpenAnnouncement(event))) } : {})}>{tx.d.openAnnouncement}</a>}
          {news && <a href={news} {...(onOpenNews ? { onClick: interceptNav(() => go(() => onOpenNews({ id: event.news_id }))) } : {})}>{tx.d.openNews}</a>}
          {d.pdf_url && <a href={safeHref(d.pdf_url)} target="_blank" rel="noreferrer">{tx.d.pdf}</a>}
          {d.excel_url && <a href={safeHref(d.excel_url)} target="_blank" rel="noreferrer">{tx.d.excel}</a>}
          {d.link && <a href={safeHref(d.link)} target="_blank" rel="noreferrer">{tx.d.openSource} ↗</a>}
        </div>
        {others.length > 0 && <section className="newscal-detail-more">
            <h3>{tx.moreInMonth}</h3>
            {others.map(other => <button key={other.id} type="button" className={`ev-${other.type}`} onClick={() => open(other)}>
                <time dateTime={other.date}>{formatDay(other.date, locale, { day: "numeric", month: "short" })}</time><i aria-hidden="true" />
                <span>{other.type === "dividend" ? paymentText(other, tx, locale) : eventTitle(other, lang, tx, locale, forms)}</span></button>)}
          </section>}
      </div>
    </dialog>;
}
