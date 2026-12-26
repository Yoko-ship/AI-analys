/** What was found in a filing, in a reader's words: no code of a check reaches a page. */
const WORDS = {
  FALSE_ZERO: ['В одной из строк отчёта стоит 0 вместо суммы, она не показана.', 'Hisobotning bir qatorida summa o‘rniga 0 turibdi, u ko‘rsatilmagan.', 'One line of the report has 0 instead of an amount and is not shown.'],
  LINE_CHECK_FAILED: ['Одна из строк отчёта не сходится со своими слагаемыми, она не показана.', 'Hisobotning bir qatori qo‘shiluvchilariga mos kelmaydi, u ko‘rsatilmagan.', 'One line of the report does not equal the sum of its parts and is not shown.'],
  SOURCE_UNAVAILABLE: ['Отчёт пока не загружен.', 'Hisobot hali yuklanmagan.', 'The report has not been loaded yet.'],
  EMPTY_REPORT: ['Отчёт опубликован пустым.', 'Hisobot bo‘sh e’lon qilingan.', 'The report was published empty.'],
};
const OTHER = ['Часть данных отчёта требует проверки.', 'Hisobot ma’lumotlarining bir qismi tekshirilishi kerak.', 'Part of the report’s data needs review.'];

export const filingIssues = (issues, lang) => [...new Set((issues || []).map(i => (WORDS[i.code] || OTHER)[lang === 'uz' ? 1 : lang === 'en' ? 2 : 0]))].join(' ');
