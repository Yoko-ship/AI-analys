import React from "react";
import { loadSiteSwitches } from "../lib/siteSwitches.js";
import { words } from "../shared/TerminalTables.jsx";
import { WarningsList } from "./WarningsList.jsx";

/** The owner's switches: what is on now, and one press to change it. */
const COPY = {
  metrics: {
    name: ["Расчёт показателей", "Ko‘rsatkichlar hisobi", "Indicator calculation"],
    note: ["«Новый» считает P/E, ROE, NIM и маржу за последние 12 месяцев одинаково на всех страницах. «Старый» возвращает прежние значения.",
      "«Yangi» P/E, ROE, NIM va marjani oxirgi 12 oy uchun barcha sahifalarda bir xil hisoblaydi. «Eski» avvalgi qiymatlarni qaytaradi.",
      "“New” calculates P/E, ROE, NIM and margins over the last 12 months, the same on every page. “Old” brings the previous values back."],
    options: { new: ["Новый", "Yangi", "New"], old: ["Старый", "Eski", "Old"] },
  },
  warnings: {
    name: ["Предупреждения ⚠ для читателей", "O‘quvchilar uchun ⚠ ogohlantirishlar", "⚠ warnings for readers"],
    note: ["«Показывать»: если свежий отчёт не сходится, вместо «Нет данных» стоит цифра за последний верный год с ⚠ и пояснением. Цифры с ⚠ не участвуют в медианах, местах и подборках. «Не показывать» оставляет «Нет данных» с причиной.",
      "«Ko‘rsatish»: yangi hisobot mos kelmasa, «Ma’lumot yo‘q» o‘rniga oxirgi to‘g‘ri yil raqami ⚠ va izoh bilan turadi. ⚠ bilan raqamlar mediana, o‘rin va saralashlarda qatnashmaydi. «Ko‘rsatmaslik» sababi bilan «Ma’lumot yo‘q»ni qoldiradi.",
      "“Show”: when the new report does not add up, the figure of the last sound year stands instead of “No data”, with ⚠ and an explanation. Figures with ⚠ are left out of medians, ranks and picks. “Hide” keeps “No data” with the reason."],
    options: { off: ["Не показывать", "Ko‘rsatmaslik", "Hide"], on: ["Показывать", "Ko‘rsatish", "Show"] },
  },
  valuation: {
    name: ["Вкладка «Оценка»", "«Baholash» bo‘limi", "“Fair value” tab"],
    note: ["Скрытая вкладка не видна никому, вместе с фильтром «Только недооценённые» и расчётной ценой в прогнозе. Показанную видят только администраторы.",
      "Yashirilgan bo‘lim hech kimga ko‘rinmaydi, «Faqat past baholanganlar» filtri va prognozdagi hisoblangan narx bilan birga. Ko‘rsatilganini faqat administratorlar ko‘radi.",
      "A hidden tab is hidden from everyone, together with the “Undervalued only” filter and the calculated price in the forecast. A shown one is seen by administrators only."],
    options: { hidden: ["Скрыта", "Yashirilgan", "Hidden"], shown: ["Показана", "Ko‘rsatilgan", "Shown"] },
  },
  catalog: {
    name: ["Каталог", "Katalog", "Catalog"],
    note: ["«Открыт» показывает каталог всем, кто вошёл на сайт. Скринер, монитор, панели и вкладка «Оценка» остаются только у администраторов.",
      "«Ochiq» katalogni saytga kirgan hammaga ko‘rsatadi. Skriner, monitor, panellar va «Baholash» bo‘limi faqat administratorlarda qoladi.",
      "“Open” shows the catalog to everyone signed in to the site. The screener, monitor, panels and the “Fair value” tab stay with administrators."],
    options: { open: ["Открыт", "Ochiq", "Open"], admins: ["Только администраторам", "Faqat administratorlarga", "Administrators only"] },
  },
};

export function TerminalSwitches({ switches, apiFetch, lang, onChange }) {
  const [saving, setSaving] = React.useState("");
  const [failed, setFailed] = React.useState("");
  const say = texts => words(lang, ...texts);
  const put = async (name, value) => {
    setSaving(name); setFailed("");
    try {
      const response = await apiFetch(`/api/admin/terminal/switches/${name}`, {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ value }) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      onChange((await response.json()).switches);
      loadSiteSwitches({ again: true });
    } catch { setFailed(name); }
    setSaving("");
  };
  return <div className="terminal-switches">
    {Object.entries(COPY).map(([name, copy]) => <section key={name} aria-labelledby={`switch-${name}`}>
      <h3 id={`switch-${name}`}>{say(copy.name)}</h3>
      <p className="muted">{say(copy.note)}</p>
      <div className="terminal-admin-tabs" role="group" aria-labelledby={`switch-${name}`}>
        {Object.entries(copy.options).map(([value, label]) => <button key={value} type="button" disabled={saving === name}
          className={switches[name] === value ? "primary-btn" : "ghost-btn"} aria-pressed={switches[name] === value}
          onClick={() => switches[name] !== value && put(name, value)}>{say(label)}</button>)}
      </div>
      {name === "warnings" && <WarningsList key={switches.warnings} apiFetch={apiFetch} lang={lang} on={switches.warnings === "on"} />}
      {failed === name && <p role="alert">{words(lang, "Не удалось сохранить. Попробуйте ещё раз.", "Saqlab bo‘lmadi. Qayta urinib ko‘ring.", "Could not save. Try again.")}</p>}
    </section>)}
  </div>;
}
