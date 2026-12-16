// The words of the corporate news list in three languages.
import { plural } from "../../lib/plural.js";

export const FEED_COPY = {
  ru: {
    all: "Все", categories: "Категории", instruments: "Вид бумаг", important: "Только важное", merge: "Собирать похожие", more: "Ещё фильтры",
    marks: ["критично", "важное"], reset: "Сбросить",
    disclosures: n => `${n} ${plural(n, "раскрытие", "раскрытия", "раскрытий")}`,
    similar: n => `Ещё ${n} ${plural(n, "похожее раскрытие", "похожих раскрытия", "похожих раскрытий")}`,
    moments: { meeting: "собрание", payment: "выплата с", decision: "решение", event: "дата события" },
    soon: "Скоро", soonHint: "Нажмите на карточку, чтобы открыть этот день в календаре", meeting: "Собрание", dividends: "Дивиденды в повестке",
    earlier: "Назад", later: "Дальше", byCategory: "По категориям", issuers: "Кто раскрывает больше",
    source: period => `Источник — openinfo.uz. Раскрытия за ${period}.`,
    older: "Показать более ранние", loadingOlder: "Загружаем…", quiet: "За эти дни раскрытий не было.",
  },
  en: {
    all: "All", categories: "Categories", instruments: "Security type", important: "Important only", merge: "Group similar", more: "More filters",
    marks: ["critical", "important"], reset: "Reset",
    disclosures: n => `${n} ${n === 1 ? "disclosure" : "disclosures"}`,
    similar: n => `${n} more similar ${n === 1 ? "disclosure" : "disclosures"}`,
    moments: { meeting: "meeting", payment: "payment from", decision: "decision", event: "event date" },
    soon: "Coming up", soonHint: "Press a card to open its day in the calendar", meeting: "Meeting", dividends: "Dividends on the agenda",
    earlier: "Back", later: "Forward", byCategory: "By category", issuers: "Who discloses most",
    source: period => `Source: openinfo.uz. Disclosures for ${period}.`,
    older: "Show earlier ones", loadingOlder: "Loading…", quiet: "There were no disclosures on these days.",
  },
  uz: {
    all: "Barchasi", categories: "Toifalar", instruments: "Qog‘oz turi", important: "Faqat muhimlari", merge: "O‘xshashlarini yig‘ish", more: "Yana filtrlar",
    marks: ["jiddiy", "muhim"], reset: "Tozalash",
    disclosures: n => `${n} ta ma’lumot`,
    similar: n => `Yana ${n} ta o‘xshash ma’lumot`,
    moments: { meeting: "yig‘ilish", payment: "to‘lov boshlanishi", decision: "qaror", event: "voqea sanasi" },
    soon: "Yaqinda", soonHint: "Taqvimda shu kunni ochish uchun kartani bosing", meeting: "Yig‘ilish", dividends: "Kun tartibida dividendlar",
    earlier: "Orqaga", later: "Oldinga", byCategory: "Toifalar bo‘yicha", issuers: "Eng ko‘p e’lon qilganlar",
    source: period => `Manba — openinfo.uz. ${period} davridagi ma’lumotlar.`,
    older: "Oldingilarini ko‘rsatish", loadingOlder: "Yuklanmoqda…", quiet: "Bu kunlarda ma’lumotlar bo‘lmagan.",
  },
};
