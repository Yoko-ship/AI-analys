import { useState } from "react";
import "./newsRegions.css";
import { fmtStamp } from "./adminModel.js";
import { Skeleton } from "./AdminWidgets.jsx";
import { useNewsRegions } from "./useNewsRegions.js";
import { REGION_CODES, REGION_NAMES } from "../features/news/index.js";

function RegionStory({ item, language, t, busy, onSave }) {
  const names = REGION_NAMES[language] || REGION_NAMES.ru;
  const [draft, setDraft] = useState(null);
  const country = t("Вся страна", "Butun mamlakat", "Whole country");
  const who = {
    editor: t("Исправил редактор", "Muharrir tuzatgan", "Corrected by an editor"),
    ai: t("Решил ИИ", "SI aniqlagan", "Decided by AI"),
    rules: t("По названию места", "Joy nomi bo‘yicha", "From the place name"),
  }[item.decided_by];
  const toggle = code => setDraft(list => list.includes(code) ? list.filter(one => one !== code) : [...list, code].sort());
  const same = draft && [...item.regions].sort().join() === draft.join();
  const title = item.lang !== language && item[`title_${language}`] || item.title;
  return <li className="news-region-item">
      <div className="news-region-story">
        <a href={item.url} target="_blank" rel="noopener noreferrer">{title}</a>
        <p className="admin-sub">{item.source} · {fmtStamp(item.published_at)}</p>
      </div>
      <p className="news-region-now">
        <b>{item.regions.length ? item.regions.map(code => names[code]).join(", ") : country}</b>
        <span className="admin-pill"><span className={`admin-dot ${item.review ? "warn" : item.decided_by === "editor" ? "ok" : ""}`} />{who}</span>
      </p>
      {draft ? <div className="news-region-edit">
          <div className="news-region-choice" role="group" aria-label={t("Регионы", "Hududlar", "Regions")}>
            <button type="button" aria-pressed={!draft.length} onClick={() => setDraft([])}>{country}</button>
            {REGION_CODES.map(code => <button key={code} type="button" aria-pressed={draft.includes(code)} onClick={() => toggle(code)}>{names[code]}</button>)}
          </div>
          <div className="news-region-actions">
            <button type="button" className="admin-btn accent" disabled={busy || same} onClick={async () => { if (await onSave(item.id, draft)) setDraft(null); }}>{t("Сохранить", "Saqlash", "Save")}</button>
            <button type="button" className="admin-btn" onClick={() => setDraft(null)}>{t("Отмена", "Bekor qilish", "Cancel")}</button>
          </div>
        </div>
        : <div className="news-region-actions">
          <button type="button" className="admin-btn" disabled={busy} onClick={() => setDraft([...item.regions].sort())}>{t("Изменить", "O‘zgartirish", "Change")}</button>
          {item.review && <button type="button" className="admin-btn" disabled={busy} onClick={() => onSave(item.id, item.regions)}>{t("Всё верно", "To‘g‘ri", "It is right")}</button>}
          {item.decided_by === "editor" && <button type="button" className="admin-btn" disabled={busy} onClick={() => onSave(item.id, null)}>{t("Вернуть автоматическое", "Avtomatikka qaytarish", "Back to automatic")}</button>}
        </div>}
    </li>;
}

export function NewsRegionsSection({ apiFetch, language, t }) {
  const { items, query, search, error, saving, save } = useNewsRegions(apiFetch);
  const label = t("Найти новость по заголовку", "Sarlavha bo‘yicha topish", "Find a story by its headline");
  return <div className="admin-section">
      <section className="panel">
        <div className="admin-panel-head"><div>
          <h2>{t("Регионы новостей", "Yangiliklar hududi", "News regions")}</h2>
          <p className="admin-muted">{query ? t("Новости за 90 дней с этими словами в заголовке.", "Sarlavhasida shu so‘zlar bor 90 kunlik yangiliklar.", "Stories of the last 90 days with these words in the headline.")
            : t("ИИ назвал регион, которого нет в тексте новости. Проверьте и поправьте.", "SI matnda yo‘q hududni ko‘rsatgan. Tekshiring va tuzating.", "AI named a region the text does not mention. Check it and correct it.")}</p>
        </div></div>
        <form className="news-region-search" role="search" onSubmit={event => { event.preventDefault(); search(new FormData(event.currentTarget).get("q").trim()); }}>
          <input type="search" name="q" maxLength={200} aria-label={label} placeholder={label} />
          <button type="submit" className="admin-btn">{t("Найти", "Topish", "Search")}</button>
        </form>
        {error && <div className="admin-error" role="alert">{error}</div>}
        {!items ? <Skeleton rows={3} /> : items.length ? <ul className="news-region-list">{items.map(item =>
            <RegionStory key={item.id} item={item} language={language} t={t} busy={saving === item.id} onSave={save} />)}</ul>
          : !error && <p className="admin-empty">{query ? t("Таких новостей нет.", "Bunday yangiliklar yo‘q.", "No such stories.") : t("Проверять нечего. Любую новость можно найти по заголовку.", "Tekshiradigan narsa yo‘q. Istalgan yangilikni sarlavhasi bo‘yicha topish mumkin.", "Nothing to check. Any story can be found by its headline.")}</p>}
      </section>
    </div>;
}
