import { useEffect, useMemo, useState } from "react";
import { compact as fmtCompact, num as fmtNumber, pct as fmtPct, price as fmtPrice } from "../../lib/format.js";
import { marketTone } from "../../lib/marketData.js";
import "./otcBoard.css";

// Off-listing («Вне листинга», exchange market SMS) sessions — administrators
// only while the section is reviewed. A board of its own: these securities are
// not listed, so they never share the listed board's rows, sort or totals.
const COLUMNS = [
  { key: "ticker", ru: "Бумага", uz: "Qog'oz", en: "Security", text: true },
  { key: "name", ru: "Эмитент", uz: "Emitent", en: "Issuer", text: true },
  { key: "close_price", ru: "Цена", uz: "Narx", en: "Price" },
  { key: "change_percent", ru: "Изм.", uz: "O'zg.", en: "Chg." },
  { key: "high_price", ru: "Макс.", uz: "Maks.", en: "High" },
  { key: "low_price", ru: "Мин.", uz: "Min.", en: "Low" },
  { key: "quantity", ru: "Кол-во", uz: "Soni", en: "Qty" },
  { key: "turnover", ru: "Оборот", uz: "Aylanma", en: "Turnover" },
  { key: "trade_count", ru: "Сделок", uz: "Bitimlar", en: "Trades" },
  { key: "last_trade_time", ru: "Посл. сделка", uz: "Oxirgi bitim", en: "Last trade", text: true },
];

const fmtDay = (day) => (day && day.length === 8 ? `${day.slice(6, 8)}.${day.slice(4, 6)}.${day.slice(0, 4)}` : "—");

export function OtcBoard({ lang, apiFetch }) {
  const t = (ru, uz, en) => (lang === "en" ? en : lang === "uz" ? uz : ru);
  const [day, setDay] = useState("");
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState({ key: "turnover", dir: -1 });

  useEffect(() => {
    let live = true;
    setLoading(true);
    setError("");
    apiFetch(`/api/market/otc${day ? `?date=${day}` : ""}`)
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.detail || `HTTP ${res.status}`);
        return body;
      })
      .then((body) => { if (live) setData(body); })
      .catch((e) => { if (live) setError(e.message || String(e)); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [apiFetch, day]);

  const rows = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const list = (data?.rows || []).filter((r) => !needle
      || [r.ticker, r.isin, r.name].some((v) => String(v || "").toLowerCase().includes(needle)));
    const col = COLUMNS.find((c) => c.key === sort.key);
    return [...list].sort((a, b) => {
      const x = a[sort.key], y = b[sort.key];
      if (x == null && y == null) return 0;
      if (x == null) return 1;
      if (y == null) return -1;
      return (col?.text ? String(x).localeCompare(String(y)) : x - y) * sort.dir;
    });
  }, [data, query, sort]);

  const total = useMemo(() => (data?.rows || []).reduce((s, r) => s + (r.turnover || 0), 0), [data]);

  const onSort = (key) => setSort((s) => (s.key === key ? { key, dir: -s.dir } : { key, dir: COLUMNS.find((c) => c.key === key)?.text ? 1 : -1 }));

  return <div className="otc-board" data-testid="otc-board">
    <div className="bondsec-toolbar otc-toolbar">
      <select aria-label={t("Сессия", "Sessiya", "Session")} value={day || data?.trade_date || ""} onChange={(e) => setDay(e.target.value)}>
        {(data?.sessions || []).map((d) => <option key={d} value={d}>{fmtDay(d)}</option>)}
      </select>
      <input type="search" value={query} onChange={(e) => setQuery(e.target.value)}
        placeholder={t("Тикер, ISIN или эмитент", "Tiker, ISIN yoki emitent", "Ticker, ISIN or issuer")} />
      <span className="muted">
        {t("Бумаг", "Qog'ozlar", "Securities")}: {rows.length}/{data?.rows?.length || 0}
        {" · "}{t("Оборот", "Aylanma", "Turnover")}: {fmtCompact(total, lang)}
      </span>
    </div>
    <p className="muted otc-note">
      {t("Внебиржевой рынок (вне листинга, SMS) Ташкентской фондовой биржи. Источник: openinfo.uz. Изменение — к предыдущей сделке, как его публикует биржа; для дней, восстановленных из сделок, — к предыдущей сохранённой сессии.",
        "Toshkent fond birjasining listingdan tashqari bozori (SMS). Manba: openinfo.uz. O'zgarish — birja e'lon qilganidek; bitimlardan tiklangan kunlar uchun — oldingi saqlangan sessiyaga nisbatan.",
        "Tashkent Stock Exchange off-listing market (SMS). Source: openinfo.uz. Change is as the exchange publishes it; for days rebuilt from trades, against the previous stored session.")}
    </p>
    {error ? <div className="empty-state" role="alert">{t("Не удалось загрузить данные", "Ma'lumotlarni yuklab bo'lmadi", "Could not load data")}: {error}</div>
      : loading && !data ? <div className="empty-state">{t("Загрузка…", "Yuklanmoqda…", "Loading…")}</div>
      : !data?.rows?.length ? <div className="empty-state">{t("Сессий вне листинга пока нет", "Listingdan tashqari sessiyalar hali yo'q", "No off-listing sessions yet")}</div>
      : <div className="market-table-scroll">
        <table className="market-table otc-table">
          <thead><tr>
            {COLUMNS.map((c) => <th key={c.key} className={c.text ? "" : "num"} aria-sort={sort.key === c.key ? (sort.dir > 0 ? "ascending" : "descending") : "none"}>
              <button type="button" className="th-sort" onClick={() => onSort(c.key)}>
                {t(c.ru, c.uz, c.en)}{sort.key === c.key ? (sort.dir > 0 ? " ▲" : " ▼") : ""}
              </button>
            </th>)}
          </tr></thead>
          <tbody>
            {rows.map((r) => <tr key={r.isin}>
              <td><strong>{r.ticker || r.isin}</strong>{r.ticker && <div className="muted otc-isin">{r.isin}</div>}</td>
              <td className="otc-name" title={r.name || ""}>{r.name || "—"}</td>
              <td className="num">{fmtPrice(r.close_price, lang)}</td>
              <td className={`num tone-${marketTone(r.change_percent)}`}
                title={r.prev_close != null ? `${t("Предыдущая", "Oldingi", "Previous")}: ${fmtPrice(r.prev_close, lang)}${r.prev_close_date ? ` (${fmtDay(r.prev_close_date)})` : ""}` : ""}>
                {fmtPct(r.change_percent, lang)}
              </td>
              <td className="num">{fmtPrice(r.high_price, lang)}</td>
              <td className="num">{fmtPrice(r.low_price, lang)}</td>
              <td className="num">{fmtNumber(r.quantity, lang, 0)}</td>
              <td className="num">{fmtCompact(r.turnover, lang)}</td>
              <td className="num">{r.trade_count != null ? fmtNumber(r.trade_count, lang, 0) : "—"}</td>
              <td>{r.last_trade_time ? String(r.last_trade_time).slice(11, 19) : "—"}</td>
            </tr>)}
          </tbody>
        </table>
      </div>}
  </div>;
}
