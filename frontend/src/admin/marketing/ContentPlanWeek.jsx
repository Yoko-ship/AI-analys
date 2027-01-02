import { useCallback, useEffect, useState } from 'react';
import { Dialog, Field, Panel, date } from './Widgets.jsx';
import { PLATFORMS } from './contentPlanCopy.js';

const ROWS = [['visits', 'Посещения сайта'], ['dau', 'DAU, среднее за день'], ...Object.entries(PLATFORMS).map(([id, name]) => [id, `Подписчики ${name}`])];
const SOURCES = { ads: 'реклама', telegram: 'Telegram', instagram: 'Instagram', facebook: 'Facebook', social: 'другие соцсети', search: 'поиск', direct: 'прямые заходы', referral: 'другие сайты', email: 'почта', campaign: 'другие метки' };
const shown = value => value == null ? 'нет данных' : Number(value).toLocaleString('ru-RU');
const shift = (day, days) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);

function Numbers({ title, note, fields, values, save, busy, error, onClose }) {
  const [form, setForm] = useState(() => Object.fromEntries(fields.map(([id]) => [id, values[id] ?? ''])));
  const [tried, setTried] = useState(false);
  return <Dialog title={title} onClose={onClose}><form className="mkt-form" onSubmit={e => { e.preventDefault(); setTried(true); save(Object.fromEntries(fields.map(([id]) => [id, form[id] === '' ? null : Number(form[id])]))); }}>
    <p>{note}</p>{tried && error && <p role="alert">{error}</p>}
    <div className="mkt-fields">{fields.map(([id, label]) => <Field key={id} label={label} type="number" min="0" step="1" value={form[id]} onChange={e => setForm(old => ({ ...old, [id]: e.target.value }))} />)}</div>
    <button className="mkt-primary" disabled={busy}>Сохранить</button>
  </form></Dialog>;
}

export function ContentPlanWeek({ request, busy, error }) {
  const [week, setWeek] = useState(null);
  const [dialog, setDialog] = useState('');
  const load = useCallback(async start => {
    const result = await request(`/content-plan/week${start ? `?start=${start}` : ''}`);
    if (result) setWeek(result.week);
  }, [request]);
  useEffect(() => { load(); }, [load]);
  async function save(path, data, version) {
    const result = await request(path, { method: 'PUT', refresh: false, body: { data, expected_version: version } });
    if (result) { setDialog(''); await load(week.starts_on); }
  }
  const values = field => Object.fromEntries(Object.entries(week.figures).map(([id, row]) => [id, row[field]]));
  const sources = Object.entries(week?.sources || {}).sort((a, b) => b[1] - a[1]);
  return <Panel labelled title="Три главные цифры" action={week && <div className="mkt-actions">
    <button type="button" aria-label="Предыдущая неделя" disabled={busy} onClick={() => load(shift(week.starts_on, -7))}>←</button>
    <span>{date(week.starts_on)} — {date(week.ends_on)}</span>
    <button type="button" aria-label="Следующая неделя" disabled={busy || week.starts_on >= week.latest} onClick={() => load(shift(week.starts_on, 7))}>→</button></div>}>
    {!week && <p>{busy ? 'Загрузка недели…' : 'Неделя не загрузилась.'} {!busy && <button type="button" onClick={() => load()}>Повторить</button>}</p>}
    {week && <>
      <div className="mkt-table-wrap"><table className="mkt-week-table">
        <thead><tr><th scope="col">Показатель</th><th scope="col">Неделя</th><th scope="col">Прошлая</th><th scope="col">План</th></tr></thead>
        <tbody>{ROWS.map(([id, label]) => { const row = week.figures[id]; return <tr key={id}><th scope="row">{label}</th><td><strong>{shown(row.value)}</strong></td><td>{shown(row.previous)}</td><td>{row.target == null ? 'план не задан' : shown(row.target)}</td></tr>; })}</tbody>
      </table></div>
      {sources.length > 0 && <p>Откуда пришли: {sources.map(([id, count]) => `${SOURCES[id] || id} ${shown(count)}`).join(', ')}. По ссылкам из плана: {shown(week.from_posts)}.</p>}
      {week.days > 0 && week.days < 7 && <p className="mkt-muted">Счётчик записал {week.days} из 7 дней, среднее посчитано по ним.</p>}
      <p className="mkt-muted">Посещения и DAU считает сам сайт, без команды. Подписчиков трёх площадок не складываем: это может быть один человек.</p>
      <div className="mkt-actions"><button type="button" onClick={() => setDialog('people')}>Внести подписчиков</button><button type="button" onClick={() => setDialog('targets')}>План на месяц</button></div>
      {dialog === 'people' && <Numbers title="Подписчики на конец недели" note={`Сколько подписчиков было ${date(week.ends_on)}. Пустое поле значит «нет данных».`} fields={Object.entries(PLATFORMS)} values={values('value')} busy={busy} error={error}
        onClose={() => setDialog('')} save={data => save(`/content-plan/week/${week.starts_on}`, data, week.subscribers_version)} />}
      {dialog === 'targets' && <Numbers title={`План на месяц ${week.month.slice(5)}.${week.month.slice(0, 4)}`} note="Действует для недель, которые начались в этом месяце. Пустое поле значит «план не задан»."
        fields={[['visits', 'Посещения сайта за неделю'], ['dau', 'DAU, среднее за день'], ...Object.entries(PLATFORMS).map(([id, name]) => [id, `Подписчики ${name}, всего`])]} values={values('target')} busy={busy} error={error}
        onClose={() => setDialog('')} save={data => save(`/content-plan/targets/${week.month}`, data, week.targets_version)} />}
    </>}
  </Panel>;
}
