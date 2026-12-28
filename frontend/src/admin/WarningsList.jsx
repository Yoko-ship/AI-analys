import React from "react";
import { formatRatio } from "../lib/numberFormat.js";
import { words } from "../shared/TerminalTables.jsx";

// The indicators by the record's own codes (server/audit/names.py is the owner's file in Russian).
const NAME = {
  pe: "P/E", pb: "P/B", ps: "P/S", roe: "ROE", roa: "ROA", nim: "NIM",
  gm: ["Валовая маржа", "Yalpi marja", "Gross margin"], om: ["Операционная маржа", "Operatsion marja", "Operating margin"], nm: ["Чистая маржа", "Sof marja", "Net margin"],
  equity_assets: ["Капитал / активы", "Kapital / aktivlar", "Equity / assets"], ic: ["Покрытие процентов", "Foizlar qoplanishi", "Interest cover"], at: ["Оборачиваемость активов", "Aktivlar aylanmasi", "Asset turnover"],
  er: ["Капитал к активам", "Kapital / aktivlar", "Equity to assets"], de: ["Долг / капитал", "Qarz / kapital", "Debt / equity"], cr: ["Текущая ликвидность", "Joriy likvidlik", "Current ratio"],
  ldr: ["Кредиты к депозитам", "Kreditlar / depozitlar", "Loans to deposits"], dsh: ["Депозиты в фондировании", "Moliyalashtirishda depozitlar", "Deposits in funding"], tdsh: ["Срочные депозиты", "Muddatli depozitlar", "Term deposits"],
  liq: ["Ликвидные активы", "Likvid aktivlar", "Liquid assets"], iea: ["Процентные активы", "Foizli aktivlar", "Earning assets"], res: ["Резервы к кредитам", "Zaxiralar / kreditlar", "Reserves to loans"],
  yiea: ["Доходность активов", "Aktivlar daromadliligi", "Yield on earning assets"], yl: ["Доходность кредитов", "Kreditlar daromadliligi", "Loan yield"], cof: ["Стоимость фондирования", "Moliyalashtirish qiymati", "Cost of funding"],
  spr: ["Спред", "Spred", "Spread"], cor: ["Стоимость риска", "Risk qiymati", "Cost of risk"], cir: ["Расходы / доходы", "Xarajatlar / daromadlar", "Cost / income"], nis: ["Доля непроцентных доходов", "Foizsiz daromadlar ulushi", "Non-interest income share"],
};
const TIMES = new Set(["pe", "pb", "ps", "ic", "at", "de", "cr"]);
const KIND = {
  sound_year: ["за {y} год, свежий отчёт не сходится", "{y}-yil uchun, yangi hisobot mos kelmaydi", "for {y}, the new report does not add up"],
  one_off: ["разовая операция", "bir martalik amaliyot", "one-off"],
  old_report: ["старый отчёт", "eski hisobot", "old report"],
  old_year: ["цифра за более ранний год", "oldingi yil raqami", "an earlier year’s figure"],
};

/** Every company and figure readers would see with ⚠, asked for when the list is opened. */
export function WarningsList({ apiFetch, lang, on }) {
  const [data, setData] = React.useState(null);
  const [failed, setFailed] = React.useState(false);
  const t = (...texts) => words(lang, ...texts), say = x => Array.isArray(x) ? words(lang, ...x) : x;
  const load = async () => {
    setFailed(false);
    try {
      const response = await apiFetch("/api/admin/audit/warnings");
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      setData(await response.json());
    } catch { setFailed(true); }
  };
  return <details className="switch-warnings" onToggle={e => { if (e.currentTarget.open && !data) load(); }}>
    <summary>{on ? t("Какие показатели сейчас с ⚠", "Hozir ⚠ bilan qaysi ko‘rsatkichlar", "Figures shown with ⚠ now") : t("Какие показатели получат ⚠", "Qaysi ko‘rsatkichlar ⚠ oladi", "Figures that would get ⚠")}</summary>
    {failed ? <p role="alert">{t("Список не загрузился.", "Ro‘yxat yuklanmadi.", "The list did not load.")} <button type="button" className="ghost-btn" onClick={load}>{t("Повторить", "Qayta urinish", "Try again")}</button></p>
      : !data ? <p role="status">{t("Загрузка…", "Yuklanmoqda…", "Loading…")}</p>
        : !data.companies.length ? <p>{t("Таких показателей нет.", "Bunday ko‘rsatkichlar yo‘q.", "There are none.")}</p>
          : <><p className="muted">{t("Компаний", "Kompaniyalar", "Companies")}: {data.companies.length} · {t("показателей", "ko‘rsatkichlar", "figures")}: {data.figures}</p>
            <ul>{data.companies.map(c => <li key={c.ticker}><b>{c.ticker}</b> {c.figures.map(f =>
              `${say(NAME[f.metric] ?? f.metric)} ${formatRatio(f.value, TIMES.has(f.metric) ? 2 : 1, lang)}${TIMES.has(f.metric) ? "×" : "%"} (${say(KIND[f.kind]).replace("{y}", f.year)})`).join(", ")}</li>)}</ul></>}
  </details>;
}
