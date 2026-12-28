import React from "react";
import { fmtStamp } from "./adminModel.js";
import { findingTitle } from "./auditorRules.js";
import { useDecision } from "./useDecision.js";

const FIRST = 5;

/** What was rejected, with the way back: a rejection may have put hidden figures on the pages again. */
export function AuditorRejected({ items, apiFetch, language, t, onDecided }) {
  const { busy, error, send } = useDecision(apiFetch, t);
  const [all, setAll] = React.useState(false);
  if (!items.length) return null;
  const restore = async f => { if (await send(`/api/admin/audit/findings/${f.id}/reject`, { method: "DELETE" })) onDecided(f.hides.length
    ? t("Находка снова в реестре, показатели по ней скрыты.", "Topilma reyestrga qaytdi, ko‘rsatkichlar yashirildi.", "The finding is back in the registry and its figures are hidden.")
    : t("Находка снова в реестре.", "Topilma reyestrga qaytdi.", "The finding is back in the registry.")); };
  return <section className="panel" aria-labelledby="auditor-rejected">
    <div className="admin-panel-head"><h2 id="auditor-rejected">{t("Отклонённые находки", "Rad etilgan topilmalar", "Rejected findings")}</h2><span className="admin-muted">{items.length}</span></div>
    {error && <p role="alert">{error}</p>}
    <ul className="auditor-fixes">{(all ? items : items.slice(0, FIRST)).map(f => <li key={f.id}><span><b>{f.ticker || t("весь рынок", "butun bozor", "whole market")}</b> · {findingTitle(f, language)}{f.note && <small className="admin-muted">{f.note}{f.at && ` · ${fmtStamp(f.at)}`}</small>}</span>
      <button type="button" className="admin-btn" disabled={busy} onClick={() => restore(f)}>{t("Вернуть в реестр", "Reyestrga qaytarish", "Return to the registry")}</button></li>)}</ul>
    {!all && items.length > FIRST && <button type="button" className="admin-btn auditor-next" onClick={() => setAll(true)}>{t("Показать все", "Hammasini ko‘rsatish", "Show all")} {items.length}</button>}
  </section>;
}
