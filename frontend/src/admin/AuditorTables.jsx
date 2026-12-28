import React from "react";
import { fmtStamp } from "./adminModel.js";
import { amount, howMany, periodsOf } from "./auditorModel.js";
import { asJson, useDecision } from "./useDecision.js";

/** Read `url` now and again after each decision made on this card. */
function useRead(apiFetch, url) {
  const [data, setData] = React.useState(null);
  const [failed, setFailed] = React.useState(false);
  const [n, setN] = React.useState(0);
  React.useEffect(() => {
    let alive = true;
    apiFetch(url).then(r => { if (!r.ok) throw new Error(); return r.json(); }).then(d => { if (alive) { setData(d); setFailed(false); } }).catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [apiFetch, url, n]);
  return { data, failed, again: React.useCallback(() => setN(x => x + 1), []) };
}
const Waiting = ({ failed, again, t }) => failed
  ? <p role="alert">{t("Не удалось загрузить.", "Yuklanmadi.", "Could not load.")} <button type="button" className="admin-btn sm" onClick={again}>{t("Повторить", "Qaytarish", "Retry")}</button></p>
  : <p role="status" className="admin-muted">{t("Загрузка…", "Yuklanmoqda…", "Loading…")}</p>;
const day = iso => String(iso || "").split("-").reverse().join(".");

function Deduction({ item, apiFetch, language, t, onDone }) {
  const [sum, setSum] = React.useState("");
  const [source, setSource] = React.useState("");
  const { busy, error, send } = useDecision(apiFetch, t);
  const url = `/api/admin/audit/deductions/${encodeURIComponent(item.ticker)}`, bn = value => `${amount(value / 1000, language)} ${t("млрд", "mlrd", "bn")}`;
  const percent = value => value == null ? "—" : `${amount(value, language)}%`;
  const number = Number(sum.replace(/\s/g, "").replace(",", "."));
  const put = async e => {
    e.preventDefault();
    if (await send(url, asJson("PUT", { period: item.end, amount_bn: number, source: source.trim() }))) onDone(t("Сумма вычтена, показатели банка пересчитаются.", "Summa ayirildi, bank ko‘rsatkichlari qayta hisoblanadi.", "The amount is taken off; the bank's figures will be recalculated."));
  };
  const drop = async () => { if (await send(`${url}?period=${item.end}`, { method: "DELETE" })) onDone(t("Вычет убран.", "Ayirma olib tashlandi.", "The deduction is removed.")); };
  return <li className="auditor-bank">
    <div><b>{item.ticker}</b> <span className="admin-muted">{t("на", "", "as of")} {day(item.end)}{language === "uz" ? " holatiga" : ""}</span>
      <p>{t("Резервы", "Zaxiralar", "Provisions")} {bn(item.reserves)}, {t("прочие доходы", "boshqa daromadlar", "other income")} {bn(item.other_income)}, {t("кредиты", "kreditlar", "loans")} {bn(item.loans)}</p>
      <p className="admin-muted">{t("Стоимость риска", "Risk qiymati", "Cost of risk")} {percent(item.metrics?.cor)} · {t("расходы к доходам", "xarajatlar / daromadlar", "cost to income")} {percent(item.metrics?.cir)} · {t("непроцентные доходы", "foizsiz daromadlar", "non-interest income")} {percent(item.metrics?.nis)}</p></div>
    {item.deduction ? <div className="auditor-taken"><p>{t("Вычтено", "Ayirilgan", "Taken off")} <b>{bn(item.deduction.amount)}</b><br /><span className="admin-muted">{t("Источник", "Manba", "Source")}: {item.deduction.source}</span></p>
      <button type="button" className="admin-btn" disabled={busy} onClick={drop}>{t("Убрать вычет", "Ayirmani olib tashlash", "Remove the deduction")}</button></div>
      : <form onSubmit={put}>
        <label>{t("Разовая сумма, млрд сум", "Bir martalik summa, mlrd so‘m", "One-off amount, UZS bn")}<input className="admin-input" inputMode="decimal" value={sum} onChange={e => setSum(e.target.value)} /></label>
        <label>{t("Источник", "Manba", "Source")}<input className="admin-input" maxLength={500} value={source} onChange={e => setSource(e.target.value)} placeholder={t("Например, пояснение банка к отчёту", "Masalan, bankning hisobotga izohi", "For example, the bank's note to the report")} /></label>
        <button type="submit" className="admin-btn accent" disabled={busy || !(number > 0) || source.trim().length < 3}>{t("Вычесть", "Ayirish", "Take off")}</button>
      </form>}
    {error && <p role="alert">{error}</p>}
  </li>;
}

/** Banks whose provisions and other income look like one entry booked on both sides (ТЗ §6, CALC-04). */
export function AuditorDeductions({ apiFetch, language, t, onDecided }) {
  const { data, failed, again } = useRead(apiFetch, "/api/admin/audit/deductions");
  return <section className="panel" aria-labelledby="auditor-one-offs">
    <div className="admin-panel-head"><h2 id="auditor-one-offs">{t("Разовые операции банков", "Banklarning bir martalik operatsiyalari", "Banks' one-off entries")}</h2></div>
    <p className="admin-muted auditor-lede">{t("Здесь банки, у которых и резервы, и прочие доходы больше 5% кредитов. Пока сумма не вычтена, их показатели стоят с пометкой и не входят в сравнение.", "Bu yerda zaxiralari ham, boshqa daromadlari ham kreditlarning 5 foizidan oshgan banklar. Summa ayirilmaguncha ko‘rsatkichlari belgi bilan turadi va taqqoslashga kirmaydi.", "Banks whose provisions and other income both exceed 5% of loans. Until the amount is taken off, their figures carry a mark and stay out of comparisons.")}</p>
    {!data ? <Waiting failed={failed} again={again} t={t} /> : !data.items.length ? <p className="admin-empty">{t("Таких банков сейчас нет.", "Hozir bunday banklar yo‘q.", "There are no such banks now.")}</p>
      : <ul className="auditor-banks">{data.items.map(item => <Deduction key={item.ticker + item.end + Boolean(item.deduction)} item={item} apiFetch={apiFetch} language={language} t={t} onDone={words => { again(); onDecided(words); }} />)}</ul>}
  </section>;
}

/** The outside table banks are held to: upload, what differs, who is not covered. */
export function AuditorBankTable({ apiFetch, language, t, onDecided }) {
  const { data, failed, again } = useRead(apiFetch, "/api/admin/audit/bank-table");
  const { busy, error, send } = useDecision(apiFetch, t);
  const [file, setFile] = React.useState(null);
  const [unit, setUnit] = React.useState("bn");
  const [source, setSource] = React.useState("");
  const FIELD = { assets: t("Активы", "Aktivlar", "Assets"), equity: t("Капитал", "Kapital", "Equity"), nii: t("Чистый процентный доход", "Sof foizli daromad", "Net interest income"), net_income: t("Чистая прибыль", "Sof foyda", "Net profit") };
  const put = async e => {
    e.preventDefault();
    const body = await send(`/api/admin/audit/bank-table?${new URLSearchParams({ name: file.name, source: source.trim(), unit })}`, { method: "PUT", headers: { "Content-Type": "application/octet-stream" }, body: file });
    if (body) { setFile(null); setSource(""); e.target?.reset?.(); again(); onDecided(t(`Таблица загружена, строк: ${body.rows}.`, `Jadval yuklandi, qatorlar: ${body.rows}.`, `The table is uploaded, rows: ${body.rows}.`)); }
  };
  const drop = async () => { if (await send("/api/admin/audit/bank-table", { method: "DELETE" })) { again(); onDecided(t("Таблица убрана.", "Jadval olib tashlandi.", "The table is removed.")); } };
  const table = data?.table;
  return <section className="panel" aria-labelledby="auditor-table">
    <div className="admin-panel-head"><h2 id="auditor-table">{t("Сверка банков с внешней таблицей", "Banklarni tashqi jadval bilan solishtirish", "Banks against an outside table")}</h2></div>
    {error && <p role="alert">{error}</p>}
    {!data ? <Waiting failed={failed} again={again} t={t} /> : <>
      {table ? <div className="auditor-held"><p><b>{table.file}</b> · {howMany(table.rows, t, ["строка", "строки", "строк"], "qator", ["row", "rows"])}<br /><span className="admin-muted">{t("Источник", "Manba", "Source")}: {table.source} · {table.by} · {fmtStamp(table.at)}</span></p>
        <button type="button" className="admin-btn" disabled={busy} onClick={drop}>{t("Убрать таблицу", "Jadvalni olib tashlash", "Remove the table")}</button></div>
        : <p className="admin-muted auditor-lede">{t("Таблицы пока нет, поэтому ни один банк не сверен.", "Jadval hali yo‘q, shuning uchun hech bir bank solishtirilmagan.", "There is no table yet, so no bank has been checked against one.")}</p>}
      {table && <p>{t("Совпало значений", "Mos kelgan qiymatlar", "Values that match")}: {data.matched}. {t("Расхождений", "Farqlar", "Differences")}: {data.off.length}.</p>}
      {data.skipped?.length > 0 && <p>{t("Не взяты в сверку", "Solishtirishga olinmadi", "Left out of the check")}: {data.skipped.map(x => `${x.ticker}, ${periodsOf([x.period], t).short} (${x.known ? t("нет отчёта за этот период", "bu davr uchun hisobot yo‘q", "no report for this period") : t("такого банка на сайте нет", "saytda bunday bank yo‘q", "no such bank on the site")})`).join("; ")}.</p>}
      {data.banks?.length > 0 && <div className="admin-scroll auditor-scroll" tabIndex={0} role="region" aria-label={t("Сверка по банкам", "Banklar bo‘yicha solishtirish", "Check by bank")}><table className="auditor-banktable">
        <caption className="admin-muted">{t("Млрд сум. Допуск 0,1%", "Mlrd so‘m. Ruxsat etilgan farq 0,1%", "UZS bn. Tolerance 0.1%")}</caption>
        <thead><tr><th scope="col">{t("Банк", "Bank", "Bank")}</th><th scope="col">{t("Период", "Davr", "Period")}</th>{Object.keys(FIELD).map(f => <th key={f} scope="col">{FIELD[f]}</th>)}</tr></thead>
        <tbody>{data.banks.map(b => <tr key={b.ticker + b.period}><th scope="row">{b.ticker}</th><td data-label={t("Период", "Davr", "Period")}>{periodsOf([b.period], t).short}</td>
          {Object.keys(FIELD).map(f => { const x = b.fields[f], bn = v => v == null ? "—" : amount(v / 1000, language); return <td key={f} data-label={FIELD[f]} data-state={x.state}>
            {x.state === "matched" ? t("совпало", "mos keldi", "matched") : x.state === "absent" ? <span className="admin-muted">{t("нет в таблице", "jadvalda yo‘q", "not in the table")}</span>
              : <><b className="auditor-differs">{t("отличается", "farq qiladi", "differs")}</b><small>{t("на сайте", "saytda", "on the site")} {bn(x.site)}, {t("в таблице", "jadvalda", "in the table")} {bn(x.table)}</small></>}</td>; })}</tr>)}</tbody></table></div>}
      {data.unverified.length > 0 && <p className="admin-muted">{data.unverified.join(", ")}: {t("не сверен, нет во внешней таблице", "solishtirilmagan, tashqi jadvalda yo‘q", "not checked, not in the outside table")}</p>}
      <p className="admin-muted auditor-lede">{t("Нужны столбцы: тикер, период и хотя бы один из показателей — активы, капитал, чистый процентный доход, чистая прибыль.", "Ustunlar kerak: tiker, davr va kamida bitta ko‘rsatkich — aktivlar, kapital, sof foizli daromad, sof foyda.", "Columns needed: ticker, period and at least one of assets, equity, net interest income, net profit.")}</p>
      <form className="auditor-upload" onSubmit={put}>
        <label>{t("Файл .xlsx или .csv, до 2 МБ", ".xlsx yoki .csv fayl, 2 MB gacha", "An .xlsx or .csv file, up to 2 MB")}<input type="file" accept=".xlsx,.csv" onChange={e => setFile(e.target.files?.[0] || null)} /></label>
        <label>{t("Суммы в таблице", "Jadvaldagi summalar", "Amounts are in")}<select className="admin-input" value={unit} onChange={e => setUnit(e.target.value)}><option value="bn">{t("млрд сум", "mlrd so‘m", "UZS bn")}</option><option value="mn">{t("млн сум", "mln so‘m", "UZS mn")}</option><option value="th">{t("тыс. сум", "ming so‘m", "UZS thousand")}</option></select></label>
        <label>{t("Источник", "Manba", "Source")}<input className="admin-input" maxLength={500} value={source} onChange={e => setSource(e.target.value)} placeholder={t("Например, сайт ЦБ, 25.12.2026", "Masalan, MB sayti, 25.12.2026", "For example, the central bank's site, 25.12.2026")} /></label>
        <button type="submit" className="admin-btn accent" disabled={busy || !file || source.trim().length < 3}>{t("Загрузить", "Yuklash", "Upload")}</button>
      </form></>}
  </section>;
}
