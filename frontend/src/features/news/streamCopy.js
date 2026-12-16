// Words of the general feed below the front page.
export const STREAM_COPY = {
  ru: {
    stream: "Лента", found: "Найдено", controls: "Как показать ленту", topics: "Рубрика", all: "Все", tone: "Тон новостей", anyTone: "Любой тон",
    tones: { positive: "Позитивные новости", negative: "Негативные новости" }, view: "Вид ленты", views: { magazine: "Журнал", compact: "Коротко" },
    earlier: "Назад", later: "Дальше", today: "сегодня", yesterday: "вчера", fresh: "свежее", toneless: "без оценки",
    toneOf: (up, down) => `Тон новостей дня: позитивных ${up}, негативных ${down}`, hours: "Когда выходили новости, по часам", peak: hour => `пик ${hour}:00`, named: "Бумаги дня",
    above: count => `${count} выше, в главном`,
    more: count => `Показать ещё ${count}`, left: count => `в ленте осталось ${count}`,
    nothing: "С такими фильтрами новостей нет.", reset: "Сбросить фильтры", restFailed: "Остальные новости периода не загрузились.", retry: "Повторить",
  },
  en: {
    stream: "Feed", found: "Found", controls: "How to show the feed", topics: "Topic", all: "All", tone: "Tone of the news", anyTone: "Any tone",
    tones: { positive: "Positive news", negative: "Negative news" }, view: "Feed layout", views: { magazine: "Magazine", compact: "Compact" },
    earlier: "Back", later: "Forward", today: "today", yesterday: "yesterday", fresh: "new", toneless: "not rated",
    toneOf: (up, down) => `Tone of the day: ${up} positive, ${down} negative`, hours: "When the news came out, by hour", peak: hour => `peak ${hour}:00`, named: "Securities of the day",
    above: count => `${count} above, among the main news`,
    more: count => `Show ${count} more`, left: count => `${count} left in the feed`,
    nothing: "No news matches these filters.", reset: "Reset filters", restFailed: "The rest of the period's news could not be loaded.", retry: "Retry",
  },
  uz: {
    stream: "Lenta", found: "Topildi", controls: "Lentani ko‘rsatish usuli", topics: "Ruknlar", all: "Barchasi", tone: "Yangiliklar ohangi", anyTone: "Har qanday ohang",
    tones: { positive: "Ijobiy yangiliklar", negative: "Salbiy yangiliklar" }, view: "Lenta ko‘rinishi", views: { magazine: "Jurnal", compact: "Qisqa" },
    earlier: "Orqaga", later: "Oldinga", today: "bugun", yesterday: "kecha", fresh: "yangi", toneless: "baholanmagan",
    toneOf: (up, down) => `Kun ohangi: ijobiy ${up} ta, salbiy ${down} ta`, hours: "Yangiliklar chiqqan soatlar", peak: hour => `eng faol payt ${hour}:00`, named: "Kun qog‘ozlari",
    above: count => `${count} tasi yuqorida`,
    more: count => `Yana ${count} ta ko‘rsatish`, left: count => `lentada ${count} qoldi`,
    nothing: "Bunday filtrlar bilan yangiliklar yo‘q.", reset: "Filtrlarni tozalash", restFailed: "Davrning qolgan yangiliklari yuklanmadi.", retry: "Qayta urinish",
  },
};
