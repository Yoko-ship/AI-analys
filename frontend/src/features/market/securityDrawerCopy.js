// Words of the card that slides in beside the board, and of the buttons in its rows.
const COPY = {
  ru: {
    card: ticker => `Карточка бумаги ${ticker}`, close: 'Закрыть', periods: 'Период графика',
    favorite: 'В избранное', unfavorite: 'В избранном', alert: 'Уведомить', trade: 'Добавить в портфель', open: 'Страница компании',
    figures: 'Показатели', money: { mktCap: 'Капитализация, сум', volume: 'Оборот, сум' }, chart: (ticker, from, to) => `График цены ${ticker}: ${from} — ${to}`,
    loading: 'Загружаем график…', failed: 'Не удалось загрузить график', retry: 'Повторить', noTrades: 'За этот период торгов не было',
    actions: 'Действия', alertOn: ticker => `Уведомление по цене ${ticker}`, tradeOn: ticker => `Добавить сделку с ${ticker}`,
  },
  en: {
    card: ticker => `${ticker} card`, close: 'Close', periods: 'Chart period',
    favorite: 'Add to favorites', unfavorite: 'In favorites', alert: 'Notify me', trade: 'Add to portfolio', open: 'Company page',
    figures: 'Key figures', money: { mktCap: 'Market cap, UZS', volume: 'Turnover, UZS' }, chart: (ticker, from, to) => `${ticker} price chart: ${from} — ${to}`,
    loading: 'Loading the chart…', failed: 'Could not load the chart', retry: 'Try again', noTrades: 'No trades in this period',
    actions: 'Actions', alertOn: ticker => `Price alert for ${ticker}`, tradeOn: ticker => `Add a trade in ${ticker}`,
  },
  uz: {
    card: ticker => `${ticker} qog‘ozi kartasi`, close: 'Yopish', periods: 'Grafik davri',
    favorite: 'Tanlanganlarga', unfavorite: 'Tanlanganlarda', alert: 'Xabar berish', trade: 'Portfelga qo‘shish', open: 'Kompaniya sahifasi',
    figures: 'Ko‘rsatkichlar', money: { mktCap: 'Kapitallashuv, so‘m', volume: 'Aylanma, so‘m' }, chart: (ticker, from, to) => `${ticker} narx grafigi: ${from} — ${to}`,
    loading: 'Grafik yuklanmoqda…', failed: 'Grafik yuklanmadi', retry: 'Qayta urinish', noTrades: 'Bu davrda savdo bo‘lmagan',
    actions: 'Amallar', alertOn: ticker => `${ticker} narxi haqida xabar`, tradeOn: ticker => `${ticker} bilan bitim qo‘shish`,
  },
};

export const drawerCopy = language => COPY[language] || COPY.ru;
