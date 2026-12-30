// What the drawing tools of the price charts are called and what they say.
import { plural } from "../lib/plural.js";
import { DRAWINGS_MAX, TOOLS } from "../lib/chartDrawings.js";

const pick = (lang) => (ru, uz, en) => (lang === "uz" ? uz : lang === "en" ? en : ru);

const NAMES = {
  cursor: ["Курсор", "Kursor", "Cursor"],
  lines: ["Линии и фигуры", "Chiziqlar va shakllar", "Lines and shapes"],
  trend: ["Линия тренда", "Trend chizig‘i", "Trend line"],
  ray: ["Луч", "Nur", "Ray"],
  extended: ["Прямая", "To‘g‘ri chiziq", "Extended line"],
  hline: ["Уровень", "Daraja", "Level"],
  vline: ["Вертикаль", "Vertikal", "Vertical line"],
  channel: ["Канал", "Kanal", "Channel"],
  rect: ["Зона", "Zona", "Zone"],
  fib: ["Фибоначчи", "Fibonachchi", "Fibonacci"],
  xabcd: ["Паттерн XABCD", "XABCD patterni", "XABCD pattern"],
  position: ["Позиция: цель и стоп", "Pozitsiya: maqsad va stop", "Position: target and stop"],
  long: ["Длинная позиция", "Long pozitsiya", "Long position"],
  short: ["Короткая позиция", "Short pozitsiya", "Short position"],
  brush: ["Кисть", "Mo‘yqalam", "Brush"],
  text: ["Заметка", "Izoh", "Note"],
  emoji: ["Эмодзи", "Emoji", "Emoji"],
  ruler: ["Линейка", "Chizg‘ich", "Ruler"],
  magnet: ["Магнит: точки на цены свечи", "Magnit: nuqtalar sham narxiga", "Magnet: points on candle prices"],
  undo: ["Отменить", "Bekor qilish", "Undo"],
  redo: ["Вернуть отменённое", "Qaytarish", "Redo"],
  hide: ["Скрыть рисунки", "Chizmalarni yashirish", "Hide drawings"],
  show: ["Показать рисунки", "Chizmalarni ko‘rsatish", "Show drawings"],
  remove: ["Удалить выбранный рисунок", "Tanlangan chizmani o‘chirish", "Delete the selected drawing"],
  clear: ["Стереть всё", "Hammasini o‘chirish", "Clear all"],
  more: ["Другие инструменты", "Boshqa asboblar", "Other tools"],
  tools: ["Инструменты рисования", "Chizish asboblari", "Drawing tools"],
  open: ["Открыть инструменты рисования", "Chizish asboblarini ochish", "Open the drawing tools"],
  close: ["Закрыть инструменты рисования", "Chizish asboblarini yopish", "Close the drawing tools"],
};

export const toolName = (key, lang) => pick(lang)(...NAMES[key]);

export const drawnWords = (lang) => {
  const t = pick(lang);
  return { target: t("Цель", "Maqsad", "Target"), stop: t("Стоп", "Stop", "Stop"), ratio: t("Прибыль / риск", "Foyda / risk", "Reward / risk") };
};

export const barsText = (count, lang) => pick(lang)(`${count} ${plural(count, "свеча", "свечи", "свечей")}`, `${count} ta sham`, `${count} ${count === 1 ? "candle" : "candles"}`);

/** Why the tools are greyed on Renko and the like. */
export const noDatesNote = (lang) => pick(lang)("На ренко, каги и крестиках-ноликах нет дат — рисунки вернутся на других видах",
  "Renko, kagi va nuqta-shaklda sanalar yo‘q — chizmalar boshqa turlarda qaytadi",
  "Renko, kagi and point & figure have no dates: the drawings return on other types");

const PLACES = [["первую", "birinchi", "first"], ["вторую", "ikkinchi", "second"], ["третью", "uchinchi", "third"],
  ["четвёртую", "to‘rtinchi", "fourth"], ["пятую", "beshinchi", "fifth"]];

// What a tool waits for at its first press.
const BEGIN = {
  trend: ["отметьте две точки", "ikki nuqtani belgilang", "mark two points"],
  ray: ["начало и направление", "boshlanishi va yo‘nalishi", "its start and direction"],
  hline: ["нажмите, где он нужен", "kerakli joyni bosing", "press where you need it"],
  vline: ["нажмите на нужную дату", "kerakli sanani bosing", "press the date"],
  channel: ["две точки линии, третья задаёт ширину", "chiziqning ikki nuqtasi, uchinchisi kengligini belgilaydi", "two points of a line, the third sets the width"],
  fib: ["от начала движения до конца", "harakat boshidan oxirigacha", "from the start of the move to its end"],
  rect: ["два противоположных угла", "ikki qarama-qarshi burchak", "two opposite corners"],
  ruler: ["от точки до точки", "nuqtadan nuqtagacha", "from point to point"],
  brush: ["рисуйте пальцем или мышкой", "barmoq yoki sichqoncha bilan chizing", "draw with a finger or the mouse"],
  text: ["нажмите, где её поставить", "qo‘yiladigan joyni bosing", "press where to put it"],
};

/** What to do next with the tool in hand. */
export function nextStep({ tool, draft }, lang) {
  const t = pick(lang), name = toolName(tool, lang);
  if (!draft.length && BEGIN[tool]) return `${name}: ${t(...BEGIN[tool])}`;
  if (TOOLS[tool].points === 1) return t(`${name}: нажмите на график`, `${name}: grafikni bosing`, `${name}: press the chart`);
  const [ru, uz, en] = PLACES[draft.length];
  return t(`${name}: выберите ${ru} точку`, `${name}: ${uz} nuqtani tanlang`, `${name}: choose the ${en} point`);
}

/** Said by an action with nothing to act on. */
export const stateHint = (key, lang) => pick(lang)(...{ undo: ["Отменять нечего", "Bekor qiladigan narsa yo‘q", "Nothing to undo"],
  redo: ["Возвращать нечего", "Qaytaradigan narsa yo‘q", "Nothing to redo"], clear: ["Рисунков пока нет", "Hozircha chizmalar yo‘q", "No drawings yet"] }[key]);

const COLOR_NAMES = [["Фиолетовый", "Binafsha", "Violet"], ["Жёлтый", "Sariq", "Yellow"], ["Зелёный", "Yashil", "Green"], ["Красный", "Qizil", "Red"], ["Серый", "Kulrang", "Grey"],
  ["Синий", "Ko‘k", "Blue"], ["Розовый", "Pushti", "Pink"], ["Бирюзовый", "Feruza", "Teal"]];
export const colorName = (index, lang) => pick(lang)(...(COLOR_NAMES[index] || [`Цвет ${index + 1}`, `Rang ${index + 1}`, `Colour ${index + 1}`]));

export const stateNote = (state, lang) => {
  const t = pick(lang), { length } = state.items;
  if (state.full) return t(`На графике уже ${DRAWINGS_MAX} рисунков — удалите лишние`, `Grafikda ${DRAWINGS_MAX} ta chizma bor — keraksizini o‘chiring`, `There are ${DRAWINGS_MAX} drawings already: delete some`);
  if (state.cleared) return t("Рисунки стёрты", "Chizmalar o‘chirildi", "Drawings cleared");
  const chosen = state.items.find((item) => item.id === state.selected);
  if (chosen) return toolName(chosen.tool, lang);
  if (!length) return null;
  return state.hidden ? t("Рисунки скрыты", "Chizmalar yashirilgan", "Drawings are hidden")
    : t(`Рисунков на графике: ${length}`, `Grafikdagi chizmalar: ${length}`, `Drawings on the chart: ${length}`);
};
export const actionName = (key, lang) => pick(lang)(...{ edit: ["Изменить", "O‘zgartirish", "Edit"], remove: ["Удалить", "O‘chirish", "Delete"],
  restore: ["Вернуть", "Qaytarish", "Restore"], cancel: ["Отмена", "Bekor", "Cancel"], text: ["Текст заметки", "Izoh matni", "Text of the note"], color: ["Цвет", "Rang", "Colour"] }[key]);
