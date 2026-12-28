// What the drawing tools of the price charts are called and what they say.
import { plural } from "../lib/plural.js";
import { DRAWINGS_MAX, TOOLS } from "../lib/chartDrawings.js";

const pick = (lang) => (ru, uz, en) => (lang === "uz" ? uz : lang === "en" ? en : ru);

const NAMES = {
  cursor: ["Курсор", "Kursor", "Cursor"],
  lines: ["Линии и фигуры", "Chiziqlar va shakllar", "Lines and shapes"],
  trend: ["Линия тренда", "Trend chizig'i", "Trend line"],
  ray: ["Луч", "Nur", "Ray"],
  extended: ["Прямая", "To'g'ri chiziq", "Extended line"],
  hline: ["Горизонтальная линия", "Gorizontal chiziq", "Horizontal line"],
  vline: ["Вертикальная линия", "Vertikal chiziq", "Vertical line"],
  channel: ["Параллельный канал", "Parallel kanal", "Parallel channel"],
  rect: ["Прямоугольник", "To'rtburchak", "Rectangle"],
  fib: ["Коррекция Фибоначчи", "Fibonachchi korreksiyasi", "Fibonacci retracement"],
  xabcd: ["Паттерн XABCD", "XABCD patterni", "XABCD pattern"],
  position: ["Позиция: цель и стоп", "Pozitsiya: maqsad va stop", "Position: target and stop"],
  long: ["Длинная позиция", "Long pozitsiya", "Long position"],
  short: ["Короткая позиция", "Short pozitsiya", "Short position"],
  brush: ["Кисть", "Mo'yqalam", "Brush"],
  text: ["Текст", "Matn", "Text"],
  emoji: ["Эмодзи", "Emoji", "Emoji"],
  ruler: ["Линейка", "Chizg'ich", "Ruler"],
  magnet: ["Магнит: точки на цены свечи", "Magnit: nuqtalar sham narxiga", "Magnet: points on candle prices"],
  undo: ["Отменить", "Bekor qilish", "Undo"],
  redo: ["Повторить действие", "Qaytarish", "Redo"],
  hide: ["Скрыть рисунки", "Chizmalarni yashirish", "Hide drawings"],
  show: ["Показать рисунки", "Chizmalarni ko'rsatish", "Show drawings"],
  remove: ["Удалить выбранный рисунок", "Tanlangan chizmani o'chirish", "Delete the selected drawing"],
  clear: ["Удалить все рисунки", "Barcha chizmalarni o'chirish", "Delete all drawings"],
  tools: ["Инструменты рисования", "Chizish asboblari", "Drawing tools"],
  open: ["Открыть инструменты рисования", "Chizish asboblarini ochish", "Open the drawing tools"],
  close: ["Закрыть инструменты рисования", "Chizish asboblarini yopish", "Close the drawing tools"],
};

export const toolName = (key, lang) => pick(lang)(...NAMES[key]);

export const drawnWords = (lang) => {
  const t = pick(lang);
  return { target: t("Цель", "Maqsad", "Target"), stop: t("Стоп", "Stop", "Stop"), ratio: t("Прибыль / риск", "Foyda / risk", "Reward / risk") };
};

export const barsText = (count, lang) => pick(lang)(`${count} ${plural(count, "бар", "бара", "баров")}`, `${count} ta bar`, `${count} ${count === 1 ? "bar" : "bars"}`);

/** Why the tools are greyed on Renko and the like. */
export const noDatesNote = (lang) => pick(lang)("На ренко, каги и крестиках-ноликах нет дат — рисунки вернутся на других видах",
  "Renko, kagi va nuqta-shaklda sanalar yo'q — chizmalar boshqa turlarda qaytadi",
  "Renko, kagi and point & figure have no dates: the drawings return on other types");

const PLACES = [["первую", "birinchi", "first"], ["вторую", "ikkinchi", "second"], ["третью", "uchinchi", "third"],
  ["четвёртую", "to'rtinchi", "fourth"], ["пятую", "beshinchi", "fifth"]];

/** What to do next with the tool in hand. */
export function nextStep({ tool, draft }, lang) {
  const t = pick(lang), name = toolName(tool, lang);
  if (tool === "brush") return t(`${name}: проведите по графику`, `${name}: grafik ustida suring`, `${name}: draw over the chart`);
  if (TOOLS[tool].points === 1) return t(`${name}: нажмите на график`, `${name}: grafikni bosing`, `${name}: press the chart`);
  const [ru, uz, en] = PLACES[draft.length];
  return t(`${name}: выберите ${ru} точку`, `${name}: ${uz} nuqtani tanlang`, `${name}: choose the ${en} point`);
}

export const stateNote = (state, lang) => {
  const t = pick(lang), { length } = state.items;
  if (state.full) return t(`На графике уже ${DRAWINGS_MAX} рисунков — удалите лишние`, `Grafikda ${DRAWINGS_MAX} ta chizma bor — keraksizini o'chiring`, `There are ${DRAWINGS_MAX} drawings already: delete some`);
  if (state.cleared) return t("Рисунки удалены", "Chizmalar o'chirildi", "Drawings deleted");
  const chosen = state.items.find((item) => item.id === state.selected);
  if (chosen) return toolName(chosen.tool, lang);
  if (!length) return null;
  return state.hidden ? t("Рисунки скрыты", "Chizmalar yashirilgan", "Drawings are hidden")
    : t(`Рисунков на графике: ${length}`, `Grafikdagi chizmalar: ${length}`, `Drawings on the chart: ${length}`);
};
export const actionName = (key, lang) => pick(lang)(...{ edit: ["Изменить", "O'zgartirish", "Edit"], remove: ["Удалить", "O'chirish", "Delete"],
  restore: ["Вернуть", "Qaytarish", "Restore"], cancel: ["Отмена", "Bekor", "Cancel"], text: ["Текст на графике", "Grafikdagi matn", "Text on the chart"] }[key]);
