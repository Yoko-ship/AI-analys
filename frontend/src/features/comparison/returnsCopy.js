const copy = {
  restricted:['Этот раздел доступен только администраторам.','Bu bo‘lim faqat administratorlar uchun.','This view is available to administrators only.'],
  title:['Сравнение доходности','Daromadlilikni solishtirish','Compare returns'],
  returns:['Доходность','Daromadlilik','Returns'], fundamentals:['Финансовые показатели','Moliyaviy ko‘rsatkichlar','Fundamentals'],
  subtitle:['Изменение цены акций по месяцам, кварталам и годам. Выберите компании и период.','Aksiya narxining oylar, choraklar va yillar bo‘yicha o‘zgarishi. Kompaniyalar va davrni tanlang.','Share price changes by month, quarter and year. Choose companies and a date range.'],
  from:['С месяца','Boshlanish oyi','From month'], to:['По месяц','Tugash oyi','To month'],
  heatmap:['Тепловая карта','Issiqlik xaritasi','Heatmap'], relative:['Рейтинг за период','Davr reytingi','Relative'],
  monthly:['По месяцам','Oylik','Monthly'], quarterly:['По кварталам','Choraklik','Quarterly'], annual:['По годам','Yillik','Annual'],
  add:['Добавить компанию','Kompaniya qo‘shish','Add company'], remove:['Удалить','Olib tashlash','Remove'],
  total:['За весь период','Jami davr','Selected period'], year:['Год','Yil','Year'],
  note:['Без дивидендов · * неполный период · † устаревшая цена · — нет данных','Dividendlarsiz · * to‘liq bo‘lmagan davr · † eski narx · — ma’lumot yo‘q','Excludes dividends · * partial period · † older price · — unavailable'],
  ranking:['В каждом столбце акции расположены по доходности: от большей к меньшей.','Har bir ustunda aksiyalar daromadlilik bo‘yicha yuqoridan pastga tartiblangan.','Each column ranks shares from highest to lowest return.'],
  asOf:['Торговые данные на','Savdo ma’lumotlari sanasi','Market data through'],
  loading:['Загружаем историю цен…','Narxlar tarixi yuklanmoqda…','Loading price history…'],
  error:['Не удалось загрузить историю','Tarixni yuklab bo‘lmadi','Could not load history'],
  optionsError:['Не удалось загрузить список компаний','Kompaniyalar ro‘yxati yuklanmadi','Could not load companies'],
  retry:['Повторить','Qayta urinish','Retry'],
  empty:['Добавьте компанию для сравнения доходности акций.','Narx daromadliligini solishtirish uchun kompaniya qo‘shing.','Add a company to compare its price returns.'],
  noHistory:['История цен пока отсутствует.','Narxlar tarixi hozircha mavjud emas.','No price history is available yet.'],
  invalid:['Начальный месяц должен быть не позже конечного.','Boshlanish oyi tugash oyidan kech bo‘lmasligi kerak.','Start month must be on or before the end month.'],
  tooLong:['Выберите период не более 20 лет.','20 yildan oshmagan davrni tanlang.','Choose a range of at most 20 years.'],
  scroll:['Прокрутите таблицу по горизонтали. Нажмите на ячейку для расчёта.','Jadvalni yon tomonga aylantiring. Hisoblash uchun katakni bosing.','Scroll the table horizontally. Select a cell to inspect its calculation.'],
  detail:['Расчёт доходности','Daromadlilik hisobi','Return calculation'],
  base:['Базовая цена','Bazaviy narx','Baseline price'], end:['Конечная цена','Oxirgi narx','Ending price'],
  stale:['Устаревшая базовая цена: до начала периода не было сделок в предыдущем месяце.','Eski bazaviy narx: oldingi oyda savdolar bo‘lmagan.','Older baseline: no trades were recorded in the preceding month.'],
  staleEnd:['Устаревшая конечная цена: в последнем месяце периода не было сделок.','Eski oxirgi narx: davrning oxirgi oyida savdolar bo‘lmagan.','Older ending price: no trades were recorded in the last month of the period.'],
  partial:['Неполный период: выбран не весь год или период ещё не завершён.','To‘liq bo‘lmagan davr: butun yil tanlanmagan yoki davr hali tugamagan.','Partial period: the selection covers part of a year or the period is still in progress.'],
  no_trades:['Нет сделок за период.','Davrda savdolar yo‘q.','No trades in this period.'],
  no_base:['Нет цены до начала периода для расчёта.','Hisoblash uchun davrdan oldingi narx yo‘q.','No price before the period to calculate a return.'],
  ambiguous:['Неподтверждённые или противоречивые цены: доходность недоступна.','Tasdiqlanmagan yoki qarama-qarshi narxlar: daromadlilik mavjud emas.','Unverified or conflicting closing prices: return unavailable.'],
  future:['Период ещё не начался по дате торговых данных.','Savdo ma’lumotlari sanasiga ko‘ra davr hali boshlanmagan.','This period is after the latest market session.'],
  select:['Выберите ячейку, чтобы увидеть цены и даты расчёта.','Hisob narxlari va sanalarini ko‘rish uchun katakni tanlang.','Select a cell to see the prices and dates behind its return.'],
};
const ROMAN = ['I','II','III','IV'];
/** A quarter's column heading: «II кв.», «Q2», «2-chorak». */
export function quarterLabel(language,n) {
  return language==='en' ? `Q${n}` : language==='uz' ? `${n}-chorak` : `${ROMAN[n-1]} кв.`;
}
/** A period as people read it: «III кв. 2025», «Q3 2025», «2025, 3-chorak»; months and years stay as they are. */
export function periodName(language,period) {
  const quarter = /^(\d{4})-Q([1-4])$/.exec(String(period));
  if (!quarter) return period;
  const [, year, n] = quarter;
  return language==='uz' ? `${year}, ${quarterLabel(language,Number(n))}` : `${quarterLabel(language,Number(n))} ${year}`;
}
export function returnsText(language,key) {return copy[key]?.[language==='en'?2:language==='uz'?1:0] || key;}
