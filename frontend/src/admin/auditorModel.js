/** Words of the auditor's registry. `t(ru, uz, en)` is the admin panel's own picker. */

const locale = lang => lang === "en" ? "en-US" : "ru-RU";
export const amount = (value, lang) => value == null || !Number.isFinite(Number(value)) ? "—"
  : new Intl.NumberFormat(locale(lang), { maximumFractionDigits: 2 }).format(value);

const form = (n, one, few, many) => n % 10 === 1 && n % 100 !== 11 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? few : many;
/** «14 строк», «14 qator», «14 lines». */
export const howMany = (n, t, ru, uz, en) => `${n} ${t(form(n, ...ru), uz, n === 1 ? en[0] : en[1])}`;

export function culpritOf(code, t) {
  return ({ ours: t("мы", "biz", "us"), issuer: t("эмитент", "emitent", "the issuer"), both: t("пополам", "teng yarmi", "half and half") })[code] || t("не ясно", "noaniq", "unclear");
}

/** What the finding asks for: «исправить ÷100», «перезагрузить»… */
export function askOf({ action, factor }, t) {
  const by = factor > 0 ? ` ÷${factor}` : factor < 0 ? ` ×${-factor}` : "";
  return ({
    apply: t("исправить", "tuzatish", "correct") + by, reload: t("перезагрузить", "qayta yuklash", "reload"), mark_gap: t("пометить пропуск", "bo‘shliq deb belgilash", "mark as missing"),
    request: t("запросить у эмитента", "emitentdan so‘rash", "ask the issuer"), decide: t("решить про разовую операцию", "bir martalik operatsiya bo‘yicha qaror", "decide on the one-off"),
    upload_table: t("загрузить таблицу", "jadval yuklash", "upload the table"),
  })[action] || t("нужен человек", "odam kerak", "needs a person");
}

const MONTHS = { 3: 3, 6: 6, 9: 9 };
function periodOf(code, t) {
  const [, year, part] = /^(\d{4})(A|Q[1-4])$/.exec(code) || [];
  if (part === "A" || part === "Q4") return year;
  if (part) return t(`${part[1] * 3} мес. ${year}`, `${year}, ${part[1] * 3} oy`, `${part[1] * 3}M ${year}`);
  const [, y, m] = /^(\d{4})-(\d{2})-\d{2}$/.exec(code) || [];
  if (!y) return code;
  return MONTHS[Number(m)] ? t(`${Number(m)} мес. ${y}`, `${y}, ${Number(m)} oy`, `${Number(m)}M ${y}`) : y;
}
/** {short, all}: the first two periods and how many more; `all` only when some are left out. */
export function periodsOf(codes, t) {
  const names = [...new Set((codes || []).map(code => periodOf(code, t)))];
  return names.length > 3 ? { short: `${names.slice(0, 2).join(", ")} +${names.length - 2}`, all: names.join(", ") } : { short: names.join(", "), all: "" };
}

/** «квартальный, полугодовой, девятимесячный, годовой». */
export function reportsOf(ends, t) {
  const names = { "03": t("квартальный", "choraklik", "three-month"), "06": t("полугодовой", "yarim yillik", "six-month"), "09": t("девятимесячный", "to‘qqiz oylik", "nine-month"), 12: t("годовой", "yillik", "annual") };
  return (ends || []).map(end => names[end.slice(5, 7)] || end).join(", ");
}
