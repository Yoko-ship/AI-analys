import { reportFormLabel } from "../../lib/reportPresentation.js";
import { reportDateLabel, reportScopeLabel } from "../../lib/reportingLabels.js";
import { finPeriodLabel } from "./financialPeriods.js";

// The rows of a value passport, in the reader's words. Every passport kind
// (a cached filing, a stored form, a bank's form, IFRS, a reviewed annual)
// states its source in its own vocabulary: «validated» or «valid», a title
// of «BANK_BS» or «НСБУ, 2026 Q3», a period of «2026Q3» or «2025-12-31».
// The panel says each in words and names a period as the table does; a
// value that only means something inside the platform (the sign, the
// normalisation formula, the extractor's version, the file's hash, an
// issuer id given as a perimeter) is not listed.

const pick = (lang, ru, uz, en) => (lang === "uz" ? uz : lang === "en" ? en : ru);

const STATES = {
  validated: ["Проверен", "Tekshirilgan", "Checked"],
  valid: ["Проверен", "Tekshirilgan", "Checked"],
  parsed: ["Прочитан с замечаниями", "Izohlar bilan o‘qilgan", "Read with remarks"],
  warn: ["Прочитан с замечаниями", "Izohlar bilan o‘qilgan", "Read with remarks"],
  published: ["Опубликован", "E’lon qilingan", "Published"],
  rejected: ["Отклонён", "Rad etilgan", "Rejected"],
  blocked: ["Отклонён", "Rad etilgan", "Rejected"],
};

const ROLES = {
  PRIMARY: ["Текущий период", "Joriy davr", "Current period"],
  COMPARATIVE: ["Сравнительный период", "Taqqoslash davri", "Comparative period"],
};

const SCALES = {
  1: ["", "", ""],
  1000: ["тыс.", "ming", "thousand"],
  1000000: ["млн", "mln", "million"],
};

// The period the source states, as the table names it: «Q3 2026», «2025».
export function sourcePeriod(source, tablePeriod) {
  const year = Number(source?.period_year);
  if (Number.isInteger(year) && year > 0) {
    const quarter = Number(source.period_quarter);
    return quarter >= 1 && quarter <= 4 ? `${year}Q${quarter}` : String(year);
  }
  const stated = String(source?.stated_period || "");
  if (/^\d{4}(Q[1-4])?$/.test(stated)) return stated;
  const end = /^(\d{4})-(\d{2})-\d{2}$/.exec(stated);
  if (end) {
    const month = Number(end[2]);
    // A 31 December end is the year, or its Q4 where the table is quarterly.
    if (month === 12) return String(tablePeriod) === `${end[1]}Q4` ? `${end[1]}Q4` : end[1];
    if (month % 3 === 0) return `${end[1]}Q${month / 3}`;
  }
  return tablePeriod ? String(tablePeriod) : "";
}

function amount(value, lang) {
  const number = Number(value);
  if (!Number.isFinite(number)) return String(value ?? "");
  const [whole, fraction] = Math.abs(number).toFixed(2).replace(/\.?0+$/, "").split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, lang === "en" ? "," : " ");
  return `${number < 0 ? "−" : ""}${grouped}${fraction ? (lang === "en" ? "." : ",") + fraction : ""}`;
}

function filedAmount(source, lang) {
  const scale = SCALES[Number(source.unit_scale) || 1];
  const unit = [scale ? pick(lang, ...scale) : "", source.currency || "UZS"].filter(Boolean).join(" ");
  return `${amount(source.raw_value, lang)} ${unit}`;
}

const day = (value, lang) => {
  const label = reportDateLabel(String(value || "").slice(0, 10), lang);
  return label === "—" ? null : label;
};

export function passportRows(source, passport, lang) {
  if (!source) return [];
  const t = (ru, uz, en) => pick(lang, ru, uz, en);
  const period = sourcePeriod(source, passport?.period);
  const standard = source.standard || passport?.standard || source.report_form;
  const kind = (source.period_type || (/Q[1-4]$/.test(period) ? "quarter" : /^\d{4}$/.test(period) ? "annual" : "")) === "quarter"
    ? t("квартальный отчёт", "choraklik hisobot", "quarterly report")
    : period ? t("годовой отчёт", "yillik hisobot", "annual report") : "";
  const scope = ["separate", "consolidated"].find((s) => s === source.scope || s === source.perimeter);
  const state = STATES[source.state];
  const role = ROLES[source.role];
  const rows = [
    { key: "report", label: t("Отчёт", "Hisobot", "Report"),
      value: [standard && reportFormLabel(standard, lang), kind].filter(Boolean).join(", ") },
    { key: "report_period", label: t("Период отчёта", "Hisobot davri", "Report period"), value: period && finPeriodLabel(period) },
    { key: "column", label: t("Колонка отчёта", "Hisobot ustuni", "Report column"), value: role && t(...role) },
    { key: "standard", label: t("Стандарт", "Standart", "Standard"), value: standard && reportFormLabel(standard, lang) },
    { key: "perimeter", label: t("Периметр", "Qamrov", "Perimeter"), value: scope && reportScopeLabel(scope, lang) },
    { key: "state", label: t("Статус проверки", "Tekshiruv holati", "Review status"), value: state && t(...state) },
    { key: "line", label: t("Строка источника", "Manba satri", "Source line"), value: source.raw_label },
    { key: "components", label: t("Расчёт из строк отчёта", "Hisobot satrlaridan hisob", "Calculated from report lines"),
      value: source.components?.length ? source.components.map((c) =>
        `${c.coefficient === -1 ? "−1 × " : ""}${c.raw_label}: ${amount(c.raw_value, lang)}${c.page ? ` (${t("с.", "b.", "p.")} ${c.page})` : ""}`).join(" + ") : null },
    { key: "raw_value", label: t("Сумма в отчёте", "Hisobotdagi summa", "Amount as filed"),
      value: source.raw_value != null && source.raw_value !== "" ? filedAmount(source, lang) : null },
    // An amount filed in another currency, translated at the period-end rate;
    // the panel links the rate to the Central Bank.
    { key: "fx", label: t("Пересчёт в UZS на конец периода", "Davr oxirida UZS ga aylantirish", "Period-end translation to UZS"),
      value: source.fx ? `${source.fx.rate} UZS / ${source.fx.currency || source.currency} · ${day(source.fx.as_of, lang) || source.fx.as_of}`
        + ` · ${t("действует с", "amal qiladi", "effective")} ${day(source.fx.effective_date, lang) || source.fx.effective_date}` : null,
      href: source.fx?.source_url },
    source.sheet && source.row
      ? { key: "sheet", label: t("Лист и строка", "Varaq va satr", "Sheet and row"), value: `${source.sheet} · ${source.row}` }
      : { key: "page", label: t("Страница", "Sahifa", "Page"), value: source.page },
    { key: "published", label: t("Дата публикации источника", "Manba e’lon qilingan sana", "Source publication date"),
      value: day(source.source_published_at, lang) },
    { key: "received", label: t("Получен платформой", "Platforma olgan sana", "Received by platform"),
      value: day(source.received_at, lang) },
  ];
  return rows.filter((row) => row.value != null && row.value !== "");
}

// The statement columns' passport (FinancialColumns.SourcePassport) of one
// cell, in the same words. Its period is the column's own label where the
// table gives one.
export function columnPassportRows(cell, item, lang) {
  const t = (ru, uz, en) => pick(lang, ru, uz, en);
  const standard = cell.standard || item.standard;
  const scope = cell.scope || item.scope;
  const end = cell.period_end || item.end;
  const period = item.label || (end ? finPeriodLabel(sourcePeriod({ stated_period: end }, null)) : "");
  const where = [cell.page && `${t("с.", "b.", "p.")} ${cell.page}`, cell.sheet, cell.row].filter((v) => v != null && v !== "");
  const rows = [
    { key: "standard", label: t("Стандарт / периметр", "Standart / qamrov", "Standard / scope"),
      value: [standard && reportFormLabel(standard, lang), ["separate", "consolidated"].includes(scope) && reportScopeLabel(scope, lang)].filter(Boolean).join(" · ") },
    { key: "period", label: t("Период", "Davr", "Period"), value: period },
    { key: "form", label: t("Форма / код", "Shakl / kod", "Form / code"),
      value: [cell.source_form || item.row?.source_form, cell.source_code || item.row?.source_code].filter(Boolean).join(" · ") },
    { key: "label", label: t("Исходное название", "Asl nomi", "Original label"), value: cell.raw_label || item.row?.source_label || item.row?.label },
    { key: "raw_value", label: t("Сумма в отчёте", "Hisobotdagi summa", "Amount as filed"),
      value: cell.raw_value != null && cell.raw_value !== "" ? filedAmount(cell, lang) : null },
    { key: "fx", label: t("Курс / дата", "Kurs / sana", "Exchange rate / date"),
      value: cell.fx ? [cell.fx.rate != null && `${cell.fx.rate} UZS / ${cell.fx.currency || cell.currency}`,
        day(cell.fx.as_of, lang) || cell.fx.as_of].filter(Boolean).join(" · ") : null },
    { key: "source", label: t("Страница / лист / строка", "Sahifa / varaq / qator", "Page / sheet / row"), value: where.join(" · ") },
    { key: "published", label: t("Публикация", "E’lon qilingan", "Published"), value: day(cell.published_at, lang) },
  ];
  return rows.filter((row) => row.value != null && row.value !== "");
}
