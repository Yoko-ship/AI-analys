import { useState } from 'react';
import { Dialog, Field, number } from './Widgets.jsx';
import { FORMATS, KINDS, PLATFORMS, goalsFor } from './contentPlanCopy.js';

const DAYS = ['1', '3', '7', '28'];
const FIGURES = [['reach', 'Охват'], ['skip_rate', 'Ушли за 3 секунды, %'], ['watch_seconds', 'Среднее время, с'], ['saves', 'Сохранения'], ['shares', 'Репосты'], ['comments', 'Комментарии'], ['follows', 'Новые подписки']];
// Telegram reports views and forwards only.
const TELEGRAM = { reach: 'Просмотры', shares: 'Пересылки', comments: 'Комментарии', follows: 'Новые подписки' };
const EMPTY = { time: null, topic: '', idea: '', headline: '', kind: 'post', format: null, hook_type: '', hook_text: '', length: null, language: '', goal: null, closing: '', music: '', testing: '', ai_footage: false, paid: false, special: false, data_source: '', landing: '/', link: '', status: 'planned', figures: {} };
const options = values => Object.entries(values).map(([id, label]) => <option key={id} value={id}>{label}</option>);

function encode(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
    reader.readAsDataURL(file);
  });
}

export function ContentPlanImport({ request, busy, error, onClose, onSaved }) {
  const [content, setContent] = useState('');
  const [preview, setPreview] = useState(null);
  const [problem, setProblem] = useState('');
  const [tried, setTried] = useState(false);
  async function choose(event) {
    const file = event.target.files?.[0];
    setPreview(null); setProblem('');
    if (!file) return;
    if (file.size > 2000000) { setProblem('Файл больше 2 МБ. Сохраните план без картинок.'); return; }
    let encoded;
    try { encoded = await encode(file); } catch { setProblem('Браузер не смог прочитать файл. Выберите его ещё раз.'); return; }
    setContent(encoded);
    setTried(true);
    const result = await request('/content-plan/preview', { method: 'POST', refresh: false, body: { content: encoded } });
    if (result) setPreview(result.preview);
  }
  async function save() {
    const result = await request('/content-plan/import', { method: 'POST', refresh: false, body: { content, digest: preview.digest } });
    if (result) onSaved('План сохранён.');
  }
  return <Dialog title="Загрузить план публикаций" onClose={onClose}><div className="mkt-form">
    <p>Сначала покажем, что изменится. Внесённые цифры и ваши правки останутся.</p>
    {(problem || (tried && error)) && <p role="alert">{problem || error}</p>}
    <Field label="Файл плана, .xlsx" type="file" accept=".xlsx" disabled={busy} onChange={choose} />
    {preview && <>
      <ul>
        <li>Строк в плане: {number(preview.rows)}. Публикаций по площадкам: {Object.entries(preview.by_platform).map(([id, count]) => `${PLATFORMS[id]}: ${number(count)}`).join(', ')}</li>
        <li>Новых публикаций: {number(preview.new)}</li>
        <li>Изменится: {number(preview.changed)}, без изменений: {number(preview.unchanged)}</li>
        {preview.missing > 0 && <li>Нет в этом файле: {number(preview.missing)}. Они останутся с пометкой.</li>}
        {preview.ignored_sheets.length > 0 && <li>Листы без публикаций, не загружаются: {preview.ignored_sheets.join(', ')}</li>}
      </ul>
      {preview.skipped.length > 0 && <div><p>Не удалось прочитать строки:</p><ul>{preview.skipped.slice(0, 20).map(row => <li key={`${row.sheet}:${row.row}`}>{row.sheet}, строка {row.row}: «{row.topic}», {row.reason}</li>)}</ul>{preview.skipped.length > 20 && <p>И ещё {preview.skipped.length - 20}.</p>}</div>}
      <button type="button" className="mkt-primary" disabled={busy} onClick={save}>Сохранить план</button>
    </>}
  </div></Dialog>;
}

export function ContentPostForm({ post, today, request, busy, error, onClose, onSaved }) {
  const [value, setValue] = useState(() => post ? post.data : { ...EMPTY, date: today, platform: 'instagram' });
  const [tried, setTried] = useState(false);
  const set = (name, next) => setValue(old => ({ ...old, [name]: next }));
  const text = name => ({ value: value[name] ?? '', onChange: e => set(name, e.target.value) });
  const optional = name => ({ value: value[name] ?? '', onChange: e => set(name, e.target.value || null) });
  const figure = (day, name, next) => setValue(old => ({ ...old, figures: { ...old.figures, [day]: { ...old.figures[day], [name]: next === '' ? null : Number(next) } } }));
  const open = day => new Date(Date.parse(`${value.date}T00:00:00Z`) + Number(day) * 86400000).toISOString().slice(0, 10) <= today;
  const goals = goalsFor(value.platform);
  const move = platform => setValue(old => ({ ...old, platform, goal: old.goal in goalsFor(platform) ? old.goal : null }));
  const fields = value.platform === 'telegram' ? Object.entries(TELEGRAM) : FIGURES;
  const clock = value.time?.slice(0, 5) || '';
  async function submit(event) {
    event.preventDefault();
    setTried(true);
    const data = { ...value, format: value.format ? Number(value.format) : null, length: value.length ? Number(value.length) : null };
    const result = await request(post ? `/content-plan/posts/${post.id}` : '/content-plan/posts', {
      method: post ? 'PUT' : 'POST', refresh: false, body: { data, ...(post ? { expected_version: post.version } : {}) } });
    if (result) onSaved('Пост сохранён.');
  }
  return <Dialog title={post ? post.topic : 'Новый пост'} onClose={onClose}><form className="mkt-form" onSubmit={submit}>
    {post && <><Field label="Ссылка на сайт для этого поста" help="Поставьте её в пост или профиль: по ней считаются переходы." readOnly value={post.link} onFocus={e => e.target.select()} />
      {post.ad_link && <Field label="Ссылка для рекламы" help="Только для платного показа, чтобы он считался отдельно." readOnly value={post.ad_link} onFocus={e => e.target.select()} />}</>}
    <div className="mkt-fields">
      <Field label="Дата" type="date" required {...text('date')} />
      <Field label="Время, Ташкент" type="time" value={clock} onChange={e => set('time', e.target.value || null)} />
      <Field label="Площадка"><select value={value.platform} onChange={e => move(e.target.value)}>{options(PLATFORMS)}</select></Field>
      <Field label="Вид"><select {...text('kind')}>{options(KINDS)}</select></Field>
      <Field label="Состояние"><select {...text('status')}><option value="planned">В плане</option><option value="published">Опубликован</option><option value="cancelled">Отменён</option></select></Field>
      <Field label="Цель" help={value.platform === 'telegram' ? 'Telegram не показывает сохранения и досмотр, поэтому таких целей здесь нет.' : undefined}><select {...optional('goal')}><option value="">Не выбрана</option>{options(goals)}</select></Field>
    </div>
    <Field label="Тема" required maxLength="300" {...text('topic')} />
    <Field label="Ссылка на вышедший пост" type="url" placeholder="https://" maxLength="500" {...text('link')} />
    {DAYS.map(day => <fieldset key={day}><legend>Цифры за день {day}</legend>{!open(day) && <p className="mkt-muted">Этот день ещё не наступил.</p>}
      <div className="mkt-plan-figures">{fields.map(([name, label]) => <Field key={name} label={label} type="number" min="0" max={name === 'skip_rate' ? 100 : undefined} step={['skip_rate', 'watch_seconds'].includes(name) ? 'any' : '1'} disabled={!open(day)} value={value.figures[day]?.[name] ?? ''} onChange={e => figure(day, name, e.target.value)} />)}</div></fieldset>)}
    <details><summary>Признаки поста</summary><div className="mkt-form">
      <div className="mkt-fields">
        <Field label="Формат видео"><select {...optional('format')}><option value="">Не выбран</option>{FORMATS.map((name, n) => <option key={name} value={n + 1}>{n + 1}. {name}</option>)}</select></Field>
        <Field label={value.kind === 'carousel' ? 'Число слайдов' : 'Длина, секунд'} type="number" min="1" {...optional('length')} />
        <Field label="Язык"><select {...text('language')}><option value="">Не указан</option><option value="uz">Узбекский</option><option value="ru">Русский</option><option value="uz_ru">Узбекский и русский</option></select></Field>
        <Field label="Тип крючка" placeholder="вопрос, цифра, ошибка" maxLength="60" {...text('hook_type')} />
      </div>
      <Field label="Текст крючка" maxLength="300" {...text('hook_text')} />
      <Field label="Главная мысль"><textarea maxLength="1000" {...text('idea')} /></Field>
      <Field label="Заголовок на узбекском" maxLength="300" {...text('headline')} />
      <Field label="Просьба в конце" maxLength="300" {...text('closing')} />
      <Field label="Что проверяем" maxLength="500" {...text('testing')} />
      <Field label="Музыка" maxLength="200" {...text('music')} />
      <Field label="Источник цифр" maxLength="500" {...text('data_source')} />
      <Field label="Страница сайта для ссылки" help="Например, /company/HMKB" pattern="/.*" maxLength="300" required {...text('landing')} />
      <div className="mkt-checks">{[['paid', 'Идёт с рекламой, в норму не входит'], ['special', 'Особый день: громкая новость или праздник'], ['ai_footage', 'Есть кадры от ИИ']].map(([name, label]) => <label key={name}><input type="checkbox" checked={value[name]} onChange={e => set(name, e.target.checked)} />{label}</label>)}</div>
    </div></details>
    {tried && error && <p role="alert">{error}</p>}
    <button className="mkt-primary" disabled={busy}>Сохранить пост</button>
  </form></Dialog>;
}
