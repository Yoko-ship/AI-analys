import { useCallback, useEffect, useState } from 'react';
import { Dialog, Field, Panel, date, number } from './Widgets.jsx';
import { ContentPlanImport, ContentPostForm } from './ContentPlanForm.jsx';
import { ContentPlanWeek } from './ContentPlanWeek.jsx';
import { KINDS, PLATFORMS, reasonOf, verdicts } from './contentPlanCopy.js';

const monthName = value => new Date(`${value}-15T00:00:00Z`).toLocaleDateString('ru-RU', { month: 'long', year: 'numeric', timeZone: 'UTC' });

function Verdict({ value }) {
  if (!value) return '—';
  return <><span className={`mkt-verdict mkt-verdict-${value.code}`}>{verdicts[value.code]}</span><small>{reasonOf(value)}</small></>;
}

/** The dated plan and what each post brought. Nothing on this screen publishes. */
export function ContentPlanSection({ busy, error, request }) {
  const [plan, setPlan] = useState(null);
  const [month, setMonth] = useState(null);
  const [platform, setPlatform] = useState('');
  const [dialog, setDialog] = useState(null);
  const [done, setDone] = useState('');
  const load = useCallback(async () => {
    const result = await request('/content-plan');
    if (result) setPlan(result);
  }, [request]);
  useEffect(() => { load(); }, [load]);

  const posts = plan?.posts || [];
  const months = [...new Set(posts.map(post => post.date.slice(0, 7)))];
  const current = plan?.today.slice(0, 7);
  // Opens on this month; a plan that starts later opens on its first month.
  const shown = month ?? (months.includes(current) ? current : months.find(value => value > current) || '');
  const visible = posts.filter(post => (!shown || post.date.startsWith(shown)) && (!platform || post.platform === platform));

  async function saved(message) {
    setDialog(null);
    await load();
    setDone(message);
  }
  async function copy(link) {
    setDone('');
    try {
      await navigator.clipboard.writeText(link);
      setDone('Ссылка скопирована.');
    } catch { setDialog({ kind: 'link', link }); }
  }
  return <div className="mkt-stack mkt-content-plan">
    <ContentPlanWeek request={request} busy={busy} error={error} />
    <Panel labelled title="План публикаций" action={<div className="mkt-actions">
      <button type="button" className="mkt-primary" onClick={() => setDialog({ kind: 'import' })}>Загрузить план</button>
      <button type="button" disabled={!plan} onClick={() => setDialog({ kind: 'post', post: null })}>Добавить пост</button></div>}>
      <p className="mkt-muted">План и цифры для учёта. Публикация и ваше «да» остаются в разделе «Контент и очередь».</p>
      <div role="status" className={done ? 'mkt-notice' : undefined}>{done}</div>
      {!plan && <p>{busy ? 'Загрузка плана…' : 'План не загрузился.'} {!busy && <button type="button" onClick={load}>Повторить</button>}</p>}
      {plan && !posts.length && <p>Плана пока нет. Загрузите таблицу Excel со столбцами Дата, День, Площадка, Формат, Тема.</p>}
      {posts.length > 0 && <>
        <div className="mkt-row">
          <label className="mkt-filter">Месяц<select value={shown} onChange={e => setMonth(e.target.value)}><option value="">Все месяцы</option>{months.map(value => <option key={value} value={value}>{monthName(value)}</option>)}</select></label>
          <label className="mkt-filter">Площадка<select value={platform} onChange={e => setPlatform(e.target.value)}><option value="">Все площадки</option>{Object.entries(PLATFORMS).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
          <span className="mkt-muted">Публикаций: {number(visible.length)}</span>
        </div>
        <div className="mkt-table-wrap"><table className="mkt-plan-table">
          <thead><tr><th scope="col">Дата</th><th scope="col">Пост</th><th scope="col">Переходы на сайт</th><th scope="col">Охват, 7-й день</th><th scope="col">Итог</th><th scope="col">Действия</th></tr></thead>
          <tbody>{visible.map(post => <tr key={post.id}>
            <td data-label="Дата">{date(post.date)}{post.time && <small>{post.time.slice(0, 5)}</small>}</td>
            <th scope="row">{post.topic}<small>{PLATFORMS[post.platform]} · {KINDS[post.kind]}{post.format ? ` · формат ${post.format}` : ''}{post.paid ? ' · с рекламой' : ''}{post.status === 'cancelled' ? ' · отменён' : post.status === 'published' ? ' · вышел' : ''}</small>{post.missing_from_file && <small className="mkt-plan-missing">Нет в последнем файле плана</small>}</th>
            <td data-label="Переходы на сайт">{post.visits ? number(post.visits.total) : 'нет данных'}</td>
            <td data-label={post.platform === 'telegram' ? 'Просмотры, 7-й день' : 'Охват, 7-й день'}>{post.figures['7']?.reach == null ? 'нет данных' : number(post.figures['7'].reach)}</td>
            <td data-label="Итог"><Verdict value={post.verdict} /></td>
            <td><div className="mkt-actions"><button type="button" aria-label={`Открыть: ${post.topic}, ${PLATFORMS[post.platform]}`} onClick={() => setDialog({ kind: 'post', post })}>Открыть</button>
              <button type="button" aria-label={`Скопировать ссылку: ${post.topic}, ${PLATFORMS[post.platform]}`} onClick={() => copy(post.link)}>Ссылка</button></div></td>
          </tr>)}</tbody>
        </table></div>
        {!visible.length && <p>По этому фильтру публикаций нет.</p>}
        <details><summary>Как считается итог</summary>
          <p>Пост сравнивается с серединой последних 10 обычных постов того же вида на той же площадке. Лучше на 30% и больше: удача. Хуже на 30% и больше: слабый. Реклама и особые дни в норму не входят.</p>
          <p>«Рано» стоит до 7-го дня, при охвате меньше 300, первые четыре недели и пока похожих постов меньше пяти. Пустая цифра значит «нет данных», а не ноль.</p>
        </details>
      </>}
    </Panel>
    {dialog?.kind === 'import' && <ContentPlanImport request={request} busy={busy} error={error} onClose={() => setDialog(null)} onSaved={saved} />}
    {dialog?.kind === 'post' && <ContentPostForm post={dialog.post} today={plan.today} request={request} busy={busy} error={error} onClose={() => setDialog(null)} onSaved={saved} />}
    {dialog?.kind === 'link' && <Dialog title="Ссылка на сайт" onClose={() => setDialog(null)}><p>Браузер не дал скопировать. Выделите ссылку и скопируйте её сами.</p><Field label="Ссылка для поста" readOnly value={dialog.link} onFocus={e => e.target.select()} /></Dialog>}
  </div>;
}
