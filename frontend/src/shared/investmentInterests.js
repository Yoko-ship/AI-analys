// The topics an account may keep (identity/investor_preferences.py), with their
// labels: [key, Russian, English, Uzbek]. Chosen at sign-up and in the profile.
export const INTERESTS=[
 ['dividends','Дивидендные акции','Dividend shares','Dividend aksiyalari'],['telecom','Телеком','Telecom','Telekom'],
 ['fundamentals','Фундаментальный анализ','Fundamental analysis','Fundamental tahlil'],['banks','Банки','Banks','Banklar'],
 ['insurance','Страхование','Insurance','Sug‘urta'],['energy','Энергетика','Energy','Energetika'],
 ['industry','Промышленность','Industry','Sanoat'],['bonds','Облигации','Bonds','Obligatsiyalar'],
 ['low_volatility','Низкая волатильность','Low volatility','Past o‘zgaruvchanlik'],['growth','Высокий рост','High growth','Yuqori o‘sish'],
 ['corporate','Корпоративные события','Corporate events','Korporativ voqealar']];
export const interestLabel=(row,language)=>row[language==='en'?2:language==='uz'?3:1];
