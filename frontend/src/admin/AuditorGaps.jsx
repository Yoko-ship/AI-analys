import React from "react";
import { saveResponse } from "../session/download.js";

const AGAIN_MS = 3000;
const LONGEST_MS = 5 * 60_000;

/** Every issuer's missing reports, empty lines and errors as one workbook. The server prepares it apart from the request, so the button may have to ask again. */
export function AuditorGaps({ apiFetch, t }) {
  const [state, setState] = React.useState("");
  const timer = React.useRef(0), alive = React.useRef(true);
  React.useEffect(() => { alive.current = true; return () => { alive.current = false; clearTimeout(timer.current); }; }, []);
  const ask = async until => {
    try {
      const response = await apiFetch("/api/admin/audit/report-gaps.xlsx");
      if (!alive.current) return;
      if (response.status === 202) {
        if (Date.now() >= until) return setState("slow");
        setState("preparing");
        timer.current = setTimeout(() => ask(until), AGAIN_MS);
        return;
      }
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      await saveResponse(response, "uzstock-otchety-nedostatki.xlsx");
      if (alive.current) setState("done");
    } catch { if (alive.current) setState("failed"); }
  };
  const start = () => { setState("asking"); ask(Date.now() + LONGEST_MS); };
  const busy = state === "asking" || state === "preparing", wrong = state === "failed" || state === "slow";
  return <section className="panel" aria-labelledby="auditor-gaps">
    <div className="admin-panel-head"><h2 id="auditor-gaps">{t("Недостатки отчётности", "Hisobotlardagi kamchiliklar", "Faults in the reports")}</h2></div>
    <p className="auditor-lede">{t("Все эмитенты в одном файле: каких отчётов нет на сайте, где не загружены цифры, какие строки пусты и что в отчётах не сходится.", "Barcha emitentlar bitta faylda: saytda qaysi hisobotlar yo‘q, qayerda raqamlar yuklanmagan, qaysi qatorlar bo‘sh va hisobotlarda nima mos kelmaydi. Fayl rus tilida.", "All issuers in one file: which reports the site does not have, where figures are not loaded, which lines are empty and what does not add up. The file is in Russian.")}</p>
    <div className="auditor-gaps">
      <button type="button" className="admin-btn accent" disabled={busy} onClick={start}>{wrong ? t("Повторить", "Qaytarish", "Retry") : t("Скачать Excel", "Excel yuklab olish", "Download Excel")}</button>
      <span role="status">{state === "preparing" ? t("Готовим файл…", "Fayl tayyorlanmoqda…", "Preparing the file…") : state === "done" ? t("Файл скачан.", "Fayl yuklab olindi.", "The file is downloaded.") : ""}</span>
      {wrong && <span role="alert">{state === "slow" ? t("Файл ещё готовится. Попробуйте чуть позже.", "Fayl hali tayyorlanmoqda. Birozdan keyin urinib ko‘ring.", "The file is still being prepared. Try again a little later.") : t("Не удалось подготовить файл.", "Faylni tayyorlab bo‘lmadi.", "Could not prepare the file.")}</span>}
    </div>
  </section>;
}
