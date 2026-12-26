// Words of the session block above the share board.
const COPY = {
  ru: {
    title: 'Рынок акций за сессию', exchange: 'РФБ «Тошкент»', quotesAt: 'котировки на',
    search: 'Найти компанию: тикер, название или ISIN', suggestions: 'Подсказки', clear: 'Очистить поиск', refreshing: 'Обновляем…',
    choose: 'выбор', show: 'показать в таблице', openCard: 'открыть карточку', sectors: 'Отрасли', traded: 'Больше всего торгов',
    nothingInPanel: 'Ничего не найдено. Снимите фильтр отрасли или проверьте тикер.', close: 'закрыть',
    nothing: query => `Ничего не нашлось по «${query}». Проверьте тикер или попробуйте часть названия.`,
    turnover: 'Оборот', billions: 'млрд сум', sum: 'сум', trades: 'Сделок', tradesLater: 'после закрытия', breadth: 'Рост / падение', of: 'из',
    cloth: 'Ткань рынка', legend: 'Каждая нить — бумага с торгами в эту сессию. Ширина — оборот, цвет — изменение цены.',
    legendLive: 'Каждая нить — бумага с торгами в эту сессию. Цвет — изменение цены.',
    threads: 'Бумаги сессии от падения к росту', falling: 'сильнее падение', rising: 'сильнее рост',
    change: 'Изменение', price: 'Цена', unknown: 'нет данных',
  },
  en: {
    title: 'Stock market this session', exchange: 'Tashkent Stock Exchange', quotesAt: 'quotes as of',
    search: 'Find a company: ticker, name or ISIN', suggestions: 'Suggestions', clear: 'Clear search', refreshing: 'Refreshing…',
    choose: 'choose', show: 'show in the table', openCard: 'open the card', sectors: 'Sectors', traded: 'Most traded',
    nothingInPanel: 'Nothing found. Clear the sector filter or check the ticker.', close: 'close',
    nothing: query => `Nothing found for “${query}”. Check the ticker or try part of the name.`,
    turnover: 'Turnover', billions: 'bn UZS', sum: 'UZS', trades: 'Trades', tradesLater: 'after the close', breadth: 'Up / down', of: 'of',
    cloth: 'Market fabric', legend: 'Each thread is a security traded this session. Width is turnover, colour is the price change.',
    legendLive: 'Each thread is a security traded this session. Colour is the price change.',
    threads: 'Securities of the session, from falls to rises', falling: 'steeper fall', rising: 'steeper rise',
    change: 'Change', price: 'Price', unknown: 'no data',
  },
  uz: {
    title: 'Sessiyadagi aksiyalar bozori', exchange: '“Toshkent” RFB', quotesAt: 'kotirovkalar vaqti',
    search: 'Kompaniyani toping: tiker, nom yoki ISIN', suggestions: 'Takliflar', clear: 'Qidiruvni tozalash', refreshing: 'Yangilanmoqda…',
    choose: 'tanlash', show: 'jadvalda ko‘rsatish', openCard: 'kartani ochish', sectors: 'Tarmoqlar', traded: 'Eng ko‘p savdo',
    nothingInPanel: 'Hech narsa topilmadi. Tarmoq filtrini olib tashlang yoki tikerni tekshiring.', close: 'yopish',
    nothing: query => `“${query}” bo‘yicha hech narsa topilmadi. Tikerni tekshiring yoki nomning bir qismini kiriting.`,
    turnover: 'Aylanma', billions: 'mlrd so‘m', sum: 'so‘m', trades: 'Bitimlar', tradesLater: 'yopilgandan keyin', breadth: 'O‘sish / pasayish', of: 'jami',
    cloth: 'Bozor matosi', legend: 'Har bir ip — shu sessiyada savdo bo‘lgan qog‘oz. Kengligi — aylanma, rangi — narx o‘zgarishi.',
    legendLive: 'Har bir ip — shu sessiyada savdo bo‘lgan qog‘oz. Rangi — narx o‘zgarishi.',
    threads: 'Sessiya qog‘ozlari: pasayishdan o‘sishga', falling: 'kuchliroq pasayish', rising: 'kuchliroq o‘sish',
    change: 'O‘zgarish', price: 'Narx', unknown: 'ma’lumot yo‘q',
  },
};

export const sessionCopy = language => COPY[language] || COPY.ru;
