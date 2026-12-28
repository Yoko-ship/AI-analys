import React from "react";
import "./auditor.css";
import { fmtInt, fmtStamp } from "./adminModel.js";
import { Skeleton } from "./AdminWidgets.jsx";
import { AuditorDeductions, AuditorBankTable } from "./AuditorTables.jsx";
import { amount, askOf, culpritOf, differenceOf, howMany, membersOf, nameOf, periodsOf, reportsOf } from "./auditorModel.js";
import { AuditorGaps } from "./AuditorGaps.jsx";
import { AuditorRejected } from "./AuditorRejected.jsx";
import { findingTitle } from "./auditorRules.js";
import { asJson, useDecision } from "./useDecision.js";
import { safeHref } from "../lib/safeHref.js";
import { downloadFile } from "../session/download.js";

const ROWS = 40;
const FIRST_LINES = 4;

function RunSummary({ run, summary, count, apiFetch, t }) {
  const s = summary || {};
  const cells = [
    [s.issuers, t("эмитентов", "emitent", "issuers")], [s.periods, t("периодов", "davr", "periods")],
    [s.cells, t("ячеек проверено", "katak tekshirildi", "cells checked")], [count, t("записей в реестре", "reyestrdagi yozuv", "registry entries")],
  ];
  return <section className="panel" aria-labelledby="auditor-run">
    <div className="admin-panel-head"><h2 id="auditor-run">{t("Итог прогона", "Tekshiruv natijasi", "Run summary")}</h2><span className="admin-muted">{run ? fmtStamp(run.started_at) : "—"}</span></div>
    <dl className="auditor-run">{cells.map(([value, label]) => <div key={label}><dt>{label}</dt><dd>{value == null ? "—" : fmtInt(value)}</dd></div>)}</dl>
    {s.since && <p className="admin-muted admin-note">{t("С прошлого прогона", "Oldingi tekshiruvdan beri", "Since the previous run")}: {[
      t(`−${s.fixed} исправлено`, `−${s.fixed} tuzatildi`, `−${s.fixed} fixed`), t(`+${s.new} новых`, `+${s.new} yangi`, `+${s.new} new`),
      howMany(s.reloaded, t, ["отчёт перезагружен", "отчёта перезагружено", "отчётов перезагружено"], "hisobot qayta yuklandi", ["report reloaded", "reports reloaded"]),
    ].join(" · ")}</p>}
    <Changes apiFetch={apiFetch} t={t} />
  </section>;
}

function Reject({ busy, onReject, hides, t }) {
  const [open, setOpen] = React.useState(false);
  const [note, setNote] = React.useState("");
  // Closing the form gives the keyboard back to the button it was opened from.
  const button = React.useRef(null), closed = React.useRef(false);
  const close = () => { closed.current = true; setOpen(false); };
  React.useEffect(() => { if (!open && closed.current) { closed.current = false; button.current?.focus(); } }, [open]);
  if (!open) return <button ref={button} type="button" className="admin-btn" disabled={busy} onClick={() => setOpen(true)}>{t("Отклонить", "Rad etish", "Reject")}</button>;
  return <form className="auditor-reject" onKeyDown={e => { if (e.key === "Escape") close(); }} onSubmit={e => { e.preventDefault(); onReject(note); }}>
    {hides?.length > 0 && <p className="auditor-warn">{t("Из-за этой находки показатели компании скрыты. Если её отклонить, они снова появятся на сайте.", "Shu topilma sababli kompaniya ko‘rsatkichlari yashirilgan. Rad etilsa, ular saytda yana paydo bo‘ladi.", "This finding keeps the company’s figures hidden. Rejecting it puts them back on the site.")}</p>}
    <label>{t("Почему отклоняете (можно не писать)", "Nega rad etasiz (ixtiyoriy)", "Why reject it (optional)")}
      <input className="admin-input" autoFocus maxLength={1000} value={note} onChange={e => setNote(e.target.value)} /></label>
    <button type="submit" className="admin-btn accent" disabled={busy}>{t("Отклонить находку", "Topilmani rad etish", "Reject the finding")}</button>
    <button type="button" className="admin-btn" onClick={close}>{t("Отмена", "Bekor qilish", "Cancel")}</button>
  </form>;
}

function Source({ url, t }) {
  const href = safeHref(url);
  return href ? <a className="admin-btn" href={href} target="_blank" rel="noopener noreferrer">{t("Открыть источник", "Manbani ochish", "Open the source")}</a> : null;
}

/** The proposed amounts of one finding: all at once, or the lines a person picks. */
function Proposal({ finding, language, t, busy, onApply, onReject }) {
  const given = finding.input || {}, lines = given.proposal, kept = given.kept || [], reports = given.reports || [];
  const [all, setAll] = React.useState(false);
  const [picked, setPicked] = React.useState(null);
  const shown = all || picked ? lines : lines.slice(0, FIRST_LINES);
  const next = Number(given.label) + 1;
  const toggle = line => setPicked(old => old.includes(line) ? old.filter(x => x !== line) : [...old, line]);
  const money = value => amount(value, language);
  const held = t("Записано у нас", "Bizda yozilgan", "What we hold"), says = t(`Говорит отчёт ${next}`, `${next} hisoboti aytadi`, `The ${next} report says`), right = t("Должно быть", "Bo‘lishi kerak", "Should be");
  return <>
    <div className="admin-scroll auditor-scroll" tabIndex={0} role="region" aria-label={t("Строки отчёта", "Hisobot qatorlari", "Report lines")}><table className="auditor-lines">
      <caption className="admin-muted">{t("Суммы в тыс. сум", "Summalar ming so‘mda", "Amounts in thousand UZS")}</caption>
      <thead><tr><th scope="col">{t("Строка", "Qator", "Line")}</th><th scope="col" className="n">{held}</th>
        <th scope="col" className="n">{says}</th><th scope="col" className="n">{right}</th></tr></thead>
      <tbody>
        {shown.map(row => <tr key={row.line}><th scope="row">{picked
          ? <label className="auditor-pick"><input type="checkbox" checked={picked.includes(row.line)} onChange={() => toggle(row.line)} /><span>{row.label}</span></label> : row.label}</th>
          <td className="n auditor-wrong" data-label={held}>{money(row.filed)}</td><td className="n" data-label={says}>{money(row.says)}</td><td className="n auditor-right" data-label={right}>{money(row.value)}</td></tr>)}
        {!all && !picked && lines.length > FIRST_LINES && <tr><td colSpan={4}><button type="button" className="auditor-more" onClick={() => setAll(true)}>
          {t("…и ещё ", "…va yana ", "…and ")}{howMany(lines.length - FIRST_LINES, t, ["строка", "строки", "строк"], "qator", ["more line", "more lines"])}</button></td></tr>}
        {kept.slice(0, 1).map(row => <tr key={row.line} className="auditor-kept"><th scope="row">{row.label}</th><td className="n" data-label={held}>{money(row.filed)}</td><td className="n" data-label={says}>{money(row.says)}</td>
          <td className="n" data-label={right}>{t("верно, не трогаем", "to‘g‘ri, tegilmaydi", "correct, left alone")}</td></tr>)}
      </tbody></table></div>
    <p className="auditor-proof">{t(reports.length === 1 ? "Подтверждает" : "Подтверждают", "Tasdiqlaydi:", "Confirmed by")} {howMany(reports.length, t, ["отчёт", "отчёта", "отчётов"], "hisobot", ["report", "reports"])} {t(`${next} года`, `(${next}-yil)`, `of ${next}`)}: {reportsOf(reports, t)}.{reports.length > 1 && <> {t("Все называют одну и ту же цифру.", "Hammasi bir xil raqamni aytadi.", "All of them give the same figure.")}</>}</p>
    <div className="auditor-actions">
      {picked ? <>
        <button type="button" className="admin-btn accent" disabled={busy || !picked.length} onClick={() => onApply(picked)}>{t("Применить к выбранным", "Tanlanganlarga qo‘llash", "Apply to the selected")} ({picked.length})</button>
        <button type="button" className="admin-btn" disabled={busy} onClick={() => setPicked(null)}>{t("Отмена", "Bekor qilish", "Cancel")}</button>
      </> : <>
        <button type="button" className="admin-btn accent" disabled={busy} onClick={() => onApply(null)}>
          {t(lines.length % 10 === 1 && lines.length % 100 !== 11 ? `Применить к ${lines.length} строке` : `Применить ко всем ${lines.length} строкам`, `Barcha ${lines.length} qatorga qo‘llash`, `Apply to all ${lines.length} lines`)}</button>
        <button type="button" className="admin-btn" disabled={busy} onClick={() => setPicked([])}>{t("Построчно", "Qatorma-qator", "Line by line")}</button>
      </>}
      <Source url={finding.source_url} t={t} />
      <Reject busy={busy} onReject={onReject} hides={finding.hides} t={t} />
    </div>
  </>;
}

/** The entry's fields (ТЗ §4): the line, what is held now, what it should be, the difference, whose figures it touches. */
function Facts({ finding, language, t }) {
  const x = finding.facts;
  if (!x) return null;
  const unit = x.unit === "mln" ? ` ${t("млн сум", "mln so‘m", "UZS mn")}` : "", value = v => v == null ? "—" : `${amount(v, language)}${unit}`;
  const rows = [
    [t("Строка", "Qator", "Line"), nameOf(x.line, language) || "—"], [t("Сейчас у нас", "Hozir bizda", "Held now"), value(x.held)],
    [t("Должно быть", "Bo‘lishi kerak", "Should be"), x.expected == null ? t("неизвестно", "noma’lum", "not known") : x.about ? t(`примерно ${value(x.expected)}`, `taxminan ${value(x.expected)}`, `about ${value(x.expected)}`) : value(x.expected)],
    [t("Разница", "Farq", "Difference"), differenceOf(x, t, language) || "—"],
    [t("На что влияет", "Nimaga ta’sir qiladi", "What it touches"), x.touches.length ? x.touches.map(name => nameOf(name, language)).join(", ") + (finding.hides?.length ? ` · ${t("скрыто на сайте", "saytda yashirilgan", "hidden on the site")}` : "")
      : t("на текущие показатели не влияет", "joriy ko‘rsatkichlarga ta’sir qilmaydi", "touches no current figure")],
  ];
  return <dl className="auditor-facts">{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>;
}

function Findings({ item, apiFetch, language, t, onDecided }) {
  const [state, setState] = React.useState(null);
  const [again, setAgain] = React.useState(0);
  const { busy, error, send } = useDecision(apiFetch, t);
  const url = `/api/admin/audit/registry/${encodeURIComponent(item.ticker || "-")}/${encodeURIComponent(item.rule)}`;
  React.useEffect(() => {
    let alive = true;
    apiFetch(url).then(r => { if (!r.ok) throw new Error(); return r.json(); }).then(d => { if (alive) setState(d.items); }).catch(() => { if (alive) setState("error"); });
    return () => { alive = false; };
  }, [url, apiFetch, again]);
  if (state === null) return <p role="status" className="admin-muted">{t("Загрузка…", "Yuklanmoqda…", "Loading…")}</p>;
  if (state === "error") return <p role="alert">{t("Не удалось загрузить находку.", "Topilma yuklanmadi.", "Could not load the finding.")} <button type="button" className="admin-btn sm" onClick={() => { setState(null); setAgain(n => n + 1); }}>{t("Повторить", "Qaytarish", "Retry")}</button></p>;
  const settled = async (promise, said) => { if (await promise) { onDecided(said); setAgain(n => n + 1); } };
  const apply = (f, lines) => settled(send(`/api/admin/audit/findings/${f.id}/apply`, asJson("POST", lines ? { lines } : {})),
    t("Исправлено. Показатели и проверка обновятся сами.", "Tuzatildi. Ko‘rsatkichlar va tekshiruv o‘zi yangilanadi.", "Corrected. The figures and the audit will refresh by themselves."));
  const reject = (f, note) => settled(send(`/api/admin/audit/findings/${f.id}/reject`, asJson("POST", { note })),
    f.hides?.length ? t("Находка отклонена, скрытые показатели снова на сайте. Вернуть её можно ниже, в отклонённых.", "Topilma rad etildi, yashirilgan ko‘rsatkichlar yana saytda. Uni quyida, rad etilganlardan qaytarish mumkin.", "The finding is rejected and the hidden figures are back on the site. You can return it below, under rejected.")
      : t("Находка отклонена. Вернуть её можно ниже, в отклонённых.", "Topilma rad etildi. Uni quyida, rad etilganlardan qaytarish mumkin.", "The finding is rejected. You can return it below, under rejected."));
  return <div className="auditor-detail">
    {error && <p role="alert">{error}</p>}
    {!state.length && <p className="admin-muted">{t("Находка уже закрыта.", "Topilma yopilgan.", "The finding is closed.")}</p>}
    {state.map(f => <div key={f.id} className="auditor-finding">
      <p lang="ru">{f.message}</p>
      <Facts finding={f} language={language} t={t} />
      {f.input?.proposal?.length ? <Proposal finding={f} language={language} t={t} busy={busy} onApply={lines => apply(f, lines)} onReject={note => reject(f, note)} />
        : <div className="auditor-actions"><Source url={f.source_url} t={t} /><Reject busy={busy} onReject={note => reject(f, note)} hides={f.hides} t={t} /></div>}
    </div>)}
  </div>;
}

/** A row of one error over many papers opens into them, each with its own findings. */
function Members({ item, ...rest }) {
  const [open, setOpen] = React.useState("");
  return <ul className="auditor-members">{item.members.map(m => <li key={m.ticker}><button type="button" className="auditor-open" aria-expanded={open === m.ticker} onClick={() => setOpen(old => old === m.ticker ? "" : m.ticker)}>
    <b>{m.ticker}</b></button>{rest.language === "ru" && <> <span className="admin-muted">{m.message}</span></>}{open === m.ticker && <Findings item={{ ticker: m.ticker, rule: item.rule }} {...rest} />}</li>)}</ul>;
}

function Row({ item, open, setOpen, ...rest }) {
  const { language, t } = rest, key = `${item.ticker}|${item.rule}`, isOpen = open === key, id = `auditor-${key.replace(/[^\w]/g, "-")}`;
  const periods = periodsOf(item.periods, t), who = (item.ticker || "").split(", "), many = item.members?.length > 0;
  return <>
    <tr className={isOpen ? "is-open" : undefined}>
      <th scope="row" title={who.length > 2 ? item.ticker : undefined}>{many ? membersOf(item, t) : item.ticker ? who.slice(0, 2).join(", ") + (who.length > 2 ? ` +${who.length - 2}` : "") : t("весь рынок", "butun bozor", "whole market")}</th>
      <td><button type="button" className="auditor-open" aria-expanded={isOpen} aria-controls={isOpen ? id : undefined} title={item.title} onClick={() => setOpen(isOpen ? "" : key)}>
        {many && language === "ru" ? item.title : findingTitle(item, language)}{!many && item.count > 1 && <span className="admin-muted"> {t("и ещё", "va yana", "and")} {item.count - 1}{language === "en" ? " more" : ""}</span>}</button>
        {item.inside?.length > 0 && <small className="admin-muted auditor-hidden">{t("внутри ещё", "ichida yana", "inside")} {howMany(item.inside.length, t, ["следствие", "следствия", "следствий"], "oqibat", ["consequence", "consequences"])}</small>}</td>
      <td data-label={t("Периоды", "Davrlar", "Periods")} title={periods.all || undefined}>{periods.short || <span className="admin-muted" title={t("Проверка не относится к одному периоду", "Tekshiruv bitta davrga tegishli emas", "The check is not about one period")}>—</span>}</td>
      <td className="n" data-label={t("Строк", "Qatorlar", "Lines")}>{fmtInt(item.lines)}</td>
      <td data-label={t("Виновник", "Kim xatosi", "Whose error")}>{culpritOf(item.culprit, t)}</td>
      <td><span className="admin-pill"><span className={`admin-dot ${item.action === "apply" ? "ok" : item.severity === "blocking" ? "err" : "warn"}`} />{askOf(item, t)}</span>
        {item.hidden && <small className="admin-muted auditor-hidden">{t("скрыто до разбора", "ko‘rib chiqilguncha yashirilgan", "hidden until settled")}</small>}</td>
    </tr>
    {isOpen && <tr className="auditor-row-detail"><td colSpan={6} id={id}>{many ? <Members item={item} {...rest} /> : <Findings item={item} {...rest} />}
      {item.inside?.length > 0 && <div className="auditor-inside"><h3>{t("Следствия этой ошибки", "Shu xatoning oqibatlari", "What follows from this error")}</h3>
        <ul>{item.inside.map(x => <li key={x.id}>{findingTitle(x, language)}</li>)}</ul>
        <p className="admin-muted">{t("Закроются сами, когда исправите причину.", "Sababni tuzatsangiz, o‘zi yopiladi.", "They close by themselves once the cause is settled.")}</p></div>}</td></tr>}
  </>;
}

function Table({ rows, label, ...rest }) {
  const [open, setOpen] = React.useState(""), { t } = rest;
  return <div className="admin-scroll auditor-scroll auditor-registry-scroll" tabIndex={0} role="region" aria-label={label}><table className="auditor-registry">
    <thead><tr>{[t("Эмитент", "Emitent", "Issuer"), t("Что нашли", "Nima topildi", "What was found"), t("Периоды", "Davrlar", "Periods"), t("Строк", "Qatorlar", "Lines"), t("Виновник", "Kim xatosi", "Whose error"), t("Статус", "Holat", "Status")]
      .map((name, i) => <th key={name} scope="col" className={i === 3 ? "n" : undefined}>{name}</th>)}</tr></thead>
    <tbody>{rows.map((item, i) => {
      const place = item.place && item.place !== rows[i - 1]?.place ? { last: t("Последний отчёт", "So‘nggi hisobot", "The last report"), shown: t("Влияет на показатели на сайте", "Saytdagi ko‘rsatkichlarga ta’sir qiladi", "Touches figures on the site"), old: t("Старые годы", "Eski yillar", "Old years") }[item.place] : null;
      return <React.Fragment key={`${item.ticker}|${item.rule}`}>{place && <tr className="auditor-place"><th colSpan={6} scope="rowgroup">{place}</th></tr>}<Row item={item} open={open} setOpen={setOpen} {...rest} /></React.Fragment>;
    })}</tbody></table></div>;
}

function Registry({ items: every, small, ...rest }) {
  const { t } = rest;
  const [tab, setTab] = React.useState("reports");
  const [ask, setAsk] = React.useState("");
  const [query, setQuery] = React.useState("");
  const [most, setMost] = React.useState(ROWS);
  const items = every.filter(i => (i.tab || "reports") === tab);
  const labels = new Map(items.map(i => [i.action, askOf({ ...i, factor: null }, t)]));
  const wanted = query.trim().toUpperCase(), named = i => !wanted || (i.ticker || "").includes(wanted) || i.members?.some(m => m.ticker.includes(wanted));
  const rows = items.filter(i => (!ask || i.action === ask) && named(i)), trifles = tab === "reports" && !ask ? small.filter(named) : [];
  const pick = value => { setAsk(value); setMost(ROWS); };
  const TABS = [["reports", t("Отчётность", "Hisobotlar", "Reports")], ["market", t("Справочники и рынок", "Ma’lumotnomalar va bozor", "Directories and market")]];
  return <section className="panel" aria-labelledby="auditor-registry">
    <div className="admin-panel-head"><h2 id="auditor-registry">{t("Реестр", "Reyestr", "Registry")}</h2><span className="admin-muted">{t("Сгруппировано по эмитенту и причине", "Emitent va sabab bo‘yicha guruhlangan", "Grouped by issuer and cause")}</span></div>
    <div className="auditor-asks auditor-tabs" role="group" aria-label={t("Раздел реестра", "Reyestr bo‘limi", "Part of the registry")}>
      {TABS.map(([value, label]) => <button key={value} type="button" className="admin-btn" aria-pressed={tab === value} onClick={() => { setTab(value); pick(""); }}>{label} <span className="admin-muted">{every.filter(i => (i.tab || "reports") === value).length}</span></button>)}
    </div>
    <div className="auditor-filters">
      <input className="admin-input" type="search" aria-label={t("Найти эмитента", "Emitentni topish", "Find an issuer")} placeholder={t("Тикер", "Tiker", "Ticker")} value={query} onChange={e => { setQuery(e.target.value); setMost(ROWS); }} />
      <div className="auditor-asks" role="group" aria-label={t("Что сделать", "Nima qilish kerak", "What to do")}>
        {[["", t("Все", "Hammasi", "All")], ...labels].map(([value, label]) => <button key={value} type="button" className="admin-btn sm" aria-pressed={ask === value} onClick={() => pick(value)}>
          {label} <span className="admin-muted">{value ? items.filter(i => i.action === value).length : items.length}</span></button>)}
      </div>
    </div>
    {!rows.length ? <p className="admin-empty">{items.length ? t("Под этот отбор ничего не попало.", "Bu tanlovga hech narsa mos kelmadi.", "Nothing matches this filter.") : t("Проверка ничего не нашла.", "Tekshiruv hech narsa topmadi.", "The audit found nothing.")}</p>
      : <Table key={tab} rows={rows.slice(0, most)} label={t("Реестр", "Reyestr", "Registry")} {...rest} />}
    {rows.length > most && <button type="button" className="admin-btn auditor-next" onClick={() => setMost(n => n + ROWS)}>{t("Показать ещё", "Yana ko‘rsatish", "Show more")} {Math.min(ROWS, rows.length - most)}</button>}
    {trifles.length > 0 && <details className="auditor-small"><summary>{t("Мелкие расхождения", "Mayda farqlar", "Small differences")} · {howMany(trifles.length, t, ["эмитент", "эмитента", "эмитентов"], "emitent", ["issuer", "issuers"])}</summary>
      <p className="admin-muted">{t("Конец года и начало следующего отличаются на 0,1–1%. В счёт записей не входят.", "Yil oxiri va keyingi yil boshi 0,1–1% ga farq qiladi. Yozuvlar soniga kirmaydi.", "A year’s end and the next year’s start differ by 0.1–1%. Not counted as entries.")}</p>
      <Table rows={trifles.map(x => ({ ...x, place: null }))} label={t("Мелкие расхождения", "Mayda farqlar", "Small differences")} {...rest} /></details>}
  </section>;
}

/** «Было и стало»: the figures and findings kept before the new rules beside today's, as a file. */
function Changes({ apiFetch, t }) {
  const [state, setState] = React.useState("");
  const save = async () => {
    setState("busy");
    try {
      await downloadFile("/api/admin/audit/changes.csv", "audit-before-after.csv", apiFetch);
      setState("");
    } catch { setState("failed"); }
  };
  return <span className="auditor-changes"><button type="button" className="admin-btn" disabled={state === "busy"} onClick={save}>{t("Скачать «Было и стало»", "«Avval va hozir»ni yuklab olish", "Download “Before and after”")}</button>
    {state === "failed" && <span role="alert">{t("Не удалось скачать файл.", "Faylni yuklab bo‘lmadi.", "Could not download the file.")}</span>}</span>;
}

function Corrections({ items, apiFetch, t, onDecided }) {
  const { busy, error, send } = useDecision(apiFetch, t);
  if (!items.length) return null;
  const undo = async c => { if (await send(`/api/admin/audit/corrections/${encodeURIComponent(c.ticker)}/${c.year}`, { method: "DELETE" })) onDecided(t("Исправление отменено, отчёт показан как сдан.", "Tuzatish bekor qilindi, hisobot topshirilganidek ko‘rsatiladi.", "The correction is undone; the report is shown as filed.")); };
  return <section className="panel" aria-labelledby="auditor-fixes">
    <div className="admin-panel-head"><h2 id="auditor-fixes">{t("Применённые исправления", "Qo‘llangan tuzatishlar", "Corrections in force")}</h2></div>
    {error && <p role="alert">{error}</p>}
    <ul className="auditor-fixes">{items.map(c => <li key={c.ticker + c.year}><span><b>{c.ticker}</b> · {c.year} · {howMany(c.lines, t, ["строка", "строки", "строк"], "qator", ["line", "lines"])}<small className="admin-muted">{c.by} · {fmtStamp(c.at)}</small></span>
      <button type="button" className="admin-btn" disabled={busy} onClick={() => undo(c)}>{t("Вернуть как в отчёте", "Hisobotdagidek qaytarish", "Restore as filed")}</button></li>)}</ul>
  </section>;
}

export function AuditorSection({ apiFetch, language, t }) {
  const [data, setData] = React.useState(null);
  const [failed, setFailed] = React.useState(false);
  const [said, setSaid] = React.useState("");
  const [refresh, setRefresh] = React.useState(0);
  React.useEffect(() => {
    let alive = true;
    apiFetch("/api/admin/audit/registry").then(r => { if (!r.ok) throw new Error(); return r.json(); })
      .then(d => { if (alive) { setData(d); setFailed(false); } }).catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [apiFetch, refresh]);
  const decided = words => { setSaid(words); setRefresh(n => n + 1); };
  if (failed && !data) return <div className="panel" role="alert">{t("Не удалось загрузить реестр.", "Reyestr yuklanmadi.", "Could not load the registry.")} <button type="button" className="admin-btn" onClick={() => setRefresh(n => n + 1)}>{t("Повторить", "Qaytarish", "Retry")}</button></div>;
  if (!data) return <Skeleton rows={6} />;
  return <div className="admin-section auditor">
    <p className="auditor-said" role="status">{said}</p>
    <AuditorGaps apiFetch={apiFetch} t={t} />
    <RunSummary run={data.run} summary={data.summary} count={data.items.length} apiFetch={apiFetch} t={t} />
    <Registry items={data.items} small={data.small || []} apiFetch={apiFetch} language={language} t={t} onDecided={decided} />
    <Corrections items={data.corrections || []} apiFetch={apiFetch} t={t} onDecided={decided} />
    <AuditorRejected items={data.rejected || []} apiFetch={apiFetch} language={language} t={t} onDecided={decided} />
    <AuditorDeductions apiFetch={apiFetch} language={language} t={t} onDecided={decided} />
    <AuditorBankTable apiFetch={apiFetch} language={language} t={t} onDecided={decided} />
  </div>;
}
