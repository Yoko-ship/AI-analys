const COPY = {
  ru: { create: 'Создать', trade: 'Добавить сделку', alert: 'Уведомление по цене', compare: 'Сравнить две бумаги',
    island: 'Уведомление', moved: 'Изменение больше 5%', reached: price => `Цена дошла до ${price}`, close: 'Закрыть уведомление', bell: 'Уведомления', currency: 'сум' },
  en: { create: 'Create', trade: 'Add a trade', alert: 'Price alert', compare: 'Compare two securities',
    island: 'Alert', moved: 'Moved more than 5%', reached: price => `The price reached ${price}`, close: 'Close the alert', bell: 'Notifications', currency: 'UZS' },
  uz: { create: 'Yaratish', trade: 'Bitim qo‘shish', alert: 'Narx haqida xabar', compare: 'Ikki qog‘ozni solishtirish',
    island: 'Xabar', moved: 'O‘zgarish 5% dan ortiq', reached: price => `Narx ${price} ga yetdi`, close: 'Xabarni yopish', bell: 'Xabarnomalar', currency: 'so‘m' },
};
export const createCopy = language => COPY[language] || COPY.ru;
