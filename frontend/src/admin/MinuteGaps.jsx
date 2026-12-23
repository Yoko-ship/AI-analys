import { fmtInt } from "./adminModel.js";
import { Skeleton } from "./AdminWidgets.jsx";
import { useMinuteGaps } from "./useMinuteGaps.js";
import { dottedDay } from "../lib/barText.js";
import "./minuteGaps.css";

function Tickers({ list, t }) {
  if (list.length <= 12) return <p className="minute-gap-tickers">{list.join(", ")}</p>;
  return <details className="minute-gap-tickers">
      <summary>{list.slice(0, 12).join(", ")} <span>{t("ещё", "yana", "and")} {fmtInt(list.length - 12)}{t("", " ta", " more")}</span></summary>
      <p>{list.slice(12).join(", ")}</p>
    </details>;
}

/** Which days, and for which securities, the minute candles were not saved. */
export function MinuteGaps({ apiFetch, t }) {
  const { data, error, offset, setOffset, retry } = useMinuteGaps(apiFetch);
  const items = data?.items || [];
  const until = offset + items.length;
  return <section className="minute-gaps" aria-labelledby="minute-gaps-title">
      <h3 id="minute-gaps-title">{t("Минуты не сохранены", "Daqiqalar saqlanmagan", "Minutes not saved")}</h3>
      <p className="muted">{t("Дни и бумаги, по которым сделки были, а минутных свечей нет.", "Bitimlar bo‘lgan, lekin daqiqalik shamlari yo‘q kunlar va qog‘ozlar.", "Days and securities that traded but have no minute candles.")}</p>
      <div className="panel">
        {error ? <div className="admin-error" role="alert">{t("Не удалось загрузить список.", "Ro‘yxatni yuklab bo‘lmadi.", "Failed to load the list.")}{" "}
            <button type="button" className="admin-btn" onClick={retry}>{t("Повторить", "Qayta urinish", "Try again")}</button></div>
          : !data ? <Skeleton rows={3} />
          : !items.length ? <p className="admin-empty">{t("Пропусков нет: минуты сохранены за все дни.", "Bo‘shliq yo‘q: barcha kunlarning daqiqalari saqlangan.", "No gaps: minutes are saved for every day.")}</p>
          : <ul className="minute-gap-list">{items.map((item) => <li key={item.date}>
              <time dateTime={item.date}>{dottedDay(item.date)}</time>
              <div>
                {item.tickers.length > 0 && <Tickers list={item.tickers} t={t} />}
                {item.unconfirmed.length > 0 && <div className="minute-gap-unsure">
                    <span>{t("Возможно, только договорные сделки:", "Ehtimol, faqat kelishilgan bitimlar:", "Possibly negotiated deals only:")}</span>
                    <Tickers list={item.unconfirmed} t={t} />
                  </div>}
              </div>
            </li>)}</ul>}
        {data && data.days > data.limit && <div className="minute-gap-pages">
            <button type="button" className="admin-btn" disabled={!offset} onClick={() => setOffset(Math.max(0, offset - data.limit))}>{t("Новее", "Yangiroq", "Newer")}</button>
            <span>{offset + 1}–{until} {t("из", "/", "of")} {fmtInt(data.days)}</span>
            <button type="button" className="admin-btn" disabled={until >= data.days} onClick={() => setOffset(offset + data.limit)}>{t("Старее", "Eskiroq", "Older")}</button>
          </div>}
      </div>
    </section>;
}
