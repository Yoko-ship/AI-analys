export const PLATFORMS = { instagram: 'Instagram', facebook: 'Facebook', telegram: 'Telegram' };
export const KINDS = { reel: 'рилс', carousel: 'карусель', post: 'пост', story: 'сторис', video: 'видео' };
export const FORMATS = ['Свеча ведёт', 'Ошибка и исправление', 'Спокойный экран', 'Точка на месте', 'Разбор с указкой', 'Парадокс и диагноз'];
export const GOALS = { stop: 'Остановить ленту', finish: 'Досмотреть', useful: 'Быть полезным', share: 'Разойтись', site: 'Привести на сайт', subscribe: 'Получить подписчика' };
const TELEGRAM_GOALS = ['share', 'site', 'subscribe'];
/** Goals the platform gives a figure for; Telegram has no saves, early exits or watch time. */
export const goalsFor = platform => platform === 'telegram' ? Object.fromEntries(TELEGRAM_GOALS.map(id => [id, GOALS[id]])) : GOALS;
export const verdicts = { success: 'Удача', usual: 'Обычный', weak: 'Слабый', early: 'Рано', no_data: 'Нет данных', excluded: 'Не сравниваем' };
const reasons = {
  day7: 'итог на 7-й день', reach: 'охват меньше 300', first_weeks: 'первые 4 недели копим норму',
  few_actions: 'в похожих постах меньше 20 действий', zero_norm: 'норма пока равна нулю',
  figure: 'не хватает цифр за 7-й день', goal: 'не выбрана цель', paid: 'идёт с рекламой', special: 'особый день',
};
const rounded = value => Number(value).toLocaleString('ru-RU', { maximumFractionDigits: 2 });
export function reasonOf(verdict) {
  if (verdict.reason === 'few_posts') return `похожих постов ${verdict.compared}, нужно 5`;
  if (verdict.reason) return reasons[verdict.reason];
  return `${rounded(verdict.value)}, норма ${rounded(verdict.norm)}`;
}
