/**
 * The Catalogue’s coefficients on the comparison page: their rows, how each is
 * struck, and the words that stand where there is no figure. The server decides
 * which a company has and counts every one (server/comparison/coefficients.py).
 *
 * The words are the Catalogue’s own (features/catalog/issuer/coefficients.js),
 * held here in three languages so that this page does not load its dictionary;
 * tests/company-comparison.test.js fails when the two differ.
 */
import { num } from '../../lib/format.js';
import { markLabel, markNote, markReasons, periodLabel, periodQuarter, periodShort, reportName } from '../../lib/metricMarks.js';

const pick = (texts, language) => texts[language === 'en' ? 2 : language === 'uz' ? 1 : 0];

export const coefficientRows = [
  ['profit_growth', 'growth', 'percent', ['Рост прибыли', 'Foyda o‘sishi', 'Profit growth'],
    ['Чистая прибыль за период ÷ за тот же период прошлого года − 1', 'Davr sof foydasi ÷ o‘tgan yilning shu davridagi sof foyda − 1', 'Net profit of the period ÷ the same period last year − 1']],
  ['equity_growth', 'growth', 'percent', ['Рост капитала с начала года', 'Kapitalning yil boshidan o‘sishi', 'Equity growth since January'],
    ['Собственный капитал на дату отчёта ÷ на начало года − 1. Капитал растёт от прибыли, но и от выпуска акций и переоценки, поэтому сравните с прибылью за этот же период', 'Hisobot sanasidagi o‘z kapitali ÷ yil boshidagi − 1. Kapital foydadan ham, aksiya chiqarish va qayta baholashdan ham o‘sadi, shuning uchun shu davr foydasi bilan solishtiring', 'Equity at the report date ÷ at the start of the year − 1. Equity grows from profit but also from share issues and revaluation, so compare it with the profit of the same period']],
  ['income_cagr', 'growth', 'percent', ['Рост доходов за 5 лет', '5 yillik daromad o‘sishi', 'Income growth over 5 years'],
    ['Среднегодовой рост доходов: (последний полный год ÷ первый год) в степени 1 ÷ число лет, минус 1. У банка это процентные доходы, у страховой компании — доходы от страховых услуг', 'Daromadning o‘rtacha yillik o‘sishi: (oxirgi to‘liq yil ÷ birinchi yil) ning 1 ÷ yillar soni darajasi, minus 1. Bankda bu foizli daromadlar, sug‘urta kompaniyasida — sug‘urta xizmatlaridan daromadlar', 'Average yearly growth of income: (last full year ÷ first year) to the power of 1 ÷ number of years, minus 1. For a bank it is interest income, for an insurer income from insurance services']],
  ['profit_cagr', 'growth', 'percent', ['Рост прибыли за 5 лет', '5 yillik foyda o‘sishi', 'Profit growth over 5 years'],
    ['Среднегодовой рост чистой прибыли по полным годам', 'Sof foydaning to‘liq yillar bo‘yicha o‘rtacha yillik o‘sishi', 'Average yearly growth of net profit over full years']],
  ['assets_cagr', 'growth', 'percent', ['Рост активов за 5 лет', '5 yillik aktivlar o‘sishi', 'Asset growth over 5 years'],
    ['Среднегодовой рост активов на конец года', 'Yil oxiridagi aktivlarning o‘rtacha yillik o‘sishi', 'Average yearly growth of year-end assets']],
  ['equity_cagr', 'growth', 'percent', ['Рост капитала за 5 лет', '5 yillik kapital o‘sishi', 'Equity growth over 5 years'],
    ['Среднегодовой рост собственного капитала на конец года', 'Yil oxiridagi o‘z kapitalining o‘rtacha yillik o‘sishi', 'Average yearly growth of year-end equity']],
  ['loans_cagr', 'growth', 'percent', ['Рост кредитов за 5 лет', '5 yillik kreditlar o‘sishi', 'Loan growth over 5 years'],
    ['Среднегодовой рост кредитов на конец года. Сайт берёт кредиты за вычетом резервов, как и в «Росте кредитов»', 'Yil oxiridagi kreditlarning o‘rtacha yillik o‘sishi. Sayt kreditlarni zaxiralar chegirilgan holda oladi, «Kreditlar o‘sishi»da ham shunday', 'Average yearly growth of year-end loans. The site takes loans net of reserves, as in «Loan growth»']],
  ['quick_ratio', 'ratios', 'multiple', ['Быстрая ликвидность', 'Tezkor likvidlik', 'Quick ratio'],
    ['(Деньги 320 + краткосрочные инвестиции 370 + дебиторка 210) ÷ текущие обязательства 600. Обычно ориентир — 0,8–1', '(Pul 320 + qisqa muddatli investitsiyalar 370 + debitorlik 210) ÷ joriy majburiyatlar 600. Odatiy mo‘ljal — 0,8–1', '(Cash 320 + short-term investments 370 + receivables 210) ÷ current liabilities 600. The usual guide is 0.8–1']],
  ['cash_ratio', 'ratios', 'multiple', ['Абсолютная ликвидность', 'Mutlaq likvidlik', 'Cash ratio'],
    ['(Деньги 320 + краткосрочные инвестиции 370) ÷ текущие обязательства 600. Обычно ориентир — от 0,2', '(Pul 320 + qisqa muddatli investitsiyalar 370) ÷ joriy majburiyatlar 600. Odatiy mo‘ljal — 0,2 dan', '(Cash 320 + short-term investments 370) ÷ current liabilities 600. The usual guide is 0.2 and above']],
  ['roic', 'ratios', 'percent', ['ROIC', 'ROIC', 'ROIC'],
    ['Операционная прибыль за 12 месяцев после налога ÷ средняя сумма капитала и кредитов. Доля налога — из самого отчёта, а если она меньше 0 или больше 100%, взято 15%', '12 oylik operatsion foyda soliqdan keyin ÷ kapital va kreditlarning o‘rtacha summasi. Soliq ulushi hisobotning o‘zidan olinadi, 0 dan kam yoki 100% dan ko‘p bo‘lsa, 15% olingan', 'Operating profit over 12 months after tax ÷ average equity and borrowings. The tax share comes from the report itself; if it is below 0 or above 100%, 15% is used']],
  ['profit_before_fx', 'ratios', 'amount', ['Прибыль до налога без курсовых разниц', 'Kurs farqisiz soliqqacha foyda', 'Pre-tax profit without currency differences'],
    ['Прибыль до налога (240) − доходы от курсовых разниц (150) + убытки от курсовых разниц (200), за 12 месяцев', 'Soliqqacha foyda (240) − kurs farqidan daromadlar (150) + kurs farqidan zararlar (200), 12 oy uchun', 'Profit before tax (240) − currency gains (150) + currency losses (200), over 12 months']],
  ['retained_share', 'ratios', 'percent', ['Накопленная прибыль в капитале', 'Kapitaldagi jamg‘arilgan foyda', 'Retained earnings in equity'],
    ['Нераспределённая прибыль ÷ собственный капитал. Показывает, сколько капитала компания заработала сама', 'Taqsimlanmagan foyda ÷ o‘z kapitali. Kapitalning qanchasini kompaniya o‘zi ishlab topganini ko‘rsatadi', 'Retained earnings ÷ equity. It shows how much of its equity the company earned itself']],
  ['payout', 'ratios', 'percent', ['Доля прибыли на дивиденды', 'Foydaning dividendga ulushi', 'Dividend payout'],
    ['Дивиденды по всем акциям, о которых решили за последние 12 месяцев ÷ чистая прибыль за 12 месяцев. Больше 100% — компания выплатила больше, чем заработала. В дивидендной доходности — только последний дивиденд на одну акцию, поэтому P/E × доходность может дать другую цифру', 'So‘nggi 12 oyda qaror qilingan barcha aksiyalar bo‘yicha dividendlar ÷ 12 oylik sof foyda. 100% dan ko‘p — kompaniya ishlaganidan ko‘p to‘lagan. Dividend daromadligida faqat bitta aksiyaga oxirgi dividend olinadi, shuning uchun P/E × daromadlik boshqa raqam berishi mumkin', 'Dividends on all shares decided over the last 12 months ÷ net profit over 12 months. Above 100% the company paid more than it earned. The dividend yield takes only the latest dividend per share, so P/E × yield may give another figure']],
  ['ev_ebitda', 'multiples', 'multiple', ['EV/EBITDA', 'EV/EBITDA', 'EV/EBITDA'],
    ['(Стоимость всех акций по сегодняшней цене + чистый долг) ÷ EBITDA за 12 месяцев. EBITDA — оценка', '(Barcha aksiyalarning bugungi narxdagi qiymati + sof qarz) ÷ 12 oylik EBITDA. EBITDA — taxminiy hisob', '(Value of all shares at today’s price + net debt) ÷ EBITDA over 12 months. EBITDA is an estimate']],
  ['borrowings', 'borrowings', 'amount', ['Кредиты и займы', 'Kreditlar va qarzlar', 'Borrowings'],
    ['Строки 570 + 580 + 730 + 740 + 750. В строке 750 (текущая часть долгосрочных обязательств) могут быть и не кредиты, тогда сумма завышена', '570 + 580 + 730 + 740 + 750 satrlar. 750-satrda (uzoq muddatli majburiyatlarning joriy qismi) kredit bo‘lmagan summalar ham bo‘lishi mumkin, unda jami oshirilgan bo‘ladi', 'Lines 570 + 580 + 730 + 740 + 750. Line 750 (current part of long-term liabilities) may hold more than borrowings, in which case the sum is overstated']],
  ['net_debt', 'borrowings', 'amount', ['Чистый долг', 'Sof qarz', 'Net debt'],
    ['Кредиты и займы − деньги 320 − краткосрочные инвестиции 370', 'Kreditlar va qarzlar − pul 320 − qisqa muddatli investitsiyalar 370', 'Borrowings − cash 320 − short-term investments 370']],
  ['borrowings_to_equity', 'borrowings', 'multiple', ['Кредиты к капиталу', 'Kreditlar kapitalga nisbatan', 'Borrowings to equity'],
    ['Кредиты и займы (570 + 580 + 730 + 740 + 750) ÷ собственный капитал 480', 'Kreditlar va qarzlar (570 + 580 + 730 + 740 + 750) ÷ o‘z kapitali 480', 'Borrowings (570 + 580 + 730 + 740 + 750) ÷ equity 480']],
  ['net_debt_to_ebitda', 'borrowings', 'multiple', ['Чистый долг к EBITDA', 'Sof qarz / EBITDA', 'Net debt to EBITDA'],
    ['Чистый долг ÷ EBITDA за 12 месяцев. До 3 — спокойно, больше 4–5 — тяжело. EBITDA — оценка', 'Sof qarz ÷ 12 oylik EBITDA. 3 gacha — xotirjam, 4–5 dan ko‘p — og‘ir. EBITDA — taxminiy hisob', 'Net debt ÷ EBITDA over 12 months. Up to 3 is comfortable, above 4–5 is heavy. EBITDA is an estimate']],
  ['assets_share', 'banking', 'percent', ['Доля по активам', 'Aktivlar bo‘yicha ulush', 'Share of assets'],
    ['Активы банка ÷ активы всех банков страны, по таблице ЦБ', 'Bank aktivlari ÷ mamlakatdagi barcha banklar aktivlari, Markaziy bank jadvali bo‘yicha', 'The bank’s assets ÷ assets of every bank in the country, from the central bank’s table']],
  ['loans_share', 'banking', 'percent', ['Доля по кредитам', 'Kreditlar bo‘yicha ulush', 'Share of loans'],
    ['Кредиты банка ÷ кредиты всех банков страны, по таблице ЦБ', 'Bank kreditlari ÷ mamlakatdagi barcha banklar kreditlari, Markaziy bank jadvali bo‘yicha', 'The bank’s loans ÷ loans of every bank in the country, from the central bank’s table']],
  ['deposits_share', 'banking', 'percent', ['Доля по депозитам', 'Depozitlar bo‘yicha ulush', 'Share of deposits'],
    ['Депозиты банка ÷ депозиты всех банков страны, по таблице ЦБ', 'Bank depozitlari ÷ mamlakatdagi barcha banklar depozitlari, Markaziy bank jadvali bo‘yicha', 'The bank’s deposits ÷ deposits of every bank in the country, from the central bank’s table']],
  ['combined_ratio', 'insurance', 'percent', ['Комбинированный коэффициент', 'Kombinatsiyalangan koeffitsient', 'Combined ratio'],
    ['(Себестоимость страховых услуг 070 + расходы периода 090) ÷ чистая выручка 060. Больше 100% — страхование само по себе убыточно', '(Sug‘urta xizmatlari tannarxi 070 + davr xarajatlari 090) ÷ sof tushum 060. 100% dan ko‘p — sug‘urtaning o‘zi zarar keltiradi', '(Cost of insurance services 070 + period expenses 090) ÷ net revenue 060. Above 100% insurance itself loses money']],
  ['insurance_cost_ratio', 'insurance', 'percent', ['Себестоимость к выручке', 'Tannarx tushumga nisbatan', 'Cost to revenue'],
    ['Себестоимость страховых услуг 070 ÷ чистая выручка 060. Это не убыточность по выплатам: в себестоимости не только выплаты', 'Sug‘urta xizmatlari tannarxi 070 ÷ sof tushum 060. Bu to‘lovlar bo‘yicha zararlilik emas: tannarxda faqat to‘lovlar emas', 'Cost of insurance services 070 ÷ net revenue 060. It is not a loss ratio: the cost holds more than claims']],
  ['insurance_expense_ratio', 'insurance', 'percent', ['Расходы к выручке', 'Xarajatlar tushumga nisbatan', 'Expenses to revenue'],
    ['Расходы периода 090 ÷ чистая выручка 060', 'Davr xarajatlari 090 ÷ sof tushum 060', 'Period expenses 090 ÷ net revenue 060']],
  ['investment_yield', 'insurance', 'percent', ['Доходность вложений', 'Qo‘yilmalar daromadliligi', 'Investment yield'],
    ['Доходы от финансовой деятельности 160 ÷ средние вложения и деньги (030 + 410 + 460). В доходах есть и курсовая разница, поэтому при росте доллара показатель выше', 'Moliyaviy faoliyat daromadlari 160 ÷ o‘rtacha qo‘yilmalar va pul (030 + 410 + 460). Daromadlarda kurs farqi ham bor, shuning uchun dollar o‘sganda ko‘rsatkich yuqoriroq', 'Financial income 160 ÷ average investments and cash (030 + 410 + 460). The income includes currency differences, so the figure is higher when the dollar rises']],
  ['reserves_to_equity', 'insurance', 'multiple', ['Резервы к капиталу', 'Zaxiralar kapitalga nisbatan', 'Reserves to equity'],
    ['Страховые резервы 720 ÷ собственный капитал 570', 'Sug‘urta zaxiralari 720 ÷ o‘z kapitali 570', 'Insurance reserves 720 ÷ equity 570']],
  ['investments_to_reserves', 'insurance', 'multiple', ['Вложения к резервам', 'Qo‘yilmalar zaxiralarga nisbatan', 'Investments to reserves'],
    ['Вложения и деньги (030 + 410 + 460) ÷ страховые резервы 720. Меньше 1 — вложений не хватает', 'Qo‘yilmalar va pul (030 + 410 + 460) ÷ sug‘urta zaxiralari 720. 1 dan kam — qo‘yilmalar yetmaydi', 'Investments and cash (030 + 410 + 460) ÷ insurance reserves 720. Below 1 the investments are not enough']],
  ['revenue_to_equity', 'insurance', 'multiple', ['Выручка к капиталу', 'Tushum kapitalga nisbatan', 'Revenue to equity'],
    ['Чистая выручка 060 за 12 месяцев ÷ собственный капитал 570', '12 oylik sof tushum 060 ÷ o‘z kapitali 570', 'Net revenue 060 over 12 months ÷ equity 570']],
  ['lease_portfolio', 'leasing', 'amount', ['Лизинговый портфель', 'Lizing portfeli', 'Leasing portfolio'],
    ['Долгосрочная дебиторка 110 + дебиторка 210', 'Uzoq muddatli debitorlik 110 + debitorlik 210', 'Long-term receivables 110 + receivables 210']],
  ['portfolio_growth', 'leasing', 'percent', ['Рост портфеля', 'Portfel o‘sishi', 'Portfolio growth'],
    ['Лизинговый портфель на дату отчёта ÷ на начало года − 1', 'Hisobot sanasidagi lizing portfeli ÷ yil boshidagi − 1', 'Leasing portfolio at the report date ÷ at the start of the year − 1']],
  ['portfolio_yield', 'leasing', 'percent', ['Доходность портфеля', 'Portfel daromadliligi', 'Portfolio yield'],
    ['Выручка 010 за 12 месяцев ÷ средний лизинговый портфель', '12 oylik tushum 010 ÷ o‘rtacha lizing portfeli', 'Revenue 010 over 12 months ÷ average leasing portfolio']],
  ['cost_of_debt', 'leasing', 'percent', ['Стоимость кредитов', 'Kreditlar qiymati', 'Cost of debt'],
    ['(Проценты 180 + проценты по финансовой аренде 190) ÷ средняя сумма кредитов и займов', '(Foizlar 180 + moliyaviy ijara foizlari 190) ÷ kreditlar va qarzlarning o‘rtacha summasi', '(Interest 180 + finance lease interest 190) ÷ average borrowings']],
  ['net_lease_margin', 'leasing', 'percent', ['Чистая лизинговая маржа', 'Sof lizing marjasi', 'Net leasing margin'],
    ['(Выручка 010 − проценты 180 − проценты по аренде 190) ÷ средний лизинговый портфель', '(Tushum 010 − foizlar 180 − ijara foizlari 190) ÷ o‘rtacha lizing portfeli', '(Revenue 010 − interest 180 − lease interest 190) ÷ average leasing portfolio']],
  ['lease_cost_income', 'leasing', 'percent', ['Расходы к доходам', 'Xarajatlarning daromadlarga nisbati', 'Cost-to-income'],
    ['Расходы периода 040 ÷ (выручка 010 − проценты 180 и 190 + прочие доходы 090)', 'Davr xarajatlari 040 ÷ (tushum 010 − foizlar 180 va 190 + boshqa daromadlar 090)', 'Period expenses 040 ÷ (revenue 010 − interest 180 and 190 + other income 090)']],
  ['interest_cover', 'leasing', 'multiple', ['Покрытие процентов', 'Foizlar qoplanishi', 'Interest coverage'],
    ['(Прибыль до налога 240 + проценты 180 и 190) ÷ проценты 180 и 190', '(Soliqqacha foyda 240 + foizlar 180 va 190) ÷ foizlar 180 va 190', '(Profit before tax 240 + interest 180 and 190) ÷ interest 180 and 190']],
  ['portfolio_to_borrowings', 'leasing', 'multiple', ['Портфель к кредитам', 'Portfel kreditlarga nisbatan', 'Portfolio to debt'],
    ['Лизинговый портфель ÷ кредиты и займы. Меньше 1 — портфеля не хватает, чтобы закрыть долг', 'Lizing portfeli ÷ kreditlar va qarzlar. 1 dan kam — portfel qarzni yopishga yetmaydi', 'Leasing portfolio ÷ borrowings. Below 1 the portfolio does not cover the debt']],
].map(([key, group, type, label, hint]) => ({ key, group, type, label, hint, coef: true }));

/** How the rows the page already had are struck, now that the Catalogue counts them. */
export const HINTS = {
  current_ratio: ['(Деньги 320 + краткосрочные инвестиции 370 + дебиторка 210 + запасы 140) ÷ текущие обязательства 600. Обычно ориентир — от 1 до 2 и выше', '(Pul 320 + qisqa muddatli investitsiyalar 370 + debitorlik 210 + zaxiralar 140) ÷ joriy majburiyatlar 600. Odatiy mo‘ljal — 1 dan 2 gacha va undan yuqori', '(Cash 320 + short-term investments 370 + receivables 210 + inventory 140) ÷ current liabilities 600. The usual guide is 1 to 2 and above'],
};

// What stands in the cell instead of a figure, or under it.
const WORDS = {
  to_profit: ['вышла в плюс', 'foydaga chiqdi', 'back to profit'],
  now_loss: ['убыток', 'zarar', 'loss'],
  loss: ['убыток', 'zarar', 'loss'],
  start_loss: ['был убыток', 'zarar bo‘lgan', 'was a loss'],
  no_debt: ['нет кредитов', 'kredit yo‘q', 'no borrowings'],
  net_cash: ['денег больше долга', 'pul qarzdan ko‘p', 'more cash than debt'],
  no_interest: ['нет процентов', 'foiz yo‘q', 'no interest'],
  ebitda_neg: ['EBITDA отрицательная', 'EBITDA manfiy', 'negative EBITDA'],
  negative_equity: ['капитал ниже нуля', 'kapital noldan past', 'equity below zero'],
  accumulated_loss: ['накопленный убыток', 'jamg‘arilgan zarar', 'accumulated loss'],
  over_50: ['>50×', '>50×', '>50×'],
  no_dividend: ['не платила', 'to‘lamagan', 'none paid'],
  cash_above_price: ['денег больше цены', 'pul narxdan ko‘p', 'cash above price'],
  cbu_differs: ['отчёт и ЦБ расходятся', 'hisobot va MB mos emas', 'report and CBU differ'],
};
// The rest of the reasons, short: under a dash. The sentence is in the title.
const SHORT = {
  period: ['для этого периода не считается', 'bu davr uchun hisoblanmaydi', 'not counted for this period'],
  today: ['только для последнего отчёта', 'faqat so‘nggi hisobot uchun', 'latest report only'],
  balance: ['баланс не сходится', 'balans mos kelmaydi', 'balance does not add up'],
  before: ['не с чем сравнить', 'solishtirib bo‘lmaydi', 'nothing to compare with'],
  twelve: ['нет 12 месяцев', '12 oylik yo‘q', 'no 12 months'],
  years: ['мало лет отчётности', 'hisobot yillari kam', 'too few years'],
  zero_base: ['не с чем сравнить', 'solishtirib bo‘lmaydi', 'nothing to compare with'],
  no_capital: ['нет вложенного капитала', 'kiritilgan kapital yo‘q', 'no invested capital'],
  ebitda: ['нет EBITDA', 'EBITDA yo‘q', 'no EBITDA'],
  zero_due: ['нет текущих обязательств', 'joriy majburiyatlar yo‘q', 'no current liabilities'],
  small_portfolio: ['портфель слишком мал', 'portfel juda kichik', 'portfolio too small'],
  no_net_income: ['нет чистого дохода', 'sof daromad yo‘q', 'no net income'],
  no_income: ['нет выручки', 'tushum yo‘q', 'no revenue'],
  no_investments: ['нет вложений', 'qo‘yilmalar yo‘q', 'no investments'],
  no_reserves: ['нет резервов', 'zaxiralar yo‘q', 'no reserves'],
  no_cap: ['нет цены или числа акций', 'narx yoki aksiyalar soni yo‘q', 'no price or share count'],
  shares: ['нет числа акций', 'aksiyalar soni yo‘q', 'no share count'],
  no_dividend_data: ['нет данных о дивидендах', 'dividend ma’lumoti yo‘q', 'no dividend data'],
  class_dividend: ['нет суммы по одному виду акций', 'bir aksiya turi bo‘yicha summa yo‘q', 'one share class has no amount'],
  cbu: ['нет в таблице ЦБ', 'MB jadvalida yo‘q', 'not in the CBU table'],
  line: ['нет строки в отчёте', 'hisobotda qator yo‘q', 'line not in the report'],
  held: ['строка отчёта не сходится', 'hisobot qatori mos kelmaydi', 'line does not add up'],
};

/** The sentence behind a reason: {p} is the report, {d} the date of the CBU table. */
export const WHY = {
  period: ['Считается за последний отчёт и за полные годы, которые есть в Каталоге', 'So‘nggi hisobot va Katalogdagi to‘liq yillar uchun hisoblanadi', 'It is counted for the latest report and for the full years the Catalogue has'],
  today: ['Считается по сегодняшней цене или числу акций, поэтому стоит только у последнего отчёта', 'Bugungi narx yoki aksiyalar soni bo‘yicha hisoblanadi, shuning uchun faqat so‘nggi hisobotda turadi', 'It stands on today’s price or share count, so it is shown beside the latest report only'],
  balance: ['Баланса за {p} в отчёте нет или он не сходится', '{p} balansi hisobotda yo‘q yoki mos kelmaydi', 'The balance sheet for {p} is missing or does not add up'],
  before: ['Не с чем сравнить: таких цифр за год до этого нет', 'Solishtirib bo‘lmaydi: bir yil oldingi shunday raqamlar yo‘q', 'Nothing to compare with: there are no such figures for a year before'],
  twelve: ['За последние 12 месяцев посчитать нельзя: нет отчёта за те же месяцы прошлого года или за прошлый год', 'So‘nggi 12 oy uchun hisoblab bo‘lmaydi: o‘tgan yilning shu oylari yoki o‘tgan yil hisoboti yo‘q', 'It cannot be calculated over the last 12 months: the report for the same months of last year or for last year is missing'],
  years: ['Нужны хотя бы три полных года отчётности', 'Kamida uchta to‘liq yil hisoboti kerak', 'At least three full years of reports are needed'],
  zero_base: ['Не с чем сравнить: в начале периода стоит ноль', 'Solishtirib bo‘lmaydi: davr boshida nol turibdi', 'Nothing to compare with: the starting figure is zero'],
  to_profit: ['Год назад был убыток, теперь прибыль. Процент от убытка ничего не говорит', 'Bir yil oldin zarar edi, endi foyda. Zarardan foiz hech narsa bildirmaydi', 'There was a loss a year ago and a profit now. A percentage of a loss says nothing'],
  now_loss: ['За этот период убыток, поэтому рост в процентах не считается', 'Bu davrda zarar, shuning uchun o‘sish foizda hisoblanmaydi', 'This period is a loss, so growth is not calculated as a percentage'],
  start_loss: ['В первом году был убыток, поэтому среднегодовой рост не посчитать', 'Birinchi yilda zarar bo‘lgan, shuning uchun o‘rtacha yillik o‘sishni hisoblab bo‘lmaydi', 'The first year was a loss, so average yearly growth cannot be calculated'],
  negative_equity: ['Собственный капитал ноль или ниже нуля, делить на него нельзя', 'O‘z kapitali nol yoki noldan past, unga bo‘lib bo‘lmaydi', 'Equity is zero or below, so it cannot be a base'],
  no_capital: ['Вложенный капитал ноль или ниже нуля, делить на него нельзя', 'Kiritilgan kapital nol yoki noldan past, unga bo‘lib bo‘lmaydi', 'Invested capital is zero or below, so it cannot be a base'],
  ebitda: ['EBITDA за этот период посчитать нельзя: нет износа на обе даты или были списания', 'Bu davr uchun EBITDAni hisoblab bo‘lmaydi: ikkala sanada eskirish yo‘q yoki hisobdan chiqarishlar bo‘lgan', 'EBITDA cannot be calculated for this period: depreciation is missing for one of the dates, or there were write-offs'],
  ebitda_neg: ['EBITDA отрицательная: из неё долг не закрыть, и делить на неё нельзя', 'EBITDA manfiy: undan qarzni yopib bo‘lmaydi va unga bo‘lib bo‘lmaydi', 'EBITDA is negative: it cannot repay debt and cannot be a base'],
  net_cash: ['Денег и краткосрочных инвестиций больше, чем кредитов', 'Pul va qisqa muddatli investitsiyalar kreditlardan ko‘p', 'Cash and short-term investments exceed borrowings'],
  no_debt: ['В отчёте нет кредитов и займов', 'Hisobotda kredit va qarzlar yo‘q', 'The report has no borrowings'],
  over_50: ['EBITDA очень мала по сравнению с долгом. В сравнении компаний значение не участвует', 'EBITDA qarzga nisbatan juda kichik. Kompaniyalarni taqqoslashda bu qiymat qatnashmaydi', 'EBITDA is very small against the debt. The figure is left out of comparisons'],
  zero_due: ['В отчёте за {p} нет текущих обязательств', '{p} hisobotida joriy majburiyatlar yo‘q', 'The report for {p} has no current liabilities'],
  accumulated_loss: ['Убытков за все годы больше, чем прибыли', 'Barcha yillardagi zarar foydadan ko‘p', 'Losses over the years exceed profits'],
  small_portfolio: ['Средний портфель меньше 1 млрд сум, показатель был бы случайным', 'O‘rtacha portfel 1 mlrd so‘mdan kam, ko‘rsatkich tasodifiy bo‘lardi', 'The average portfolio is under 1 bn sum, so the figure would be random'],
  no_interest: ['В отчёте за {p} нет процентных расходов', '{p} hisobotida foiz xarajatlari yo‘q', 'The report for {p} has no interest expense'],
  no_net_income: ['Чистый доход ноль или отрицательный, делить на него нельзя', 'Sof daromad nol yoki manfiy, unga bo‘lib bo‘lmaydi', 'Net income is zero or negative, so it cannot be a base'],
  no_income: ['Чистой выручки в отчёте нет или она отрицательная', 'Hisobotda sof tushum yo‘q yoki u manfiy', 'The report has no net revenue, or it is negative'],
  no_investments: ['Вложений в отчёте нет', 'Hisobotda qo‘yilmalar yo‘q', 'The report has no investments'],
  no_reserves: ['Страховых резервов в отчёте нет', 'Hisobotda sug‘urta zaxiralari yo‘q', 'The report has no insurance reserves'],
  no_cap: ['Стоимость компании неизвестна: нет цены или числа акций по одному из видов акций', 'Kompaniya qiymati noma’lum: aksiya turlaridan biri bo‘yicha narx yoki aksiyalar soni yo‘q', 'The company’s value is unknown: a price or a share count is missing for one of its share classes'],
  cash_above_price: ['Денег за вычетом долга больше, чем стоят все акции, поэтому показатель не считается', 'Qarz ayirilgan pul barcha aksiyalar qiymatidan ko‘p, shuning uchun ko‘rsatkich hisoblanmaydi', 'Cash less debt exceeds the value of all shares, so the figure is not calculated'],
  shares: ['Нет проверенного числа акций по всем видам акций', 'Barcha aksiya turlari bo‘yicha tekshirilgan aksiyalar soni yo‘q', 'There is no verified share count for every share class'],
  loss: ['За 12 месяцев у компании убыток, доля прибыли не считается', '12 oyda kompaniya zarar ko‘rgan, foyda ulushi hisoblanmaydi', 'The company made a loss over 12 months, so there is no payout share'],
  no_dividend: ['За последние 12 месяцев решений о дивидендах нет', 'So‘nggi 12 oyda dividend bo‘yicha qaror yo‘q', 'There were no dividend decisions over the last 12 months'],
  no_dividend_data: ['Данных о дивидендах нет', 'Dividendlar haqida ma’lumot yo‘q', 'There is no dividend data'],
  class_dividend: ['В решении нет суммы по одному из видов акций, поэтому всю выплату не посчитать', 'Qarorda aksiya turlaridan biri bo‘yicha summa yo‘q, shuning uchun jami to‘lovni hisoblab bo‘lmaydi', 'The decision gives no amount for one of the share classes, so the whole payment cannot be calculated'],
  cbu: ['В таблице ЦБ на {d} этого показателя нет', 'Markaziy bankning {d} holatidagi jadvalida bu ko‘rsatkich yo‘q', 'The central bank’s table as of {d} does not have this figure'],
  cbu_differs: ['Активы в отчёте банка и в таблице ЦБ на {d} расходятся больше чем на 1 млрд сум, поэтому в сравнении доля не участвует', 'Bank hisobotidagi va Markaziy bankning {d} holatidagi jadvalidagi aktivlar 1 mlrd so‘mdan ko‘proqqa farq qiladi, shuning uchun ulush taqqoslashda qatnashmaydi', 'Assets in the bank’s report and in the central bank’s table as of {d} differ by more than 1 bn sum, so the share is left out of comparisons'],
  no_type: ['Для этого вида компаний показатель не считается', 'Bu turdagi kompaniyalar uchun ko‘rsatkich hisoblanmaydi', 'The figure is not calculated for this type of company'],
};
const LINE = {
  held: ['Строка «{line}» в отчёте за {p} не сходится с другими, поэтому показатель по ней не считается', '{p} hisobotida «{line}» satri boshqalari bilan mos kelmaydi, shuning uchun ko‘rsatkich hisoblanmaydi', 'The line «{line}» in the report for {p} does not agree with the others, so the figure is not calculated from it'],
  line: ['В отчёте за {p} нет строки «{line}»', '{p} hisobotida «{line}» qatori yo‘q', 'The report for {p} has no line “{line}”'],
};
const LACK = ['Для этого показателя в отчёте за {p} не хватает данных', '{p} hisobotida bu ko‘rsatkich uchun ma’lumot yetarli emas', 'The report for {p} lacks the data this figure needs'];
const NAMES = {
  'F1:110': ['Долгосрочная дебиторская задолженность', 'Uzoq muddatli debitorlik qarzi', 'Long-term receivables'],
  'F1:140': ['Запасы', 'Zaxiralar', 'Inventories'],
  'F1:210': ['Дебиторы', 'Debitorlar', 'Receivables'],
  'F1:320': ['Денежные средства', 'Pul mablag‘lari', 'Cash'],
  'F1:370': ['Краткосрочные инвестиции', 'Qisqa muddatli investitsiyalar', 'Short-term investments'],
  'F1:450': ['Нераспределённая прибыль', 'Taqsimlanmagan foyda', 'Retained earnings'],
  'F1:570': ['Долгосрочные банковские кредиты', 'Uzoq muddatli bank kreditlari', 'Long-term bank loans'],
  'F1:580': ['Долгосрочные займы', 'Uzoq muddatli qarzlar', 'Long-term borrowings'],
  'F1:730': ['Краткосрочные банковские кредиты', 'Qisqa muddatli bank kreditlari', 'Short-term bank loans'],
  'F1:740': ['Краткосрочные займы', 'Qisqa muddatli qarzlar', 'Short-term borrowings'],
  'F1:750': ['Текущая часть долгосрочных обязательств', 'Uzoq muddatli majburiyatlarning joriy qismi', 'Current part of long-term liabilities'],
  'F2:010': ['Выручка', 'Tushum', 'Revenue'],
  'F2:040': ['Расходы периода', 'Davr xarajatlari', 'Period expenses'],
  'F2:090': ['Прочие доходы', 'Boshqa daromadlar', 'Other income'],
  'F2:150': ['Доходы от курсовых разниц', 'Kurs farqidan daromadlar', 'Currency gains'],
  'F2:180': ['Процентные расходы', 'Foizli xarajatlar', 'Interest expense'],
  'F2:190': ['Проценты по финансовой аренде', 'Moliyaviy ijara foizlari', 'Finance lease interest'],
  'F2:200': ['Убытки от курсовых разниц', 'Kurs farqidan zararlar', 'Currency losses'],
  'F2:240': ['Прибыль до налога', 'Soliqqacha foyda', 'Pre-tax profit'],
  NP: ['Чистая прибыль', 'Sof foyda', 'Net profit'],
  E: ['Собственный капитал', 'O‘z kapitali', 'Equity'],
  'BANK_BS:29': ['Нераспределённая прибыль', 'Taqsimlanmagan foyda', 'Retained earnings'],
  'INSURANCE_BS:030': ['Долгосрочные инвестиции', 'Uzoq muddatli investitsiyalar', 'Long-term investments'],
  'INSURANCE_BS:410': ['Денежные средства', 'Pul mablag‘lari', 'Cash'],
  'INSURANCE_BS:460': ['Краткосрочные инвестиции', 'Qisqa muddatli investitsiyalar', 'Short-term investments'],
  'INSURANCE_BS:540': ['Нераспределённая прибыль', 'Taqsimlanmagan foyda', 'Retained earnings'],
  'INSURANCE_BS:720': ['Страховые резервы', 'Sug‘urta zaxiralari', 'Insurance reserves'],
  'INSURANCE_PL:010': ['Доходы от страховых услуг', 'Sug‘urta xizmatlaridan daromadlar', 'Income from insurance services'],
  'INSURANCE_PL:060': ['Чистая выручка', 'Sof tushum', 'Net revenue'],
  'INSURANCE_PL:070': ['Себестоимость страховых услуг', 'Sug‘urta xizmatlari tannarxi', 'Cost of insurance services'],
  'INSURANCE_PL:090': ['Расходы периода', 'Davr xarajatlari', 'Period expenses'],
  'INSURANCE_PL:160': ['Доходы от финансовой деятельности', 'Moliyaviy faoliyatdan daromadlar', 'Financial income'],
  F2010: ['Чистая выручка от реализации', 'Sotishdan sof tushum', 'Net sales revenue'],
  F2100: ['Прибыль от основной деятельности', 'Asosiy faoliyatdan foyda', 'Profit from core operations'],
  F2270: ['Чистая прибыль', 'Sof foyda', 'Net profit'],
  F1400: ['Всего активов', 'Jami aktivlar', 'Total assets'],
  F1480: ['Всего собственный капитал', 'Jami xususiy kapital', 'Total equity'],
  F1600: ['Краткосрочные обязательства', 'Qisqa muddatli majburiyatlar', 'Current liabilities'],
};

const kindOf = word => String(word || '').split(':')[0];
export const shortWord = (word, language) => { const texts = WORDS[kindOf(word)] || SHORT[kindOf(word)]; return texts ? pick(texts, language) : null; };

/** The last day of «2026Q3» or «2025». */
const lastDay = period => `${String(period).slice(0, 4)}-${{ 1: '03-31', 2: '06-30', 3: '09-30' }[String(period).split('Q')[1]] || '12-31'}`;

function reason(word, cell, language) {
  const [kind, ...rest] = String(word).split(':'), line = rest.join(':'), texts = line ? LINE[kind] || LINE.line : WHY[kind] || LACK;
  const [y, mo, d] = String(cell.as_of || '').split('-');
  return pick(texts, language).replace('{line}', () => NAMES[line] ? pick(NAMES[line], language) : line)
    .replace('{p}', cell.period ? reportName(lastDay(cell.period), language) : '').replace('{d}', d ? `${d}.${mo}.${y}` : '');
}

const overYears = (n, language) => pick([`за ${n} ${n % 10 > 1 && n % 10 < 5 ? 'года' : 'лет'}`, `${n} yil uchun`, `over ${n} years`], language);

/** A coefficient’s cell in the shape of `markedDisplay`: {text, note, period, title, missing}. `format` writes a figure in the page’s unit.
 * A sum of twelve months names them in full: beside sums of nine, «2026Q3» would read as nine too. */
export function coefficientDisplay(cell, language, format, sum = false) {
  const { value, say: word, mark } = cell, marked = mark && { ...cell, period: cell.twelve };
  const why = [word && reason(word, cell, language), mark && markReasons(marked, language), periodLabel(cell.twelve, language)].filter(Boolean).join(' · ') || undefined;
  if (!Number.isFinite(value)) {
    const label = mark ? markLabel(mark, language) : WORDS[kindOf(word)] && pick(WORDS[kindOf(word)], language);
    return { text: label || '—', note: label ? null : shortWord(word, language), period: null, title: why, missing: true };
  }
  const instead = word === 'no_debt' || word === 'over_50';
  const notes = [word && !instead && shortWord(word, language), cell.years && overYears(cell.years, language), mark && markNote(marked, mark, language)];
  return {
    // A profit many times larger reads as «×14,2», as in the Catalogue.
    text: instead ? pick(WORDS[word], language) : cell.coef === 'npg' && value > 300 ? `×${num(value / 100 + 1, language, 1)}` : format(value),
    note: notes.filter(Boolean).join(' · ') || null, period: (sum ? periodShort : periodQuarter)(cell.twelve, language) || cell.as_of || null, title: why, missing: false,
  };
}
