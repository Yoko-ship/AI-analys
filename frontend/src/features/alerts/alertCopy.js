const COPY = {
  ru: {
    title: 'Уведомление по цене', close: 'Закрыть', ticker: 'Тикер', now: 'Сейчас', noPrice: 'Цены пока нет',
    above: 'Когда цена станет выше, сум', below: 'Когда цена станет ниже, сум', save: 'Сохранить', saving: 'Сохраняем…', off: 'Выключить',
    unknown: 'Выберите тикер из списка.', empty: 'Укажите хотя бы одну цену.', crossed: 'Верхняя цена должна быть больше нижней.', failed: 'Не удалось сохранить. Повторите попытку.',
    metAbove: 'Цена уже выше этой: уведомление сработает сразу.', metBelow: 'Цена уже ниже этой: уведомление сработает сразу.',
    adds: 'Бумага добавится в избранное.', pro: 'Уведомления приходят на тарифе Pro. Цена сохранится и начнёт работать после его подключения.',
    muted: 'Уведомления по цене выключены в настройках профиля. Включите их там, чтобы получить это.',
    saved: ticker => `Уведомление по цене ${ticker} сохранено`, turnedOff: ticker => `Уведомление по цене ${ticker} выключено`,
  },
  en: {
    title: 'Price alert', close: 'Close', ticker: 'Ticker', now: 'Now', noPrice: 'No price yet',
    above: 'When the price goes above, UZS', below: 'When the price goes below, UZS', save: 'Save', saving: 'Saving…', off: 'Turn off',
    unknown: 'Choose a ticker from the list.', empty: 'Enter at least one price.', crossed: 'The upper price must be higher than the lower one.', failed: 'Could not save. Please try again.',
    metAbove: 'The price is already above this, so the alert fires at once.', metBelow: 'The price is already below this, so the alert fires at once.',
    adds: 'The share will be added to favorites.', pro: 'Alerts are delivered on the Pro plan. The price is saved and starts working once you have it.',
    muted: 'Price alerts are turned off in your profile settings. Turn them on there to get this one.',
    saved: ticker => `Price alert for ${ticker} saved`, turnedOff: ticker => `Price alert for ${ticker} turned off`,
  },
  uz: {
    title: 'Narx haqida xabar', close: 'Yopish', ticker: 'Tiker', now: 'Hozir', noPrice: 'Hozircha narx yo‘q',
    above: 'Narx bundan yuqori bo‘lganda, so‘m', below: 'Narx bundan past bo‘lganda, so‘m', save: 'Saqlash', saving: 'Saqlanmoqda…', off: 'O‘chirish',
    unknown: 'Ro‘yxatdan tikerni tanlang.', empty: 'Kamida bitta narxni kiriting.', crossed: 'Yuqori narx pastkisidan katta bo‘lishi kerak.', failed: 'Saqlanmadi. Qayta urinib ko‘ring.',
    metAbove: 'Narx allaqachon bundan yuqori: xabar darhol keladi.', metBelow: 'Narx allaqachon bundan past: xabar darhol keladi.',
    adds: 'Qog‘oz tanlanganlarga qo‘shiladi.', pro: 'Xabarlar Pro tarifida keladi. Narx saqlanadi va tarif ulangandan keyin ishlaydi.',
    muted: 'Narx xabarlari profil sozlamalarida o‘chirilgan. Buni olish uchun ularni yoqing.',
    saved: ticker => `${ticker} narxi haqida xabar saqlandi`, turnedOff: ticker => `${ticker} narxi haqida xabar o‘chirildi`,
  },
};

export const alertCopy = language => COPY[language] || COPY.ru;
