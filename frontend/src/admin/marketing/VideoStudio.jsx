import { useEffect, useState } from 'react';
import { Dialog, Field, Panel } from './Widgets.jsx';

const labels = { queued_script: 'Сценарий в очереди', writing_script: 'Агент пишет сценарий', queued_render: 'Ожидает видеоворкер на ПК',
  rendering: 'Создание видео', complete: 'Готово к скачиванию', error: 'Нужна повторная попытка', cancelled: 'Отменён' };
const stages = { narration: 'Озвучка Qwen', capturing: 'Запись сайта', encoding: 'Монтаж и субтитры', uploading: 'Загрузка MP4' };
const videoSteps = [['script', 'Сценарий'], ['narration', 'Озвучка'], ['capturing', 'Запись сайта'], ['encoding', 'Монтаж'], ['uploading', 'Загрузка']];

function VideoProgress({ item, active, message }) {
  let completed = 0;
  if (item.status === 'complete') completed = videoSteps.length;
  else if (item.status === 'queued_render') completed = 1;
  else if (['rendering', 'error', 'cancelled'].includes(item.status)) {
    const stage = videoSteps.findIndex(([key]) => key === item.stage);
    completed = stage >= 0 ? stage : item.storyboard ? 1 : 0;
  }
  const paused = ['error', 'cancelled'].includes(item.status);
  return <div className="mkt-video-progress" data-paused={paused}>
    <div className="mkt-row mkt-between mkt-muted"><span>Выполнено этапов</span><span>{completed} из {videoSteps.length}</span></div>
    <progress max={videoSteps.length} value={completed} aria-label="Прогресс создания видео"
      aria-valuetext={`${completed} из ${videoSteps.length} этапов завершено. ${message}`} />
    <ol className="mkt-video-steps" aria-label="Этапы создания видео">
      {videoSteps.map(([key, label], index) => <li key={key} aria-current={active && index === completed ? 'step' : undefined}>
        <span className="mkt-video-step-mark" aria-hidden="true">{index < completed ? '✓' : index + 1}</span>{label}
      </li>)}
    </ol>
  </div>;
}

function VideoProject({ item, busy, request, readFile, downloadFile }) {
  const [preview, setPreview] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [deleting, setDeleting] = useState(false);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);
  const file = `/videos/${item.id}/file`;
  async function showPreview() {
    setLoading(true); setError('');
    try { setPreview(URL.createObjectURL(await readFile(file))); }
    catch (e) { setError(e.message); }
    finally { setLoading(false); }
  }
  async function remove() {
    setError('');
    const result = await request(`/videos/${item.id}`, { method: 'DELETE', body: { expected_version: item.version }, message: 'Видео удалено' });
    if (result) setDeleting(false);
    else setError('Не удалось удалить видео. Обновите страницу и повторите попытку.');
  }
  const active = ['queued_script', 'writing_script', 'queued_render', 'rendering'].includes(item.status);
  const message = item.status === 'rendering' ? stages[item.stage] || labels.rendering : labels[item.status];
  return <article className="mkt-panel mkt-video-project">
    <div className="mkt-row mkt-between"><h3>{item.storyboard?.title || item.brief}</h3><span className="mkt-status" role="status">{message}</span></div>
    {item.storyboard && <p className="mkt-muted">{item.brief}</p>}
    <VideoProgress item={item} active={active} message={message} />
    {item.reason && <p className="mkt-error">{item.reason}</p>}
    {item.storyboard && <details><summary>Сценарий · {item.storyboard.scenes.length} сцены</summary><ol className="mkt-video-scenes">
      {item.storyboard.scenes.map((scene, i) => <li key={i}><strong>{scene.headline}</strong><p>{scene.narration}</p></li>)}
    </ol></details>}
    {preview && <video className="mkt-video-preview" src={preview} controls preload="metadata" aria-label={item.storyboard?.title} />}
    {error && <p role="alert">{error}</p>}
    {item.status === 'complete' && item.expires_at && <p className="mkt-muted">Автоудаление: <time dateTime={item.expires_at}>{new Date(item.expires_at).toLocaleString('ru-RU', { timeZone: 'Asia/Tashkent', dateStyle: 'medium', timeStyle: 'short' })}</time> · Ташкент</p>}
    <div className="mkt-actions">
      {item.status === 'complete' && <><button disabled={busy} onClick={() => downloadFile(file, `${item.id}.mp4`)}>Скачать MP4</button>
        {!preview && <button disabled={loading} onClick={showPreview}>{loading ? 'Загрузка…' : 'Посмотреть видео'}</button>}
        <button disabled={busy} onClick={() => { setError(''); setDeleting(true); }}>Удалить видео</button>
        <span className="mkt-muted">1080 × 1920 · 30 кадров/с · с озвучкой</span></>}
      {active && <button disabled={busy} onClick={() => request(`/videos/${item.id}/cancel`, { method: 'POST', body: { expected_version: item.version }, message: 'Видеопроект отменён' })}>Отменить</button>}
      {['error', 'cancelled'].includes(item.status) && <button disabled={busy} onClick={() => request(`/videos/${item.id}/retry`, { method: 'POST', body: { expected_version: item.version }, message: 'Видеопроект возвращён в очередь' })}>Повторить</button>}
    </div>
    {deleting && <Dialog title="Удалить видео?" onClose={() => { if (!busy) setDeleting(false); }}>
      <p>MP4 будет удалён с сервера, а видео исчезнет из списка. Скачанная копия на вашем устройстве сохранится.</p>
      {error && <p role="alert">{error}</p>}
      <div className="mkt-actions"><button disabled={busy} onClick={() => setDeleting(false)}>Оставить видео</button><button disabled={busy} onClick={remove}>Удалить MP4</button></div>
    </Dialog>}
  </article>;
}

export function VideoStudio(props) {
  const { data, busy, request } = props;
  const [brief, setBrief] = useState('');
  async function create(event) {
    event.preventDefault();
    const result = await request('/videos', { method: 'POST', body: { brief }, message: 'Видеопроект создан' });
    if (result) setBrief('');
  }
  return <div className="mkt-stack">
    <Panel title="От идеи до ролика" labelled>
      <p>Монитор, зелёный свет, кадры сайта и голос по референсу. Агент готовит PR-ролик о UZStock с субтитрами. Готовый MP4 можно использовать на разных площадках.</p>
      <form onSubmit={create} className="mkt-stack">
        <Field label="О чём ролик?" help="Например: покажи, как найти новости на UZStock, и пригласи зрителя на сайт.">
          <textarea required minLength={10} maxLength={2000} rows={3} value={brief} onChange={event => setBrief(event.target.value)} />
        </Field>
        <div className="mkt-row mkt-between"><button disabled={busy || brief.trim().length < 10}>Создать видео</button><span className="mkt-muted">Вертикальный формат · русский язык</span></div>
      </form>
    </Panel>
    <aside className="mkt-callout" aria-label="Видеоворкер">
      <strong>{data.video_worker?.online ? 'Видеоворкер на ПК подключён' : 'Видеоворкер на ПК не в сети'}</strong>
      <p>Рендеринг выполняется на вашем ПК. {data.video_worker?.online ? 'Оставьте его включённым до завершения озвучки и монтажа.' : 'Сценарий создаётся на сервере и ждёт подключения ПК.'} Сервер принимает и проверяет готовый MP4. Создание видео не публикует его в соцсетях.</p>
      <p>Готовые видео автоматически удаляются с сервера через 48 часов после создания. Скачайте нужные ролики до этого срока.</p>
    </aside>
    {(data.video_projects || []).map(item => <VideoProject key={item.id} {...props} item={item} />)}
    {!data.video_projects?.length && <p className="mkt-muted">Здесь появятся сценарии и готовые видео.</p>}
  </div>;
}
